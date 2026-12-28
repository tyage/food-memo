import {
  NUTRIENT_DEFS,
  MEAL_SLOTS,
  computeTargets,
  instantiateDishFromDb,
  sumNutrients,
  evaluateNutrition
} from '../shared/nutritionData.js';
import {
  PHOTO_PLACEHOLDER,
  state,
  els,
  getTodayKey,
  formatShortDateLabel,
  formatDateNavLabel,
  getTodayLog,
  showToast
} from './state.js';
import { scheduleAutoSave, cancelPendingAutoSave } from './storage.js';

let onSelectMealSlot = () => {};
let onChangeViewDate = () => {};

export function setNavigationHandlers({ selectMealSlot, changeViewDate }) {
  if (typeof selectMealSlot === 'function') onSelectMealSlot = selectMealSlot;
  if (typeof changeViewDate === 'function') onChangeViewDate = changeViewDate;
}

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

export function renderHeaderControls() {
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

export function renderViewShell() {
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

export function renderDateNav() {
  const today = getTodayKey();
  els.todayDateBadge.textContent = formatDateNavLabel(state.todayKey);
  els.btnNextDay.disabled = state.todayKey >= today;
  els.btnBackToday.hidden = state.todayKey === today;
  els.datePicker.max = today;
  els.datePicker.value = state.todayKey;
}

export function renderDailyBar() {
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
    btn.addEventListener('click', () => onSelectMealSlot(slot.id));
    els.mealSlotsBar.appendChild(btn);
  }

  els.dailyLoggedKcal.textContent = Math.round(loggedKcal).toLocaleString();
}

export function renderLoggedDatesStrip() {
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
    btn.addEventListener('click', () => onChangeViewDate(item.dateKey));
    els.loggedDatesStrip.appendChild(btn);
  }
}

export function renderSaveFooter() {
  const existingEntry = getTodayLog()[state.activeMealType];
  const hasDishes = state.currentSession.dishes.length > 0;
  els.saveFooterRow.hidden = !(hasDishes || existingEntry);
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

export function renderPhotoAndActions() {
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

export function renderDishesList() {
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

export function renderAnalysisAndCharts() {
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

export function renderAll() {
  renderHeaderControls();
  renderDateNav();
  renderDailyBar();
  renderLoggedDatesStrip();
  renderPhotoAndActions();
  renderDishesList();
  renderAnalysisAndCharts();
}
