import {
  MEAL_SLOTS,
  computeEvaluationContext,
  computeAdviceSignature
} from '../shared/nutritionData.js';
import { auth } from './firebase.js';
import { fetchMealAdviceApi } from './api.js';
import { state, getTodayKey } from './state.js';
import { saveDailyAdvice, deleteDailyAdvice } from './storage.js';

const WRITE_DEBOUNCE_MS = 2000;

const timersByDate = new Map();
const inflightDates = new Set();

function getSavedDaySnapshot(dateKey) {
  const dayLog = state.logsByDate[dateKey] || {};
  const dishes = [];
  const loggedMealIds = [];
  for (const slot of MEAL_SLOTS) {
    const entry = dayLog[slot.id];
    if (entry?.dishes?.length > 0) {
      dishes.push(...entry.dishes);
      loggedMealIds.push(slot.id);
    }
  }
  return { dishes, loggedMealIds };
}

function buildWriteAdviceRequest(dateKey) {
  const { dishes, loggedMealIds } = getSavedDaySnapshot(dateKey);
  if (dishes.length === 0) return null;

  const isPastDate = dateKey < getTodayKey();
  const evalCtx = computeEvaluationContext({ isPastDate, loggedMealIds });
  const compactDishes = dishes.map((d) => ({
    name: d.name,
    unitLabel: d.unitLabel || '',
    ratio: Number(d.ratio) || 1,
    baseNutrients: d.baseNutrients || {}
  }));
  const sortedMealIds = [...new Set(loggedMealIds)].sort();
  const signature = computeAdviceSignature({
    ratio: evalCtx.ratio,
    loggedMealIds: sortedMealIds,
    dishes: compactDishes,
    profile: state.profile
  });

  return {
    signature,
    payload: {
      isPastDate,
      loggedMealIds: sortedMealIds,
      dishes: compactDishes,
      profile: state.profile
    }
  };
}

export function getPersistedAdvice(dateKey, signature) {
  const saved = state.adviceByDate[dateKey];
  if (!saved || saved.signature !== signature) return null;
  return {
    headline: saved.headline,
    goodPoint: saved.goodPoint,
    improvePoint: saved.improvePoint
  };
}

export function isAdviceUpdating(dateKey) {
  return inflightDates.has(dateKey);
}

export function resetAdviceTasks() {
  for (const timer of timersByDate.values()) {
    clearTimeout(timer);
  }
  timersByDate.clear();
  inflightDates.clear();
}

export function handleDataWriteForDate(dateKey, { onUpdate } = {}) {
  if (!dateKey || !auth.currentUser || state.authPhase !== 'approved') return;

  const existingTimer = timersByDate.get(dateKey);
  if (existingTimer) {
    clearTimeout(existingTimer);
    timersByDate.delete(dateKey);
  }

  const timer = setTimeout(async () => {
    timersByDate.delete(dateKey);
    if (!auth.currentUser || state.authPhase !== 'approved') return;

    const req = buildWriteAdviceRequest(dateKey);
    if (!req) {
      await deleteDailyAdvice(dateKey);
      onUpdate?.();
      return;
    }

    // Already up-to-date in Firestore for this exact meal/profile state.
    if (state.adviceByDate[dateKey]?.signature === req.signature) return;
    if (!navigator.onLine || inflightDates.has(dateKey)) return;

    inflightDates.add(dateKey);
    onUpdate?.();

    try {
      const res = await fetchMealAdviceApi(req.payload);
      if (!res.ok || !res.data?.advice) return;

      // Ignore stale response if the user edited the day's meals while Gemini was responding.
      const latest = buildWriteAdviceRequest(dateKey);
      if (!latest || latest.signature !== req.signature) return;

      await saveDailyAdvice(dateKey, req.signature, res.data.advice);
    } catch {
      /* keep local evaluation silently on transient errors */
    } finally {
      inflightDates.delete(dateKey);
      onUpdate?.();
    }
  }, WRITE_DEBOUNCE_MS);

  timersByDate.set(dateKey, timer);
}
