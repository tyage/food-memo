import { GOAL_PRESETS, MEAL_SLOTS, sumNutrients } from '../shared/nutritionData.js';
import { auth, handleFirestoreError } from './firebase.js';
import { fetchServerStatus, parseMealTextApi } from './api.js';
import { showToast } from './dom.js';
import {
  toDateKey,
  getTodayKey,
  dateFromKey,
  createEmptySession,
  loadSavedIntoSession,
  syncUrlState,
  getTodayLog,
  appendMealTitle,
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
  getEffectiveDailyDishes,
  renderViewShell,
  renderDateNav,
  renderSaveFooter,
  renderAnalysisAndCharts,
  renderAll
} from './render.js';
import { buildSuggestionContext, refreshSuggestions } from './suggestions.js';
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

let isParsingDishText = false;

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

async function handleFreeDishSubmit(e) {
  e.preventDefault();
  const text = els.dishFreeInput.value.trim();
  if (!text || !auth.currentUser || state.authPhase !== 'approved' || isParsingDishText) return;

  if (!navigator.onLine) {
    showToast('オフラインのため自由入力のAI解析は使えません');
    return;
  }

  isParsingDishText = true;
  els.dishFreeInput.disabled = true;
  els.btnAddDishAi.disabled = true;
  els.btnAddDishAi.textContent = '解析中…';

  try {
    const slotObj = MEAL_SLOTS.find((s) => s.id === state.activeMealType) || MEAL_SLOTS[1];
    const res = await parseMealTextApi({
      text,
      mealType: slotObj.label,
      profile: state.profile,
      existingDishes: state.currentSession.dishes.map((d) => d.name)
    });

    if (res.status === 401 || res.status === 403) {
      showToast(res.data?.error || '利用許可が必要です');
      return;
    }
    if (!res.ok) {
      showToast(res.data?.error || '入力内容の解析に失敗しました');
      return;
    }

    const parsedDishes = Array.isArray(res.data?.dishes) ? res.data.dishes : [];
    if (parsedDishes.length === 0) {
      showToast('料理として読み取れませんでした。別の表現でお試しください');
      return;
    }

    const newDishes = parsedDishes.map((d, idx) => ({
      ...d,
      instanceId: `${d.instanceId || 'text_dish'}_${Date.now()}_${idx}`
    }));
    state.currentSession.dishes.push(...newDishes);
    state.currentSession.isSaved = false;
    appendMealTitle(res.data?.mealTitle || newDishes[0].name);
    els.dishFreeInput.value = '';

    if (state.activeScope === 'daily') {
      state.activeScope = 'meal';
      syncUrlState();
    }
    renderAll();
    scheduleAutoSave(0);

    const addedKcal = Math.round(sumNutrients(newDishes).calories);
    showToast(
      newDishes.length === 1
        ? `「${newDishes[0].name}」を追加しました（${addedKcal} kcal）`
        : `${newDishes.length}品を追加しました（合計 ${addedKcal} kcal）`
    );
  } catch (err) {
    console.error('Free text parse error:', err);
    showToast('解析に失敗しました。通信状況を確認して再度お試しください');
  } finally {
    isParsingDishText = false;
    els.dishFreeInput.disabled = false;
    els.btnAddDishAi.disabled = false;
    els.btnAddDishAi.textContent = '追加';
  }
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

  els.dishInputForm.addEventListener('submit', handleFreeDishSubmit);
  els.btnRefreshAddons.addEventListener('click', () => {
    const targetDishes =
      state.activeScope === 'daily' ? getEffectiveDailyDishes() : state.currentSession.dishes;
    if (targetDishes.length === 0) return;
    refreshSuggestions(buildSuggestionContext(targetDishes), { onUpdate: renderAnalysisAndCharts });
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
    if (state.authPhase === 'approved') renderAnalysisAndCharts();
    showToast('オンラインに復帰しました。記録を同期します');
  });
  window.addEventListener('offline', () => {
    updateConnectivityUI();
    showToast('オフラインです（閲覧・記憶済みバーコードの追加はそのまま使えます）');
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
