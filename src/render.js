import {
  NUTRIENT_DEFS,
  MEAL_SLOTS,
  computeTargets,
  sumNutrients,
  evaluateNutrition
} from '../shared/nutritionData.js';
import { el, showToast } from './dom.js';
import {
  PHOTO_PLACEHOLDER,
  state,
  els,
  getTodayKey,
  formatShortDateLabel,
  formatDateNavLabel,
  getTodayLog,
  appendMealTitle
} from './state.js';
import { scheduleAutoSave, cancelPendingAutoSave } from './storage.js';
import {
  buildSuggestionContext,
  getSuggestionView,
  ensureSuggestions,
  instantiateDishFromAddon
} from './suggestions.js';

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

export function getEffectiveDailyDishes() {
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

const GATE_COPY = {
  signed_out: {
    title: 'スプーン',
    description: '利用にはGoogleアカウントでのログインと事前の利用許可が必要です。'
  },
  unapproved: {
    title: '利用許可が必要です',
    description: 'このアプリは許可制です。下のボタンから利用申請を送ってください。'
  },
  pending: {
    title: '利用を申請しました',
    description: '管理者が許可すると、この画面が自動的に切り替わって利用できるようになります。'
  },
  revoked: {
    title: '現在このアカウントでは利用できません',
    description: '利用が停止されているか、メールアドレスの確認が完了していません。'
  }
};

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

  const copy = GATE_COPY[state.authPhase];
  if (copy) {
    els.gateTitle.textContent = copy.title;
    els.gateDescription.textContent = copy.description;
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

  const buttons = MEAL_SLOTS.map((slot) => {
    const entry = todayLog[slot.id];
    const slotKcal = entry ? sumNutrients(entry.dishes).calories : 0;
    loggedKcal += slotKcal;
    const isActive = state.activeMealType === slot.id;

    return el(
      'button',
      {
        type: 'button',
        className: isActive ? 'slot-pill is-active' : 'slot-pill',
        role: 'tab',
        'aria-selected': String(isActive),
        onClick: () => onSelectMealSlot(slot.id)
      },
      el('span', { className: 'slot-name' }, slot.label),
      el('span', { className: 'slot-kcal tabular' }, entry ? `${Math.round(slotKcal)} kcal` : '未記録')
    );
  });

  els.mealSlotsBar.replaceChildren(...buttons);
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
  els.loggedDatesStrip.hidden = !hasPastDates;
  if (!hasPastDates) {
    els.loggedDatesStrip.replaceChildren();
    return;
  }

  els.loggedDatesStrip.replaceChildren(
    ...entries.map((item) => {
      const isActive = item.dateKey === state.todayKey;
      const label = item.dateKey === today ? '今日' : formatShortDateLabel(item.dateKey);
      return el(
        'button',
        {
          type: 'button',
          className: isActive ? 'history-date-chip is-active' : 'history-date-chip',
          onClick: () => onChangeViewDate(item.dateKey)
        },
        el('span', null, label),
        el('span', { className: 'history-date-kcal tabular' }, `${Math.round(item.kcal).toLocaleString()} kcal`)
      );
    })
  );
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

  if (photos.length >= 2) {
    els.photoThumbsStrip.hidden = false;
    els.photoThumbsStrip.replaceChildren(
      ...photos.map((photo, idx) =>
        el(
          'div',
          {
            className:
              idx === state.currentSession.activePhotoIndex
                ? 'photo-thumb-item is-active'
                : 'photo-thumb-item'
          },
          el('img', {
            src: photo.thumbnailUrl || photo.imageUrl,
            alt: `写真 ${idx + 1}`,
            onClick: () => {
              state.currentSession.activePhotoIndex = idx;
              renderPhotoAndActions();
            }
          }),
          el(
            'button',
            {
              type: 'button',
              className: 'photo-thumb-remove',
              'aria-label': `写真 ${idx + 1} を削除`,
              onClick: (e) => {
                e.stopPropagation();
                state.currentSession.photos.splice(idx, 1);
                state.currentSession.isSaved = false;
                if (state.currentSession.activePhotoIndex >= state.currentSession.photos.length) {
                  state.currentSession.activePhotoIndex = Math.max(
                    0,
                    state.currentSession.photos.length - 1
                  );
                }
                renderPhotoAndActions();
                if (state.currentSession.dishes.length > 0) {
                  scheduleAutoSave(0);
                }
              }
            },
            '×'
          )
        )
      )
    );
  } else {
    els.photoThumbsStrip.hidden = true;
    els.photoThumbsStrip.replaceChildren();
  }

  els.photoMealTitle.hidden = !state.currentSession.mealTitle;
  els.photoMealTitle.textContent = state.currentSession.mealTitle || '';
  els.btnTriggerCamera.textContent = photos.length > 0 ? '写真を追加' : '写真を撮る';
  renderSaveFooter();
}

const PORTION_CHOICES = [
  { label: '0.5', val: 0.5 },
  { label: '1', val: 1.0 },
  { label: '1.5', val: 1.5 }
];

export function renderDishesList() {
  const dishes = state.currentSession.dishes;
  const mealTotals = sumNutrients(dishes);

  els.dishCountCaption.hidden = dishes.length === 0;
  if (dishes.length > 0) {
    els.dishCountCaption.textContent = `${Math.round(mealTotals.calories)} kcal`;
  }

  if (dishes.length === 0) {
    els.dishList.replaceChildren(
      el(
        'p',
        { className: 'dish-empty' },
        '写真を撮るか、バーコード・下の入力欄から食べたものを追加してください。'
      )
    );
    return;
  }

  els.dishList.replaceChildren(
    ...dishes.map((dish) => {
      const r = Number(dish.ratio) || 1;
      const kcal = Math.round((dish.baseNutrients.calories || 0) * r);
      const p = ((dish.baseNutrients.protein || 0) * r).toFixed(1);
      const f = ((dish.baseNutrients.fat || 0) * r).toFixed(1);
      const c = ((dish.baseNutrients.carbs || 0) * r).toFixed(1);

      return el(
        'div',
        { className: 'dish-item' },
        el(
          'div',
          { className: 'dish-info' },
          el('div', { className: 'dish-name' }, dish.name),
          el('div', { className: 'dish-meta tabular' }, `${kcal} kcal   P ${p}g  F ${f}g  C ${c}g`)
        ),
        el(
          'div',
          { className: 'dish-controls' },
          el(
            'div',
            { className: 'portion-group', 'aria-label': `${dish.name}の分量倍率` },
            ...PORTION_CHOICES.map((pc) =>
              el(
                'button',
                {
                  type: 'button',
                  className: Math.abs(r - pc.val) < 0.05 ? 'portion-btn is-active' : 'portion-btn',
                  onClick: () => {
                    dish.ratio = pc.val;
                    state.currentSession.isSaved = false;
                    renderAll();
                    scheduleAutoSave(350);
                  }
                },
                pc.label
              )
            )
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn-remove-dish',
              'aria-label': `${dish.name}を削除`,
              onClick: () => {
                state.currentSession.dishes = state.currentSession.dishes.filter(
                  (d) => d.instanceId !== dish.instanceId
                );
                state.currentSession.isSaved = false;
                renderAll();
                if (state.currentSession.dishes.length > 0) {
                  scheduleAutoSave(0);
                } else {
                  cancelPendingAutoSave();
                }
              }
            },
            '×'
          )
        )
      );
    })
  );
}

