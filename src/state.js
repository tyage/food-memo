import { NUTRIENT_DEFS, MEAL_SLOTS } from '../shared/nutritionData.js';

export const PHOTO_PLACEHOLDER = '/assets/photo-placeholder.svg';
export const MAX_PHOTOS_PER_MEAL = 5;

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
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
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
  let urls = Array.isArray(saved.photos)
    ? saved.photos.filter((u) => isSafeImageSrc(u) && u !== PHOTO_PLACEHOLDER)
    : [];
  if (urls.length === 0 && isSafeImageSrc(saved.imageUrl) && saved.imageUrl !== PHOTO_PLACEHOLDER) {
    urls = [saved.imageUrl];
  }
  return {
    photos: urls.slice(0, MAX_PHOTOS_PER_MEAL).map((url, idx) => ({
      id: `saved_photo_${idx}_${Date.now()}`,
      imageUrl: url,
      thumbnailUrl: url
    })),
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
  return {
    dateKey,
    activeMealType: validMeals.has(rawMeal) ? rawMeal : 'lunch',
    activeScope: params.get('scope') === 'daily' ? 'daily' : 'meal'
  };
}

const initialUrl = readInitialUrlState();

export const state = {
  visionEnabled: false,
  authPhase: 'loading',
  currentUser: null,
  isAdmin: false,
  todayKey: initialUrl.dateKey,
  profile: { goal: 'lose', gender: 'female', targetCalories: 1650 },
  logsByDate: {},
  userBarcodesByCode: {},
  userBarcodesList: [],
  activeMealType: initialUrl.activeMealType,
  activeScope: initialUrl.activeScope,
  saveState: 'idle',
  currentSession: createEmptySession(),
  adminRequests: [],
  adminAllowedUsers: [],
  cameraStream: null
};

export const knownSavedDocIds = new Set();
export const knownBarcodeDocIds = new Set();

const $ = (id) => document.getElementById(id);

