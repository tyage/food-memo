import { GOAL_PRESETS, FOOD_DATABASE, instantiateDishFromDb } from '../shared/nutritionData.js';
import { handleFirestoreError } from './firebase.js';
import { fetchServerStatus } from './api.js';
import { el, showToast } from './dom.js';
import {
  toDateKey,
  getTodayKey,
  dateFromKey,
  createEmptySession,
  loadSavedIntoSession,
  syncUrlState,
  getTodayLog,
  state,
  els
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
  renderViewShell,
  renderDateNav,
  renderSaveFooter,
  renderAnalysisAndCharts,
  renderAll
} from './render.js';
import {
  initAuthSync,
  updateStandaloneBrowserLink,
  signInWithGoogle,
  signOutUser,
  submitAccessRequest,
  recheckAccessApproval
} from './sync.js';
import { initAdminUI } from './admin.js';
import { closeCameraModal, initPhotoUI } from './photos.js';
import { closeBarcodeModal, initBarcodeUI } from './barcode.js';

export { handleFirestoreError };

function selectMealSlot(slotId) {
  if (slotId !== state.activeMealType) flushPendingAutoSave();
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

  const matches = FOOD_DATABASE.filter(
    (item) =>
      item.name.toLowerCase().includes(q) ||
      (item.keywords || []).some((k) => k.toLowerCase().includes(q))
  ).slice(0, 8);

  if (matches.length === 0) {
    els.searchResultsDropdown.replaceChildren(
      el('div', { className: 'search-result-item search-result-empty' }, '一致する料理がありません')
    );
    els.searchResultsDropdown.hidden = false;
    return;
  }

  els.searchResultsDropdown.replaceChildren(
    ...matches.map((food) =>
      el(
        'button',
        {
          type: 'button',
          className: 'search-result-item',
          onClick: () => {
            const added = instantiateDishFromDb(food.id, 1.0);
            if (!added) return;
            state.currentSession.dishes.push(added);
            state.currentSession.customAiAdvice = null;
            state.currentSession.isSaved = false;
            els.dishSearchInput.value = '';
            els.searchResultsDropdown.hidden = true;
            renderAll();
            scheduleAutoSave(0);
            showToast(`「${added.name}」を追加しました`);
          }
        },
        el('span', { className: 'search-result-name' }, food.name),
        el('span', { className: 'search-result-kcal tabular' }, `${food.nutrients.calories} kcal`)
      )
    )
  );
  els.searchResultsDropdown.hidden = false;
}

function bindEvents() {
  els.btnGoogleSignin.addEventListener('click', signInWithGoogle);
  els.btnSignout.addEventListener('click', signOutUser);
  els.btnGateSignout.addEventListener('click', signOutUser);
  els.btnRequestAccess.addEventListener('click', submitAccessRequest);
  els.btnRecheckAccess.addEventListener('click', recheckAccessApproval);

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
    if (!e.target.closest('.add-dish-box')) els.searchResultsDropdown.hidden = true;
  });

  for (const [btn, scope] of [
    [els.tabScopeMeal, 'meal'],
    [els.tabScopeDaily, 'daily']
  ]) {
    btn.addEventListener('click', () => {
      state.activeScope = scope;
      syncUrlState();
      renderAnalysisAndCharts();
    });
  }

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
      if (backdrop === els.cameraModal) closeCameraModal();
      else if (backdrop === els.barcodeModal) closeBarcodeModal();
      else backdrop.hidden = true;
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.barcodeModal.hidden) closeBarcodeModal();
    if (!els.cameraModal.hidden) closeCameraModal();
    if (!els.goalModal.hidden) els.goalModal.hidden = true;
    if (!els.membersModal.hidden) els.membersModal.hidden = true;
  });

  const updateConnectivityUI = () => {
    els.offlineBadge.hidden = navigator.onLine;
    if (state.authPhase === 'approved') renderSaveFooter();
  };
  updateConnectivityUI();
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
    if (nowToday === lastKnownToday) return;
    const wasViewingToday = state.todayKey === lastKnownToday;
    lastKnownToday = nowToday;
    if (state.authPhase !== 'approved') return;
    if (wasViewingToday) changeViewDate(nowToday);
    else renderDateNav();
  });
}

async function initApp() {
  setSaveStateListener(renderSaveFooter);
  setNavigationHandlers({ selectMealSlot, changeViewDate });
  bindEvents();
  initAdminUI();
  initPhotoUI();
  initBarcodeUI();
  initAuthSync();
  updateStandaloneBrowserLink(false);
  renderViewShell();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
  }

  try {
    const res = await fetchServerStatus();
    state.visionEnabled = Boolean(res.ok && res.data?.visionEnabled);
  } catch {
    state.visionEnabled = false;
  }
}

initApp();
