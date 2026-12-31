import { auth } from './firebase.js';
import { fetchMealAdviceApi } from './api.js';
import { state, getTodayKey } from './state.js';

const STORAGE_KEY = 'spoon_ai_advice_v4';
const MAX_CACHE_ENTRIES = 25;
const DEBOUNCE_MS = 1200;
const FAILED_COOLDOWN_MS = 30000;

const cache = new Map();
const inflightSigs = new Set();
const failedUntilBySig = new Map();
let debounceTimer = null;
let pendingSignature = null;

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

export function buildAdviceContext(targetDishes, loggedMealIds) {
  const isPastDate = state.todayKey < getTodayKey();
  const compactDishes = targetDishes.map((d) => ({
    name: d.name,
    unitLabel: d.unitLabel || '',
    ratio: Number(d.ratio) || 1,
    baseNutrients: d.baseNutrients || {}
  }));
  const sortedMealIds = [...new Set(loggedMealIds)].sort();

  const signature = JSON.stringify({
    isPastDate,
    loggedMealIds: sortedMealIds,
    profile: state.profile,
    dishes: compactDishes.map((d) => [d.name, d.ratio, Math.round(d.baseNutrients.calories || 0)])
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

export function getAdviceState(signature) {
  return {
    advice: cache.get(signature) || null,
    loading: inflightSigs.has(signature) || pendingSignature === signature
  };
}

export function cancelPendingAiAdvice() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  pendingSignature = null;
}

export function scheduleAiAdvice(ctx, { onUpdate } = {}) {
  if (!auth.currentUser || state.authPhase !== 'approved' || !navigator.onLine) {
    cancelPendingAiAdvice();
    return;
  }
  if (cache.has(ctx.signature)) {
    if (pendingSignature !== ctx.signature) cancelPendingAiAdvice();
    return;
  }
  if (inflightSigs.has(ctx.signature)) return;
  const failedUntil = failedUntilBySig.get(ctx.signature) || 0;
  if (Date.now() < failedUntil) return;
  if (pendingSignature === ctx.signature && debounceTimer) return;

  cancelPendingAiAdvice();
  pendingSignature = ctx.signature;
  debounceTimer = setTimeout(async () => {
    debounceTimer = null;
    if (pendingSignature !== ctx.signature) return;
    pendingSignature = null;
    if (cache.has(ctx.signature) || inflightSigs.has(ctx.signature)) return;

    inflightSigs.add(ctx.signature);
    onUpdate?.();

    try {
      const res = await fetchMealAdviceApi(ctx.payload);
      if (!res.ok || !res.data?.advice) {
        failedUntilBySig.set(ctx.signature, Date.now() + FAILED_COOLDOWN_MS);
        return;
      }
      failedUntilBySig.delete(ctx.signature);
      cache.delete(ctx.signature);
      cache.set(ctx.signature, res.data.advice);
      while (cache.size > MAX_CACHE_ENTRIES) {
        cache.delete(cache.keys().next().value);
      }
      persistSessionCache();
    } catch {
      failedUntilBySig.set(ctx.signature, Date.now() + FAILED_COOLDOWN_MS);
    } finally {
      inflightSigs.delete(ctx.signature);
      onUpdate?.();
    }
  }, DEBOUNCE_MS);
}
