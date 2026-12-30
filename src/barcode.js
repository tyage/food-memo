import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import { auth } from './firebase.js';
import { lookupBarcodeApi } from './api.js';
import { el, showToast } from './dom.js';
import { state, els, appendMealTitle } from './state.js';
import {
  scheduleAutoSave,
  instantiateDishFromSavedBarcode,
  deleteUserBarcode
} from './storage.js';
import { renderAll } from './render.js';
import { openCameraModal } from './photos.js';

const SCAN_COOLDOWN_MS = 2500;

let barcodeStream = null;
let barcodeZxingControls = null;
let barcodeDetectTimer = null;
let isLookingUpBarcode = false;
let pendingBarcodeIssue = null;
let lastScannedCode = '';
let lastScannedAt = 0;

function addBarcodeDishToSession(dish, toastMessage) {
  state.currentSession.dishes.push(dish);
  state.currentSession.isSaved = false;
  appendMealTitle(dish.name);
  renderAll();
  scheduleAutoSave(0);
  showToast(toastMessage);

  // Keep modal open for continuous scanning; reset manual input & issue box
  pendingBarcodeIssue = null;
  els.barcodeNotfoundBox.hidden = true;
  els.barcodeManualInput.value = '';
  els.barcodeStatus.textContent = barcodeStream
    ? `${toastMessage}（続けて読み取れます）`
    : toastMessage;
}

export function renderSavedBarcodesList() {
  const items = state.userBarcodesList || [];
  els.barcodeSavedSection.hidden = items.length === 0;
  if (items.length === 0) {
    els.barcodeSavedList.replaceChildren();
    return;
  }

  const rows = items.slice(0, 30).map((item) => {
    const btnDel = el(
      'button',
      {
        type: 'button',
        className: 'btn-text btn-danger-text',
        'aria-label': `${item.name}の記憶を削除`,
        onClick: () => deleteUserBarcode(item, btnDel)
      },
      '削除'
    );

    return el(
      'div',
      { className: 'barcode-saved-row' },
      el(
        'div',
        { className: 'barcode-saved-info' },
        el('div', { className: 'barcode-saved-name' }, item.name),
        el('div', { className: 'barcode-saved-meta tabular' }, `${item.calories} kcal ・ ${item.unitLabel}`)
      ),
      el(
        'div',
        { className: 'barcode-saved-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            onClick: () => {
              const dish = instantiateDishFromSavedBarcode(item);
              addBarcodeDishToSession(
                dish,
                `「${dish.name}」を追加しました（${item.calories} kcal）`
              );
            }
          },
          '追加'
        ),
        btnDel
      )
    );
  });
  els.barcodeSavedList.replaceChildren(...rows);
}

function stopBarcodeCamera() {
  if (barcodeDetectTimer) {
    clearInterval(barcodeDetectTimer);
    barcodeDetectTimer = null;
  }
  if (barcodeZxingControls) {
    try {
      barcodeZxingControls.stop();
    } catch {
      /* ignore */
    }
    barcodeZxingControls = null;
  }
  if (barcodeStream) {
    barcodeStream.getTracks().forEach((t) => t.stop());
    barcodeStream = null;
  }
  els.barcodeVideo.srcObject = null;
}

export function closeBarcodeModal() {
  stopBarcodeCamera();
  isLookingUpBarcode = false;
  pendingBarcodeIssue = null;
  lastScannedCode = '';
  lastScannedAt = 0;
  els.barcodeModal.hidden = true;
}

function showBarcodeIssue({ barcode, message, previewText = '', productNameHint = '', rawDish = null }) {
  pendingBarcodeIssue = { barcode, productNameHint, rawDish };
  els.barcodeNotfoundMsg.textContent = message;
  els.barcodeIssuePreview.textContent = previewText;
  els.barcodeIssuePreview.hidden = !previewText;
  els.btnBarcodeUseRaw.hidden = !rawDish;
  els.barcodeNotfoundBox.hidden = false;
}

