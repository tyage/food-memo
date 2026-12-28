import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { MEAL_SLOTS, computeTargets, sumNutrients, evaluateNutrition } from '../shared/nutritionData.js';
import { auth, db, OperationType, handleFirestoreError } from './firebase.js';
import {
  PHOTO_PLACEHOLDER,
  isSafeImageSrc,
  clampNumber,
  sanitizeNutrientMap,
  createEmptySession,
  state,
  knownSavedDocIds,
  knownBarcodeDocIds
} from './state.js';
import { showToast } from './dom.js';

let onSaveStateChange = () => {};
export function setSaveStateListener(fn) {
  onSaveStateChange = typeof fn === 'function' ? fn : () => {};
}

// Shared Firestore write helper: avoids awaiting while offline (persistentLocalCache)
// and recovers from create/update races on immutable createdAt fields.
async function upsertOwnerDoc({ ref, docId, knownSet, alreadyExists, createPayload, updatePayload, path }) {
  if (!alreadyExists) knownSet.add(docId);
  const writePromise = alreadyExists ? updateDoc(ref, updatePayload) : setDoc(ref, createPayload);

  if (!navigator.onLine) {
    writePromise.catch((err) => {
      if (!alreadyExists) knownSet.delete(docId);
      handleFirestoreError(err, alreadyExists ? OperationType.UPDATE : OperationType.CREATE, path);
    });
    return true;
  }

  try {
    await writePromise;
    knownSet.add(docId);
    return true;
  } catch (err) {
    if (!alreadyExists && err?.code === 'permission-denied') {
      try {
        await updateDoc(ref, updatePayload);
        knownSet.add(docId);
        return true;
      } catch (retryErr) {
        err = retryErr;
      }
    } else if (alreadyExists && err?.code === 'not-found') {
      try {
        await setDoc(ref, createPayload);
        knownSet.add(docId);
        return true;
      } catch (retryErr) {
        err = retryErr;
      }
    }
    if (!alreadyExists) knownSet.delete(docId);
    handleFirestoreError(err, alreadyExists ? OperationType.UPDATE : OperationType.CREATE, path);
    return false;
  }
}

async function deleteDocOfflineSafe({ ref, docId, knownSet, path, onFinally }) {
  const delPromise = deleteDoc(ref);
  if (!navigator.onLine) {
    delPromise
      .catch((err) => handleFirestoreError(err, OperationType.DELETE, path))
      .finally(() => onFinally?.());
    knownSet.delete(docId);
    return { ok: true, offline: true };
  }
  try {
    await delPromise;
    knownSet.delete(docId);
    return { ok: true, offline: false };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
    return { ok: false, offline: false };
  } finally {
    onFinally?.();
  }
}

// Meal log auto-save queue
let isSavingMeal = false;
let autoSaveTimer = null;
let pendingSaveContext = null;
let queuedSaveContext = null;

function captureCurrentSaveContext() {
  return {
    dateKey: state.todayKey,
    mealType: state.activeMealType,
    profile: structuredClone(state.profile),
    session: {
      mealTitle: state.currentSession.mealTitle,
      photos: (state.currentSession.photos || []).map((p) => ({
        imageUrl: p.imageUrl,
        thumbnailUrl: p.thumbnailUrl
      })),
      dishes: structuredClone(state.currentSession.dishes || [])
    }
  };
}

export function cancelPendingAutoSave() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
  pendingSaveContext = null;
}

export function flushPendingAutoSave() {
  if (!autoSaveTimer || !pendingSaveContext) return;
  const ctx = pendingSaveContext;
  cancelPendingAutoSave();
  saveMealContext(ctx);
}

export function scheduleAutoSave(delayMs = 0) {
  if (!auth.currentUser || state.authPhase !== 'approved') return;
  if (state.currentSession.dishes.length === 0) return;

  cancelPendingAutoSave();
  const ctx = captureCurrentSaveContext();
  pendingSaveContext = ctx;
  state.saveState = 'saving';
  onSaveStateChange();

  if (delayMs <= 0) {
    pendingSaveContext = null;
    saveMealContext(ctx);
    return;
  }

  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    const toSave = pendingSaveContext;
    pendingSaveContext = null;
    if (toSave) saveMealContext(toSave);
  }, delayMs);
}

