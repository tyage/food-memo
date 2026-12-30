import { MEAL_SLOTS } from '../shared/nutritionData.js';
import { auth } from './firebase.js';
import { analyzeMealImage } from './api.js';
import { showToast } from './dom.js';
import { MAX_PHOTOS_PER_MEAL, state, els, syncUrlState, appendMealTitle } from './state.js';
import { scheduleAutoSave, saveUserBarcode } from './storage.js';
import { renderAll } from './render.js';

let cameraModalBarcodeContext = null;
let activeLabelCaptureContext = null;

function triggerFilePicker(capture, preferCamera = false) {
  if (capture) {
    activeLabelCaptureContext = capture;
    els.fileInputBarcodeLabel.click();
    return;
  }
  activeLabelCaptureContext = null;
  (preferCamera ? els.fileInputCamera : els.fileInputGallery).click();
}

function prepareImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('画像の解析に失敗しました'));
      img.onload = () => {
        const renderToCanvas = (maxDim, quality) => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', quality);
        };

        const dataUrl = renderToCanvas(1024, 0.84);
        const thumbnailUrl = renderToCanvas(360, 0.68);
        resolve({
          dataUrl,
          thumbnailUrl,
          base64: dataUrl.split(',')[1],
          mimeType: 'image/jpeg'
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function analyzeSinglePhoto({ prepared, slotLabel, barcodeCapture }) {
  const payload = {
    imageBase64: prepared.base64,
    mimeType: prepared.mimeType,
    mealType: slotLabel,
    profile: state.profile,
    ...(barcodeCapture?.barcode
      ? {
          barcodeContext: {
            barcode: barcodeCapture.barcode,
            productNameHint: barcodeCapture.productNameHint || ''
          }
        }
      : {})
  };
  const res = await analyzeMealImage(payload);
  if (!res.ok || !res.data?.dishes?.length) {
    return {
      error: res.data?.error || '写真の解析に失敗しました。別の写真でお試しください',
      fatal: res.status === 401 || res.status === 403 || res.status === 429 || res.status === 503
    };
  }
  return { result: res.data };
}

export async function handlePhotoFiles(fileList, barcodeCapture = null) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0 || !auth.currentUser || state.authPhase !== 'approved') return;

  if (!navigator.onLine) {
    showToast('オフラインのため写真のAI解析ができません。オンライン時にお試しください');
    return;
  }

  const isBarcodeLabel = Boolean(barcodeCapture?.barcode);
  const remainingSlots = MAX_PHOTOS_PER_MEAL - state.currentSession.photos.length;
  if (!isBarcodeLabel && remainingSlots <= 0) {
    showToast(`写真は1食につき最大${MAX_PHOTOS_PER_MEAL}枚までです`);
    return;
  }
  const targetFiles = isBarcodeLabel ? files.slice(0, 1) : files.slice(0, remainingSlots);
  if (!isBarcodeLabel && files.length > remainingSlots) {
    showToast(`上限（${MAX_PHOTOS_PER_MEAL}枚）に合わせて${targetFiles.length}枚を解析します`);
  }

  const slotObj = MEAL_SLOTS.find((s) => s.id === state.activeMealType) || MEAL_SLOTS[1];
  let addedPhotos = 0;
  let addedDishCount = 0;
  let lastTitle = '';
  let cachedBarcodeDish = null;
  let lastError = '';

  try {
    els.scanOverlay.hidden = false;

    for (let idx = 0; idx < targetFiles.length; idx++) {
      const file = targetFiles[idx];
      els.scanOverlayLabel.textContent = isBarcodeLabel
        ? '成分表示を読み取っています…'
        : targetFiles.length > 1
          ? `写真を解析しています… (${idx + 1}/${targetFiles.length})`
          : '写真を解析しています…';

      const prepared = await prepareImageFile(file);
      if (!isBarcodeLabel || state.currentSession.photos.length === 0) {
        els.mealPhotoImg.src = prepared.dataUrl;
      }

      const { result, error, fatal } = await analyzeSinglePhoto({
        prepared,
        slotLabel: slotObj.label,
        barcodeCapture
      });
      if (error) {
        lastError = error;
        if (fatal) break;
        continue;
      }

      if (state.currentSession.photos.length < MAX_PHOTOS_PER_MEAL) {
        state.currentSession.photos.push({
          id: `photo_${Date.now()}_${idx}`,
          imageUrl: prepared.dataUrl,
          thumbnailUrl: prepared.thumbnailUrl
        });
        state.currentSession.activePhotoIndex = state.currentSession.photos.length - 1;
        addedPhotos++;
      }
      state.currentSession.isSaved = false;

      const newDishes = result.dishes.map((d, dIdx) => ({
        ...d,
        ...(isBarcodeLabel && dIdx === 0 ? { barcode: barcodeCapture.barcode } : {}),
        instanceId: `${d.instanceId || 'dish'}_${Date.now()}_${idx}_${dIdx}`
      }));
      state.currentSession.dishes.push(...newDishes);
      addedDishCount += newDishes.length;

      if (isBarcodeLabel && newDishes.length > 0) {
        const savedOk = await saveUserBarcode(barcodeCapture.barcode, newDishes[0]);
        if (savedOk) cachedBarcodeDish = newDishes[0];
      }

      const newTitle = (result.mealTitle || '').trim();
      if (newTitle) {
        lastTitle = newTitle;
        appendMealTitle(newTitle);
      }
    }

    if (addedPhotos > 0 || addedDishCount > 0) {
      if (state.activeScope === 'daily') {
        state.activeScope = 'meal';
        syncUrlState();
      }
      renderAll();
      scheduleAutoSave(0);

      if (cachedBarcodeDish) {
        const kcal = Math.round(cachedBarcodeDish.baseNutrients?.calories || 0);
        showToast(`「${cachedBarcodeDish.name}」を追加し、バーコードを記憶しました（${kcal} kcal）`);
      } else if (addedPhotos > 1) {
        showToast(`写真${addedPhotos}枚から${addedDishCount}品を追加し、自動保存しました`);
      } else {
        showToast(`「${lastTitle || '食事'}」を追加し、自動保存しました`);
      }
    } else {
      renderAll();
      if (lastError) showToast(lastError);
    }
  } catch (err) {
    console.error(err);
    renderAll();
    showToast('写真の解析に失敗しました。別の写真でお試しください');
  } finally {
    els.scanOverlay.hidden = true;
    els.scanOverlayLabel.textContent = '写真を解析しています…';
  }
}

