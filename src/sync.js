import { signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth';
import { collection, doc, query, where, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { GOAL_PRESETS } from '../shared/nutritionData.js';
import { auth, db, googleProvider, OperationType, handleFirestoreError } from './firebase.js';
import { fetchCurrentAccess } from './api.js';
import { showToast } from './dom.js';
import {
  PHOTO_PLACEHOLDER,
  isSafeImageSrc,
  sanitizeNutrientMap,
  createEmptySession,
  loadSavedIntoSession,
  state,
  els,
  knownSavedDocIds,
  knownBarcodeDocIds,
  knownAdviceDocIds
} from './state.js';
import { renderHeaderControls, renderViewShell, renderAnalysisAndCharts, renderAll } from './render.js';
import { resetAdviceTasks } from './advice.js';
import { renderMembersModal } from './admin.js';
import { renderSavedBarcodesList } from './barcode.js';

const authUnsubs = [];
const dataUnsubs = [];
const adminUnsubs = [];

function clearUnsubs(list) {
  while (list.length > 0) {
    try {
      list.pop()();
    } catch {
      /* ignore */
    }
  }
}

export function updateStandaloneBrowserLink(forceVisible = false) {
  const isEmbedded = window.self !== window.top;
  if (isEmbedded || forceVisible) {
    els.openInBrowserLink.href = window.location.href;
    els.openInBrowserLink.hidden = false;
  } else {
    els.openInBrowserLink.hidden = true;
  }
}

export async function signInWithGoogle() {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    showToast(`${result.user.displayName || result.user.email}でログインしました`);
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      showToast('ログインをキャンセルしました');
      return;
    }
    if (code === 'auth/popup-blocked') {
      updateStandaloneBrowserLink(true);
      showToast('ポップアップがブロックされました。ブラウザで開いてログインしてください');
      return;
    }
    console.error('Auth error:', err);
    showToast(`ログインに失敗しました (${code || 'unknown'})`);
  }
}

export async function signOutUser() {
  await signOut(auth);
  showToast('ログアウトしました');
}

export async function submitAccessRequest() {
  const user = auth.currentUser;
  if (!user || !user.email) return;
  try {
    await setDoc(doc(db, 'accessRequests', user.uid), {
      uid: user.uid,
      email: user.email.trim().toLowerCase(),
      displayName: (user.displayName || '').slice(0, 120),
      status: 'pending',
      requestedAt: serverTimestamp()
    });
    showToast('利用申請を送りました');
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `accessRequests/${user.uid}`);
    showToast('申請の送信に失敗しました');
  }
}

export async function recheckAccessApproval() {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const res = await fetchCurrentAccess();
    if (res.ok && res.data?.approved) {
      state.isAdmin = Boolean(res.data.isAdmin);
      applyApprovalState(user, 'approved', false);
      showToast('利用許可を確認しました');
      return;
    }
    showToast('まだ承認待ちです');
  } catch {
    showToast('確認に失敗しました');
  }
}

