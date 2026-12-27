/**
 * Neural background removal + tight transparent trim pipeline for Disney enamel pins.
 *
 * Calls server-side POST /api/pin-cutout (ISNet neural segmentation via
 * @imgly/background-removal-node) so pins held in hands, pinned to corkboards,
 * lanyards, velvet, tables, or backing cards are cleanly cut out with pixel-accurate
 * transparency, then tightly auto-trimmed and encoded as compact transparent WebP/PNG.
 */

export interface PinCutoutOptions {
  maxDim?: number;
  paddingRatio?: number;
  /** 'fast' uses quantized ISNet (~1.5s), 'high' uses FP16 ISNet for finer detail */
  quality?: 'fast' | 'high';
  /** Re-run background removal even if image already appears partially transparent */
  force?: boolean;
}

let cachedWebpAlphaSupport: boolean | null = null;

function supportsWebpDataUrl(): boolean {
  if (cachedWebpAlphaSupport !== null) return cachedWebpAlphaSupport;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    cachedWebpAlphaSupport = c.toDataURL('image/webp', 0.9).startsWith('data:image/webp');
  } catch {
    cachedWebpAlphaSupport = false;
  }
  return cachedWebpAlphaSupport;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for cutout'));
    img.src = src;
  });
}

/**
 * Checks whether an image data URL already has genuine transparent cutout borders.
 */
export async function hasAlphaTransparency(dataUrl: string): Promise<boolean> {
  if (!dataUrl || dataUrl.startsWith('data:image/jpeg') || /^https?:\/\//i.test(dataUrl)) {
    return false;
  }
  try {
    const img = await loadImage(dataUrl);
    const w = Math.min(96, img.width);
    const h = Math.min(96, img.height);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let transparentBorder = 0;
    let totalBorder = 0;
    // Check all 4 borders + 4 corner quadrants
    for (let x = 0; x < w; x += 1) {
      for (const y of [0, 1, 2, h - 3, h - 2, h - 1]) {
        totalBorder += 1;
        if (d[(y * w + x) * 4 + 3] < 32) transparentBorder += 1;
      }
    }
    for (let y = 3; y < h - 3; y += 1) {
      for (const x of [0, 1, 2, w - 3, w - 2, w - 1]) {
        totalBorder += 1;
        if (d[(y * w + x) * 4 + 3] < 32) transparentBorder += 1;
      }
    }
    return transparentBorder / Math.max(1, totalBorder) > 0.45;
  } catch {
    return false;
  }
}

/**
 * Tightly trims transparent margins around a cutout image and encodes as compact
 * transparent WebP (or PNG fallback) centered in a clean square frame.
 */
export async function trimTransparentImage(
  sourceUrl: string,
  paddingRatio = 0.04,
  maxDim = 640
): Promise<string> {
  let img: HTMLImageElement;
  try {
    img = await loadImage(sourceUrl);
  } catch {
    return sourceUrl;
  }

  const w = Math.max(1, img.width);
  const h = Math.max(1, img.height);
  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceUrl;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    return sourceUrl;
  }
  const data = imageData.data;

  // Harden semi-transparent background haze/halos around metal rims so no smoky background remains
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  let opaqueCount = 0;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const a = data[p + 3];
      let cleanedAlpha: number;
      if (a < 72) {
        cleanedAlpha = 0;
      } else if (a > 175) {
        cleanedAlpha = 255;
      } else {
        cleanedAlpha = Math.round(((a - 72) / (175 - 72)) * 255);
      }
      data[p + 3] = cleanedAlpha;
      if (cleanedAlpha === 0) {
        data[p] = 0;
        data[p + 1] = 0;
        data[p + 2] = 0;
      } else {
        opaqueCount += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);

  // Safety guard: if neural mask returned practically empty (< 2.5% pixels), abort trim
  if (opaqueCount < w * h * 0.025 || maxX <= minX || maxY <= minY) {
    return '';
  }

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const pad = Math.max(4, Math.round(Math.max(bw, bh) * paddingRatio));
  const side = Math.min(maxDim, Math.max(bw, bh) + pad * 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = side;
  outCanvas.height = side;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return sourceUrl;

  outCtx.clearRect(0, 0, side, side);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';

  const drawScale = Math.min((side - pad * 2) / bw, (side - pad * 2) / bh);
  const dw = Math.max(1, Math.round(bw * drawScale));
  const dh = Math.max(1, Math.round(bh * drawScale));
  const dx = Math.round((side - dw) / 2);
  const dy = Math.round((side - dh) / 2);

  outCtx.drawImage(work, minX, minY, bw, bh, dx, dy, dw, dh);

  if (supportsWebpDataUrl()) {
    return outCanvas.toDataURL('image/webp', 0.9);
  }
  return outCanvas.toDataURL('image/png');
}

/**
 * Fast client-only transparent resize (preserves alpha channel without calling server).
 */
export async function resizeTransparentCutout(
  cutoutUrl: string,
  maxDim = 280
): Promise<string> {
  const trimmed = await trimTransparentImage(cutoutUrl, 0.04, maxDim);
  return trimmed || cutoutUrl;
}

/**
 * Composites a tightly-trimmed transparent pin cutout onto a crisp studio-white square JPEG
 * so the enamel pin fills ~92% of the frame with zero background clutter for vision & reverse-image search.
 */
