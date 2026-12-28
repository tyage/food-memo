import { MEAL_SLOTS, buildSmartDemoFallback } from '../shared/nutritionData.js';
import { auth } from './firebase.js';
import {
  MAX_PHOTOS_PER_MEAL,
  state,
  els,
  syncUrlState,
  appendMealTitle,
  showToast
} from './state.js';
import { scheduleAutoSave, saveUserBarcode } from './storage.js';
import { renderAll } from './render.js';

let cameraModalBarcodeContext = null;
let activeLabelCaptureContext = null;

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
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          return {
            canvas,
            ctx,
            width: w,
            height: h,
            dataUrl: canvas.toDataURL('image/jpeg', quality)
          };
        };

        const full = renderToCanvas(1024, 0.84);
        const thumb = renderToCanvas(360, 0.68);

        const sampleData = full.ctx.getImageData(0, 0, full.width, full.height).data;
        let greenPx = 0;
        let warmPx = 0;
        let brightPx = 0;
        let totalSampled = 0;
        for (let i = 0; i < sampleData.length; i += 64) {
          const r = sampleData[i];
          const g = sampleData[i + 1];
          const b = sampleData[i + 2];
          totalSampled++;
          if (g > r + 14 && g > b + 12) greenPx++;
          if (r > g + 16 && r > b + 22) warmPx++;
          if ((r + g + b) / 3 > 175) brightPx++;
        }

        resolve({
          dataUrl: full.dataUrl,
          thumbnailUrl: thumb.dataUrl,
          base64: full.dataUrl.split(',')[1],
          mimeType: 'image/jpeg',
          colorHint: {
            greenRatio: greenPx / Math.max(1, totalSampled),
            warmRatio: warmPx / Math.max(1, totalSampled),
            brightRatio: brightPx / Math.max(1, totalSampled)
          }
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export async function handlePhotoFiles(fileList, barcodeCapture = null) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (files.length === 0 || !auth.currentUser || state.authPhase !== 'approved') return;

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
  let sawFallback = false;
  let sawRateLimit = false;
  let lastTitle = '';
  let cachedBarcodeDish = null;

  try {
    els.scanOverlay.hidden = false;
    const isOnline = navigator.onLine;
    const idToken = isOnline ? await auth.currentUser.getIdToken().catch(() => null) : null;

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

      const fallbackParams = {
        fileName: file.name || '',
        colorHint: prepared.colorHint,
        mealType: state.activeMealType
      };

      let result = null;
      if (isOnline && idToken) {
        try {
          const payload = {
            imageBase64: prepared.base64,
            mimeType: prepared.mimeType,
            fileName: file.name || '',
            colorHint: prepared.colorHint,
            mealType: slotObj.label,
            profile: state.profile
          };
          if (isBarcodeLabel) {
            payload.barcodeContext = {
              barcode: barcodeCapture.barcode,
              productNameHint: barcodeCapture.productNameHint || ''
            };
          }
          const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`
            },
            body: JSON.stringify(payload)
          });

          if (res.status === 401 || res.status === 403) {
            const errData = await res.json().catch(() => ({}));
            showToast(errData.error || '利用許可が必要です');
            break;
          }
          result = res.ok ? await res.json() : buildSmartDemoFallback(fallbackParams);
        } catch {
          result = buildSmartDemoFallback(fallbackParams);
        }
      } else {
        result = buildSmartDemoFallback(fallbackParams);
      }

      const isMulti = state.currentSession.photos.length > 0 || state.currentSession.dishes.length > 0;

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

      const newDishes = (result.dishes || []).map((d, dIdx) => ({
        ...d,
        ...(isBarcodeLabel && dIdx === 0 ? { barcode: barcodeCapture.barcode } : {}),
        instanceId: `${d.instanceId || 'dish'}_${Date.now()}_${idx}_${dIdx}`
      }));
      state.currentSession.dishes.push(...newDishes);
      addedDishCount += newDishes.length;

      if (isBarcodeLabel && result.mode === 'ai' && newDishes.length > 0) {
        const savedOk = await saveUserBarcode(barcodeCapture.barcode, newDishes[0]);
        if (savedOk) cachedBarcodeDish = newDishes[0];
      }

      const newTitle = (result.mealTitle || '').trim();
      if (newTitle) {
        lastTitle = newTitle;
        appendMealTitle(newTitle);
      }

      if (result.mode !== 'ai') {
        sawFallback = true;
        if (result.visionErrorStatus === 429) sawRateLimit = true;
      }
      state.currentSession.isFallback = state.currentSession.isFallback || result.mode !== 'ai';
      state.currentSession.customAiAdvice =
        !isMulti && targetFiles.length === 1 ? result.customAiAdvice || null : null;
    }

    if (addedPhotos > 0 || addedDishCount > 0) {
      if (state.activeScope === 'daily') {
        state.activeScope = 'meal';
        syncUrlState();
      }
      renderAll();
      scheduleAutoSave(0);

      if (!navigator.onLine) {
        showToast('オフラインのため簡易推定で追加し、ローカルに保存しました');
      } else if (sawRateLimit) {
        showToast('AI解析が混み合っているため簡易推定で追加しました。メニューを調整できます');
      } else if (sawFallback) {
        showToast('簡易推定でメニューを追加しました。必要に応じて調整してください');
      } else if (cachedBarcodeDish) {
        const kcal = Math.round(cachedBarcodeDish.baseNutrients?.calories || 0);
        showToast(`「${cachedBarcodeDish.name}」を追加し、バーコードを記憶しました（${kcal} kcal）`);
      } else if (addedPhotos > 1) {
        showToast(`写真${addedPhotos}枚から${addedDishCount}品を追加し、自動保存しました`);
      } else {
        showToast(`「${lastTitle || '食事'}」を追加し、自動保存しました`);
      }
    } else {
      renderAll();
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
  const isTouchMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (isTouchMobile) {
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputCamera.click();
    }
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputGallery.click();
    }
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
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputGallery.click();
    }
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
  els.btnTriggerUpload.addEventListener('click', () => {
    activeLabelCaptureContext = null;
    els.fileInputGallery.click();
  });
  els.btnCloseCamera.addEventListener('click', closeCameraModal);
  els.btnFallbackFile.addEventListener('click', () => {
    const capture = cameraModalBarcodeContext;
    closeCameraModal();
    if (capture) {
      activeLabelCaptureContext = capture;
      els.fileInputBarcodeLabel.click();
    } else {
      activeLabelCaptureContext = null;
      els.fileInputGallery.click();
    }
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

  els.fileInputGallery.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length > 0) handlePhotoFiles(files, null);
    e.target.value = '';
  });

  els.fileInputCamera.addEventListener('change', (e) => {
    const files = e.target.files;
    if (files && files.length > 0) handlePhotoFiles(files, null);
    e.target.value = '';
  });

  els.fileInputBarcodeLabel.addEventListener('change', (e) => {
    const files = e.target.files;
    const capture = activeLabelCaptureContext;
    activeLabelCaptureContext = null;
    if (files && files.length > 0) handlePhotoFiles(files, capture);
    e.target.value = '';
  });
}
