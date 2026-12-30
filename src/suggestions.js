import { MEAL_SLOTS } from '../shared/nutritionData.js';
import { auth } from './firebase.js';
import { suggestAddonsApi } from './api.js';
import { showToast } from './dom.js';
import { sanitizeNutrientMap, state, getTodayLog } from './state.js';

const STORAGE_KEY = 'spoon_ai_suggestions_v1';
const MAX_CACHE_ENTRIES = 25;

const cache = new Map();
const seenNamesBySig = new Map();
const inflightSigs = new Set();
const failedSigs = new Map();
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

export function buildSuggestionContext(targetDishes) {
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

export function getSuggestionView(signature) {
  if (inflightSigs.has(signature)) {
    const prev = cache.get(signature);
    return {
      status: 'loading',
      advice: prev?.advice || null,
      addons: prev?.addons || []
    };
  }
  const hit = cache.get(signature);
  if (hit) {
    return {
      status: 'ready',
      advice: hit.advice || null,
      addons: hit.addons || []
    };
  }
  if (!navigator.onLine) {
    return { status: 'offline', advice: null, addons: [] };
  }
  if (failedSigs.has(signature)) {
    return {
      status: 'error',
      errorMessage: failedSigs.get(signature),
      advice: null,
      addons: []
    };
  }
  return { status: 'loading', advice: null, addons: [] };
}

async function runSuggestionFetch(ctx, { excludeNames = [], onUpdate }) {
  const { signature, payload } = ctx;
  if (!auth.currentUser || state.authPhase !== 'approved') return;
  if (inflightSigs.has(signature)) return;

  inflightSigs.add(signature);
  failedSigs.delete(signature);
  if (signature === activeSignature) onUpdate?.();

  try {
    const res = await suggestAddonsApi({ ...payload, excludeNames });
    if (res.status === 401 || res.status === 403) {
      const msg = res.data?.error || '利用許可が必要です';
      failedSigs.set(signature, msg);
      showToast(msg);
      return;
    }
    if (!res.ok || !res.data) {
      failedSigs.set(signature, res.data?.error || '提案を取得できませんでした');
      return;
    }

    const addons = Array.isArray(res.data.addons) ? res.data.addons : [];
    const advice = res.data.advice || null;

    const seen = seenNamesBySig.get(signature) || new Set();
    for (const a of addons) {
      if (a?.name) seen.add(a.name);
    }
    seenNamesBySig.set(signature, seen);

    cache.delete(signature);
    cache.set(signature, { advice, addons });
    while (cache.size > MAX_CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
    persistSessionCache();
  } catch {
    failedSigs.set(signature, '提案を取得できませんでした');
  } finally {
    inflightSigs.delete(signature);
    if (signature === activeSignature) onUpdate?.();
  }
}

export function ensureSuggestions(ctx, { onUpdate } = {}) {
  activeSignature = ctx.signature;
  if (!auth.currentUser || state.authPhase !== 'approved') return;
  if (!navigator.onLine) return;
  if (cache.has(ctx.signature) || inflightSigs.has(ctx.signature) || failedSigs.has(ctx.signature)) {
    return;
  }

  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (activeSignature !== ctx.signature) return;
    runSuggestionFetch(ctx, { onUpdate });
  }, 550);
}

export function refreshSuggestions(ctx, { onUpdate } = {}) {
  activeSignature = ctx.signature;
  if (!navigator.onLine) {
    showToast('オフラインのため新しい提案を取得できません');
    return;
  }
  clearTimeout(debounceTimer);
  debounceTimer = null;

  const current = cache.get(ctx.signature);
  const seen = seenNamesBySig.get(ctx.signature) || new Set();
  for (const a of current?.addons || []) {
    if (a?.name) seen.add(a.name);
  }
  // Reset exclusion history once it grows large so the user can always cycle
  const excludeNames = seen.size >= 12 ? [] : [...seen];
  if (seen.size >= 12) seenNamesBySig.delete(ctx.signature);

  failedSigs.delete(ctx.signature);
  runSuggestionFetch(ctx, { excludeNames, onUpdate });
}

export function instantiateDishFromAddon(addon) {
  return {
    instanceId: `addon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    foodId: null,
    name: String(addon.name || '追加メニュー').trim().slice(0, 80),
    category: String(addon.category || '副菜').trim().slice(0, 40),
    unitLabel: String(addon.unitLabel || '1人前').trim().slice(0, 40),
    ratio: 1.0,
    baseNutrients: sanitizeNutrientMap(addon.baseNutrients)
  };
}