export async function compositeCutoutOnWhite(
  cutoutUrl: string,
  maxDim = 1024,
  quality = 0.86
): Promise<string | null> {
  if (!cutoutUrl || !(await hasAlphaTransparency(cutoutUrl))) return null;
  try {
    const img = await loadImage(cutoutUrl);
    if (!img.width || !img.height) return null;
    const side = Math.min(maxDim, Math.max(img.width, img.height, 512));
    const pad = Math.round(side * 0.05);
    const canvas = document.createElement('canvas');
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, side, side);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min((side - pad * 2) / img.width, (side - pad * 2) / img.height);
    const dw = Math.max(1, Math.round(img.width * scale));
    const dh = Math.max(1, Math.round(img.height * scale));
    const dx = Math.round((side - dw) / 2);
    const dy = Math.round((side - dh) / 2);
    ctx.drawImage(img, dx, dy, dw, dh);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return null;
  }
}

/**
 * Downscales a data URL into a clean upload payload for fast neural segmentation.
 */
async function prepareCutoutUpload(sourceUrl: string, maxDim = 640): Promise<string> {
  const img = await loadImage(sourceUrl);
  if (!img.width || !img.height) {
    throw new Error('Image has invalid dimensions');
  }
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(24, Math.round(img.width * scale));
  const h = Math.max(24, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return sourceUrl;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', 0.84);
}

/**
 * Lightweight offline-only fallback if user is completely offline in the parks.
 */
async function offlineBorderFallback(sourceUrl: string, maxDim: number, paddingRatio: number): Promise<string> {
  if (/^https?:\/\//i.test(sourceUrl)) return sourceUrl;
  let img: HTMLImageElement;
  try {
    img = await loadImage(sourceUrl);
  } catch {
    return sourceUrl;
  }

  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(16, Math.round(img.width * scale));
  const h = Math.max(16, Math.round(img.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceUrl;

  ctx.drawImage(img, 0, 0, w, h);
  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    return sourceUrl;
  }

  const data = imageData.data;
  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  for (const p of corners) {
    rSum += data[p];
    gSum += data[p + 1];
    bSum += data[p + 2];
  }
  const br = rSum / 4;
  const bg = gSum / 4;
  const bb = bSum / 4;

  const n = w * h;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  const tolSq = 48 * 48;

  const trySeed = (idx: number) => {
    if (visited[idx]) return;
    const p = idx * 4;
    const dSq =
      (data[p] - br) * (data[p] - br) +
      (data[p + 1] - bg) * (data[p + 1] - bg) +
      (data[p + 2] - bb) * (data[p + 2] - bb);
    if (dSq < tolSq) {
      visited[idx] = 1;
      queue[qt++] = idx;
    }
  };

  for (let x = 0; x < w; x += 1) {
    trySeed(x);
    trySeed((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y += 1) {
    trySeed(y * w);
    trySeed(y * w + w - 1);
  }

  while (qh < qt) {
    const cur = queue[qh++];
    data[cur * 4 + 3] = 0;
    const x = cur % w;
    const y = (cur - x) / w;
    if (x > 0) trySeed(cur - 1);
    if (x < w - 1) trySeed(cur + 1);
    if (y > 0) trySeed(cur - w);
    if (y < h - 1) trySeed(cur + w);
  }

  ctx.putImageData(imageData, 0, 0);
  const trimmed = await trimTransparentImage(canvas.toDataURL('image/png'), paddingRatio, maxDim);
  return trimmed || sourceUrl;
}

/**
 * Removes the background around a Disney pin using server-side ISNet neural segmentation
 * (/api/pin-cutout) and returns a tightly trimmed transparent WebP/PNG data URL.
 */
export async function cutoutPinBackground(
  sourceUrl: string,
  options: PinCutoutOptions = {}
): Promise<string> {
  const {
    maxDim = 640,
    paddingRatio = 0.04,
    quality = 'fast',
    force = false,
  } = options;

  if (!sourceUrl) return sourceUrl;

  // Skip neural re-processing if already a true transparent cutout and not forced
  if (!force && (await hasAlphaTransparency(sourceUrl))) {
    const trimmed = await trimTransparentImage(sourceUrl, paddingRatio, maxDim);
    return trimmed || sourceUrl;
  }

  try {
    const isRemoteUrl = /^https?:\/\//i.test(sourceUrl);
    const body = isRemoteUrl
      ? { imageUrl: sourceUrl, quality }
      : { image: await prepareCutoutUpload(sourceUrl, quality === 'high' ? 768 : 560), quality };

    const resp = await fetch('/api/pin-cutout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (resp.ok) {
      const payload = await resp.json();
      if (typeof payload?.cutout === 'string' && payload.cutout.startsWith('data:image/')) {
        const trimmed = await trimTransparentImage(payload.cutout, paddingRatio, maxDim);
        if (trimmed) return trimmed;
      }
    }
  } catch {
    // Fall through to offline fallback below
  }

  return offlineBorderFallback(sourceUrl, maxDim, paddingRatio);
}

/**
 * Runs high-precision ISNet FP16 neural background removal for complex edges or re-cutting.
 */
export async function requestAiPinCutout(
  sourceUrl: string,
  options: Omit<PinCutoutOptions, 'quality' | 'force'> = {}
): Promise<string> {
  return cutoutPinBackground(sourceUrl, {
    ...options,
    quality: 'high',
    force: true,
  });
}