export async function saveMealContext(ctx) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return;
  if (!ctx?.session?.dishes?.length) return;

  if (isSavingMeal) {
    queuedSaveContext = ctx;
    return;
  }

  const dishesJson = JSON.stringify(ctx.session.dishes);
  if (dishesJson.length > 50000) {
    state.saveState = 'error';
    onSaveStateChange();
    showToast('料理数が多すぎます。少し減らしてください');
    return;
  }

  const slotObj = MEAL_SLOTS.find((s) => s.id === ctx.mealType) || MEAL_SLOTS[1];
  const docId = `${user.uid}_${ctx.dateKey}_${ctx.mealType}`;
  const alreadyExists =
    Boolean(state.logsByDate[ctx.dateKey]?.[ctx.mealType]) || knownSavedDocIds.has(docId);

  const totals = sumNutrients(ctx.session.dishes);
  const mealTargets = computeTargets(ctx.profile, 'meal', ctx.mealType);
  const mealEval = evaluateNutrition(totals, mealTargets, { scope: 'meal', goal: ctx.profile.goal });

  const thumbUrls = [];
  let thumbBytes = 2;
  for (const p of ctx.session.photos || []) {
    const candidate = p.thumbnailUrl || p.imageUrl || '';
    if (!isSafeImageSrc(candidate) || candidate === PHOTO_PLACEHOLDER) continue;
    if (thumbBytes + candidate.length + 4 > 340000) break;
    thumbUrls.push(candidate);
    thumbBytes += candidate.length + 4;
  }

  const updatePayload = {
    mealTitle: ((ctx.session.mealTitle || '').trim() || `${slotObj.label}の記録`).slice(0, 120),
    imageUrl: thumbUrls[0] || PHOTO_PLACEHOLDER,
    photosJson: JSON.stringify(thumbUrls),
    dishesJson,
    totalCalories: clampNumber(Math.round(totals.calories), 0, 10000),
    totalProtein: clampNumber(Number(totals.protein.toFixed(1)), 0, 1000),
    totalFat: clampNumber(Number(totals.fat.toFixed(1)), 0, 1000),
    totalCarbs: clampNumber(Number(totals.carbs.toFixed(1)), 0, 2000),
    healthScore: clampNumber(Math.round(mealEval.score), 0, 100),
    updatedAt: serverTimestamp()
  };

  isSavingMeal = true;
  const isActiveSlot = () => state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType;
  if (isActiveSlot()) {
    state.saveState = 'saving';
    onSaveStateChange();
  }

  try {
    const ok = await upsertOwnerDoc({
      ref: doc(db, 'mealLogs', docId),
      docId,
      knownSet: knownSavedDocIds,
      alreadyExists,
      updatePayload,
      createPayload: {
        ownerId: user.uid,
        dateKey: ctx.dateKey,
        mealType: ctx.mealType,
        ...updatePayload,
        createdAt: serverTimestamp()
      },
      path: `mealLogs/${docId}`
    });

    if (isActiveSlot()) {
      if (ok) {
        state.currentSession.isSaved = true;
        state.saveState = 'saved';
      } else {
        state.saveState = 'error';
      }
      onSaveStateChange();
    }
    if (!ok) showToast('自動保存に失敗しました。「再試行」を押してください');
  } finally {
    isSavingMeal = false;
    if (queuedSaveContext) {
      const next = queuedSaveContext;
      queuedSaveContext = null;
      saveMealContext(next);
    }
  }
}

