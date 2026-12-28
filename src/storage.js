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
  knownBarcodeDocIds,
  showToast
} from './state.js';

let onSaveStateChange = () => {};
export function setSaveStateListener(fn) {
  onSaveStateChange = typeof fn === 'function' ? fn : () => {};
}

// ==========================================================================
// Meal Log Auto-Save & Deletion
// ==========================================================================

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
  if (!ctx?.session?.dishes || ctx.session.dishes.length === 0) return;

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
  const logPath = `mealLogs/${docId}`;
  const alreadyExists =
    Boolean(state.logsByDate[ctx.dateKey]?.[ctx.mealType]) || knownSavedDocIds.has(docId);

  const totals = sumNutrients(ctx.session.dishes);
  const mealTargets = computeTargets(ctx.profile, 'meal', ctx.mealType);
  const mealEval = evaluateNutrition(totals, mealTargets, {
    scope: 'meal',
    goal: ctx.profile.goal
  });

  const safeTitle = ((ctx.session.mealTitle || '').trim() || `${slotObj.label}の記録`).slice(0, 120);

  const thumbUrls = [];
  let thumbBytes = 2;
  for (const p of ctx.session.photos || []) {
    const candidate = p.thumbnailUrl || p.imageUrl || '';
    if (!isSafeImageSrc(candidate) || candidate === PHOTO_PLACEHOLDER) continue;
    if (thumbBytes + candidate.length + 4 > 340000) break;
    thumbUrls.push(candidate);
    thumbBytes += candidate.length + 4;
  }
  const safeThumb = thumbUrls[0] || PHOTO_PLACEHOLDER;
  const photosJson = JSON.stringify(thumbUrls);

  const mutableFields = {
    mealTitle: safeTitle,
    imageUrl: safeThumb,
    photosJson,
    dishesJson,
    totalCalories: clampNumber(Math.round(totals.calories), 0, 10000),
    totalProtein: clampNumber(Number(totals.protein.toFixed(1)), 0, 1000),
    totalFat: clampNumber(Number(totals.fat.toFixed(1)), 0, 1000),
    totalCarbs: clampNumber(Number(totals.carbs.toFixed(1)), 0, 2000),
    healthScore: clampNumber(Math.round(mealEval.score), 0, 100),
    updatedAt: serverTimestamp()
  };
  const createPayload = {
    ownerId: user.uid,
    dateKey: ctx.dateKey,
    mealType: ctx.mealType,
    ...mutableFields,
    createdAt: serverTimestamp()
  };

  isSavingMeal = true;
  if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
    state.saveState = 'saving';
    onSaveStateChange();
  }

  const logRef = doc(db, 'mealLogs', docId);
  if (!alreadyExists) knownSavedDocIds.add(docId);
  const writePromise = alreadyExists ? updateDoc(logRef, mutableFields) : setDoc(logRef, createPayload);

  // With Firestore persistentLocalCache, awaiting writes while offline hangs until reconnect.
  if (!navigator.onLine) {
    writePromise.catch((err) => {
      if (!alreadyExists) knownSavedDocIds.delete(docId);
      handleFirestoreError(err, alreadyExists ? OperationType.UPDATE : OperationType.CREATE, logPath);
    });
    if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
      state.currentSession.isSaved = true;
      state.saveState = 'saved';
      onSaveStateChange();
    }
    isSavingMeal = false;
    if (queuedSaveContext) {
      const next = queuedSaveContext;
      queuedSaveContext = null;
      saveMealContext(next);
    }
    return;
  }

  try {
    await writePromise;
    knownSavedDocIds.add(docId);
    if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
      state.currentSession.isSaved = true;
      state.saveState = 'saved';
      onSaveStateChange();
    }
  } catch (err) {
    // Recover from cross-device or initial-snapshot race between create and update
    let recovered = false;
    if (!alreadyExists && err?.code === 'permission-denied') {
      try {
        await updateDoc(logRef, mutableFields);
        knownSavedDocIds.add(docId);
        recovered = true;
      } catch (retryErr) {
        err = retryErr;
      }
    } else if (alreadyExists && err?.code === 'not-found') {
      try {
        await setDoc(logRef, createPayload);
        knownSavedDocIds.add(docId);
        recovered = true;
      } catch (retryErr) {
        err = retryErr;
      }
    }

    if (recovered) {
      if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
        state.currentSession.isSaved = true;
        state.saveState = 'saved';
        onSaveStateChange();
      }
    } else {
      if (!alreadyExists) knownSavedDocIds.delete(docId);
      if (state.todayKey === ctx.dateKey && state.activeMealType === ctx.mealType) {
        state.saveState = 'error';
        onSaveStateChange();
      }
      showToast('自動保存に失敗しました。「再試行」を押してください');
      handleFirestoreError(err, alreadyExists ? OperationType.UPDATE : OperationType.CREATE, logPath);
    }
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
  const deletePromise = deleteDoc(doc(db, 'mealLogs', docId));
  if (!navigator.onLine) {
    deletePromise.catch((err) => handleFirestoreError(err, OperationType.DELETE, `mealLogs/${docId}`));
    knownSavedDocIds.delete(docId);
    state.currentSession = createEmptySession();
    state.saveState = 'idle';
    onAfterDelete();
    showToast(`${slotObj.label}の記録を削除しました（接続時に同期）`);
    return;
  }
  try {
    await deletePromise;
    knownSavedDocIds.delete(docId);
    state.currentSession = createEmptySession();
    state.saveState = 'idle';
    onAfterDelete();
    showToast(`${slotObj.label}の記録を削除しました`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `mealLogs/${docId}`);
    showToast('削除に失敗しました');
  }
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

