import { MEAL_SLOTS } from '../shared/nutritionData.js';
import { auth } from './firebase.js';
import { fetchMealAdviceApi } from './api.js';
import { state, getTodayLog } from './state.js';

const STORAGE_KEY = 'spoon_ai_advice_v1';
const MAX_CACHE_ENTRIES = 25;

const cache = new Map();
const inflightSigs = new Set();
const failedSigs = new Set();
let debounceTimer = null;
let activeSignature = '';

function loadSessionCache() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) return;
    for (const [k, v] of entries.slice(-MAX_CACHE_ENTRIES)) {
      if (typeof k === 'string' && v && typeof v === 'object') {
        cache.set(k, v);
      }
    }
  } catch {
    /* ignore storage errors */
  }
}

function persistSessionCache() {
  try {
    const entries = [...cache.entries()].slice(-MAX_CACHE_ENTRIES);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* ignore quota errors */
  }
}

loadSessionCache();

function buildOtherMealsToday(scope) {
  if (scope === 'daily') return [];
  const todayLog = getTodayLog();
  return MEAL_SLOTS.filter((s) => s.id !== state.activeMealType)
    .map((s) => {
      const entry = todayLog[s.id];
      const names = (entry?.dishes || []).map((d) => d.name).filter(Boolean);
      return names.length > 0 ? { mealType: s.id, dishes: names } : null;
    })
    .filter(Boolean);
}

export function buildAdviceContext(targetDishes) {
  const scope = state.activeScope;
  const mealType = state.activeMealType;
  const otherMealsToday = buildOtherMealsToday(scope);
  const compactDishes = targetDishes.map((d) => ({
    name: d.name,
    unitLabel: d.unitLabel || '',
    ratio: Number(d.ratio) || 1,
    baseNutrients: d.baseNutrients || {}
  }));

  const signature = JSON.stringify({
    scope,
    mealType: scope === 'daily' ? 'daily' : mealType,
    profile: state.profile,
    dishes: compactDishes.map((d) => [d.name, d.ratio, Math.round(d.baseNutrients.calories || 0)]),
    other: otherMealsToday
  });

  return {
    signature,
    payload: {
      scope,
      mealType,
      dishes: compactDishes,
      otherMealsToday,
      profile: state.profile
    }
  };
}

export function getCachedAdvice(signature) {
  return cache.get(signature) || null;
}

export function ensureAdvice(ctx, { onUpdate } = {}) {
  activeSignature = ctx.signature;
  if (!auth.currentUser || state.authPhase !== 'approved') return;
  if (!navigator.onLine) return;
  if (cache.has(ctx.signature) || inflightSigs.has(ctx.signature) || failedSigs.has(ctx.signature)) {
    return;
  }

  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(async () => {
    debounceTimer = null;
    if (activeSignature !== ctx.signature) return;
    if (!auth.currentUser || state.authPhase !== 'approved' || inflightSigs.has(ctx.signature)) {
      return;
    }

    inflightSigs.add(ctx.signature);
    try {
      const res = await fetchMealAdviceApi(ctx.payload);
      if (!res.ok || !res.data?.advice) {
        failedSigs.add(ctx.signature);
        return;
      }
      cache.delete(ctx.signature);
      cache.set(ctx.signature, res.data.advice);
      while (cache.size > MAX_CACHE_ENTRIES) {
        cache.delete(cache.keys().next().value);
      }
      persistSessionCache();
    } catch {
      failedSigs.add(ctx.signature);
    } finally {
      inflightSigs.delete(ctx.signature);
      if (ctx.signature === activeSignature) onUpdate?.();
    }
  }, 550);
}
