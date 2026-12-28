import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  query,
  where,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp
} from 'firebase/firestore';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import firebaseConfig from '../firebase-applet-config.json';
import {
  NUTRIENT_DEFS,
  GOAL_PRESETS,
  MEAL_SLOTS,
  FOOD_DATABASE,
  computeTargets,
  instantiateDishFromDb,
  sumNutrients,
  evaluateNutrition,
  buildSmartDemoFallback
} from '../shared/nutritionData.js';

// ==========================================================================
// Firebase Initialization (Auth + Named Firestore Database w/ Offline Cache)
// ==========================================================================

const PHOTO_PLACEHOLDER = '/assets/photo-placeholder.svg';
const MAX_PHOTOS_PER_MEAL = 5;

function isSafeImageSrc(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 350000) return false;
  return (
    url === PHOTO_PLACEHOLDER ||
    (url.length <= 128 && /^\/assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(url)) ||
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)
  );
}

const runtimeFirebaseConfig = { ...firebaseConfig };
if (
  typeof window !== 'undefined' &&
  window.location.protocol === 'https:' &&
  window.location.host &&
  !window.location.hostname.endsWith('.firebaseapp.com')
) {
  runtimeFirebaseConfig.authDomain = window.location.host;
}

const app = initializeApp(runtimeFirebaseConfig);
const auth = getAuth(app);
let db;
try {
  db = initializeFirestore(
    app,
    { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) },
    firebaseConfig.firestoreDatabaseId || undefined
  );
} catch {
  db = firebaseConfig.firestoreDatabaseId
    ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
    : getFirestore(app);
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null
    },
    operationType,
    path
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo;
}

// ==========================================================================
// Date & URL Helpers
// ==========================================================================

function toDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTodayKey() {
  return toDateKey(new Date());
}

function dateFromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function formatShortDateLabel(key = getTodayKey()) {
  const date = dateFromKey(key);
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  return `${date.getMonth() + 1}/${date.getDate()}(${weekdays[date.getDay()]})`;
}

function formatDateNavLabel(key = getTodayKey()) {
  const base = formatShortDateLabel(key);
  return key === getTodayKey() ? `今日 ${base}` : base;
}

function createEmptySession() {
  return {
    photos: [],
    activePhotoIndex: 0,
    mealTitle: '',
    isFallback: false,
    isSaved: false,
    dishes: [],
    customAiAdvice: null
  };
}

function readInitialUrlState() {
  const params = new URLSearchParams(window.location.search);
  const today = getTodayKey();
  const rawDate = params.get('date') || today;
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && rawDate <= today ? rawDate : today;
  const rawMeal = params.get('meal');
  const validMeals = new Set(MEAL_SLOTS.map((s) => s.id));
  const activeMealType = validMeals.has(rawMeal) ? rawMeal : 'lunch';
  const rawScope = params.get('scope');
  const activeScope = rawScope === 'daily' ? 'daily' : 'meal';
  return { dateKey, activeMealType, activeScope };
}

function syncUrlState() {
  const params = new URLSearchParams();
  const today = getTodayKey();
  if (state.todayKey !== today) params.set('date', state.todayKey);
  if (state.activeMealType !== 'lunch') params.set('meal', state.activeMealType);
  if (state.activeScope !== 'meal') params.set('scope', state.activeScope);
  const qs = params.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  window.history.replaceState(null, '', nextUrl);
}

// ==========================================================================
// Application State & DOM Elements
// ==========================================================================

const initialUrl = readInitialUrlState();

const state = {
  visionEnabled: false,
  authPhase: 'loading', // 'loading' | 'signed_out' | 'unapproved' | 'pending' | 'revoked' | 'approved'
  currentUser: null,
  isAdmin: false,
  todayKey: initialUrl.dateKey,
  profile: {
    goal: 'lose',
    gender: 'female',
    targetCalories: 1650
  },
  logsByDate: {},
  userBarcodesByCode: {},
  userBarcodesList: [],
  activeMealType: initialUrl.activeMealType,
  activeScope: initialUrl.activeScope,
  saveState: 'idle', // 'idle' | 'saving' | 'saved' | 'error'
  currentSession: createEmptySession(),
  adminRequests: [],
  adminAllowedUsers: [],
  cameraStream: null
};

const els = {
  // Header
  offlineBadge: document.getElementById('offline-badge'),
  btnOpenMembers: document.getElementById('btn-open-members'),
  pendingRequestsBadge: document.getElementById('pending-requests-badge'),
  btnOpenGoal: document.getElementById('btn-open-goal'),
  userAccountPill: document.getElementById('user-account-pill'),
  userDisplayName: document.getElementById('user-display-name'),
  btnSignout: document.getElementById('btn-signout'),

  // Top-level views
  authLoadingView: document.getElementById('auth-loading-view'),
  accessGateView: document.getElementById('access-gate-view'),
  appWorkspace: document.getElementById('app-workspace'),

  // Gate
  gateTitle: document.getElementById('gate-title'),
  gateDescription: document.getElementById('gate-description'),
  gateAccountEmail: document.getElementById('gate-account-email'),
  btnGoogleSignin: document.getElementById('btn-google-signin'),
  btnRequestAccess: document.getElementById('btn-request-access'),
  btnRecheckAccess: document.getElementById('btn-recheck-access'),
  btnGateSignout: document.getElementById('btn-gate-signout'),
  openInBrowserLink: document.getElementById('open-in-browser-link'),

  // Daily Bar
  btnPrevDay: document.getElementById('btn-prev-day'),
  todayDateBadge: document.getElementById('today-date-badge'),
  datePicker: document.getElementById('date-picker'),
  btnNextDay: document.getElementById('btn-next-day'),
  btnBackToday: document.getElementById('btn-back-today'),
  dailyLoggedKcal: document.getElementById('daily-logged-kcal'),
  dailyTargetKcal: document.getElementById('daily-target-kcal'),
  mealSlotsBar: document.getElementById('meal-slots-bar'),
  loggedDatesStrip: document.getElementById('logged-dates-strip'),

  // Left Column
  photoExceptionBadge: document.getElementById('photo-exception-badge'),
  mealPhotoImg: document.getElementById('meal-photo-img'),
  scanOverlay: document.getElementById('scan-overlay'),
  scanOverlayLabel: document.getElementById('scan-overlay-label'),
  photoThumbsStrip: document.getElementById('photo-thumbs-strip'),
  photoMealTitle: document.getElementById('photo-meal-title'),
  fileInputGallery: document.getElementById('file-input-gallery'),
  fileInputCamera: document.getElementById('file-input-camera'),
  fileInputBarcodeLabel: document.getElementById('file-input-barcode-label'),
  btnTriggerCamera: document.getElementById('btn-trigger-camera'),
  btnTriggerUpload: document.getElementById('btn-trigger-upload'),
  btnTriggerBarcode: document.getElementById('btn-trigger-barcode'),
  dishCountCaption: document.getElementById('dish-count-caption'),
  dishList: document.getElementById('dish-list'),
  dishSearchInput: document.getElementById('dish-search-input'),
  searchResultsDropdown: document.getElementById('search-results-dropdown'),
  saveActionsStack: document.getElementById('save-actions-stack'),
  saveStatusText: document.getElementById('save-status-text'),
  btnRetrySave: document.getElementById('btn-retry-save'),
  btnDeleteMeal: document.getElementById('btn-delete-meal'),

  // Right Column
  tabScopeMeal: document.getElementById('tab-scope-meal'),
  tabScopeDaily: document.getElementById('tab-scope-daily'),
  analysisEmptyState: document.getElementById('analysis-empty-state'),
  analysisContent: document.getElementById('analysis-content'),
  healthScoreNum: document.getElementById('health-score-num'),
  adviceRankLabel: document.getElementById('advice-rank-label'),
  advisorHeadline: document.getElementById('advisor-headline'),
  adviceGoodText: document.getElementById('advice-good-text'),
  adviceImproveText: document.getElementById('advice-improve-text'),
  addonsBox: document.getElementById('addons-box'),
  addonsList: document.getElementById('addons-list'),
  pfcRatioReadout: document.getElementById('pfc-ratio-readout'),
  pfcSegP: document.getElementById('pfc-seg-p'),
  pfcSegF: document.getElementById('pfc-seg-f'),
  pfcSegC: document.getElementById('pfc-seg-c'),
  kpiProtein: document.getElementById('kpi-protein'),
  kpiProteinSub: document.getElementById('kpi-protein-sub'),
  kpiFat: document.getElementById('kpi-fat'),
  kpiFatSub: document.getElementById('kpi-fat-sub'),
  kpiCarbs: document.getElementById('kpi-carbs'),
  kpiCarbsSub: document.getElementById('kpi-carbs-sub'),
  nutrientRows: document.getElementById('nutrient-rows'),

  // Goal Modal
  goalModal: document.getElementById('goal-modal'),
  btnCloseGoal: document.getElementById('btn-close-goal'),
  goalForm: document.getElementById('goal-form'),
  selectGender: document.getElementById('select-gender'),
  inputTargetKcal: document.getElementById('input-target-kcal'),

  // Members Modal (Admin)
  membersModal: document.getElementById('members-modal'),
  btnCloseMembers: document.getElementById('btn-close-members'),
  pendingRequestsSection: document.getElementById('pending-requests-section'),
  pendingRequestsList: document.getElementById('pending-requests-list'),
  addMemberForm: document.getElementById('add-member-form'),
  inputMemberEmail: document.getElementById('input-member-email'),
  approvedMembersList: document.getElementById('approved-members-list'),

  // Camera Modal
  cameraModal: document.getElementById('camera-modal'),
  btnCloseCamera: document.getElementById('btn-close-camera'),
  cameraVideo: document.getElementById('camera-video'),
  btnSnapPhoto: document.getElementById('btn-snap-photo'),
  btnFallbackFile: document.getElementById('btn-fallback-file'),

  // Barcode Modal
  barcodeModal: document.getElementById('barcode-modal'),
  btnCloseBarcode: document.getElementById('btn-close-barcode'),
  barcodeVideoWrap: document.getElementById('barcode-video-wrap'),
  barcodeVideo: document.getElementById('barcode-video'),
  barcodeStatus: document.getElementById('barcode-status'),
  barcodeNotfoundBox: document.getElementById('barcode-notfound-box'),
  barcodeNotfoundMsg: document.getElementById('barcode-notfound-msg'),
  barcodeIssuePreview: document.getElementById('barcode-issue-preview'),
  btnBarcodePhotoLabel: document.getElementById('btn-barcode-photo-label'),
  btnBarcodeUseRaw: document.getElementById('btn-barcode-use-raw'),
  barcodeManualForm: document.getElementById('barcode-manual-form'),
  barcodeManualInput: document.getElementById('barcode-manual-input'),
  btnBarcodeSearch: document.getElementById('btn-barcode-search'),
  barcodeSavedSection: document.getElementById('barcode-saved-section'),
  barcodeSavedList: document.getElementById('barcode-saved-list'),

  toastBanner: document.getElementById('toast-banner')
};

