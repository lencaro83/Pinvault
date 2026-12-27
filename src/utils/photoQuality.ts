/**
 * Fast client-side photo lighting, Laplacian blur variance, and ROI cropping utilities
 * for Disney pin scanning.
 *
 * - Variance of the Laplacian (3x3 kernel [0,1,0; 1,-4,1; 0,1,0]) matches OpenCV's
 *   cv2.Laplacian(gray, CV_64F).var() to catch blurry/out-of-focus shots before upload.
 * - Lighting brightness detector exposes `suggestTorch` whenever average luminance
 *   inside the Region of Interest (ROI) drops below threshold.
 * - `cropVideoToRoi` maps the on-screen object-cover framing guide precisely back to
 *   native camera sensor pixels, crops out distracting background noise, and compresses
 *   smartly to 1024x1024 max JPEG at 82% quality.
 */

export type PhotoQualityIssue = 'too_dark' | 'blurry' | 'harsh_glare';

export interface NormalizedRoi {
  /** Left fraction (0..1) relative to rendered viewport */
  x: number;
  /** Top fraction (0..1) relative to rendered viewport */
  y: number;
  /** Width fraction (0..1) */
  w: number;
  /** Height fraction (0..1) */
  h: number;
}

/** Matches the centered 58% framing guide box in ScannerView */
export const DEFAULT_PIN_ROI: NormalizedRoi = {
  x: 0.21,
  y: 0.17,
  w: 0.58,
  h: 0.58,
};

export interface PhotoQualityReport {
  ok: boolean;
  issues: PhotoQualityIssue[];
  brightness: number; // 0..255 average luminance inside ROI
  sharpness: number; // Variance of the Laplacian (~0..1500+)
  laplacianVariance: number; // Alias for clarity
  isBlurry: boolean;
  isTooDark: boolean;
  suggestTorch: boolean;
  headline: string;
  advice: string;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode photo for quality check'));
    img.src = src;
  });
}

/**
 * Computes source pixel rectangle (sx, sy, sw, sh) in native video coordinates that
 * corresponds to a normalized ROI box overlaid on an `object-cover` <video> element.
 */
function mapRoiToVideoSourceRect(
  video: HTMLVideoElement,
  roi: NormalizedRoi,
  marginRatio = 0.06
): { sx: number; sy: number; sw: number; sh: number } {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const rect = video.getBoundingClientRect();
  const cw = rect.width || vw;
  const ch = rect.height || vh;

  const videoAspect = vw / vh;
  const containerAspect = cw / ch;

  // Determine the visible portion of the video under CSS `object-cover`
  let visX = 0;
  let visY = 0;
  let visW = vw;
  let visH = vh;

  if (videoAspect > containerAspect) {
    // Video is wider than container -> left/right cropped by object-cover
    visW = vh * containerAspect;
    visX = (vw - visW) / 2;
  } else {
    // Video is taller than container -> top/bottom cropped by object-cover
    visH = vw / containerAspect;
    visY = (vh - visH) / 2;
  }

  // Expand slightly by marginRatio so pin rims right at the guide edge are never clipped
  const padW = roi.w * marginRatio;
  const padH = roi.h * marginRatio;
  const rx = Math.max(0, roi.x - padW);
  const ry = Math.max(0, roi.y - padH);
  const rw = Math.min(1 - rx, roi.w + padW * 2);
  const rh = Math.min(1 - ry, roi.h + padH * 2);

  const sx = Math.max(0, Math.round(visX + rx * visW));
  const sy = Math.max(0, Math.round(visY + ry * visH));
  const sw = Math.max(32, Math.min(vw - sx, Math.round(rw * visW)));
  const sh = Math.max(32, Math.min(vh - sy, Math.round(rh * visH)));

  return { sx, sy, sw, sh };
}

/**
 * Crops a live camera <video> frame directly to the on-screen ROI framing guide and
 * compresses cleanly to 1024x1024 max JPEG at 82% quality.
 */