// ==========================================================================
// User Barcode Cache Persistence (Firestore userBarcodes)
// ==========================================================================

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
  const ref = doc(db, 'userBarcodes', docId);
  const alreadyExists = Boolean(state.userBarcodesByCode[code]) || knownBarcodeDocIds.has(docId);

  const mutableFields = {
    name: String(dish.name || `商品 (${code})`).trim().slice(0, 80) || `商品 (${code})`,
    category: String(dish.category || '市販食品').trim().slice(0, 40) || '市販食品',
    unitLabel: String(dish.unitLabel || '1個').trim().slice(0, 40) || '1個',
    nutrients: cleanNutrients,
    calories: cleanNutrients.calories,
    source: 'label_photo',
    updatedAt: serverTimestamp()
  };
  const createPayload = {
    ownerId: user.uid,
    barcode: code,
    ...mutableFields,
    createdAt: serverTimestamp()
  };

  if (!alreadyExists) knownBarcodeDocIds.add(docId);
  const writePromise = alreadyExists ? updateDoc(ref, mutableFields) : setDoc(ref, createPayload);

  if (!navigator.onLine) {
    writePromise.catch((err) => {
      if (!alreadyExists) knownBarcodeDocIds.delete(docId);
      handleFirestoreError(
        err,
        alreadyExists ? OperationType.UPDATE : OperationType.CREATE,
        `userBarcodes/${docId}`
      );
    });
    return true;
  }

  try {
    await writePromise;
    knownBarcodeDocIds.add(docId);
    return true;
  } catch (err) {
    if (!alreadyExists && err?.code === 'permission-denied') {
      try {
        await updateDoc(ref, mutableFields);
        knownBarcodeDocIds.add(docId);
        return true;
      } catch (retryErr) {
        err = retryErr;
      }
    } else if (alreadyExists && err?.code === 'not-found') {
      try {
        await setDoc(ref, createPayload);
        knownBarcodeDocIds.add(docId);
        return true;
      } catch (retryErr) {
        err = retryErr;
      }
    }
    if (!alreadyExists) knownBarcodeDocIds.delete(docId);
    handleFirestoreError(
      err,
      alreadyExists ? OperationType.UPDATE : OperationType.CREATE,
      `userBarcodes/${docId}`
    );
    return false;
  }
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

  const delPromise = deleteDoc(doc(db, 'userBarcodes', docId));
  if (!navigator.onLine) {
    delPromise
      .catch((err) => handleFirestoreError(err, OperationType.DELETE, `userBarcodes/${docId}`))
      .finally(() => deletingBarcodeIds.delete(docId));
    knownBarcodeDocIds.delete(docId);
    showToast(`「${item.name}」の記憶を削除しました（接続時に同期）`);
    return;
  }
  try {
    await delPromise;
    knownBarcodeDocIds.delete(docId);
    showToast(`「${item.name}」の記憶を削除しました`);
  } catch (err) {
    if (btnEl) btnEl.disabled = false;
    handleFirestoreError(err, OperationType.DELETE, `userBarcodes/${docId}`);
    showToast('削除に失敗しました');
  } finally {
    deletingBarcodeIds.delete(docId);
  }
}