let toastTimer = null;
function showToast(message) {
  els.toastBanner.textContent = message;
  els.toastBanner.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toastBanner.hidden = true;
  }, 3200);
}

function getTodayLog() {
  if (!state.logsByDate[state.todayKey]) {
    state.logsByDate[state.todayKey] = {
      breakfast: null,
      lunch: null,
      dinner: null,
      snack: null
    };
  }
  return state.logsByDate[state.todayKey];
}

function loadSavedIntoSession(saved) {
  let urls = [];
  if (Array.isArray(saved.photos) && saved.photos.length > 0) {
    urls = saved.photos.filter((u) => isSafeImageSrc(u) && u !== PHOTO_PLACEHOLDER);
  }
  if (urls.length === 0 && isSafeImageSrc(saved.imageUrl) && saved.imageUrl !== PHOTO_PLACEHOLDER) {
    urls = [saved.imageUrl];
  }
  const photos = urls.slice(0, MAX_PHOTOS_PER_MEAL).map((url, idx) => ({
    id: `saved_photo_${idx}_${Date.now()}`,
    imageUrl: url,
    thumbnailUrl: url
  }));
  return {
    photos,
    activePhotoIndex: 0,
    mealTitle: saved.mealTitle || '',
    isFallback: false,
    isSaved: true,
    dishes: structuredClone(saved.dishes || []),
    customAiAdvice: null
  };
}

// ==========================================================================
// Authentication, Allowlist & Firestore Realtime Sync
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

const knownSavedDocIds = new Set();
const knownBarcodeDocIds = new Set();

const NUTRIENT_MAX_BOUNDS = {
  calories: 10000,
  protein: 1000,
  fat: 1000,
  carbs: 2000,
  sugar: 2000,
  fiber: 1000,
  salt: 200,
  satFat: 500,
  calcium: 20000,
  iron: 500,
  vitA: 50000,
  vitB1: 200,
  vitB2: 200,
  vitC: 20000
};

function sanitizeNutrientMap(raw) {
  const out = {};
  for (const def of NUTRIENT_DEFS) {
    const maxVal = NUTRIENT_MAX_BOUNDS[def.key] ?? 10000;
    const n = Number(raw?.[def.key]);
    const bounded = Number.isFinite(n) && n > 0 ? Math.min(maxVal, n) : 0;
    out[def.key] = def.key === 'calories' ? Math.round(bounded) : Number(bounded.toFixed(2));
  }
  return out;
}

