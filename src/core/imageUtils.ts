export interface ProcessedImage {
  blob: Blob;
  mimeType: string;
  ext: string;
  width?: number;
  height?: number;
}

const MAX_DIMENSION = 1920;

function mimeToExt(mime: string): string {
  switch (mime) {
    case 'image/webp':
      return 'webp';
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/gif':
      return 'gif';
    case 'image/svg+xml':
      return 'svg';
    default:
      return 'png';
  }
}

/**
 * Compresses oversized images gently (keeping gifs/svgs lossless) and reads pixel dimensions.
 * Gracefully falls back to raw blob in environments without Canvas (e.g. jsdom unit tests).
 */
export async function processImageFile(file: Blob): Promise<ProcessedImage> {
  const rawMime = file.type || 'image/png';
  if (rawMime === 'image/gif' || rawMime === 'image/svg+xml' || typeof document === 'undefined') {
    return {
      blob: file,
      mimeType: rawMime,
      ext: mimeToExt(rawMime),
    };
  }

  try {
    // Prefer zero-copy Blob ObjectURL over Base64 DataURL to avoid 2.6x RAM spikes on large photos
    const objectUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : await blobToDataUrl(file);
    let img: HTMLImageElement;
    try {
      img = await loadHtmlImage(objectUrl);
    } finally {
      if (objectUrl.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    }
    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;

    if (!origW || !origH) {
      return { blob: file, mimeType: rawMime, ext: mimeToExt(rawMime) };
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(origW, origH));
    const targetW = Math.round(origW * scale);
    const targetH = Math.round(origH * scale);

    // If image is already compact (< 600KB) and within max dimension, keep original bytes
    if (scale === 1 && file.size < 600 * 1024) {
      return {
        blob: file,
        mimeType: rawMime,
        ext: mimeToExt(rawMime),
        width: origW,
        height: origH,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { blob: file, mimeType: rawMime, ext: mimeToExt(rawMime), width: origW, height: origH };
    }

    ctx.drawImage(img, 0, 0, targetW, targetH);
    const preferredMime = 'image/webp';
    const encoded = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, preferredMime, 0.86)
    );

    if (encoded && encoded.size > 0 && encoded.size < file.size) {
      return {
        blob: encoded,
        mimeType: encoded.type || preferredMime,
        ext: mimeToExt(encoded.type || preferredMime),
        width: targetW,
        height: targetH,
      };
    }

    return {
      blob: file,
      mimeType: rawMime,
      ext: mimeToExt(rawMime),
      width: origW,
      height: origH,
    };
  } catch {
    return {
      blob: file,
      mimeType: rawMime,
      ext: mimeToExt(rawMime),
    };
  }
}

export function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}