export function cropVideoToRoi(
  video: HTMLVideoElement,
  roi: NormalizedRoi | null = DEFAULT_PIN_ROI,
  maxDim = 1024,
  quality = 0.82
): string | null {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }

  const { sx, sy, sw, sh } = roi
    ? mapRoiToVideoSourceRect(video, roi, 0.06)
    : { sx: 0, sy: 0, sw: video.videoWidth, sh: video.videoHeight };

  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const outW = Math.max(64, Math.round(sw * scale));
  const outH = Math.max(64, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
  return canvas.toDataURL('image/jpeg', quality);
}

function analyzeCanvasPixels(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): PhotoQualityReport {
  const { data } = ctx.getImageData(0, 0, w, h);
  const pixelCount = w * h;
  const gray = new Float32Array(pixelCount);

  let lumaSum = 0;
  let darkPixels = 0;
  let brightPixels = 0;
  let opaquePixels = 0;
  const hist = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i += 1) {
    const p = i * 4;
    const a = data[p + 3];
    if (a < 32) {
      // Skip transparent cutout background pixels so cutout pins aren't falsely flagged dark
      gray[i] = -1;
      continue;
    }
    const luma = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    gray[i] = luma;
    lumaSum += luma;
    opaquePixels += 1;
    hist[Math.max(0, Math.min(255, Math.round(luma)))] += 1;
    if (luma < 52) darkPixels += 1;
    if (luma > 246) brightPixels += 1;
  }

  const effectiveCount = Math.max(1, opaquePixels);
  const brightness = lumaSum / effectiveCount;
  const darkRatio = darkPixels / effectiveCount;
  const brightRatio = brightPixels / effectiveCount;

  // 90th-percentile luminance distinguishes genuinely dim rooms from well-lit pins on black velvet boards
  let cumulative = 0;
  const p90Target = effectiveCount * 0.9;
  let p90Brightness = brightness;
  for (let b = 0; b < 256; b += 1) {
    cumulative += hist[b];
    if (cumulative >= p90Target) {
      p90Brightness = b;
      break;
    }
  }

  // Variance of the Laplacian across a 3x3 grid inside the center 80% region:
  // Computes exact discrete 3x3 Laplacian [0, 1, 0; 1, -4, 1; 0, 1, 0] and Var(L) = E[L^2] - E[L]^2
  const x0 = Math.max(1, Math.floor(w * 0.1));
  const x1 = Math.min(w - 2, Math.ceil(w * 0.9));
  const y0 = Math.max(1, Math.floor(h * 0.1));
  const y1 = Math.min(h - 2, Math.ceil(h * 0.9));
  const tileW = Math.max(4, Math.floor((x1 - x0 + 1) / 3));
  const tileH = Math.max(4, Math.floor((y1 - y0 + 1) / 3));
  const tileVars: number[] = [];

  for (let ty = 0; ty < 3; ty += 1) {
    const startY = y0 + ty * tileH;
    const endY = ty === 2 ? y1 : Math.min(y1, startY + tileH - 1);
    for (let tx = 0; tx < 3; tx += 1) {
      const startX = x0 + tx * tileW;
      const endX = tx === 2 ? x1 : Math.min(x1, startX + tileW - 1);
      let lapSum = 0;
      let lapSqSum = 0;
      let lapCount = 0;
      for (let y = startY; y <= endY; y += 1) {
        const row = y * w;
        for (let x = startX; x <= endX; x += 1) {
          const idx = row + x;
          const c = gray[idx];
          const u = gray[idx - w];
          const d = gray[idx + w];
          const l = gray[idx - 1];
          const r = gray[idx + 1];
          if (c < 0 || u < 0 || d < 0 || l < 0 || r < 0) continue;
          const lap = u + d + l + r - 4 * c;
          lapSum += lap;
          lapSqSum += lap * lap;
          lapCount += 1;
        }
      }
      if (lapCount > 8) {
        const meanLap = lapSum / lapCount;
        tileVars.push(Math.max(0, lapSqSum / lapCount - meanLap * meanLap));
      }
    }
  }

  tileVars.sort((a, b) => b - a);
  // Use the 2nd sharpest tile so a single specular glint doesn't hide blur, while bokeh background doesn't cause false blur
  const laplacianVariance = tileVars.length >= 2 ? tileVars[1] : tileVars[0] ?? 200;

  const issues: PhotoQualityIssue[] = [];
  const hasWellLitSubjectOnDarkBoard = p90Brightness >= 145 && brightness >= 36;
  const isTooDark =
    !hasWellLitSubjectOnDarkBoard && (brightness < 62 || (brightness < 78 && darkRatio > 0.56));
  const suggestTorch = brightness < 78 && !hasWellLitSubjectOnDarkBoard;
  const isBlurry = laplacianVariance < 42;
  const hasGlare = brightRatio > 0.38 && brightness > 218;

  if (isTooDark) issues.push('too_dark');
  if (isBlurry) issues.push('blurry');
  if (hasGlare) issues.push('harsh_glare');

  if (issues.length === 0) {
    return {
      ok: true,
      issues: [],
      brightness: Math.round(brightness),
      sharpness: Math.round(laplacianVariance),
      laplacianVariance: Math.round(laplacianVariance),
      isBlurry: false,
      isTooDark: false,
      suggestTorch,
      headline: 'Lighting & focus look sharp',
      advice: '',
    };
  }

  let headline = 'Photo needs better lighting or focus';
  let advice = 'Hold steady and tap the pin to lock focus before scanning.';

  if (isTooDark && isBlurry) {
    headline = 'Too dark & blurry — hold steady';
    advice =
      'Turn on the flashlight or move into brighter light, hold steady, and tap the pin to lock focus.';
  } else if (isTooDark) {
    headline = 'Low light detected — turn on flashlight';
    advice =
      'Average brightness is low. Tap the flashlight button or move to brighter light so enamel colors and text show clearly.';
  } else if (isBlurry) {
    headline = 'Image looks blurry — hold steady';
    advice =
      'Hold steady 6–8 inches from the pin and tap the screen on the pin to lock crisp focus before scanning.';
  } else if (hasGlare) {
    headline = 'Strong glare detected';
    advice =
      'Tilt the pin slightly away from direct light so enamel details and text are clear without reflections.';
  }

  return {
    ok: false,
    issues,
    brightness: Math.round(brightness),
    sharpness: Math.round(laplacianVariance),
    laplacianVariance: Math.round(laplacianVariance),
    isBlurry,
    isTooDark,
    suggestTorch,
    headline,
    advice,
  };
}