function startApprovedUserListeners(user) {
  if (unsubProfile || unsubMealLogs || unsubUserBarcodes) return;

  const profileRef = doc(db, 'userProfiles', user.uid);
  unsubProfile = onSnapshot(
    profileRef,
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

  // Resolve admin role, allowlist status, and pending request in realtime
  state.authPhase = 'loading';
  renderViewShell();

  let isAdminDoc = null; // null | boolean
  let allowStatus = null; // null | 'none' | 'approved' | 'revoked'
  let hasPendingRequest = null; // null | boolean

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
// Shell & Gate Rendering
// ==========================================================================

function renderHeaderControls() {
  const signedIn = Boolean(state.currentUser);
  const approved = state.authPhase === 'approved';

  els.btnOpenGoal.hidden = !approved;
  els.btnOpenMembers.hidden = !(approved && state.isAdmin);
  els.userAccountPill.hidden = !signedIn;
  if (signedIn) {
    els.userDisplayName.textContent =
      state.currentUser.displayName || state.currentUser.email || 'ログイン中';
  }

  const pendingCount = state.adminRequests.length;
  els.pendingRequestsBadge.hidden = pendingCount === 0;
  els.pendingRequestsBadge.textContent = String(pendingCount);
}

function renderViewShell() {
  renderHeaderControls();

  const isLoading = state.authPhase === 'loading';
  const isApproved = state.authPhase === 'approved';

  els.authLoadingView.hidden = !isLoading;
  els.appWorkspace.hidden = !isApproved;
  els.accessGateView.hidden = isLoading || isApproved;

  if (isLoading || isApproved) return;

  const email = state.currentUser?.email || '';
  els.gateAccountEmail.hidden = !email;
  els.gateAccountEmail.textContent = email;

  els.btnGoogleSignin.hidden = state.authPhase !== 'signed_out';
  els.btnRequestAccess.hidden = state.authPhase !== 'unapproved';
  els.btnRecheckAccess.hidden = state.authPhase !== 'pending';
  els.btnGateSignout.hidden = state.authPhase === 'signed_out';

  if (state.authPhase === 'signed_out') {
    els.gateTitle.textContent = 'スプーン';
    els.gateDescription.textContent =
      '利用にはGoogleアカウントでのログインと事前の利用許可が必要です。';
  } else if (state.authPhase === 'unapproved') {
    els.gateTitle.textContent = '利用許可が必要です';
    els.gateDescription.textContent =
      'このアプリは許可制です。下のボタンから利用申請を送ってください。';
  } else if (state.authPhase === 'pending') {
    els.gateTitle.textContent = '利用を申請しました';
    els.gateDescription.textContent =
      '管理者が許可すると、この画面が自動的に切り替わって利用できるようになります。';
  } else if (state.authPhase === 'revoked') {
    els.gateTitle.textContent = '現在このアカウントでは利用できません';
    els.gateDescription.textContent =
      '利用が停止されているか、メールアドレスの確認が完了していません。';
  }
}

// ==========================================================================
// Admin Member Management Actions
// ==========================================================================

function renderMembersModal() {
  if (!state.isAdmin) return;

  // Pending requests
  const requests = state.adminRequests;
  els.pendingRequestsSection.hidden = requests.length === 0;
  els.pendingRequestsList.innerHTML = '';
  for (const req of requests) {
    const row = document.createElement('div');
    row.className = 'member-row';
    const info = document.createElement('div');
    info.className = 'member-info';
    info.innerHTML = `
      <div class="member-email"></div>
      <div class="member-meta"></div>
    `;
    info.querySelector('.member-email').textContent = req.email;
    info.querySelector('.member-meta').textContent = req.displayName || '名前未設定';

    const actions = document.createElement('div');
    actions.className = 'member-actions';

    const btnApprove = document.createElement('button');
    btnApprove.type = 'button';
    btnApprove.className = 'btn btn-primary btn-sm';
    btnApprove.textContent = '許可する';
    btnApprove.addEventListener('click', () => approveRequest(req));

    const btnReject = document.createElement('button');
    btnReject.type = 'button';
    btnReject.className = 'btn btn-secondary btn-sm';
    btnReject.textContent = '却下';
    btnReject.addEventListener('click', () => rejectRequest(req));

    actions.append(btnApprove, btnReject);
    row.append(info, actions);
    els.pendingRequestsList.appendChild(row);
  }

  // Allowed users list
  const members = state.adminAllowedUsers;
  els.approvedMembersList.innerHTML = '';
  if (members.length === 0) {
    els.approvedMembersList.innerHTML =
      '<p class="empty-list-note">登録されているメンバーはまだありません（管理者は常に利用できます）。</p>';
    return;
  }

  for (const member of members) {
    const row = document.createElement('div');
    row.className = 'member-row';
    const info = document.createElement('div');
    info.className = 'member-info';

    const emailEl = document.createElement('div');
    emailEl.className = 'member-email';
    emailEl.textContent = member.email;
    info.appendChild(emailEl);

    if (member.displayName || member.status === 'revoked') {
      const metaEl = document.createElement('div');
      metaEl.className = 'member-meta';
      if (member.status === 'revoked') {
        const badge = document.createElement('span');
        badge.className = 'exception-badge is-warning';
        badge.textContent = '停止中';
        metaEl.appendChild(badge);
      }
      if (member.displayName) {
        const nameSpan = document.createElement('span');
        nameSpan.textContent = member.status === 'revoked' ? ` ${member.displayName}` : member.displayName;
        metaEl.appendChild(nameSpan);
      }
      info.appendChild(metaEl);
    }

    const actions = document.createElement('div');
    actions.className = 'member-actions';

    const btnToggle = document.createElement('button');
    btnToggle.type = 'button';
    btnToggle.className = 'btn btn-secondary btn-sm';
    const isRevoked = member.status === 'revoked';
    btnToggle.textContent = isRevoked ? '再開する' : '停止する';
    btnToggle.addEventListener('click', () =>
      setMemberStatus(member, isRevoked ? 'approved' : 'revoked')
    );

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn-text btn-danger-text';
    btnDel.textContent = '削除';
    btnDel.addEventListener('click', () => removeMember(member));

    actions.append(btnToggle, btnDel);
    row.append(info, actions);
    els.approvedMembersList.appendChild(row);
  }
}

async function upsertAllowedUser(emailRaw, displayName = '') {
  const email = emailRaw.trim().toLowerCase();
  if (!/^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(email)) {
    showToast('正しいメールアドレスを入力してください');
    return false;
  }
  const selfEmail = (state.currentUser?.email || '').trim().toLowerCase();
  if (selfEmail && email === selfEmail) {
    showToast('管理者は登録しなくても利用できます');
    return false;
  }

  const existing = state.adminAllowedUsers.find((u) => u.email === email);
  const ref = doc(db, 'allowedUsers', email);
  try {
    if (existing) {
      await updateDoc(ref, {
        status: 'approved',
        displayName: (displayName || existing.displayName || '').slice(0, 120),
        updatedAt: serverTimestamp()
      });
    } else {
      await setDoc(ref, {
        email,
        status: 'approved',
        displayName: displayName.slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, `allowedUsers/${email}`);
    showToast('メンバーの更新に失敗しました');
    return false;
  }
}

async function approveRequest(req) {
  const ok = await upsertAllowedUser(req.email, req.displayName || '');
  if (!ok) return;
  try {
    await deleteDoc(doc(db, 'accessRequests', req.uid));
    showToast(`${req.email} を許可しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `accessRequests/${req.uid}`);
  }
}

async function rejectRequest(req) {
  try {
    await deleteDoc(doc(db, 'accessRequests', req.uid));
    showToast(`${req.email} の申請を却下しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `accessRequests/${req.uid}`);
    showToast('申請の却下に失敗しました');
  }
}

async function setMemberStatus(member, nextStatus) {
  try {
    await updateDoc(doc(db, 'allowedUsers', member.email), {
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    showToast(nextStatus === 'approved' ? `${member.email} を再開しました` : `${member.email} を停止しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `allowedUsers/${member.email}`);
    showToast('状態の更新に失敗しました');
  }
}

async function removeMember(member) {
  try {
    await deleteDoc(doc(db, 'allowedUsers', member.email));
    showToast(`${member.email} を削除しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `allowedUsers/${member.email}`);
    showToast('削除に失敗しました');
  }
}

// ==========================================================================
// Date & Meal Slot Selection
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

// ==========================================================================
// Nutrition Calculation & Geometry
// ==========================================================================

function computeZoneGeometry(def, value, band) {
  if (def.kind === 'max') {
    const optLeft = 0;
    const optWidth = 66.67;
    let fillPct = 0;
    if (value <= band.max) {
      fillPct = (value / Math.max(band.max, 0.001)) * 66.67;
    } else {
      const over = (value - band.max) / Math.max(band.max * 0.65, 0.001);
      fillPct = 66.67 + Math.min(over, 1) * 33.33;
    }
    return { optLeft, optWidth, fillPct: Math.max(0, Math.min(100, fillPct)) };
  }

  const optLeft = 33.33;
  const optWidth = 33.34;
  let fillPct = 0;
  if (value <= band.min) {
    fillPct = (value / Math.max(band.min, 0.001)) * 33.33;
  } else if (value <= band.max) {
    const span = Math.max(band.max - band.min, 0.001);
    fillPct = 33.33 + ((value - band.min) / span) * 33.34;
  } else {
    const overSpan = Math.max(band.max * 0.55, 0.001);
    fillPct = 66.67 + Math.min((value - band.max) / overSpan, 1) * 33.33;
  }
  return { optLeft, optWidth, fillPct: Math.max(0, Math.min(100, fillPct)) };
}

function getEffectiveDailyDishes() {
  const todayLog = getTodayLog();
  const combined = [];
  for (const slot of MEAL_SLOTS) {
    if (slot.id === state.activeMealType && !state.currentSession.isSaved) {
      if (state.currentSession.dishes.length > 0) {
        combined.push(...state.currentSession.dishes);
      }
      continue;
    }
    const entry = todayLog[slot.id];
    if (entry?.dishes) {
      combined.push(...entry.dishes);
    }
  }
  return combined;
}

// ==========================================================================
// Workspace Rendering (deslop-ui compliant)
// ==========================================================================

function renderDateNav() {
  const today = getTodayKey();
  els.todayDateBadge.textContent = formatDateNavLabel(state.todayKey);
  els.btnNextDay.disabled = state.todayKey >= today;
  els.btnBackToday.hidden = state.todayKey === today;
  els.datePicker.max = today;
  els.datePicker.value = state.todayKey;
}

function renderDailyBar() {
  els.dailyTargetKcal.textContent = state.profile.targetCalories.toLocaleString();

  const todayLog = getTodayLog();
  let loggedKcal = 0;
  els.mealSlotsBar.innerHTML = '';

  for (const slot of MEAL_SLOTS) {
    const entry = todayLog[slot.id];
    const slotKcal = entry ? sumNutrients(entry.dishes).calories : 0;
    loggedKcal += slotKcal;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'slot-pill';
    if (state.activeMealType === slot.id) btn.classList.add('is-active');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(state.activeMealType === slot.id));
    btn.innerHTML = `
      <span class="slot-name">${slot.label}</span>
      <span class="slot-kcal tabular">${entry ? `${Math.round(slotKcal)} kcal` : '未記録'}</span>
    `;
    btn.addEventListener('click', () => selectMealSlot(slot.id));
    els.mealSlotsBar.appendChild(btn);
  }

  els.dailyLoggedKcal.textContent = Math.round(loggedKcal).toLocaleString();
}

function renderLoggedDatesStrip() {
  const today = getTodayKey();
  const entries = Object.entries(state.logsByDate)
    .map(([dateKey, dayLog]) => {
      const meals = MEAL_SLOTS.map((s) => dayLog?.[s.id]).filter(Boolean);
      const kcal = meals.reduce((acc, m) => acc + sumNutrients(m.dishes || []).calories, 0);
      return { dateKey, count: meals.length, kcal };
    })
    .filter((e) => e.count > 0)
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
    .slice(0, 14);

  const hasPastDates = entries.some((e) => e.dateKey !== today);
  if (!hasPastDates) {
    els.loggedDatesStrip.hidden = true;
    els.loggedDatesStrip.innerHTML = '';
    return;
  }

  els.loggedDatesStrip.hidden = false;
  els.loggedDatesStrip.innerHTML = '';
  for (const item of entries) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-date-chip';
    if (item.dateKey === state.todayKey) btn.classList.add('is-active');
    const label = item.dateKey === today ? '今日' : formatShortDateLabel(item.dateKey);
    btn.innerHTML = `<span>${label}</span><span class="history-date-kcal tabular">${Math.round(item.kcal).toLocaleString()} kcal</span>`;
    btn.addEventListener('click', () => changeViewDate(item.dateKey));
    els.loggedDatesStrip.appendChild(btn);
  }
}

function renderSaveFooter() {
  const existingEntry = getTodayLog()[state.activeMealType];
  const hasDishes = state.currentSession.dishes.length > 0;
  els.saveActionsStack.hidden = !(hasDishes || existingEntry);
  els.btnDeleteMeal.hidden = !existingEntry;
  els.btnRetrySave.hidden = state.saveState !== 'error';

  els.saveStatusText.classList.toggle('is-error', state.saveState === 'error');
  if (state.saveState === 'saving') {
    els.saveStatusText.textContent = '保存しています…';
  } else if (state.saveState === 'error') {
    els.saveStatusText.textContent = '保存に失敗しました';
  } else if (!hasDishes && existingEntry) {
    els.saveStatusText.textContent = '料理が空です（削除から記録を消せます）';
  } else if (state.saveState === 'saved' || state.currentSession.isSaved) {
    els.saveStatusText.textContent = navigator.onLine
      ? '自動保存済み'
      : 'オフライン保存済み（接続時に同期）';
  } else {
    els.saveStatusText.textContent = '';
  }
}

function renderPhotoAndActions() {
  const photos = state.currentSession.photos || [];
  if (state.currentSession.activePhotoIndex >= photos.length) {
    state.currentSession.activePhotoIndex = Math.max(0, photos.length - 1);
  }
  const activePhoto = photos[state.currentSession.activePhotoIndex] || null;
  els.mealPhotoImg.src = activePhoto?.imageUrl || PHOTO_PLACEHOLDER;
  els.photoExceptionBadge.hidden = !state.currentSession.isFallback;

  if (photos.length >= 2) {
    els.photoThumbsStrip.hidden = false;
    els.photoThumbsStrip.innerHTML = '';
    photos.forEach((photo, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'photo-thumb-item';
      if (idx === state.currentSession.activePhotoIndex) wrap.classList.add('is-active');

      const img = document.createElement('img');
      img.src = photo.thumbnailUrl || photo.imageUrl;
      img.alt = `写真 ${idx + 1}`;
      img.addEventListener('click', () => {
        state.currentSession.activePhotoIndex = idx;
        renderPhotoAndActions();
      });

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'photo-thumb-remove';
      removeBtn.setAttribute('aria-label', `写真 ${idx + 1} を削除`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        state.currentSession.photos.splice(idx, 1);
        state.currentSession.isSaved = false;
        if (state.currentSession.activePhotoIndex >= state.currentSession.photos.length) {
          state.currentSession.activePhotoIndex = Math.max(0, state.currentSession.photos.length - 1);
        }
        renderPhotoAndActions();
        if (state.currentSession.dishes.length > 0) {
          scheduleAutoSave(0);
        }
      });

      wrap.append(img, removeBtn);
      els.photoThumbsStrip.appendChild(wrap);
    });
  } else {
    els.photoThumbsStrip.hidden = true;
    els.photoThumbsStrip.innerHTML = '';
  }

  if (state.currentSession.mealTitle) {
    els.photoMealTitle.hidden = false;
    els.photoMealTitle.textContent = state.currentSession.mealTitle;
  } else {
    els.photoMealTitle.hidden = true;
    els.photoMealTitle.textContent = '';
  }

  els.btnTriggerCamera.textContent = photos.length > 0 ? '写真を追加' : '写真を撮る';
  renderSaveFooter();
}

function renderDishesList() {
  const dishes = state.currentSession.dishes;
  const mealTotals = sumNutrients(dishes);

  if (dishes.length > 0) {
    els.dishCountCaption.hidden = false;
    els.dishCountCaption.textContent = `${Math.round(mealTotals.calories)} kcal`;
  } else {
    els.dishCountCaption.hidden = true;
  }

  els.dishList.innerHTML = '';
  if (dishes.length === 0) {
    els.dishList.innerHTML =
      '<p class="dish-empty">写真を撮るか、バーコード・下の検索欄から料理を追加してください。</p>';
    return;
  }

  const portionChoices = [
    { label: '0.5', val: 0.5 },
    { label: '1', val: 1.0 },
    { label: '1.5', val: 1.5 }
  ];

  for (const dish of dishes) {
    const r = Number(dish.ratio) || 1;
    const kcal = Math.round((dish.baseNutrients.calories || 0) * r);
    const p = ((dish.baseNutrients.protein || 0) * r).toFixed(1);
    const f = ((dish.baseNutrients.fat || 0) * r).toFixed(1);
    const c = ((dish.baseNutrients.carbs || 0) * r).toFixed(1);

    const row = document.createElement('div');
    row.className = 'dish-item';

    const info = document.createElement('div');
    info.className = 'dish-info';
    info.innerHTML = `
      <div class="dish-name"></div>
      <div class="dish-meta tabular"></div>
    `;
    info.querySelector('.dish-name').textContent = dish.name;
    info.querySelector('.dish-meta').textContent = `${kcal} kcal   P ${p}g  F ${f}g  C ${c}g`;

    const controls = document.createElement('div');
    controls.className = 'dish-controls';

    const portionGroup = document.createElement('div');
    portionGroup.className = 'portion-group';
    portionGroup.setAttribute('aria-label', `${dish.name}の分量倍率`);

    for (const pc of portionChoices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'portion-btn';
      if (Math.abs(r - pc.val) < 0.05) btn.classList.add('is-active');
      btn.textContent = pc.label;
      btn.addEventListener('click', () => {
        dish.ratio = pc.val;
        state.currentSession.customAiAdvice = null;
        state.currentSession.isSaved = false;
        renderAll();
        scheduleAutoSave(350);
      });
      portionGroup.appendChild(btn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-remove-dish';
    delBtn.setAttribute('aria-label', `${dish.name}を削除`);
    delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      state.currentSession.dishes = state.currentSession.dishes.filter(
        (d) => d.instanceId !== dish.instanceId
      );
      state.currentSession.customAiAdvice = null;
      state.currentSession.isSaved = false;
      renderAll();
      if (state.currentSession.dishes.length > 0) {
        scheduleAutoSave(0);
      } else {
        cancelPendingAutoSave();
      }
    });

    controls.append(portionGroup, delBtn);
    row.append(info, controls);
    els.dishList.appendChild(row);
  }
}

function renderAnalysisAndCharts() {
  const isDaily = state.activeScope === 'daily';
  els.tabScopeMeal.classList.toggle('is-active', !isDaily);
  els.tabScopeDaily.classList.toggle('is-active', isDaily);

  const targetDishes = isDaily ? getEffectiveDailyDishes() : state.currentSession.dishes;
  const hasData = targetDishes.length > 0;

  els.analysisEmptyState.hidden = hasData;
  els.analysisContent.hidden = !hasData;
  if (!hasData) return;

  const totals = sumNutrients(targetDishes);
  const targets = computeTargets(state.profile, state.activeScope, state.activeMealType);
  const evaluation = evaluateNutrition(totals, targets, {
    scope: state.activeScope,
    goal: state.profile.goal,
    customAiAdvice: !isDaily ? state.currentSession.customAiAdvice : null
  });

  els.healthScoreNum.textContent = evaluation.score;
  els.adviceRankLabel.className = 'rank-label';
  if (evaluation.rank.tone === 'caution') els.adviceRankLabel.classList.add('tone-caution');
  if (evaluation.rank.tone === 'recover') els.adviceRankLabel.classList.add('tone-recover');
  els.adviceRankLabel.textContent =
    evaluation.rank.grade === '-' ? '' : `${evaluation.rank.grade}ランク`;

  els.advisorHeadline.textContent = evaluation.advice.headline;
  els.adviceGoodText.textContent = evaluation.advice.goodPoint;
  els.adviceImproveText.textContent = evaluation.advice.improvePoint;

  // Add-on suggestions
  if (evaluation.advice.addons.length > 0) {
    els.addonsBox.hidden = false;
    els.addonsList.innerHTML = '';
    for (const addon of evaluation.advice.addons) {
      const item = document.createElement('div');
      item.className = 'addon-item';

      const info = document.createElement('div');
      info.className = 'addon-info';
      info.innerHTML = `
        <div class="addon-name"></div>
        <div class="addon-detail"></div>
      `;
      info.querySelector('.addon-name').textContent = addon.name;
      info.querySelector('.addon-detail').textContent = `${addon.targetNutrient}を補給`;

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn-secondary btn-sm';
      addBtn.textContent = '追加する';
      addBtn.addEventListener('click', () => {
        const added = instantiateDishFromDb(addon.foodId, 1.0);
        if (added) {
          state.currentSession.dishes.push(added);
          state.currentSession.customAiAdvice = null;
          state.currentSession.isSaved = false;
          renderAll();
          scheduleAutoSave(0);
          showToast(`「${added.name}」を追加しました`);
        }
      });

      item.append(info, addBtn);
      els.addonsList.appendChild(item);
    }
  } else {
    els.addonsBox.hidden = true;
  }

  // PFC Balance (shown once, no duplicate KPI tiles)
  els.kpiProtein.textContent = `${totals.protein.toFixed(1)} g`;
  els.kpiProteinSub.textContent = `目安 ${targets.protein.target} g`;
  els.kpiFat.textContent = `${totals.fat.toFixed(1)} g`;
  els.kpiFatSub.textContent = `目安 ${targets.fat.target} g`;
  els.kpiCarbs.textContent = `${totals.carbs.toFixed(1)} g`;
  els.kpiCarbsSub.textContent = `目安 ${targets.carbs.target} g`;

  const pfc = evaluation.pfcPercent || { p: 0, f: 0, c: 0 };
  els.pfcRatioReadout.textContent = `P ${pfc.p}%  F ${pfc.f}%  C ${pfc.c}%`;
  els.pfcSegP.style.width = `${pfc.p}%`;
  els.pfcSegF.style.width = `${pfc.f}%`;
  els.pfcSegC.style.width = `${pfc.c}%`;

  // Full 14-nutrient Asuken-style breakdown
  const allItems = NUTRIENT_DEFS.map((def) => {
    const st = evaluation.statuses[def.key] || {
      status: 'optimal',
      value: totals[def.key] || 0,
      band: targets[def.key]
    };
    return { def, value: st.value, band: st.band, status: st.status };
  });

  els.nutrientRows.innerHTML = '';
  for (const item of allItems) {
    const geom = computeZoneGeometry(item.def, item.value, item.band);
    const valStr =
      item.def.decimals === 0 ? Math.round(item.value) : item.value.toFixed(item.def.decimals);
    const statusClass =
      item.status === 'low' ? 'is-low' : item.status === 'excess' ? 'is-excess' : '';
    const statusText =
      item.status === 'low' ? '不足' : item.status === 'excess' ? '過剰' : '適正';

    const row = document.createElement('div');
    row.className = 'nutrient-row';
    row.innerHTML = `
      <div class="nutrient-name-col">
        <span class="nutrient-name">${item.def.label}</span>
        <span class="nutrient-amount">${valStr} ${item.def.unit}</span>
      </div>
      <div class="nutrient-bar-track">
        <div class="nutrient-opt-band" style="left:${geom.optLeft}%;width:${geom.optWidth}%"></div>
        <div class="nutrient-bar-fill ${statusClass}" style="width:${geom.fillPct}%"></div>
      </div>
      <span class="nutrient-status ${statusClass}">${statusText}</span>
    `;
    els.nutrientRows.appendChild(row);
  }
}

function renderAll() {
  renderHeaderControls();
  renderDateNav();
  renderDailyBar();
  renderLoggedDatesStrip();
  renderPhotoAndActions();
  renderDishesList();
  renderAnalysisAndCharts();
}

// ==========================================================================
// Photo Preparation & Vision Analysis (Authenticated)
// ==========================================================================

function prepareImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('画像の解析に失敗しました'));
      img.onload = () => {
        const renderToCanvas = (maxDim, quality) => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          return { canvas, ctx, width: w, height: h, dataUrl: canvas.toDataURL('image/jpeg', quality) };
        };

        const full = renderToCanvas(1024, 0.84);
        const thumb = renderToCanvas(360, 0.68);

        const sampleData = full.ctx.getImageData(0, 0, full.width, full.height).data;
        let greenPx = 0;
        let warmPx = 0;
        let brightPx = 0;
        let totalSampled = 0;
        for (let i = 0; i < sampleData.length; i += 64) {
          const r = sampleData[i];
          const g = sampleData[i + 1];
          const b = sampleData[i + 2];
          totalSampled++;
          if (g > r + 14 && g > b + 12) greenPx++;
          if (r > g + 16 && r > b + 22) warmPx++;
          if ((r + g + b) / 3 > 175) brightPx++;
        }

        resolve({
          dataUrl: full.dataUrl,
          thumbnailUrl: thumb.dataUrl,
          base64: full.dataUrl.split(',')[1],
          mimeType: 'image/jpeg',
          colorHint: {
            greenRatio: greenPx / Math.max(1, totalSampled),
            warmRatio: warmPx / Math.max(1, totalSampled),
            brightRatio: brightPx / Math.max(1, totalSampled)
          }
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function handlePhotoFiles(fileList, barcodeCapture = null) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0 || !auth.currentUser || state.authPhase !== 'approved') return;

  const isBarcodeLabel = Boolean(barcodeCapture?.barcode);
  const remainingSlots = MAX_PHOTOS_PER_MEAL - state.currentSession.photos.length;
  if (!isBarcodeLabel && remainingSlots <= 0) {
    showToast(`写真は1食につき最大${MAX_PHOTOS_PER_MEAL}枚までです`);
    return;
  }
  const targetFiles = isBarcodeLabel ? files.slice(0, 1) : files.slice(0, remainingSlots);
  if (!isBarcodeLabel && files.length > remainingSlots) {
    showToast(`上限（${MAX_PHOTOS_PER_MEAL}枚）に合わせて${targetFiles.length}枚を解析します`);
  }

  const slotObj = MEAL_SLOTS.find((s) => s.id === state.activeMealType) || MEAL_SLOTS[1];
  let addedPhotos = 0;
  let addedDishCount = 0;
  let sawFallback = false;
  let sawRateLimit = false;
  let lastTitle = '';
  let cachedBarcodeDish = null;

  try {
    els.scanOverlay.hidden = false;
    const isOnline = navigator.onLine;
    const idToken = isOnline ? await auth.currentUser.getIdToken().catch(() => null) : null;

    for (let idx = 0; idx < targetFiles.length; idx++) {
      const file = targetFiles[idx];
      els.scanOverlayLabel.textContent = isBarcodeLabel
        ? '成分表示を読み取っています…'
        : targetFiles.length > 1
          ? `写真を解析しています… (${idx + 1}/${targetFiles.length})`
          : '写真を解析しています…';

      const prepared = await prepareImageFile(file);
      if (!isBarcodeLabel || state.currentSession.photos.length === 0) {
        els.mealPhotoImg.src = prepared.dataUrl;
      }

      const fallbackParams = {
        fileName: file.name || '',
        colorHint: prepared.colorHint,
        mealType: state.activeMealType
      };

      let result = null;
      if (isOnline && idToken) {
        try {
          const payload = {
            imageBase64: prepared.base64,
            mimeType: prepared.mimeType,
            fileName: file.name || '',
            colorHint: prepared.colorHint,
            mealType: slotObj.label,
            profile: state.profile
          };
          if (isBarcodeLabel) {
            payload.barcodeContext = {
              barcode: barcodeCapture.barcode,
              productNameHint: barcodeCapture.productNameHint || ''
            };
          }
          const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify(payload)
          });

          if (res.status === 401 || res.status === 403) {
            const errData = await res.json().catch(() => ({}));
            showToast(errData.error || '利用許可が必要です');
            break;
          }
          result = res.ok ? await res.json() : buildSmartDemoFallback(fallbackParams);
        } catch {
          result = buildSmartDemoFallback(fallbackParams);
        }
      } else {
        result = buildSmartDemoFallback(fallbackParams);
      }
      const isMulti = state.currentSession.photos.length > 0 || state.currentSession.dishes.length > 0;

      if (state.currentSession.photos.length < MAX_PHOTOS_PER_MEAL) {
        state.currentSession.photos.push({
          id: `photo_${Date.now()}_${idx}`,
          imageUrl: prepared.dataUrl,
          thumbnailUrl: prepared.thumbnailUrl
        });
        state.currentSession.activePhotoIndex = state.currentSession.photos.length - 1;
        addedPhotos++;
      }
      state.currentSession.isSaved = false;

      const newDishes = (result.dishes || []).map((d, dIdx) => ({
        ...d,
        ...(isBarcodeLabel && dIdx === 0 ? { barcode: barcodeCapture.barcode } : {}),
        instanceId: `${d.instanceId || 'dish'}_${Date.now()}_${idx}_${dIdx}`
      }));
      state.currentSession.dishes.push(...newDishes);
      addedDishCount += newDishes.length;

      if (isBarcodeLabel && result.mode === 'ai' && newDishes.length > 0) {
        const savedOk = await saveUserBarcode(barcodeCapture.barcode, newDishes[0]);
        if (savedOk) cachedBarcodeDish = newDishes[0];
      }

      const newTitle = (result.mealTitle || '').trim();
      if (newTitle) {
        lastTitle = newTitle;
        if (!state.currentSession.mealTitle) {
          state.currentSession.mealTitle = newTitle.slice(0, 120);
        } else if (!state.currentSession.mealTitle.includes(newTitle)) {
          state.currentSession.mealTitle = `${state.currentSession.mealTitle}、${newTitle}`.slice(
            0,
            120
          );
        }
      }

      if (result.mode !== 'ai') {
        sawFallback = true;
        if (result.visionErrorStatus === 429) sawRateLimit = true;
      }
      state.currentSession.isFallback = state.currentSession.isFallback || result.mode !== 'ai';
      state.currentSession.customAiAdvice =
        !isMulti && targetFiles.length === 1 ? result.customAiAdvice || null : null;
    }

    if (addedPhotos > 0 || addedDishCount > 0) {
      if (state.activeScope === 'daily') {
        state.activeScope = 'meal';
        syncUrlState();
      }
      renderAll();
      scheduleAutoSave(0);

      if (!navigator.onLine) {
        showToast('オフラインのため簡易推定で追加し、ローカルに保存しました');
      } else if (sawRateLimit) {
        showToast('AI解析が混み合っているため簡易推定で追加しました。メニューを調整できます');
      } else if (sawFallback) {
        showToast('簡易推定でメニューを追加しました。必要に応じて調整してください');
      } else if (cachedBarcodeDish) {
        const kcal = Math.round(cachedBarcodeDish.baseNutrients?.calories || 0);
        showToast(`「${cachedBarcodeDish.name}」を追加し、バーコードを記憶しました（${kcal} kcal）`);
      } else if (addedPhotos > 1) {
        showToast(`写真${addedPhotos}枚から${addedDishCount}品を追加し、自動保存しました`);
      } else {
        showToast(`「${lastTitle || '食事'}」を追加し、自動保存しました`);
      }
    } else {
      renderAll();
    }
  } catch (err) {
    console.error(err);
    renderAll();
    showToast('写真の解析に失敗しました。別の写真でお試しください');
  } finally {
    els.scanOverlay.hidden = true;
    els.scanOverlayLabel.textContent = '写真を解析しています…';
  }
}

