import { NUTRIENT_DEFS, MEAL_SLOTS } from '../shared/nutritionData.js';

export const PHOTO_PLACEHOLDER = '/assets/photo-placeholder.svg';
export const MAX_PHOTOS_PER_MEAL = 5;

export const NUTRIENT_MAX_BOUNDS = {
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

export function isSafeImageSrc(url) {
  if (typeof url !== 'string' || url.length === 0 || url.length > 350000) return false;
  return (
    url === PHOTO_PLACEHOLDER ||
    (url.length <= 128 && /^\/assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(url)) ||
    /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)
  );
}

export function clampNumber(val, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeNutrientMap(raw) {
  const out = {};
  for (const def of NUTRIENT_DEFS) {
    const maxVal = NUTRIENT_MAX_BOUNDS[def.key] ?? 10000;
    const n = Number(raw?.[def.key]);
    const bounded = Number.isFinite(n) && n > 0 ? Math.min(maxVal, n) : 0;
    out[def.key] = def.key === 'calories' ? Math.round(bounded) : Number(bounded.toFixed(2));
  }
  return out;
}

export function toDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayKey() {
  return toDateKey(new Date());
}

export function dateFromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function formatShortDateLabel(key = getTodayKey()) {
  const date = dateFromKey(key);
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  return `${date.getMonth() + 1}/${date.getDate()}(${weekdays[date.getDay()]})`;
}

export function formatDateNavLabel(key = getTodayKey()) {
  const base = formatShortDateLabel(key);
  return key === getTodayKey() ? `今日 ${base}` : base;
}

export function createEmptySession() {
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

export function loadSavedIntoSession(saved) {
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

const initialUrl = readInitialUrlState();

export const state = {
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

export const knownSavedDocIds = new Set();
export const knownBarcodeDocIds = new Set();

export const els = {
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
  saveFooterRow: document.getElementById('save-footer-row'),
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

export function syncUrlState() {
  const params = new URLSearchParams();
  const today = getTodayKey();
  if (state.todayKey !== today) params.set('date', state.todayKey);
  if (state.activeMealType !== 'lunch') params.set('meal', state.activeMealType);
  if (state.activeScope !== 'meal') params.set('scope', state.activeScope);
  const qs = params.toString();
  const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
  window.history.replaceState(null, '', nextUrl);
}

export function getTodayLog() {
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

export function appendMealTitle(titleText) {
  const trimmed = String(titleText || '').trim();
  if (!trimmed) return;
  if (!state.currentSession.mealTitle) {
    state.currentSession.mealTitle = trimmed.slice(0, 120);
  } else if (!state.currentSession.mealTitle.includes(trimmed)) {
    state.currentSession.mealTitle = `${state.currentSession.mealTitle}、${trimmed}`.slice(0, 120);
  }
}

let toastTimer = null;
export function showToast(message) {
  els.toastBanner.textContent = message;
  els.toastBanner.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toastBanner.hidden = true;
  }, 3200);
}