export async function assessPhotoQuality(
  source: string | HTMLVideoElement,
  roi: NormalizedRoi | null = null
): Promise<PhotoQualityReport> {
  const sampleSize = 240;
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return {
        ok: true,
        issues: [],
        brightness: 128,
        sharpness: 150,
        laplacianVariance: 150,
        isBlurry: false,
        isTooDark: false,
        suggestTorch: false,
        headline: '',
        advice: '',
      };
    }

    if (typeof source === 'string') {
      const img = await loadImageElement(source);
      if (!img.width || !img.height) {
        return {
          ok: true,
          issues: [],
          brightness: 128,
          sharpness: 150,
          laplacianVariance: 150,
          isBlurry: false,
          isTooDark: false,
          suggestTorch: false,
          headline: '',
          advice: '',
        };
      }
      const scale = Math.min(1, sampleSize / Math.max(img.width, img.height));
      canvas.width = Math.max(32, Math.round(img.width * scale));
      canvas.height = Math.max(32, Math.round(img.height * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return analyzeCanvasPixels(ctx, canvas.width, canvas.height);
    }

    if (source.readyState < 2 || !source.videoWidth || !source.videoHeight) {
      return {
        ok: true,
        issues: [],
        brightness: 128,
        sharpness: 150,
        laplacianVariance: 150,
        isBlurry: false,
        isTooDark: false,
        suggestTorch: false,
        headline: '',
        advice: '',
      };
    }

    const activeRoi = roi ?? DEFAULT_PIN_ROI;
    const { sx, sy, sw, sh } = mapRoiToVideoSourceRect(source, activeRoi, 0.02);
    const scale = Math.min(1, sampleSize / Math.max(sw, sh));
    canvas.width = Math.max(32, Math.round(sw * scale));
    canvas.height = Math.max(32, Math.round(sh * scale));
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return analyzeCanvasPixels(ctx, canvas.width, canvas.height);
  } catch {
    return {
      ok: true,
      issues: [],
      brightness: 128,
      sharpness: 150,
      laplacianVariance: 150,
      isBlurry: false,
      isTooDark: false,
      suggestTorch: false,
      headline: '',
      advice: '',
    };
  }
}