// ==========================================================================
// Auto-Save / Delete Meal Log & Profile Goal Settings
// ==========================================================================

let isSavingMeal = false;
let autoSaveTimer = null;
let pendingSaveContext = null;
let queuedSaveContext = null;

function clampNumber(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function captureCurrentSaveContext() {
  return {
    dateKey: state.todayKey,
    mealType: state.activeMealType,
    profile: structuredClone(state.profile),
    session: {
      mealTitle: state.currentSession.mealTitle,
      photos: (state.currentSession.photos || []).map((p) => ({
        imageUrl: p.imageUrl,
        thumbnailUrl: p.thumbnailUrl
      })),
      dishes: structuredClone(state.currentSession.dishes || [])
    }
  };
}

function cancelPendingAutoSave() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
  pendingSaveContext = null;
}

function flushPendingAutoSave() {
  if (!autoSaveTimer || !pendingSaveContext) return;
  const ctx = pendingSaveContext;
  cancelPendingAutoSave();
  saveMealContext(ctx);
}

function scheduleAutoSave(delayMs = 0) {
  if (!auth.currentUser || state.authPhase !== 'approved') return;
  if (state.currentSession.dishes.length === 0) return;

  cancelPendingAutoSave();
  const ctx = captureCurrentSaveContext();
  pendingSaveContext = ctx;
  state.saveState = 'saving';
  renderSaveFooter();

  if (delayMs <= 0) {
    pendingSaveContext = null;
    saveMealContext(ctx);
    return;
  }

  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    const toSave = pendingSaveContext;
    pendingSaveContext = null;
    if (toSave) saveMealContext(toSave);
  }, delayMs);
}