export async function openCameraModal(barcodeCapture = null) {
  const capture = barcodeCapture?.barcode ? barcodeCapture : null;
  if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    triggerFilePicker(capture, true);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    triggerFilePicker(capture, false);
    return;
  }
  try {
    state.cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false
    });
    cameraModalBarcodeContext = capture;
    els.cameraVideo.srcObject = state.cameraStream;
    els.cameraModal.hidden = false;
  } catch {
    triggerFilePicker(capture, false);
  }
}

export function closeCameraModal() {
  if (state.cameraStream) {
    state.cameraStream.getTracks().forEach((t) => t.stop());
    state.cameraStream = null;
  }
  cameraModalBarcodeContext = null;
  els.cameraVideo.srcObject = null;
  els.cameraModal.hidden = true;
}

export function initPhotoUI() {
  els.btnTriggerCamera.addEventListener('click', () => openCameraModal(null));
  els.btnTriggerUpload.addEventListener('click', () => triggerFilePicker(null, false));
  els.btnCloseCamera.addEventListener('click', closeCameraModal);
  els.btnFallbackFile.addEventListener('click', () => {
    const capture = cameraModalBarcodeContext;
    closeCameraModal();
    triggerFilePicker(capture, false);
  });

  els.btnSnapPhoto.addEventListener('click', () => {
    const video = els.cameraVideo;
    if (!video.videoWidth) return;
    const capture = cameraModalBarcodeContext;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    closeCameraModal();
    canvas.toBlob(
      (blob) => {
        if (blob) {
          const file = new File([blob], `camera-meal-${Date.now()}.jpg`, { type: 'image/jpeg' });
          handlePhotoFiles([file], capture);
        }
      },
      'image/jpeg',
      0.9
    );
  });

  for (const input of [els.fileInputGallery, els.fileInputCamera]) {
    input.addEventListener('change', (e) => {
      if (e.target.files?.length) handlePhotoFiles(e.target.files, null);
      e.target.value = '';
    });
  }

  els.fileInputBarcodeLabel.addEventListener('change', (e) => {
    const capture = activeLabelCaptureContext;
    activeLabelCaptureContext = null;
    if (e.target.files?.length) handlePhotoFiles(e.target.files, capture);
    e.target.value = '';
  });
}
