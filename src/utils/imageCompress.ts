import { SCHEMA_LIMITS } from '../types';

/**
 * Compresses a pasted or uploaded image File/Blob into a bounded base64 JPEG/WebP data URI
 * so it remains lightweight and strictly within Firestore blueprint boundaries.
 */
export async function compressImageFile(file: Blob): Promise<string> {
  const bitmap = await loadImageBitmap(file);
  const maxDim = 1080;
  let { width, height } = bitmap;

  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('無法初始化圖片壓縮畫布');
  }

  // Fill white background in case source PNG has transparency before JPEG compression
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);

  const qualities = [0.78, 0.62, 0.45, 0.3];
  for (const q of qualities) {
    const dataUrl = canvas.toDataURL('image/jpeg', q);
    if (dataUrl.length <= SCHEMA_LIMITS.MEDIA_SRC_MAX - 5000) {
      return dataUrl;
    }
  }

  // Fallback scale-down if still oversized
  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = Math.max(1, Math.round(width * 0.6));
  smallCanvas.height = Math.max(1, Math.round(height * 0.6));
  const sCtx = smallCanvas.getContext('2d');
  if (!sCtx) {
    throw new Error('圖片過大，無法壓縮至安全大小');
  }
  sCtx.fillStyle = '#ffffff';
  sCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
  sCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
  const finalUrl = smallCanvas.toDataURL('image/jpeg', 0.5);
  if (finalUrl.length > SCHEMA_LIMITS.MEDIA_SRC_MAX) {
    throw new Error('圖片壓縮後仍超過大小上限，請改用較小圖片或圖片連結');
  }
  return finalUrl;
}

function loadImageBitmap(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('無法讀取圖片內容'));
    };
    img.src = url;
  });
}