async function saveMealContext(ctx) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return;
  if (!ctx?.session?.dishes || ctx.session.dishes.length === 0) return;

  if (isSavingMeal) {
    queuedSaveContext = ctx;
    return;
  }

  const dishesJson = JSON.stringify(ctx.session.dishes);
  if (dishesJson.length > 50000) {
    state.saveState = 'error';
    renderSaveFooter();
    showToast('料理数が多すぎます。少し減らしてください');
    return;
  }

  const slotObj = MEAL_SLOTS.find((s) => s.id === ctx.mealType) || MEAL_SLOTS[1];
  const docId = `${user.uid}_${ctx.dateKey}_${ctx.mealType}`;
  const logPath = `mealLogs/${docId}`;
  const alreadyExists =
    Boolean(state.logsByDate[ctx.dateKey]?.[ctx.mealType]) || knownSavedDocIds.has(docId);

  const totals = sumNutrients(ctx.session.dishes);
  const mealTargets = computeTargets(ctx.profile, 'meal', ctx.mealType);
  const mealEval = evaluateNutrition(totals, mealTargets, {
    scope: 'meal',
    goal: ctx.profile.goal
  });

  const safeTitle = ((ctx.session.mealTitle || '').trim() || `${slotObj.label}の記録`).slice(0, 120);

  const thumbUrls = [];
  let thumbBytes = 2;
  for (const p of ctx.session.photos || []) {
    const candidate = p.thumbnailUrl || p.imageUrl || '';
    if (!isSafeImageSrc(candidate) || candidate === PHOTO_PLACEHOLDER) continue;
    if (thumbBytes + candidate.length + 4 > 340000) break;
    thumbUrls.push(candidate);
    thumbBytes += candidate.length + 4;
  }
  const safeThumb = thumbUrls[0] || PHOTO_PLACEHOLDER;
  const photosJson = JSON.stringify(thumbUrls);

  const mutableFields = {
    mealTitle: safeTitle,
    imageUrl: safeThumb,
    photosJson,
    dishesJson,
    totalCalories: clampNumber(Math.round(totals.calories), 0, 10000),
    totalProtein: clampNumber(Number(totals.protein.toFixed(1)), 0, 1000),
    totalFat: clampNumber(Number(totals.fat.toFixed(1)), 0, 1000),
    totalCarbs: clampNumber(Number(totals.carbs.toFixed(1)), 0, 2000),
    healthScore: clampNumber(Math.round(mealEval.score), 0, 100),
    updatedAt: serverTimestamp()
  };

  isSavingMeal = true;
  if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
    state.saveState = 'saving';
    renderSaveFooter();
  }

  const logRef = doc(db, 'mealLogs', docId);
  const writePromise = alreadyExists
    ? updateDoc(logRef, mutableFields)
    : setDoc(logRef, {
        ownerId: user.uid,
        dateKey: ctx.dateKey,
        mealType: ctx.mealType,
        ...mutableFields,
        createdAt: serverTimestamp()
      });

  if (!alreadyExists) {
    knownSavedDocIds.add(docId);
  }

  // With Firestore persistentLocalCache, awaiting writes while offline hangs until reconnect.
  if (!navigator.onLine) {
    writePromise.catch((err) => {
      if (!alreadyExists) knownSavedDocIds.delete(docId);
      handleFirestoreError(err, alreadyExists ? OperationType.UPDATE : OperationType.CREATE, logPath);
    });
    if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
      state.currentSession.isSaved = true;
      state.saveState = 'saved';
      renderSaveFooter();
    }
    isSavingMeal = false;
    if (queuedSaveContext) {
      const next = queuedSaveContext;
      queuedSaveContext = null;
      saveMealContext(next);
    }
    return;
  }

  try {
    await writePromise;
    if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
      state.currentSession.isSaved = true;
      state.saveState = 'saved';
      renderSaveFooter();
    }
  } catch (err) {
    if (!alreadyExists) knownSavedDocIds.delete(docId);
    if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
      state.saveState = 'error';
      renderSaveFooter();
    }
    showToast('自動保存に失敗しました。「再試行」を押してください');
    handleFirestoreError(err, alreadyExists ? OperationType.UPDATE : OperationType.CREATE, logPath);
  } finally {
    isSavingMeal = false;
    if (queuedSaveContext) {
      const next = queuedSaveContext;
      queuedSaveContext = null;
      saveMealContext(next);
    }
  }
}