export async function deleteCurrentMeal(onAfterDelete) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return;
  cancelPendingAutoSave();
  const slotObj = MEAL_SLOTS.find((s) => s.id === state.activeMealType) || MEAL_SLOTS[1];
  const docId = `${user.uid}_${state.todayKey}_${state.activeMealType}`;
  const res = await deleteDocOfflineSafe({
    ref: doc(db, 'mealLogs', docId),
    docId,
    knownSet: knownSavedDocIds,
    path: `mealLogs/${docId}`
  });
  if (!res.ok) {
    showToast('削除に失敗しました');
    return;
  }
  state.currentSession = createEmptySession();
  state.saveState = 'idle';
  onAfterDelete();
  showToast(
    res.offline
      ? `${slotObj.label}の記録を削除しました（接続時に同期）`
      : `${slotObj.label}の記録を削除しました`
  );
}

export async function saveUserGoalProfile({ goal, gender, targetCalories }) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return;

  const profilePromise = setDoc(doc(db, 'userProfiles', user.uid), {
    ownerId: user.uid,
    goal,
    gender,
    targetCalories,
    updatedAt: serverTimestamp()
  });
  if (!navigator.onLine) {
    profilePromise.catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, `userProfiles/${user.uid}`)
    );
    showToast('目標設定を保存しました（接続時に同期）');
    return;
  }
  try {
    await profilePromise;
    showToast('目標設定を保存しました');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `userProfiles/${user.uid}`);
    showToast('設定の保存に失敗しました');
  }
}

// User barcode cache persistence
const deletingBarcodeIds = new Set();

export function instantiateDishFromSavedBarcode(item) {
  return {
    instanceId: `barcode_${item.barcode}_${Date.now()}`,
    foodId: null,
    barcode: item.barcode,
    name: item.name,
    category: item.category || '市販食品',
    unitLabel: item.unitLabel || '1個',
    ratio: 1.0,
    confidence: 1.0,
    baseNutrients: structuredClone(item.baseNutrients)
  };
}

export async function saveUserBarcode(barcode, dish) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved') return false;
  const code = String(barcode || '').replace(/[^\d]/g, '');
  if (!/^\d{8,14}$/.test(code) || !dish) return false;

  const cleanNutrients = sanitizeNutrientMap(dish.baseNutrients);
  const docId = `${user.uid}_${code}`;
  const alreadyExists = Boolean(state.userBarcodesByCode[code]) || knownBarcodeDocIds.has(docId);
  const updatePayload = {
    name: String(dish.name || `商品 (${code})`).trim().slice(0, 80) || `商品 (${code})`,
    category: String(dish.category || '市販食品').trim().slice(0, 40) || '市販食品',
    unitLabel: String(dish.unitLabel || '1個').trim().slice(0, 40) || '1個',
    nutrients: cleanNutrients,
    calories: cleanNutrients.calories,
    source: 'label_photo',
    updatedAt: serverTimestamp()
  };

  return upsertOwnerDoc({
    ref: doc(db, 'userBarcodes', docId),
    docId,
    knownSet: knownBarcodeDocIds,
    alreadyExists,
    updatePayload,
    createPayload: {
      ownerId: user.uid,
      barcode: code,
      ...updatePayload,
      createdAt: serverTimestamp()
    },
    path: `userBarcodes/${docId}`
  });
}

export async function deleteUserBarcode(item, btnEl = null) {
  const user = auth.currentUser;
  if (!user || state.authPhase !== 'approved' || !item?.barcode) return;
  const docId =
    typeof item.docId === 'string' && item.docId.startsWith(`${user.uid}_`)
      ? item.docId
      : `${user.uid}_${item.barcode}`;
  if (deletingBarcodeIds.has(docId)) return;
  deletingBarcodeIds.add(docId);
  if (btnEl) btnEl.disabled = true;

  const res = await deleteDocOfflineSafe({
    ref: doc(db, 'userBarcodes', docId),
    docId,
    knownSet: knownBarcodeDocIds,
    path: `userBarcodes/${docId}`,
    onFinally: () => deletingBarcodeIds.delete(docId)
  });
  if (!res.ok) {
    if (btnEl) btnEl.disabled = false;
    showToast('削除に失敗しました');
    return;
  }
  showToast(
    res.offline
      ? `「${item.name}」の記憶を削除しました（接続時に同期）`
      : `「${item.name}」の記憶を削除しました`
  );
}