function parseJsonArray(raw) {
  if (typeof raw !== 'string' || raw.length < 2) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function startApprovedUserListeners(user) {
  if (dataUnsubs.length > 0) return;

  dataUnsubs.push(
    onSnapshot(
      doc(db, 'userProfiles', user.uid),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        state.profile = {
          goal: GOAL_PRESETS[data.goal] ? data.goal : 'lose',
          gender: data.gender === 'male' ? 'male' : 'female',
          targetCalories: Number(data.targetCalories) || 1650
        };
        renderAll();
      },
      (err) => handleFirestoreError(err, OperationType.GET, `userProfiles/${user.uid}`)
    )
  );

  dataUnsubs.push(
    onSnapshot(
      query(collection(db, 'mealLogs'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const nextLogs = {};
        knownSavedDocIds.clear();
        snapshot.forEach((docSnap) => {
          knownSavedDocIds.add(docSnap.id);
          const data = docSnap.data();
          if (!data.dateKey || !data.mealType) return;
          if (!nextLogs[data.dateKey]) {
            nextLogs[data.dateKey] = { breakfast: null, lunch: null, dinner: null, snack: null };
          }
          const parsedPhotos = parseJsonArray(data.photosJson).filter(
            (u) => isSafeImageSrc(u) && u !== PHOTO_PLACEHOLDER
          );
          nextLogs[data.dateKey][data.mealType] = {
            docId: docSnap.id,
            mealTitle: data.mealTitle,
            imageUrl: isSafeImageSrc(data.imageUrl) ? data.imageUrl : PHOTO_PLACEHOLDER,
            photos: parsedPhotos,
            dishes: parseJsonArray(data.dishesJson),
            createdAt: data.createdAt || null
          };
        });
        state.logsByDate = nextLogs;
        const activeSaved = nextLogs[state.todayKey]?.[state.activeMealType];
        if (
          activeSaved &&
          state.currentSession.photos.length === 0 &&
          state.currentSession.dishes.length === 0
        ) {
          state.currentSession = loadSavedIntoSession(activeSaved);
          state.saveState = 'saved';
        }
        renderAll();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'mealLogs')
    )
  );

  dataUnsubs.push(
    onSnapshot(
      query(collection(db, 'dailyAdvice'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const nextAdvice = {};
        knownAdviceDocIds.clear();
        snapshot.forEach((docSnap) => {
          knownAdviceDocIds.add(docSnap.id);
          const data = docSnap.data();
          if (!data.dateKey || !data.signature) return;
          nextAdvice[data.dateKey] = {
            docId: docSnap.id,
            signature: data.signature,
            headline: data.headline || '',
            goodPoint: data.goodPoint || '',
            improvePoint: data.improvePoint || ''
          };
        });
        state.adviceByDate = nextAdvice;
        renderAnalysisAndCharts();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dailyAdvice')
    )
  );

  dataUnsubs.push(
    onSnapshot(
      query(collection(db, 'userBarcodes'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const map = {};
        const list = [];
        knownBarcodeDocIds.clear();
        snapshot.forEach((docSnap) => {
          knownBarcodeDocIds.add(docSnap.id);
          const data = docSnap.data();
          if (!data.barcode) return;
          const baseNutrients = sanitizeNutrientMap(data.nutrients);
          const item = {
            docId: docSnap.id,
            barcode: data.barcode,
            name: data.name || `商品 (${data.barcode})`,
            category: data.category || '市販食品',
            unitLabel: data.unitLabel || '1個',
            baseNutrients,
            calories: baseNutrients.calories,
            updatedAtSec: data.updatedAt?.seconds || 0
          };
          map[data.barcode] = item;
          list.push(item);
        });
        list.sort((a, b) => b.updatedAtSec - a.updatedAtSec || a.name.localeCompare(b.name, 'ja'));
        state.userBarcodesByCode = map;
        state.userBarcodesList = list;
        renderSavedBarcodesList();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'userBarcodes')
    )
  );
}

function startAdminListeners() {
  if (adminUnsubs.length > 0) return;

  adminUnsubs.push(
    onSnapshot(
      collection(db, 'accessRequests'),
      (snapshot) => {
        const list = [];
        snapshot.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => (b.requestedAt?.seconds || 0) - (a.requestedAt?.seconds || 0));
        state.adminRequests = list;
        renderHeaderControls();
        renderMembersModal();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'accessRequests')
    )
  );

  adminUnsubs.push(
    onSnapshot(
      collection(db, 'allowedUsers'),
      (snapshot) => {
        const list = [];
        snapshot.forEach((d) => list.push({ id: d.id, ...d.data() }));
        list.sort((a, b) => a.email.localeCompare(b.email));
        state.adminAllowedUsers = list;
        renderMembersModal();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'allowedUsers')
    )
  );
}

function applyApprovalState(user, allowStatus, hasPendingRequest) {
  if (allowStatus === 'approved') {
    state.authPhase = 'approved';
    startApprovedUserListeners(user);
    if (state.isAdmin) startAdminListeners();
  } else {
    clearUnsubs(dataUnsubs);
    clearUnsubs(adminUnsubs);
    if (allowStatus === 'revoked') {
      state.authPhase = 'revoked';
    } else if (hasPendingRequest) {
      state.authPhase = 'pending';
    } else {
      state.authPhase = 'unapproved';
    }
  }
  renderViewShell();
  if (state.authPhase === 'approved') renderAll();
}

export function initAuthSync() {
  onAuthStateChanged(auth, (user) => {
    clearUnsubs(authUnsubs);
    clearUnsubs(dataUnsubs);
    clearUnsubs(adminUnsubs);
    resetAdviceTasks();
    knownSavedDocIds.clear();
    knownBarcodeDocIds.clear();
    knownAdviceDocIds.clear();

    state.currentUser = user;
    state.logsByDate = {};
    state.adviceByDate = {};
    state.userBarcodesByCode = {};
    state.userBarcodesList = [];
    state.adminRequests = [];
    state.adminAllowedUsers = [];
    state.saveState = 'idle';
    state.currentSession = createEmptySession();

    if (!user) {
      state.isAdmin = false;
      state.authPhase = 'signed_out';
      renderViewShell();
      return;
    }

    const email = (user.email || '').trim().toLowerCase();
    if (!email || !user.emailVerified) {
      state.isAdmin = false;
      state.authPhase = 'revoked';
      renderViewShell();
      return;
    }

    state.authPhase = 'loading';
    renderViewShell();

    let isAdminDoc = null;
    let allowStatus = null;
    let hasPendingRequest = null;

    const maybeResolve = () => {
      if (isAdminDoc === true) {
        state.isAdmin = true;
        applyApprovalState(user, 'approved', false);
        return;
      }
      if (isAdminDoc === null || allowStatus === null || hasPendingRequest === null) return;
      state.isAdmin = false;
      applyApprovalState(user, allowStatus, hasPendingRequest);
    };

    authUnsubs.push(
      onSnapshot(
        doc(db, 'admins', email),
        (snap) => {
          isAdminDoc = snap.exists();
          maybeResolve();
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, `admins/${email}`);
          isAdminDoc = false;
          maybeResolve();
        }
      ),
      onSnapshot(
        doc(db, 'allowedUsers', email),
        (snap) => {
          allowStatus = snap.exists() ? snap.data().status || 'revoked' : 'none';
          maybeResolve();
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, `allowedUsers/${email}`);
          allowStatus = 'none';
          maybeResolve();
        }
      ),
      onSnapshot(
        doc(db, 'accessRequests', user.uid),
        (snap) => {
          hasPendingRequest = snap.exists();
          maybeResolve();
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, `accessRequests/${user.uid}`);
          hasPendingRequest = false;
          maybeResolve();
        }
      )
    );
  });
}