els.btnRetrySave.addEventListener('click', () => {
  scheduleAutoSave(0);
});

els.btnDeleteMeal.addEventListener('click', async () => {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return;
  cancelPendingAutoSave();
  const slotObj = MEAL_SLOTS.find((s) => s.id === state.activeMealType) || MEAL_SLOTS[1];
  const docId = `${user.uid}_${state.todayKey}_${state.activeMealType}`;
  const deletePromise = deleteDoc(doc(db, 'mealLogs', docId));
  if (!navigator.onLine) {
    deletePromise.catch((err) => handleFirestoreError(err, OperationType.DELETE, `mealLogs/${docId}`));
    knownSavedDocIds.delete(docId);
    state.currentSession = createEmptySession();
    state.saveState = 'idle';
    renderAll();
    showToast(`${slotObj.label}の記録を削除しました（接続時に同期）`);
    return;
  }
  try {
    await deletePromise;
    knownSavedDocIds.delete(docId);
    state.currentSession = createEmptySession();
    state.saveState = 'idle';
    renderAll();
    showToast(`${slotObj.label}の記録を削除しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `mealLogs/${docId}`);
    showToast('削除に失敗しました');
  }
});

function openGoalModal() {
  const radio = els.goalForm.querySelector(`input[name="goal"][value="${state.profile.goal}"]`);
  if (radio) radio.checked = true;
  els.selectGender.value = state.profile.gender;
  els.inputTargetKcal.value = state.profile.targetCalories;
  els.goalModal.hidden = false;
}

els.btnOpenGoal.addEventListener('click', openGoalModal);
els.btnCloseGoal.addEventListener('click', () => {
  els.goalModal.hidden = true;
});

function syncRecommendedGoalCalories() {
  const checked = els.goalForm.querySelector('input[name="goal"]:checked');
  const preset = GOAL_PRESETS[checked?.value || state.profile.goal];
  if (preset) {
    const genderOffset = els.selectGender.value === 'male' ? 350 : 0;
    els.inputTargetKcal.value = preset.defaultCalories + genderOffset;
  }
}

els.goalForm.querySelectorAll('input[name="goal"]').forEach((radio) => {
  radio.addEventListener('change', syncRecommendedGoalCalories);
});
els.selectGender.addEventListener('change', syncRecommendedGoalCalories);

els.goalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const formData = new FormData(els.goalForm);
  const goal = String(formData.get('goal') || 'lose');
  const gender = formData.get('gender') === 'male' ? 'male' : 'female';
  const targetCalories = Math.max(1100, Math.min(3600, Number(formData.get('targetCalories')) || 1650));

  state.profile = { goal, gender, targetCalories };
  els.goalModal.hidden = true;
  renderAll();

  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return;

  const profilePromise = setDoc(doc(db, 'userProfiles', user.uid), {
    ownerId: user.uid,
    goal,
    gender,
    targetCalories,
    updatedAt: serverTimestamp()
  });
  if (!navigator.onLine) {
    profilePromise.catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, `userProfiles/${user.uid}`)
    );
    showToast('目標設定を保存しました（接続時に同期）');
    return;
  }
  try {
    await profilePromise;
    showToast('目標設定を保存しました');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `userProfiles/${user.uid}`);
    showToast('設定の保存に失敗しました');
  }
});

// ==========================================================================
// Gate & Admin Event Listeners
// ==========================================================================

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

els.btnOpenMembers.addEventListener('click', () => {
  renderMembersModal();
  els.membersModal.hidden = false;
});

els.btnCloseMembers.addEventListener('click', () => {
  els.membersModal.hidden = true;
});

els.addMemberForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const raw = els.inputMemberEmail.value;
  const ok = await upsertAllowedUser(raw, '');
  if (ok) {
    els.inputMemberEmail.value = '';
    showToast(`${raw.trim().toLowerCase()} を許可しました`);
  }
});

// ==========================================================================
// Camera, Upload, Search, Scope & Date Controls
// ==========================================================================

let cameraModalBarcodeContext = null;
let activeLabelCaptureContext = null;

async function openCameraModal(barcodeCapture = null) {
  const capture = barcodeCapture?.barcode ? barcodeCapture : null;
  const isTouchMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (isTouchMobile) {
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputCamera.click();
    }
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputGallery.click();
    }
    return;
  }
  try {
    state.cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false
    });
    cameraModalBarcodeContext = capture;
    els.cameraVideo.srcObject = state.cameraStream;
    els.cameraModal.hidden = false;
  } catch {
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputGallery.click();
    }
  }
}

function closeCameraModal() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((t) => t.stop());
    state.cameraStream = null;
  }
  cameraModalBarcodeContext = null;
  els.cameraVideo.srcObject = null;
  els.cameraModal.hidden = true;
}

els.btnTriggerCamera.addEventListener('click', () => openCameraModal(null));
els.btnTriggerUpload.addEventListener('click', () => {
  activeLabelCaptureContext = null;
  els.fileInputGallery.click();
});
els.btnCloseCamera.addEventListener('click', closeCameraModal);
els.btnFallbackFile.addEventListener('click', () => {
  const capture = cameraModalBarcodeContext;
  closeCameraModal();
  if (capture) {
    activeLabelCaptureContext = capture;
    els.fileInputBarcodeLabel.click();
  } else {
    activeLabelCaptureContext = null;
    els.fileInputGallery.click();
  }
});

els.btnSnapPhoto.addEventListener('click', () => {
  const video = els.cameraVideo;
  if (!video.videoWidth) return;
  const capture = cameraModalBarcodeContext;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  closeCameraModal();
  canvas.toBlob(
    (blob) => {
      if (blob) {
        const file = new File([blob], `camera-meal-${Date.now()}.jpg`, { type: 'image/jpeg' });
        handlePhotoFiles([file], capture);
      }
    },
    'image/jpeg',
    0.9
  );
});

els.fileInputGallery.addEventListener('change', (e) => {
  const files = e.target.files;
  if (files && files.length > 0) handlePhotoFiles(files, null);
  e.target.value = '';
});

els.fileInputCamera.addEventListener('change', (e) => {
  const files = e.target.files;
  if (files && files.length > 0) handlePhotoFiles(files, null);
  e.target.value = '';
});

els.fileInputBarcodeLabel.addEventListener('change', (e) => {
  const files = e.target.files;
  const capture = activeLabelCaptureContext;
  activeLabelCaptureContext = null;
  if (files && files.length > 0) handlePhotoFiles(files, capture);
  e.target.value = '';
});

// ==========================================================================
// Barcode Scanner & User Barcode Cache
// ==========================================================================

let barcodeStream = null;
let barcodeZxingControls = null;
let barcodeDetectTimer = null;
let isLookingUpBarcode = false;
let pendingBarcodeIssue = null;

function instantiateDishFromSavedBarcode(item) {
  return {
    instanceId: `barcode_${item.barcode}_${Date.now()}`,
    foodId: null,
    barcode: item.barcode,
    name: item.name,
    category: item.category || '市販食品',
    unitLabel: item.unitLabel || '1個',
    ratio: 1.0,
    confidence: 1.0,
    baseNutrients: structuredClone(item.baseNutrients)
  };
}

const deletingBarcodeIds = new Set();

async function saveUserBarcode(barcode, dish) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return false;
  const code = String(barcode || '').replace(/[^\d]/g, '');
  if (!/^\d{8,14}$/.test(code) || !dish) return false;

  const cleanNutrients = sanitizeNutrientMap(dish.baseNutrients);
  const docId = `${user.uid}_${code}`;
  const ref = doc(db, 'userBarcodes', docId);
  const alreadyExists = Boolean(state.userBarcodesByCode[code]) || knownBarcodeDocIds.has(docId);

  const mutableFields = {
    name: String(dish.name || `商品 (${code})`).trim().slice(0, 80) || `商品 (${code})`,
    category: String(dish.category || '市販食品').trim().slice(0, 40) || '市販食品',
    unitLabel: String(dish.unitLabel || '1個').trim().slice(0, 40) || '1個',
    nutrients: cleanNutrients,
    calories: cleanNutrients.calories,
    source: 'label_photo',
    updatedAt: serverTimestamp()
  };
  const createPayload = {
    ownerId: user.uid,
    barcode: code,
    ...mutableFields,
    createdAt: serverTimestamp()
  };

  if (!alreadyExists) knownBarcodeDocIds.add(docId);

  const writePromise = alreadyExists ? updateDoc(ref, mutableFields) : setDoc(ref, createPayload);

  if (!navigator.onLine) {
    writePromise.catch((err) => {
      if (!alreadyExists) knownBarcodeDocIds.delete(docId);
      handleFirestoreError(
        err,
        alreadyExists ? OperationType.UPDATE : OperationType.CREATE,
        `userBarcodes/${docId}`
      );
    });
    return true;
  }

  try {
    await writePromise;
    knownBarcodeDocIds.add(docId);
    return true;
  } catch (err) {
    // Recover from cross-device or initial-snapshot race between create and update
    if (!alreadyExists && err?.code === 'permission-denied') {
      try {
        await updateDoc(ref, mutableFields);
        knownBarcodeDocIds.add(docId);
        return true;
      } catch (retryErr) {
        err = retryErr;
      }
    } else if (alreadyExists && err?.code === 'not-found') {
      try {
        await setDoc(ref, createPayload);
        knownBarcodeDocIds.add(docId);
        return true;
      } catch (retryErr) {
        err = retryErr;
      }
    }
    if (!alreadyExists) knownBarcodeDocIds.delete(docId);
    handleFirestoreError(
      err,
      alreadyExists ? OperationType.UPDATE : OperationType.CREATE,
      `userBarcodes/${docId}`
    );
    return false;
  }
}

async function deleteUserBarcode(item, btnEl = null) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved' || !item?.barcode) return;
  const docId =
    typeof item.docId === 'string' && item.docId.startsWith(`${user.uid}_`)
      ? item.docId
      : `${user.uid}_${item.barcode}`;
  if (deletingBarcodeIds.has(docId)) return;
  deletingBarcodeIds.add(docId);
  if (btnEl) btnEl.disabled = true;

  const delPromise = deleteDoc(doc(db, 'userBarcodes', docId));
  if (!navigator.onLine) {
    delPromise
      .catch((err) => handleFirestoreError(err, OperationType.DELETE, `userBarcodes/${docId}`))
      .finally(() => deletingBarcodeIds.delete(docId));
    knownBarcodeDocIds.delete(docId);
    showToast(`「${item.name}」の記憶を削除しました（接続時に同期）`);
    return;
  }
  try {
    await delPromise;
    knownBarcodeDocIds.delete(docId);
    showToast(`「${item.name}」の記憶を削除しました`);
  } catch (err) {
    if (btnEl) btnEl.disabled = false;
    handleFirestoreError(err, OperationType.DELETE, `userBarcodes/${docId}`);
    showToast('削除に失敗しました');
  } finally {
    deletingBarcodeIds.delete(docId);
  }
}

function addBarcodeDishToSession(dish, toastMessage) {
  state.currentSession.dishes.push(dish);
  state.currentSession.isSaved = false;
  state.currentSession.customAiAdvice = null;
  if (!state.currentSession.mealTitle) {
    state.currentSession.mealTitle = dish.name.slice(0, 120);
  } else if (!state.currentSession.mealTitle.includes(dish.name)) {
    state.currentSession.mealTitle = `${state.currentSession.mealTitle}、${dish.name}`.slice(
      0,
      120
    );
  }
  if (state.activeScope === 'daily') {
    state.activeScope = 'meal';
    syncUrlState();
  }
  closeBarcodeModal();
  renderAll();
  scheduleAutoSave(0);
  showToast(toastMessage);
}

function renderSavedBarcodesList() {
  const items = state.userBarcodesList || [];
  if (items.length === 0) {
    els.barcodeSavedSection.hidden = true;
    els.barcodeSavedList.innerHTML = '';
    return;
  }

  els.barcodeSavedSection.hidden = false;
  els.barcodeSavedList.innerHTML = '';
  for (const item of items.slice(0, 30)) {
    const row = document.createElement('div');
    row.className = 'barcode-saved-row';

    const info = document.createElement('div');
    info.className = 'barcode-saved-info';
    const nameEl = document.createElement('div');
    nameEl.className = 'barcode-saved-name';
    nameEl.textContent = item.name;
    const metaEl = document.createElement('div');
    metaEl.className = 'barcode-saved-meta tabular';
    metaEl.textContent = `${item.calories} kcal ・ ${item.unitLabel}`;
    info.append(nameEl, metaEl);

    const actions = document.createElement('div');
    actions.className = 'barcode-saved-actions';

    const btnAdd = document.createElement('button');
    btnAdd.type = 'button';
    btnAdd.className = 'btn btn-secondary btn-sm';
    btnAdd.textContent = '追加';
    btnAdd.addEventListener('click', () => {
      const dish = instantiateDishFromSavedBarcode(item);
      addBarcodeDishToSession(
        dish,
        `「${dish.name}」を追加しました（記憶済み・${item.calories} kcal）`
      );
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn-text btn-danger-text';
    btnDel.setAttribute('aria-label', `${item.name}の記憶を削除`);
    btnDel.textContent = '削除';
    btnDel.addEventListener('click', () => deleteUserBarcode(item, btnDel));

    actions.append(btnAdd, btnDel);
    row.append(info, actions);
    els.barcodeSavedList.appendChild(row);
  }
}

function stopBarcodeCamera() {
  if (barcodeDetectTimer) {
    clearInterval(barcodeDetectTimer);
    barcodeDetectTimer = null;
  }
  if (barcodeZxingControls) {
    try {
      barcodeZxingControls.stop();
    } catch {
      /* ignore */
    }
    barcodeZxingControls = null;
  }
  if (barcodeStream) {
    barcodeStream.getTracks().forEach((t) => t.stop());
    barcodeStream = null;
  }
  els.barcodeVideo.srcObject = null;
}

function closeBarcodeModal() {
  stopBarcodeCamera();
  isLookingUpBarcode = false;
  pendingBarcodeIssue = null;
  els.barcodeModal.hidden = true;
}

function showBarcodeIssue({ barcode, message, previewText = '', productNameHint = '', rawDish = null }) {
  pendingBarcodeIssue = { barcode, productNameHint, rawDish };
  els.barcodeNotfoundMsg.textContent = message;
  if (previewText) {
    els.barcodeIssuePreview.textContent = previewText;
    els.barcodeIssuePreview.hidden = false;
  } else {
    els.barcodeIssuePreview.textContent = '';
    els.barcodeIssuePreview.hidden = true;
  }
  els.btnBarcodeUseRaw.hidden = !rawDish;
  els.barcodeNotfoundBox.hidden = false;
}

async function lookupBarcode(rawCode) {
  const code = String(rawCode || '').replace(/[^\d]/g, '');
  if (!/^\d{8,14}$/.test(code)) {
    showToast('バーコード番号（8〜14桁の数字）を入力してください');
    return;
  }
  if (!auth.currentUser || state.authPhase !== 'approved' || isLookingUpBarcode) return;

  // 1. Check user's Firestore barcode cache first (instant & works offline)
  const cached = state.userBarcodesByCode[code];
  if (cached) {
    const dish = instantiateDishFromSavedBarcode(cached);
    addBarcodeDishToSession(
      dish,
      `「${dish.name}」を追加しました（記憶済み・${cached.calories} kcal）`
    );
    return;
  }

  if (!navigator.onLine) {
    els.barcodeStatus.textContent =
      'オフラインのため未記憶のバーコードは検索できません。記憶済みの商品か料理名検索から追加してください';
    return;
  }

  isLookingUpBarcode = true;
  stopBarcodeCamera();
  pendingBarcodeIssue = null;
  els.barcodeManualInput.value = code;
  els.barcodeNotfoundBox.hidden = true;
  els.barcodeStatus.textContent = `商品情報を検索しています… (${code})`;
  els.btnBarcodeSearch.disabled = true;

  try {
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch('/api/barcode', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ barcode: code })
    });

    if (res.status === 401 || res.status === 403) {
      const errData = await res.json().catch(() => ({}));
      showToast(errData.error || '利用許可が必要です');
      closeBarcodeModal();
      return;
    }

    const data = await res.json().catch(() => ({ found: false }));
    if (res.ok && data.found && data.dish) {
      const kcal = Math.round(data.dish.baseNutrients?.calories || 0);

      if (data.missingNutrition) {
        els.barcodeStatus.textContent = '栄養成分が未登録のため、成分表示ラベルを撮影してください';
        showBarcodeIssue({
          barcode: code,
          productNameHint: data.dish.name,
          message: `「${data.dish.name}」はOpen Food Factsに栄養成分が未登録です。成分表示を撮ると次からはバーコードだけで追加できます。`
        });
        return;
      }

      if (data.dataQualityWarning) {
        const n = data.dish.baseNutrients || {};
        els.barcodeStatus.textContent = '登録データに異常の可能性があります';
        showBarcodeIssue({
          barcode: code,
          productNameHint: data.dish.name,
          rawDish: data.dish,
          message: `「${data.dish.name}」のOpen Food Factsデータに異常の可能性があります（${data.dataQualityWarning}）。成分表示ラベルを撮って記憶することをおすすめします。`,
          previewText: `登録値: ${kcal} kcal / P ${Number(n.protein || 0).toFixed(1)}g  F ${Number(n.fat || 0).toFixed(1)}g  C ${Number(n.carbs || 0).toFixed(1)}g`
        });
        return;
      }

      addBarcodeDishToSession(
        data.dish,
        `「${data.dish.name}」を追加し、自動保存しました（${kcal} kcal）`
      );
      return;
    }

    els.barcodeStatus.textContent = '別のバーコードを入力するか、成分表示を撮影してください';
    showBarcodeIssue({
      barcode: code,
      message: `バーコード（${code}）の商品データが見つかりませんでした。パッケージの栄養成分表示を撮ると次からはバーコードだけで追加できます。`
    });
  } catch (err) {
    console.error('Barcode lookup error:', err);
    els.barcodeStatus.textContent = '検索に失敗しました。通信状況を確認して再度お試しください';
  } finally {
    isLookingUpBarcode = false;
    els.btnBarcodeSearch.disabled = false;
  }
}

async function openBarcodeModal() {
  if (!auth.currentUser || state.authPhase !== 'approved') return;

  pendingBarcodeIssue = null;
  els.barcodeModal.hidden = false;
  els.barcodeNotfoundBox.hidden = true;
  els.barcodeIssuePreview.hidden = true;
  els.btnBarcodeUseRaw.hidden = true;
  els.barcodeManualInput.value = '';
  els.barcodeStatus.textContent = 'カメラを起動しています…';
  els.barcodeVideoWrap.hidden = false;
  isLookingUpBarcode = false;
  renderSavedBarcodesList();

  if (!navigator.mediaDevices?.getUserMedia) {
    els.barcodeVideoWrap.hidden = true;
    els.barcodeStatus.textContent = 'カメラが使えないため、下の欄から番号を入力してください';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });
    if (els.barcodeModal.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    barcodeStream = stream;
    els.barcodeVideo.srcObject = stream;
    await els.barcodeVideo.play().catch(() => {});
    els.barcodeStatus.textContent = 'バーコードを枠内に映してください';

    // Prefer native BarcodeDetector when available (Chrome/Android), fall back to ZXing (iOS Safari)
    if (typeof window.BarcodeDetector === 'function') {
      try {
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e']
        });
        barcodeDetectTimer = setInterval(async () => {
          if (isLookingUpBarcode || els.barcodeModal.hidden || els.barcodeVideo.readyState < 2) {
            return;
          }
          try {
            const barcodes = await detector.detect(els.barcodeVideo);
            const hit = barcodes.find((b) => /^\d{8,14}$/.test(b.rawValue || ''));
            if (hit) {
              lookupBarcode(hit.rawValue);
            }
          } catch {
            /* ignore single-frame detection errors */
          }
        }, 180);
        return;
      } catch {
        /* fall through to ZXing */
      }
    }

    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E
    ]);
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 180 });
    barcodeZxingControls = await reader.decodeFromStream(stream, els.barcodeVideo, (result) => {
      if (!result || isLookingUpBarcode || els.barcodeModal.hidden) return;
      const text = result.getText ? result.getText() : String(result);
      if (/^\d{8,14}$/.test(text)) {
        lookupBarcode(text);
      }
    });
  } catch (err) {
    console.error('Barcode camera error:', err);
    stopBarcodeCamera();
    els.barcodeVideoWrap.hidden = true;
    els.barcodeStatus.textContent =
      'カメラを起動できませんでした。番号を手入力するか、成分表示を撮影してください';
  }
}

els.btnTriggerBarcode.addEventListener('click', openBarcodeModal);
els.btnCloseBarcode.addEventListener('click', closeBarcodeModal);
els.barcodeManualForm.addEventListener('submit', (e) => {
  e.preventDefault();
  lookupBarcode(els.barcodeManualInput.value);
});
els.btnBarcodePhotoLabel.addEventListener('click', () => {
  const capture = pendingBarcodeIssue
    ? {
        barcode: pendingBarcodeIssue.barcode,
        productNameHint: pendingBarcodeIssue.productNameHint || ''
      }
    : null;
  closeBarcodeModal();
  openCameraModal(capture);
});
els.btnBarcodeUseRaw.addEventListener('click', () => {
  const rawDish = pendingBarcodeIssue?.rawDish;
  if (!rawDish) return;
  const kcal = Math.round(rawDish.baseNutrients?.calories || 0);
  addBarcodeDishToSession(
    rawDish,
    `「${rawDish.name}」を追加し、自動保存しました（${kcal} kcal）`
  );
});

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
      '<div class="search-result-item" style="cursor:default;color:var(--text-secondary)">一致する料理がありません</div>';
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
  showToast('オフラインです（閲覧・手動追加・自動保存はそのまま使えます）');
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