export const els = {
  offlineBadge: $('offline-badge'),
  btnOpenMembers: $('btn-open-members'),
  pendingRequestsBadge: $('pending-requests-badge'),
  btnOpenGoal: $('btn-open-goal'),
  userAccountPill: $('user-account-pill'),
  userDisplayName: $('user-display-name'),
  btnSignout: $('btn-signout'),

  authLoadingView: $('auth-loading-view'),
  accessGateView: $('access-gate-view'),
  appWorkspace: $('app-workspace'),

  gateTitle: $('gate-title'),
  gateDescription: $('gate-description'),
  gateAccountEmail: $('gate-account-email'),
  btnGoogleSignin: $('btn-google-signin'),
  btnRequestAccess: $('btn-request-access'),
  btnRecheckAccess: $('btn-recheck-access'),
  btnGateSignout: $('btn-gate-signout'),
  openInBrowserLink: $('open-in-browser-link'),

  btnPrevDay: $('btn-prev-day'),
  todayDateBadge: $('today-date-badge'),
  datePicker: $('date-picker'),
  btnNextDay: $('btn-next-day'),
  btnBackToday: $('btn-back-today'),
  dailyLoggedKcal: $('daily-logged-kcal'),
  dailyTargetKcal: $('daily-target-kcal'),
  mealSlotsBar: $('meal-slots-bar'),
  loggedDatesStrip: $('logged-dates-strip'),

  photoExceptionBadge: $('photo-exception-badge'),
  mealPhotoImg: $('meal-photo-img'),
  scanOverlay: $('scan-overlay'),
  scanOverlayLabel: $('scan-overlay-label'),
  photoThumbsStrip: $('photo-thumbs-strip'),
  photoMealTitle: $('photo-meal-title'),
  fileInputGallery: $('file-input-gallery'),
  fileInputCamera: $('file-input-camera'),
  fileInputBarcodeLabel: $('file-input-barcode-label'),
  btnTriggerCamera: $('btn-trigger-camera'),
  btnTriggerUpload: $('btn-trigger-upload'),
  btnTriggerBarcode: $('btn-trigger-barcode'),
  dishCountCaption: $('dish-count-caption'),
  dishList: $('dish-list'),
  dishSearchInput: $('dish-search-input'),
  searchResultsDropdown: $('search-results-dropdown'),
  saveFooterRow: $('save-footer-row'),
  saveStatusText: $('save-status-text'),
  btnRetrySave: $('btn-retry-save'),
  btnDeleteMeal: $('btn-delete-meal'),

  tabScopeMeal: $('tab-scope-meal'),
  tabScopeDaily: $('tab-scope-daily'),
  analysisEmptyState: $('analysis-empty-state'),
  analysisContent: $('analysis-content'),
  healthScoreNum: $('health-score-num'),
  adviceRankLabel: $('advice-rank-label'),
  advisorHeadline: $('advisor-headline'),
  adviceGoodText: $('advice-good-text'),
  adviceImproveText: $('advice-improve-text'),
  addonsBox: $('addons-box'),
  addonsList: $('addons-list'),
  pfcRatioReadout: $('pfc-ratio-readout'),
  pfcSegP: $('pfc-seg-p'),
  pfcSegF: $('pfc-seg-f'),
  pfcSegC: $('pfc-seg-c'),
  kpiProtein: $('kpi-protein'),
  kpiProteinSub: $('kpi-protein-sub'),
  kpiFat: $('kpi-fat'),
  kpiFatSub: $('kpi-fat-sub'),
  kpiCarbs: $('kpi-carbs'),
  kpiCarbsSub: $('kpi-carbs-sub'),
  nutrientRows: $('nutrient-rows'),

  goalModal: $('goal-modal'),
  btnCloseGoal: $('btn-close-goal'),
  goalForm: $('goal-form'),
  selectGender: $('select-gender'),
  inputTargetKcal: $('input-target-kcal'),

  membersModal: $('members-modal'),
  btnCloseMembers: $('btn-close-members'),
  pendingRequestsSection: $('pending-requests-section'),
  pendingRequestsList: $('pending-requests-list'),
  addMemberForm: $('add-member-form'),
  inputMemberEmail: $('input-member-email'),
  approvedMembersList: $('approved-members-list'),

  cameraModal: $('camera-modal'),
  btnCloseCamera: $('btn-close-camera'),
  cameraVideo: $('camera-video'),
  btnSnapPhoto: $('btn-snap-photo'),
  btnFallbackFile: $('btn-fallback-file'),

  barcodeModal: $('barcode-modal'),
  btnCloseBarcode: $('btn-close-barcode'),
  barcodeVideoWrap: $('barcode-video-wrap'),
  barcodeVideo: $('barcode-video'),
  barcodeStatus: $('barcode-status'),
  barcodeNotfoundBox: $('barcode-notfound-box'),
  barcodeNotfoundMsg: $('barcode-notfound-msg'),
  barcodeIssuePreview: $('barcode-issue-preview'),
  btnBarcodePhotoLabel: $('btn-barcode-photo-label'),
  btnBarcodeUseRaw: $('btn-barcode-use-raw'),
  barcodeManualForm: $('barcode-manual-form'),
  barcodeManualInput: $('barcode-manual-input'),
  btnBarcodeSearch: $('btn-barcode-search'),
  barcodeSavedSection: $('barcode-saved-section'),
  barcodeSavedList: $('barcode-saved-list'),

  toastBanner: $('toast-banner')
};

export function syncUrlState() {
  const params = new URLSearchParams();
  if (state.todayKey !== getTodayKey()) params.set('date', state.todayKey);
  if (state.activeMealType !== 'lunch') params.set('meal', state.activeMealType);
  if (state.activeScope !== 'meal') params.set('scope', state.activeScope);
  const qs = params.toString();
  window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
}

export function getTodayLog() {
  if (!state.logsByDate[state.todayKey]) {
    state.logsByDate[state.todayKey] = { breakfast: null, lunch: null, dinner: null, snack: null };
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