export async function lookupBarcode(rawCode, { fromCamera = false } = {}) {
  const code = String(rawCode || '').replace(/[^\d]/g, '');
  if (!/^\d{8,14}$/.test(code)) {
    showToast('バーコード番号（8〜14桁の数字）を入力してください');
    return;
  }
  if (!auth.currentUser || state.authPhase !== 'approved' || isLookingUpBarcode) return;

  const now = Date.now();
  if (fromCamera && code === lastScannedCode && now - lastScannedAt < SCAN_COOLDOWN_MS) {
    return;
  }
  lastScannedCode = code;
  lastScannedAt = now;

  // 1. Check user's Firestore barcode cache first (instant & works offline)
  const cached = state.userBarcodesByCode[code];
  if (cached) {
    const dish = instantiateDishFromSavedBarcode(cached);
    addBarcodeDishToSession(
      dish,
      `「${dish.name}」を追加しました（記憶済み・${cached.calories} kcal）`
    );
    return;
  }

  if (!navigator.onLine) {
    els.barcodeStatus.textContent =
      'オフラインのため未記憶のバーコードは検索できません。記憶済みの商品から追加してください';
    return;
  }

  isLookingUpBarcode = true;
  pendingBarcodeIssue = null;
  els.barcodeManualInput.value = code;
  els.barcodeNotfoundBox.hidden = true;
  els.barcodeStatus.textContent = `商品情報を検索しています… (${code})`;
  els.btnBarcodeSearch.disabled = true;

  try {
    const res = await lookupBarcodeApi(code);
    if (res.status === 401 || res.status === 403) {
      showToast(res.data?.error || '利用許可が必要です');
      closeBarcodeModal();
      return;
    }

    const data = res.data || { found: false };
    if (res.ok && data.found && data.dish) {
      const kcal = Math.round(data.dish.baseNutrients?.calories || 0);

      if (data.missingNutrition) {
        els.barcodeStatus.textContent = '栄養成分が未登録のため、成分表示ラベルを撮影してください';
        showBarcodeIssue({
          barcode: code,
          productNameHint: data.dish.name,
          message: `「${data.dish.name}」はOpen Food Factsに栄養成分が未登録です。成分表示を撮ると次からはバーコードだけで追加できます。`
        });
        return;
      }

      if (data.dataQualityWarning) {
        const n = data.dish.baseNutrients || {};
        els.barcodeStatus.textContent = '登録データに異常の可能性があります';
        showBarcodeIssue({
          barcode: code,
          productNameHint: data.dish.name,
          rawDish: data.dish,
          message: `「${data.dish.name}」のOpen Food Factsデータに異常の可能性があります（${data.dataQualityWarning}）。成分表示ラベルを撮って記憶することをおすすめします。`,
          previewText: `登録値: ${kcal} kcal / P ${Number(n.protein || 0).toFixed(1)}g  F ${Number(n.fat || 0).toFixed(1)}g  C ${Number(n.carbs || 0).toFixed(1)}g`
        });
        return;
      }

      addBarcodeDishToSession(
        data.dish,
        `「${data.dish.name}」を追加しました（${kcal} kcal）`
      );
      return;
    }

    els.barcodeStatus.textContent = '別のバーコードを読み取るか、成分表示を撮影してください';
    showBarcodeIssue({
      barcode: code,
      message: `バーコード（${code}）の商品データが見つかりませんでした。パッケージの栄養成分表示を撮ると次からはバーコードだけで追加できます。`
    });
  } catch (err) {
    console.error('Barcode lookup error:', err);
    els.barcodeStatus.textContent = '検索に失敗しました。通信状況を確認して再度お試しください';
  } finally {
    isLookingUpBarcode = false;
    els.btnBarcodeSearch.disabled = false;
  }
}

export async function openBarcodeModal() {
  if (!auth.currentUser || state.authPhase !== 'approved') return;

  pendingBarcodeIssue = null;
  lastScannedCode = '';
  lastScannedAt = 0;
  els.barcodeModal.hidden = false;
  els.barcodeNotfoundBox.hidden = true;
  els.barcodeIssuePreview.hidden = true;
  els.btnBarcodeUseRaw.hidden = true;
  els.barcodeManualInput.value = '';
  els.barcodeStatus.textContent = 'カメラを起動しています…';
  els.barcodeVideoWrap.hidden = false;
  isLookingUpBarcode = false;
  renderSavedBarcodesList();

  if (!navigator.mediaDevices?.getUserMedia) {
    els.barcodeVideoWrap.hidden = true;
    els.barcodeStatus.textContent = 'カメラが使えないため、下の欄から番号を入力してください';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });
    if (els.barcodeModal.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    barcodeStream = stream;
    els.barcodeVideo.srcObject = stream;
    await els.barcodeVideo.play().catch(() => {});
    els.barcodeStatus.textContent = 'バーコードを枠内に映してください（連続読み取り対応）';

    // Prefer native BarcodeDetector when available (Chrome/Android), fall back to ZXing (iOS Safari)
    if (typeof window.BarcodeDetector === 'function') {
      try {
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e']
        });
        barcodeDetectTimer = setInterval(async () => {
          if (isLookingUpBarcode || els.barcodeModal.hidden || els.barcodeVideo.readyState < 2) {
            return;
          }
          try {
            const barcodes = await detector.detect(els.barcodeVideo);
            const hit = barcodes.find((b) => /^\d{8,14}$/.test(b.rawValue || ''));
            if (hit) lookupBarcode(hit.rawValue, { fromCamera: true });
          } catch {
            /* ignore single-frame detection errors */
          }
        }, 180);
        return;
      } catch {
        /* fall through to ZXing */
      }
    }

    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E
    ]);
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 180 });
    barcodeZxingControls = await reader.decodeFromStream(stream, els.barcodeVideo, (result) => {
      if (!result || isLookingUpBarcode || els.barcodeModal.hidden) return;
      const text = result.getText ? result.getText() : String(result);
      if (/^\d{8,14}$/.test(text)) {
        lookupBarcode(text, { fromCamera: true });
      }
    });
  } catch (err) {
    console.error('Barcode camera error:', err);
    stopBarcodeCamera();
    els.barcodeVideoWrap.hidden = true;
    els.barcodeStatus.textContent =
      'カメラを起動できませんでした。番号を手入力するか、成分表示を撮影してください';
  }
}

export function initBarcodeUI() {
  els.btnTriggerBarcode.addEventListener('click', openBarcodeModal);
  els.btnCloseBarcode.addEventListener('click', closeBarcodeModal);
  els.barcodeManualForm.addEventListener('submit', (e) => {
    e.preventDefault();
    lookupBarcode(els.barcodeManualInput.value, { fromCamera: false });
  });
  els.btnBarcodePhotoLabel.addEventListener('click', () => {
    const capture = pendingBarcodeIssue
      ? {
          barcode: pendingBarcodeIssue.barcode,
          productNameHint: pendingBarcodeIssue.productNameHint || ''
        }
      : null;
    closeBarcodeModal();
    openCameraModal(capture);
  });
  els.btnBarcodeUseRaw.addEventListener('click', () => {
    const rawDish = pendingBarcodeIssue?.rawDish;
    if (!rawDish) return;
    const kcal = Math.round(rawDish.baseNutrients?.calories || 0);
    addBarcodeDishToSession(
      rawDish,
      `「${rawDish.name}」を追加しました（${kcal} kcal）`
    );
  });
}
