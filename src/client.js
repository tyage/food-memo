import { signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth';
import { collection, doc, query, where, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { GOAL_PRESETS, FOOD_DATABASE, instantiateDishFromDb } from '../shared/nutritionData.js';
import {
  auth,
  db,
  googleProvider,
  OperationType,
  handleFirestoreError
} from './firebase.js';
import {
  PHOTO_PLACEHOLDER,
  isSafeImageSrc,
  sanitizeNutrientMap,
  toDateKey,
  getTodayKey,
  dateFromKey,
  createEmptySession,
  loadSavedIntoSession,
  syncUrlState,
  getTodayLog,
  showToast,
  state,
  els,
  knownSavedDocIds,
  knownBarcodeDocIds
} from './state.js';
import {
  setSaveStateListener,
  scheduleAutoSave,
  flushPendingAutoSave,
  deleteCurrentMeal,
  saveUserGoalProfile
} from './storage.js';
import {
  setNavigationHandlers,
  renderHeaderControls,
  renderViewShell,
  renderDateNav,
  renderSaveFooter,
  renderAnalysisAndCharts,
  renderAll
} from './render.js';
import { renderMembersModal, initAdminUI } from './admin.js';
import { closeCameraModal, initPhotoUI } from './photos.js';
import { renderSavedBarcodesList, closeBarcodeModal, initBarcodeUI } from './barcode.js';

export { handleFirestoreError };

// ==========================================================================
// Date & Meal Slot Navigation
// ==========================================================================

function selectMealSlot(slotId) {
  if (slotId !== state.activeMealType) {
    flushPendingAutoSave();
  }
  const prevSlot = state.activeMealType;
  state.activeMealType = slotId;
  const saved = getTodayLog()[slotId];
  if (saved) {
    state.currentSession = loadSavedIntoSession(saved);
    state.saveState = 'saved';
  } else if (prevSlot !== slotId) {
    state.currentSession = createEmptySession();
    state.saveState = 'idle';
  }
  syncUrlState();
  renderAll();
}

function changeViewDate(key) {
  flushPendingAutoSave();
  const today = getTodayKey();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key > today) key = today;
  state.todayKey = key;
  const saved = getTodayLog()[state.activeMealType];
  state.currentSession = saved ? loadSavedIntoSession(saved) : createEmptySession();
  state.saveState = saved ? 'saved' : 'idle';
  syncUrlState();
  renderAll();
}

function shiftViewDate(days) {
  const d = dateFromKey(state.todayKey);
  d.setDate(d.getDate() + days);
  changeViewDate(toDateKey(d));
}

setSaveStateListener(renderSaveFooter);
setNavigationHandlers({ selectMealSlot, changeViewDate });

// ==========================================================================
// Authentication, Allowlist & Realtime Firestore Listeners
// ==========================================================================

let unsubAdminSelf = null;
let unsubAllowSelf = null;
let unsubRequestSelf = null;
let unsubProfile = null;
let unsubMealLogs = null;
let unsubUserBarcodes = null;
let unsubAdminRequests = null;
let unsubAdminMembers = null;

function teardownDataListeners() {
  if (unsubProfile) {
    unsubProfile();
    unsubProfile = null;
  }
  if (unsubMealLogs) {
    unsubMealLogs();
    unsubMealLogs = null;
  }
  if (unsubUserBarcodes) {
    unsubUserBarcodes();
    unsubUserBarcodes = null;
  }
}

function teardownAdminListeners() {
  if (unsubAdminRequests) {
    unsubAdminRequests();
    unsubAdminRequests = null;
  }
  if (unsubAdminMembers) {
    unsubAdminMembers();
    unsubAdminMembers = null;
  }
}

function teardownAllListeners() {
  if (unsubAdminSelf) {
    unsubAdminSelf();
    unsubAdminSelf = null;
  }
  if (unsubAllowSelf) {
    unsubAllowSelf();
    unsubAllowSelf = null;
  }
  if (unsubRequestSelf) {
    unsubRequestSelf();
    unsubRequestSelf = null;
  }
  teardownDataListeners();
  teardownAdminListeners();
}

function updateStandaloneBrowserLink(forceVisible = false) {
  const isEmbedded = window.self !== window.top;
  if (isEmbedded || forceVisible) {
    els.openInBrowserLink.href = window.location.href;
    els.openInBrowserLink.hidden = false;
  } else {
    els.openInBrowserLink.hidden = true;
  }
}

async function signInWithGoogle() {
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

function startApprovedUserListeners(user) {
  if (unsubProfile || unsubMealLogs || unsubUserBarcodes) return;

  unsubProfile = onSnapshot(
    doc(db, 'userProfiles', user.uid),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        state.profile = {
          goal: GOAL_PRESETS[data.goal] ? data.goal : 'lose',
          gender: data.gender === 'male' ? 'male' : 'female',
          targetCalories: Number(data.targetCalories) || 1650
        };
        renderAll();
      }
    },
    (err) => handleFirestoreError(err, OperationType.GET, `userProfiles/${user.uid}`)
  );

  const logsQuery = query(collection(db, 'mealLogs'), where('ownerId', '==', user.uid));
  unsubMealLogs = onSnapshot(
    logsQuery,
    (snapshot) => {
      const nextLogs = {};
      knownSavedDocIds.clear();
      snapshot.forEach((docSnap) => {
        knownSavedDocIds.add(docSnap.id);
        const data = docSnap.data();
        const dKey = data.dateKey;
        const mType = data.mealType;
        if (!dKey || !mType) return;
        if (!nextLogs[dKey]) {
          nextLogs[dKey] = { breakfast: null, lunch: null, dinner: null, snack: null };
        }
        let parsedDishes = [];
        try {
          const parsed = JSON.parse(data.dishesJson || '[]');
          parsedDishes = Array.isArray(parsed) ? parsed : [];
        } catch {
          parsedDishes = [];
        }
        let parsedPhotos = [];
        if (typeof data.photosJson === 'string' && data.photosJson.length >= 2) {
          try {
            const arr = JSON.parse(data.photosJson);
            if (Array.isArray(arr)) {
              parsedPhotos = arr.filter((u) => isSafeImageSrc(u) && u !== PHOTO_PLACEHOLDER);
            }
          } catch {
            parsedPhotos = [];
          }
        }
        nextLogs[dKey][mType] = {
          docId: docSnap.id,
          mealTitle: data.mealTitle,
          imageUrl: isSafeImageSrc(data.imageUrl) ? data.imageUrl : PHOTO_PLACEHOLDER,
          photos: parsedPhotos,
          dishes: parsedDishes,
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
  );

  const barcodesQuery = query(collection(db, 'userBarcodes'), where('ownerId', '==', user.uid));
  unsubUserBarcodes = onSnapshot(
    barcodesQuery,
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
  );
}

function startAdminListeners() {
  if (unsubAdminRequests || unsubAdminMembers) return;

  unsubAdminRequests = onSnapshot(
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
  );

  unsubAdminMembers = onSnapshot(
    collection(db, 'allowedUsers'),
    (snapshot) => {
      const list = [];
      snapshot.forEach((d) => list.push({ id: d.id, ...d.data() }));
      list.sort((a, b) => a.email.localeCompare(b.email));
      state.adminAllowedUsers = list;
      renderMembersModal();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'allowedUsers')
  );
}

function applyApprovalState(user, allowStatus, hasPendingRequest) {
  if (allowStatus === 'approved') {
    state.authPhase = 'approved';
    startApprovedUserListeners(user);
    if (state.isAdmin) startAdminListeners();
  } else {
    teardownDataListeners();
    teardownAdminListeners();
    if (allowStatus === 'revoked') {
      state.authPhase = 'revoked';
    } else if (hasPendingRequest) {
      state.authPhase = 'pending';
    } else {
      state.authPhase = 'unapproved';
    }
  }
  renderViewShell();
  if (state.authPhase === 'approved') {
    renderAll();
  }
}

onAuthStateChanged(auth, (user) => {
  teardownAllListeners();
  knownSavedDocIds.clear();
  knownBarcodeDocIds.clear();
  state.currentUser = user;
  state.logsByDate = {};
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

  unsubAdminSelf = onSnapshot(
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
  );

  unsubAllowSelf = onSnapshot(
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
  );

  unsubRequestSelf = onSnapshot(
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
  );
});

// ==========================================================================
// Goal Settings, Dish Search & Top-Level Event Bindings
// ==========================================================================

function openGoalModal() {
  const radio = els.goalForm.querySelector(`input[name="goal"][value="${state.profile.goal}"]`);
  if (radio) radio.checked = true;
  els.selectGender.value = state.profile.gender;
  els.inputTargetKcal.value = state.profile.targetCalories;
  els.goalModal.hidden = false;
}

function syncRecommendedGoalCalories() {
  const checked = els.goalForm.querySelector('input[name="goal"]:checked');
  const preset = GOAL_PRESETS[checked?.value || state.profile.goal];
  if (preset) {
    const genderOffset = els.selectGender.value === 'male' ? 350 : 0;
    els.inputTargetKcal.value = preset.defaultCalories + genderOffset;
  }
}

function updateSearchDropdown(queryText) {
  const q = queryText.trim().toLowerCase();
  if (!q) {
    els.searchResultsDropdown.hidden = true;
    return;
  }

  const matches = FOOD_DATABASE.filter((item) => {
    if (item.name.toLowerCase().includes(q)) return true;
    return (item.keywords || []).some((k) => k.toLowerCase().includes(q));
  }).slice(0, 8);

  if (matches.length === 0) {
    els.searchResultsDropdown.innerHTML =
      '<div class="search-result-item search-result-empty">一致する料理がありません</div>';
    els.searchResultsDropdown.hidden = false;
    return;
  }

  els.searchResultsDropdown.innerHTML = '';
  for (const food of matches) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-result-item';
    btn.innerHTML = `
      <span class="search-result-name">${food.name}</span>
      <span class="search-result-kcal tabular">${food.nutrients.calories} kcal</span>
    `;
    btn.addEventListener('click', () => {
      const added = instantiateDishFromDb(food.id, 1.0);
      if (added) {
        state.currentSession.dishes.push(added);
        state.currentSession.customAiAdvice = null;
        state.currentSession.isSaved = false;
        els.dishSearchInput.value = '';
        els.searchResultsDropdown.hidden = true;
        renderAll();
        scheduleAutoSave(0);
        showToast(`「${added.name}」を追加しました`);
      }
    });
    els.searchResultsDropdown.appendChild(btn);
  }
  els.searchResultsDropdown.hidden = false;
}

function bindTopLevelEvents() {
  els.btnGoogleSignin.addEventListener('click', signInWithGoogle);
  els.btnSignout.addEventListener('click', async () => {
    await signOut(auth);
    showToast('ログアウトしました');
  });
  els.btnGateSignout.addEventListener('click', async () => {
    await signOut(auth);
    showToast('ログアウトしました');
  });

  els.btnRequestAccess.addEventListener('click', async () => {
    const user = auth.currentUser;
    if (!user || !user.email) return;
    const email = user.email.trim().toLowerCase();
    try {
      await setDoc(doc(db, 'accessRequests', user.uid), {
        uid: user.uid,
        email,
        displayName: (user.displayName || '').slice(0, 120),
        status: 'pending',
        requestedAt: serverTimestamp()
      });
      showToast('利用申請を送りました');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `accessRequests/${user.uid}`);
      showToast('申請の送信に失敗しました');
    }
  });

  els.btnRecheckAccess.addEventListener('click', async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const idToken = await user.getIdToken(true);
      const res = await fetch('/api/me', {
        headers: { Authorization: `Bearer ${idToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data.approved) {
          state.isAdmin = Boolean(data.isAdmin);
          applyApprovalState(user, 'approved', false);
          showToast('利用許可を確認しました');
          return;
        }
      }
      showToast('まだ承認待ちです');
    } catch {
      showToast('確認に失敗しました');
    }
  });

  els.btnRetrySave.addEventListener('click', () => scheduleAutoSave(0));
  els.btnDeleteMeal.addEventListener('click', () => deleteCurrentMeal(renderAll));

  els.btnOpenGoal.addEventListener('click', openGoalModal);
  els.btnCloseGoal.addEventListener('click', () => {
    els.goalModal.hidden = true;
  });
  els.goalForm.querySelectorAll('input[name="goal"]').forEach((radio) => {
    radio.addEventListener('change', syncRecommendedGoalCalories);
  });
  els.selectGender.addEventListener('change', syncRecommendedGoalCalories);
  els.goalForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData(els.goalForm);
    const goal = String(formData.get('goal') || 'lose');
    const gender = formData.get('gender') === 'male' ? 'male' : 'female';
    const targetCalories = Math.max(
      1100,
      Math.min(3600, Number(formData.get('targetCalories')) || 1650)
    );
    state.profile = { goal, gender, targetCalories };
    els.goalModal.hidden = true;
    renderAll();
    await saveUserGoalProfile(state.profile);
  });

  els.dishSearchInput.addEventListener('input', (e) => updateSearchDropdown(e.target.value));
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.add-dish-box')) {
      els.searchResultsDropdown.hidden = true;
    }
  });

  els.tabScopeMeal.addEventListener('click', () => {
    state.activeScope = 'meal';
    syncUrlState();
    renderAnalysisAndCharts();
  });
  els.tabScopeDaily.addEventListener('click', () => {
    state.activeScope = 'daily';
    syncUrlState();
    renderAnalysisAndCharts();
  });

  els.btnPrevDay.addEventListener('click', () => shiftViewDate(-1));
  els.btnNextDay.addEventListener('click', () => shiftViewDate(1));
  els.btnBackToday.addEventListener('click', () => changeViewDate(getTodayKey()));
  els.datePicker.addEventListener('click', () => {
    if (typeof els.datePicker.showPicker === 'function') {
      try {
        els.datePicker.showPicker();
      } catch {
        /* native input handles it */
      }
    }
  });
  els.datePicker.addEventListener('change', () => {
    if (els.datePicker.value) changeViewDate(els.datePicker.value);
  });

  [els.goalModal, els.membersModal, els.cameraModal, els.barcodeModal].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target !== backdrop) return;
      if (backdrop === els.cameraModal) {
        closeCameraModal();
      } else if (backdrop === els.barcodeModal) {
        closeBarcodeModal();
      } else {
        backdrop.hidden = true;
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.barcodeModal.hidden) closeBarcodeModal();
    if (!els.cameraModal.hidden) closeCameraModal();
    if (!els.goalModal.hidden) els.goalModal.hidden = true;
    if (!els.membersModal.hidden) els.membersModal.hidden = true;
  });
}

function updateConnectivityUI() {
  els.offlineBadge.hidden = navigator.onLine;
  if (state.authPhase === 'approved') {
    renderSaveFooter();
  }
}

window.addEventListener('online', () => {
  updateConnectivityUI();
  showToast('オンラインに復帰しました。記録を同期します');
});
window.addEventListener('offline', () => {
  updateConnectivityUI();
  showToast('オフラインです（閲覧・記憶済みバーコード・手動追加はそのまま使えます）');
});

let lastKnownToday = getTodayKey();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const nowToday = getTodayKey();
  if (nowToday !== lastKnownToday) {
    const wasViewingToday = state.todayKey === lastKnownToday;
    lastKnownToday = nowToday;
    if (wasViewingToday && state.authPhase === 'approved') {
      changeViewDate(nowToday);
    } else if (state.authPhase === 'approved') {
      renderDateNav();
    }
  }
});

async function initApp() {
  bindTopLevelEvents();
  initAdminUI();
  initPhotoUI();
  initBarcodeUI();
  updateStandaloneBrowserLink(false);
  updateConnectivityUI();
  renderViewShell();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
  }

  try {
    const res = await fetch('/api/status');
    if (res.ok) {
      const data = await res.json();
      state.visionEnabled = Boolean(data.visionEnabled);
    }
  } catch {
    state.visionEnabled = false;
  }
}

initApp();
