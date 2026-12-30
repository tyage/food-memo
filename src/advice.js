import { auth } from './firebase.js';
import { fetchMealAdviceApi } from './api.js';
import { showToast } from './dom.js';
import { state, getTodayKey } from './state.js';

const STORAGE_KEY = 'spoon_ai_advice_v3';
const MAX_CACHE_ENTRIES = 25;

const cache = new Map();
const inflightSigs = new Set();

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
    loading: inflightSigs.has(signature)
  };
}

export async function requestAiAdvice(ctx, { onUpdate } = {}) {
  if (!auth.currentUser || state.authPhase !== 'approved') return;
  if (!navigator.onLine) {
    showToast('オフラインのためAIアドバイスを取得できません');
    return;
  }
  if (inflightSigs.has(ctx.signature)) return;

  inflightSigs.add(ctx.signature);
  onUpdate?.();

  try {
    const res = await fetchMealAdviceApi(ctx.payload);
    if (!res.ok || !res.data?.advice) {
      showToast(res.data?.error || 'AIアドバイスの取得に失敗しました');
      return;
    }
    cache.delete(ctx.signature);
    cache.set(ctx.signature, res.data.advice);
    while (cache.size > MAX_CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
    persistSessionCache();
  } catch {
    showToast('AIアドバイスの取得に失敗しました');
  } finally {
    inflightSigs.delete(ctx.signature);
    onUpdate?.();
  }
}