function renderAddonsSection(sug, isDaily) {
  if (sug.status === 'loading') {
    const isRefreshing = sug.addons.length > 0;
    els.addonsBox.hidden = false;
    els.btnRefreshAddons.hidden = !isRefreshing;
    els.btnRefreshAddons.disabled = true;
    els.btnRefreshAddons.textContent = '考え中…';
    els.addonsList.replaceChildren(
      el(
        'p',
        { className: 'addons-status' },
        isRefreshing ? '別の切り口で提案を考えています…' : '食事内容に合う提案を考えています…'
      )
    );
    return;
  }

  if (sug.status === 'offline') {
    els.addonsBox.hidden = false;
    els.btnRefreshAddons.hidden = true;
    els.addonsList.replaceChildren(
      el('p', { className: 'addons-status' }, 'オンライン時に食事内容に合わせたちょい足し提案を表示します')
    );
    return;
  }

  if (sug.status === 'error') {
    els.addonsBox.hidden = false;
    els.btnRefreshAddons.hidden = false;
    els.btnRefreshAddons.disabled = false;
    els.btnRefreshAddons.textContent = '再試行';
    els.addonsList.replaceChildren(
      el('p', { className: 'addons-status' }, sug.errorMessage || '提案を取得できませんでした')
    );
    return;
  }

  if (!sug.addons || sug.addons.length === 0) {
    els.addonsBox.hidden = true;
    els.addonsList.replaceChildren();
    return;
  }

  const slotObj = MEAL_SLOTS.find((s) => s.id === state.activeMealType) || MEAL_SLOTS[1];
  els.addonsBox.hidden = false;
  els.btnRefreshAddons.hidden = false;
  els.btnRefreshAddons.disabled = false;
  els.btnRefreshAddons.textContent = '別の提案';

  els.addonsList.replaceChildren(
    ...sug.addons.map((addon) => {
      const kcal = Math.round(addon.baseNutrients?.calories || 0);
      return el(
        'div',
        { className: 'addon-item' },
        el(
          'div',
          { className: 'addon-info' },
          el(
            'div',
            { className: 'addon-name-row' },
            el('span', { className: 'addon-name' }, addon.name),
            el('span', { className: 'addon-kcal tabular' }, `${kcal} kcal`)
          ),
          el('div', { className: 'addon-detail' }, addon.reason || addon.unitLabel || '')
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            onClick: () => {
              const added = instantiateDishFromAddon(addon);
              state.currentSession.dishes.push(added);
              state.currentSession.isSaved = false;
              appendMealTitle(added.name);
              renderAll();
              scheduleAutoSave(0);
              const prefix = isDaily ? `${slotObj.label}に` : '';
              showToast(`${prefix}「${added.name}」を追加しました（${kcal} kcal）`);
            }
          },
          '追加する'
        )
      );
    })
  );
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

  const ctx = buildSuggestionContext(targetDishes);
  const sug = getSuggestionView(ctx.signature);

  const totals = sumNutrients(targetDishes);
  const targets = computeTargets(state.profile, state.activeScope, state.activeMealType);
  const evaluation = evaluateNutrition(totals, targets, {
    scope: state.activeScope,
    customAiAdvice: sug.advice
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

  renderAddonsSection(sug, isDaily);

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

  els.nutrientRows.replaceChildren(
    ...NUTRIENT_DEFS.map((def) => {
      const st = evaluation.statuses[def.key] || {
        status: 'optimal',
        value: totals[def.key] || 0,
        band: targets[def.key]
      };
      const geom = computeZoneGeometry(def, st.value, st.band);
      const valStr = def.decimals === 0 ? Math.round(st.value) : st.value.toFixed(def.decimals);
      const statusClass =
        st.status === 'low' ? 'is-low' : st.status === 'excess' ? 'is-excess' : '';
      const statusText =
        st.status === 'low' ? '不足' : st.status === 'excess' ? '過剰' : '適正';

      return el(
        'div',
        { className: 'nutrient-row' },
        el(
          'div',
          { className: 'nutrient-name-col' },
          el('span', { className: 'nutrient-name' }, def.label),
          el('span', { className: 'nutrient-amount' }, `${valStr} ${def.unit}`)
        ),
        el(
          'div',
          { className: 'nutrient-bar-track' },
          el('div', {
            className: 'nutrient-opt-band',
            style: { left: `${geom.optLeft}%`, width: `${geom.optWidth}%` }
          }),
          el('div', {
            className: statusClass ? `nutrient-bar-fill ${statusClass}` : 'nutrient-bar-fill',
            style: { width: `${geom.fillPct}%` }
          })
        ),
        el(
          'span',
          { className: statusClass ? `nutrient-status ${statusClass}` : 'nutrient-status' },
          statusText
        )
      );
    })
  );

  ensureSuggestions(ctx, { onUpdate: renderAnalysisAndCharts });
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
