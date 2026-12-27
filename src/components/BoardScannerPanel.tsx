import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ExternalLink,
  FlipHorizontal,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Upload,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import type { BoardDetectedPin, DisneyPin, PinBoard, PinBoardTheme } from '../types/pin';
import {
  AUTO_CATALOG_MATCH_THRESHOLD,
  buildPinFromLookup,
  findBestCatalogMatch,
  isSuspectedFakeVerdict,
} from '../utils/pinMatch';
import { cutoutPinBackground, hasAlphaTransparency } from '../utils/pinCutout';
import { assessPhotoQuality, type PhotoQualityReport } from '../utils/photoQuality';
import { PinboardPicker } from './PinboardPicker';

interface BoardScannerPanelProps {
  pins: DisneyPin[];
  pinboards: PinBoard[];
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onTogglePinInBoard: (boardId: string, pinId: string) => void;
  onEnsurePinInBoard: (boardId: string, pinId: string) => void;
  onSetPinPhoto: (pinId: string, photoUrl: string | null) => void;
  onCreatePinCard: (pin: DisneyPin) => void;
  onMarkOwned: (pinId: string) => void;
  onSelectPin: (pin: DisneyPin) => void;
  modeSwitcher?: React.ReactNode;
}

interface DetectedBoardEntry {
  detected: BoardDetectedPin;
  cropDataUrl: string;
  cutoutDataUrl: string;
  cuttingOut: boolean;
  matchedPin: DisneyPin | null;
  matchScore: number;
  photoAttached: boolean;
  createdPin: DisneyPin | null;
  lookingUp: boolean;
  lookupError: string | null;
  sources: Array<{ url: string; title: string }>;
}

function loadHtmlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  });
}

async function compressBoardImage(dataUrl: string, maxDim = 2048, quality = 0.9): Promise<string> {
  const img = await loadHtmlImage(dataUrl);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

async function loadBoardFileToDataUrl(file: File, maxDim = 2048, quality = 0.9): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadHtmlImage(objectUrl);
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read failed'));
      reader.onerror = () => reject(new Error('Read failed'));
      reader.readAsDataURL(file);
    });
    return compressBoardImage(rawDataUrl, maxDim, quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function cropPinFromImage(
  img: HTMLImageElement,
  box2d: [number, number, number, number],
  maxDim = 720,
  quality = 0.88
): string {
  const [ymin, xmin, ymax, xmax] = box2d;
  const rawX = (xmin / 1000) * img.width;
  const rawY = (ymin / 1000) * img.height;
  const rawW = ((xmax - xmin) / 1000) * img.width;
  const rawH = ((ymax - ymin) / 1000) * img.height;

  // Add subtle 10% breathing margin around each detected pin so edges/text aren't clipped
  const padX = rawW * 0.1;
  const padY = rawH * 0.1;
  const sx = Math.max(0, Math.floor(rawX - padX));
  const sy = Math.max(0, Math.floor(rawY - padY));
  const sw = Math.max(1, Math.min(img.width - sx, Math.ceil(rawW + padX * 2)));
  const sh = Math.max(1, Math.min(img.height - sy, Math.ceil(rawH + padY * 2)));

  // Keep exact rectangular pin region without fake letterbox bars so border-sampling
  // reads the true pinboard background (cork, velvet, felt) cleanly for cutout removal.
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(16, Math.round(sw * scale));
  const dh = Math.max(16, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

  return canvas.toDataURL('image/jpeg', quality);
}

export const BoardScannerPanel: React.FC<BoardScannerPanelProps> = ({
  pins,
  pinboards,
  onCreatePinboard,
  onTogglePinInBoard,
  onEnsurePinInBoard,
  onSetPinPhoto,
  onCreatePinCard,
  onMarkOwned,
  onSelectPin,
  modeSwitcher,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);
  const scanGenRef = useRef(0);

  const [inputMode, setInputMode] = useState<'picture' | 'live'>('picture');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [autoScan, setAutoScan] = useState(false);
  const [photoChoiceOpen, setPhotoChoiceOpen] = useState<'empty' | 'replace' | null>(null);
  const [showPictureSettings, setShowPictureSettings] = useState(false);
  const [boardResolution, setBoardResolution] = useState<'standard' | 'ultra'>('ultra');
  const [lightingCheckEnabled, setLightingCheckEnabled] = useState(true);
  const [autoScanOnUpload, setAutoScanOnUpload] = useState(false);
  const [autoSyncToCatalog, setAutoSyncToCatalog] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingPhoto, setLoadingPhoto] = useState(false);

  const [boardImage, setBoardImage] = useState<string | null>(null);
  const [boardSummary, setBoardSummary] = useState<string | null>(null);
  const [liveQuality, setLiveQuality] = useState<PhotoQualityReport | null>(null);
  const [boardQuality, setBoardQuality] = useState<PhotoQualityReport | null>(null);
  const [pendingPoorQualityBoard, setPendingPoorQualityBoard] = useState<{
    image: string;
    report: PhotoQualityReport;
  } | null>(null);
  const [entries, setEntries] = useState<DetectedBoardEntry[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    done: number;
    total: number;
    matchedAdded: number;
    newCreated: number;
    fakesSkipped: number;
  } | null>(null);
  const [syncSummary, setSyncSummary] = useState<{
    matchedAdded: number;
    newCreated: number;
    fakesSkipped: number;
  } | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [hideSkippedFakes, setHideSkippedFakes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const liveQualityOkRef = useRef(true);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setAutoScan(false);
  }, []);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user' = facingMode) => {
      setCameraError(null);
      setError(null);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Live camera is unavailable in this view. Switch to Picture mode to upload or snap a board photo.'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraActive(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera permission denied.';
        setCameraError(
          msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')
            ? 'Camera access was blocked. Allow camera permission in your browser settings, or switch to Picture mode.'
            : 'Could not start camera right now. Try switching to Picture mode.'
        );
        setCameraActive(false);
      }
    },
    [facingMode]
  );

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Monitor live board camera lighting & focus sharpness
  useEffect(() => {
    if (!cameraActive || inputMode !== 'live') {
      setLiveQuality(null);
      liveQualityOkRef.current = true;
      return;
    }
    let cancelled = false;
    const check = async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const report = await assessPhotoQuality(video);
      if (cancelled) return;
      setLiveQuality(report);
      liveQualityOkRef.current = report.ok;
    };
    const timer = window.setInterval(() => {
      void check();
    }, 900);
    void check();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [cameraActive, inputMode]);

  const matchedUnattachedCount = useMemo(
    () =>
      entries.filter(
        (e) =>
          e.matchedPin &&
          !e.photoAttached &&
          !e.createdPin &&
          !isSuspectedFakeVerdict(e.detected.verdict)
      ).length,
    [entries]
  );
  const missingCount = useMemo(
    () =>
      entries.filter(
        (e) =>
          !e.matchedPin &&
          !e.createdPin &&
          !isSuspectedFakeVerdict(e.detected.verdict)
      ).length,
    [entries]
  );
  const realBoardPinCount = useMemo(
    () =>
      entries.filter(
        (e) => (e.matchedPin || e.createdPin) && !isSuspectedFakeVerdict(e.detected.verdict)
      ).length,
    [entries]
  );
  const fakeCount = useMemo(
    () => entries.filter((e) => e.detected.verdict === 'likely_fake').length,
    [entries]
  );
  const suspiciousCount = useMemo(
    () => entries.filter((e) => e.detected.verdict === 'suspicious').length,
    [entries]
  );
  const skippedFakeTotal = fakeCount + suspiciousCount;

  const handleScanBoard = useCallback(
    async (imageOverride?: string, bypassQualityCheck = false) => {
      const targetImage = imageOverride || boardImage;
      if (!targetImage || busyRef.current) return;

      if (!bypassQualityCheck && lightingCheckEnabled) {
        const report = await assessPhotoQuality(targetImage);
        setBoardQuality(report);
        if (!report.ok) {
          setPendingPoorQualityBoard({ image: targetImage, report });
          return;
        }
      }

      setPendingPoorQualityBoard(null);
      setSyncProgress(null);
      setSyncSummary(null);
      busyRef.current = true;
      setScanning(true);
      setError(null);
      try {
        // Send a fast copy for rapid detection while keeping full-res targetImage for sharp pin crops
        const sendDim = boardResolution === 'ultra' ? 1536 : 1120;
        const fastBoardPayload = await compressBoardImage(targetImage, sendDim, 0.84);
        const resp = await fetch('/api/scan-board', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageBase64: fastBoardPayload, mimeType: 'image/jpeg' }),
        });
        const payload = await resp.json();
        if (!resp.ok) throw new Error(payload.error || 'Could not scan pin board.');

        const detectedList = (payload.pins || []) as BoardDetectedPin[];
        const img = await loadHtmlImage(targetImage);
        const currentGen = ++scanGenRef.current;

        const built: DetectedBoardEntry[] = detectedList.map((det) => {
          const cropDataUrl = cropPinFromImage(img, det.box2d);
          const isFake = isSuspectedFakeVerdict(det.verdict);
          const { pin: matchedPin, score } = findBestCatalogMatch(
            {
              pinName: det.pinName,
              setName: det.setName,
              franchise: det.franchise,
              characters: det.characters,
              detectedText: det.visibleText,
            },
            pins
          );
          return {
            detected: det,
            cropDataUrl,
            cutoutDataUrl: '',
            cuttingOut: Boolean(cropDataUrl) && !isFake,
            matchedPin,
            matchScore: score,
            photoAttached: false,
            createdPin: null,
            lookingUp: Boolean(autoSyncToCatalog && !isFake && !matchedPin),
            lookupError: null,
            sources: [],
          };
        });

        const initialFakesSkipped = built.filter((b) => isSuspectedFakeVerdict(b.detected.verdict)).length;

        setBoardSummary(payload.boardSummary || `Detected ${built.length} pins on this board.`);
        setEntries(built);
        setSelectedIdx(built.length > 0 ? 0 : null);

        // Progressive 2-worker pipeline:
        // 1) Cut out background cleanly for every real pin
        // 2) If matched in internal catalog -> attach cutout photo & mark owned
        // 3) If NOT in internal catalog -> search external databases, re-check internal catalog, and add new pin + cutout photo + info to catalog (skipping any fakes)
        const realTargets = built
          .map((item, idx) => ({ item, idx }))
          .filter(({ item }) => !isSuspectedFakeVerdict(item.detected.verdict) && Boolean(item.cropDataUrl));

        if (realTargets.length > 0) {
          let cursor = 0;
          let doneCount = 0;
          let matchedAdded = 0;
          let newCreated = 0;
          let fakesSkipped = initialFakesSkipped;

          if (autoSyncToCatalog) {
            setSyncProgress({
              done: 0,
              total: realTargets.length,
              matchedAdded: 0,
              newCreated: 0,
              fakesSkipped,
            });
          }

          const runWorker = async () => {
            while (cursor < realTargets.length) {
              if (scanGenRef.current !== currentGen) return;
              const { item, idx } = realTargets[cursor++];

              // Step 1: Remove background cleanly
              let cleanCutout = item.cropDataUrl;
              try {
                cleanCutout =
                  (await cutoutPinBackground(item.cropDataUrl, { maxDim: 560, force: true })) ||
                  item.cropDataUrl;
              } catch {
                cleanCutout = item.cropDataUrl;
              }
              if (scanGenRef.current !== currentGen) return;

              // Update entry with finished cutout
              setEntries((prev) =>
                prev.map((e, i) =>
                  i === idx ? { ...e, cutoutDataUrl: cleanCutout, cuttingOut: false } : e
                )
              );

              if (autoSyncToCatalog) {
                if (item.matchedPin) {
                  // Step 2A: Already in internal catalog -> attach clean cutout picture & mark owned
                  onSetPinPhoto(item.matchedPin.id, cleanCutout);
                  onMarkOwned(item.matchedPin.id);
                  matchedAdded += 1;
                  setEntries((prev) =>
                    prev.map((e, i) =>
                      i === idx
                        ? { ...e, cutoutDataUrl: cleanCutout, photoAttached: true, lookingUp: false }
                        : e
                    )
                  );
                } else {
                  // Step 2B: Not in internal catalog -> search external databases & add new pin card + cutout photo + full info
                  setEntries((prev) =>
                    prev.map((e, i) => (i === idx ? { ...e, lookingUp: true, lookupError: null } : e))
                  );
                  try {
                    const fastCrop = await compressBoardImage(item.cropDataUrl, 768, 0.9);
                    const lookupResp = await fetch('/api/pin-identify-lookup', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        imageBase64: fastCrop,
                        hintName: item.detected.pinName,
                        hintSet: item.detected.setName,
                        hintFranchise: item.detected.franchise,
                        hintCharacters: item.detected.characters,
                        hintText: item.detected.visibleText,
                        hintMetalFinish: item.detected.metalFinish,
                        hintShape: item.detected.pinShape,
                        hintColors: item.detected.distinctiveColors,
                        hintPark: item.detected.park,
                        hintEdition: item.detected.editionType,
                        hintReleaseDate:
                          item.detected.releaseDate ||
                          (item.detected.releaseYear ? String(item.detected.releaseYear) : ''),
                        hintVerdict: item.detected.verdict,
                        fastMode: true,
                      }),
                    });
                    if (scanGenRef.current !== currentGen) return;
                    const lookupPayload = await lookupResp.json();
                    if (!lookupResp.ok) {
                      throw new Error(lookupPayload.error || 'External database lookup failed.');
                    }

                    const d = (lookupPayload.pinData || {}) as Record<string, unknown>;
                    const lookupVerdict =
                      d.photoVerdict === 'authentic' ||
                      d.photoVerdict === 'suspicious' ||
                      d.photoVerdict === 'likely_fake' ||
                      d.photoVerdict === 'uncertain'
                        ? d.photoVerdict
                        : item.detected.verdict;
                    const effectiveVerdict: BoardDetectedPin['verdict'] =
                      item.detected.verdict === 'likely_fake' || lookupVerdict === 'likely_fake'
                        ? 'likely_fake'
                        : item.detected.verdict === 'suspicious' || lookupVerdict === 'suspicious'
                          ? 'suspicious'
                          : lookupVerdict;
                    const lookupFakeReasons = Array.isArray(d.photoFakeReasons)
                      ? d.photoFakeReasons.filter(
                          (r): r is string => typeof r === 'string' && r.trim().length > 0
                        )
                      : [];
                    const mergedFakeReasons = Array.from(
                      new Set([...(item.detected.fakeReasons || []), ...lookupFakeReasons])
                    ).slice(0, 4);
                    const sources = Array.isArray(lookupPayload.sources) ? lookupPayload.sources : [];

                    if (isSuspectedFakeVerdict(effectiveVerdict)) {
                      // Closer inspection caught a fake/scrapper — skip adding to catalog!
                      fakesSkipped += 1;
                      setEntries((prev) =>
                        prev.map((e, i) =>
                          i === idx
                            ? {
                                ...e,
                                detected: {
                                  ...e.detected,
                                  verdict: effectiveVerdict,
                                  fakeReasons: mergedFakeReasons,
                                },
                                lookingUp: false,
                                lookupError: null,
                                sources,
                              }
                            : e
                        )
                      );
                    } else {
                      const newPin = buildPinFromLookup({
                        idPrefix: `board-pin-${idx}`,
                        codePrefix: 'BRD',
                        data: d,
                        fallbackName: item.detected.pinName,
                        fallbackSet: item.detected.setName,
                        fallbackFranchise: item.detected.franchise,
                        fallbackCharacters: item.detected.characters,
                        fallbackManufacturer: item.detected.manufacturer,
                        fallbackCategory: item.detected.pinCategory,
                        fallbackReleaseDate: item.detected.releaseDate,
                        fallbackYear: item.detected.releaseYear,
                        fallbackEditionType: item.detected.editionType,
                        fallbackPark: item.detected.park,
                        fallbackRarity: item.detected.rarity,
                        fallbackMetalFinish: item.detected.metalFinish,
                        fallbackVerdict: effectiveVerdict,
                        fallbackRetail: item.detected.estimatedRetailPrice,
                        fallbackLastSold: item.detected.estimatedLastSold,
                        fallbackNote: item.detected.quickNote,
                        imageUrl: cleanCutout,
                      });

                      // Re-check internal catalog using the verified official title & PinPics #
                      const { pin: refreshedMatch, score: refreshedScore } = findBestCatalogMatch(
                        {
                          pinName: newPin.title,
                          pinNumber: newPin.pinNumber,
                          setName: newPin.setName,
                          franchise: newPin.movieOrShow,
                          characters: newPin.characters,
                          detectedText: item.detected.visibleText,
                        },
                        pins
                      );

                      if (refreshedMatch && refreshedScore >= AUTO_CATALOG_MATCH_THRESHOLD) {
                        onSetPinPhoto(refreshedMatch.id, cleanCutout);
                        onMarkOwned(refreshedMatch.id);
                        matchedAdded += 1;
                        setEntries((prev) =>
                          prev.map((e, i) =>
                            i === idx
                              ? {
                                  ...e,
                                  cutoutDataUrl: cleanCutout,
                                  matchedPin: refreshedMatch,
                                  matchScore: refreshedScore,
                                  photoAttached: true,
                                  lookingUp: false,
                                  sources,
                                }
                              : e
                          )
                        );
                      } else {
                        // Brand-new pin verified from external databases -> add card + cutout photo + info to catalog!
                        onCreatePinCard(newPin);
                        newCreated += 1;
                        setEntries((prev) =>
                          prev.map((e, i) =>
                            i === idx
                              ? {
                                  ...e,
                                  cutoutDataUrl: cleanCutout,
                                  detected: {
                                    ...e.detected,
                                    verdict: effectiveVerdict,
                                    fakeReasons: mergedFakeReasons,
                                  },
                                  createdPin: newPin,
                                  lookingUp: false,
                                  sources,
                                }
                              : e
                          )
                        );
                      }
                    }
                  } catch (lookupErr) {
                    if (scanGenRef.current !== currentGen) return;
                    setEntries((prev) =>
                      prev.map((e, i) =>
                        i === idx
                          ? {
                              ...e,
                              lookingUp: false,
                              lookupError:
                                lookupErr instanceof Error
                                  ? lookupErr.message
                                  : 'External lookup failed — tap to retry.',
                            }
                          : e
                      )
                    );
                  }
                }
              }

              doneCount += 1;
              if (autoSyncToCatalog && scanGenRef.current === currentGen) {
                setSyncProgress({
                  done: doneCount,
                  total: realTargets.length,
                  matchedAdded,
                  newCreated,
                  fakesSkipped,
                });
              }
            }
          };

          const workerCount = Math.min(2, realTargets.length);
          void Promise.all(Array.from({ length: workerCount }, () => runWorker())).then(() => {
            if (scanGenRef.current !== currentGen) return;
            if (autoSyncToCatalog) {
              setSyncProgress(null);
              setSyncSummary({ matchedAdded, newCreated, fakesSkipped });
            }
          });
        } else if (autoSyncToCatalog && initialFakesSkipped > 0) {
          setSyncSummary({ matchedAdded: 0, newCreated: 0, fakesSkipped: initialFakesSkipped });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to scan board right now.');
        setAutoScan(false);
      } finally {
        busyRef.current = false;
        setScanning(false);
      }
    },
    [
      autoSyncToCatalog,
      boardImage,
      boardResolution,
      lightingCheckEnabled,
      onCreatePinCard,
      onMarkOwned,
      onSetPinPhoto,
      pins,
    ]
  );

  const processSelectedFile = useCallback(
    async (file: File) => {
      setPhotoChoiceOpen(null);
      setLoadingPhoto(true);
      setError(null);
      setPendingPoorQualityBoard(null);
      setSyncProgress(null);
      setSyncSummary(null);
      try {
        const maxDim = boardResolution === 'ultra' ? 2400 : 1600;
        const compressed = await loadBoardFileToDataUrl(file, maxDim, 0.9);
        setInputMode('picture');
        setBoardImage(compressed);
        setEntries([]);
        setBoardSummary(null);
        setSelectedIdx(null);
        if (lightingCheckEnabled) {
          const report = await assessPhotoQuality(compressed);
          setBoardQuality(report);
        } else {
          setBoardQuality(null);
        }
        if (autoScanOnUpload) {
          window.setTimeout(() => {
            void handleScanBoard(compressed, !lightingCheckEnabled);
          }, 50);
        }
      } catch {
        setError('Could not load that image. Try a JPG, PNG, or WebP photo.');
      } finally {
        setLoadingPhoto(false);
      }
    },
    [autoScanOnUpload, boardResolution, handleScanBoard, lightingCheckEnabled]
  );

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    if (!file) return;
    void processSelectedFile(file).finally(() => {
      inputEl.value = '';
    });
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      void processSelectedFile(file);
    } else if (file) {
      setError('Please drop an image file (JPG, PNG, or WebP).');
    }
  };

  const captureBoardFrame = useCallback(
    async (isAutoTick = false) => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || busyRef.current) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return;
      const scale = Math.min(1, 2048 / Math.max(vw, vh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = canvas.toDataURL('image/jpeg', 0.9);
      const report = await assessPhotoQuality(frame);
      if (!report.ok && isAutoTick) {
        setLiveQuality(report);
        return;
      }
      setBoardImage(frame);
      setBoardQuality(report);
      setEntries([]);
      setBoardSummary(null);
      setSelectedIdx(null);
      stopCamera();
      await handleScanBoard(frame, false);
    },
    [handleScanBoard, stopCamera]
  );

  useEffect(() => {
    if (!autoScan || !cameraActive || inputMode !== 'live') return;
    const timer = window.setInterval(() => {
      if (!busyRef.current && liveQualityOkRef.current) {
        void captureBoardFrame(true);
      }
    }, 6500);
    return () => window.clearInterval(timer);
  }, [autoScan, cameraActive, inputMode, captureBoardFrame]);

  const ensureEntryCutout = useCallback(
    async (entryIndex: number, entry: DetectedBoardEntry): Promise<string> => {
      if (entry.cutoutDataUrl && (await hasAlphaTransparency(entry.cutoutDataUrl))) {
        return entry.cutoutDataUrl;
      }
      const source = entry.cropDataUrl || entry.cutoutDataUrl;
      if (!source) return '';
      try {
        const cut = await cutoutPinBackground(source, { maxDim: 560, force: true });
        setEntries((prev) =>
          prev.map((e, i) => (i === entryIndex ? { ...e, cutoutDataUrl: cut, cuttingOut: false } : e))
        );
        return cut;
      } catch {
        return source;
      }
    },
    []
  );

  const handleAttachPhoto = async (entryIndex: number) => {
    const entry = entries[entryIndex];
    if (!entry?.matchedPin || (!entry.cutoutDataUrl && !entry.cropDataUrl)) return;
    if (isSuspectedFakeVerdict(entry.detected.verdict)) return;
    const cleanCutout = await ensureEntryCutout(entryIndex, entry);
    if (!cleanCutout) return;
    onSetPinPhoto(entry.matchedPin.id, cleanCutout);
    onMarkOwned(entry.matchedPin.id);
    setEntries((prev) =>
      prev.map((e, i) => (i === entryIndex ? { ...e, cutoutDataUrl: cleanCutout, photoAttached: true } : e))
    );
  };

  const handleAttachAllMatched = async () => {
    const targets = entries
      .map((entry, idx) => ({ entry, idx }))
      .filter(
        ({ entry }) =>
          entry.matchedPin &&
          !entry.photoAttached &&
          (entry.cutoutDataUrl || entry.cropDataUrl) &&
          !isSuspectedFakeVerdict(entry.detected.verdict)
      );

    for (const { entry, idx } of targets) {
      const cleanCutout = await ensureEntryCutout(idx, entry);
      if (cleanCutout && entry.matchedPin) {
        onSetPinPhoto(entry.matchedPin.id, cleanCutout);
        onMarkOwned(entry.matchedPin.id);
        setEntries((prev) =>
          prev.map((e, i) => (i === idx ? { ...e, cutoutDataUrl: cleanCutout, photoAttached: true } : e))
        );
      }
    }
  };

  const handleLookupAndCreate = async (entryIndex: number, entrySnapshot?: DetectedBoardEntry) => {
    const entry = entrySnapshot || entries[entryIndex];
    if (!entry || entry.lookingUp || entry.createdPin || isSuspectedFakeVerdict(entry.detected.verdict)) {
      return;
    }

    setEntries((prev) =>
      prev.map((e, i) => (i === entryIndex ? { ...e, lookingUp: true, lookupError: null } : e))
    );

    try {
      // Send a fast 560px crop for rapid web lookup while ensuring clean background cutout in parallel
      const fastCrop = entry.cropDataUrl
        ? await compressBoardImage(entry.cropDataUrl, 560, 0.82)
        : '';
      const [cleanCutout, resp] = await Promise.all([
        ensureEntryCutout(entryIndex, entry),
        fetch('/api/pin-identify-lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: fastCrop,
            hintName: entry.detected.pinName,
            hintSet: entry.detected.setName,
            hintFranchise: entry.detected.franchise,
            hintCharacters: entry.detected.characters,
            hintText: entry.detected.visibleText,
            hintMetalFinish: entry.detected.metalFinish,
            hintShape: entry.detected.pinShape,
            hintColors: entry.detected.distinctiveColors,
            hintPark: entry.detected.park,
            hintEdition: entry.detected.editionType,
            hintReleaseDate:
              entry.detected.releaseDate || (entry.detected.releaseYear ? String(entry.detected.releaseYear) : ''),
            hintVerdict: entry.detected.verdict,
            fastMode: true,
          }),
        }),
      ]);
      const payload = await resp.json();
      if (!resp.ok) throw new Error(payload.error || 'Database lookup failed.');

      const d = (payload.pinData || {}) as Record<string, unknown>;
      const lookupVerdict =
        d.photoVerdict === 'authentic' ||
        d.photoVerdict === 'suspicious' ||
        d.photoVerdict === 'likely_fake' ||
        d.photoVerdict === 'uncertain'
          ? d.photoVerdict
          : entry.detected.verdict;
      const effectiveVerdict: BoardDetectedPin['verdict'] =
        entry.detected.verdict === 'likely_fake' || lookupVerdict === 'likely_fake'
          ? 'likely_fake'
          : entry.detected.verdict === 'suspicious' || lookupVerdict === 'suspicious'
            ? 'suspicious'
            : lookupVerdict;
      const lookupFakeReasons = Array.isArray(d.photoFakeReasons)
        ? d.photoFakeReasons.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
        : [];
      const mergedFakeReasons = Array.from(
        new Set([...(entry.detected.fakeReasons || []), ...lookupFakeReasons])
      ).slice(0, 4);
      const blockFakePhoto = isSuspectedFakeVerdict(effectiveVerdict);
      if (blockFakePhoto) {
        // Detected as fake/scrapper during closer lookup — skip adding to catalog entirely
        setEntries((prev) =>
          prev.map((e, i) =>
            i === entryIndex
              ? {
                  ...e,
                  detected: {
                    ...e.detected,
                    verdict: effectiveVerdict,
                    fakeReasons: mergedFakeReasons,
                  },
                  lookingUp: false,
                  lookupError: null,
                  sources: Array.isArray(payload.sources) ? payload.sources : [],
                }
              : e
          )
        );
        return;
      }

      const newPin = buildPinFromLookup({
        idPrefix: `board-pin-${entryIndex}`,
        codePrefix: 'BRD',
        data: d,
        fallbackName: entry.detected.pinName,
        fallbackSet: entry.detected.setName,
        fallbackFranchise: entry.detected.franchise,
        fallbackCharacters: entry.detected.characters,
        fallbackManufacturer: entry.detected.manufacturer,
        fallbackCategory: entry.detected.pinCategory,
        fallbackReleaseDate: entry.detected.releaseDate,
        fallbackYear: entry.detected.releaseYear,
        fallbackEditionType: entry.detected.editionType,
        fallbackPark: entry.detected.park,
        fallbackRarity: entry.detected.rarity,
        fallbackMetalFinish: entry.detected.metalFinish,
        fallbackVerdict: effectiveVerdict,
        fallbackRetail: entry.detected.estimatedRetailPrice,
        fallbackLastSold: entry.detected.estimatedLastSold,
        fallbackNote: entry.detected.quickNote,
        imageUrl: cleanCutout,
      });

      // Re-check PinVault's catalog with the verified official title so we attach to existing cards instead of duplicating
      const { pin: refreshedMatch, score: refreshedScore } = findBestCatalogMatch(
        {
          pinName: newPin.title,
          pinNumber: newPin.pinNumber,
          setName: newPin.setName,
          franchise: newPin.movieOrShow,
          characters: newPin.characters,
          detectedText: entry.detected.visibleText,
        },
        pins
      );

      if (refreshedMatch && refreshedScore >= 0.56) {
        if (cleanCutout) {
          onSetPinPhoto(refreshedMatch.id, cleanCutout);
        }
        onMarkOwned(refreshedMatch.id);
        setEntries((prev) =>
          prev.map((e, i) =>
            i === entryIndex
              ? {
                  ...e,
                  cutoutDataUrl: cleanCutout || e.cutoutDataUrl,
                  matchedPin: refreshedMatch,
                  matchScore: refreshedScore,
                  photoAttached: true,
                  lookingUp: false,
                  sources: Array.isArray(payload.sources) ? payload.sources : [],
                }
              : e
          )
        );
        return;
      }

      onCreatePinCard(newPin);
      setEntries((prev) =>
        prev.map((e, i) =>
          i === entryIndex
            ? {
                ...e,
                cutoutDataUrl: cleanCutout || e.cutoutDataUrl,
                detected: {
                  ...e.detected,
                  verdict: effectiveVerdict,
                  fakeReasons: mergedFakeReasons,
                },
                lookingUp: false,
                createdPin: newPin,
                sources: Array.isArray(payload.sources) ? payload.sources : [],
              }
            : e
        )
      );
    } catch (err) {
      setEntries((prev) =>
        prev.map((e, i) =>
          i === entryIndex
            ? {
                ...e,
                lookingUp: false,
                lookupError: err instanceof Error ? err.message : 'Lookup failed.',
              }
            : e
        )
      );
    }
  };

  const handleLookupAllMissing = async () => {
    if (bulkBusy) return;
    // Automatically skip detected fake / suspicious pins on the board
    const targets = entries
      .map((entry, idx) => ({ entry, idx }))
      .filter(
        ({ entry }) =>
          !entry.matchedPin &&
          !entry.createdPin &&
          !isSuspectedFakeVerdict(entry.detected.verdict)
      );
    if (targets.length === 0) return;

    setBulkBusy(true);
    setBulkProgress({ done: 0, total: targets.length });
    let cursor = 0;
    let completed = 0;

    const runWorker = async () => {
      while (cursor < targets.length) {
        const current = targets[cursor];
        cursor += 1;
        await handleLookupAndCreate(current.idx, current.entry);
        completed += 1;
        setBulkProgress({ done: completed, total: targets.length });
      }
    };

    try {
      const concurrency = Math.min(3, targets.length);
      await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
    } finally {
      setBulkBusy(false);
      setBulkProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Unified Sleek Pin Board Viewfinder + Curved Bottom Dock */}
        <div className="space-y-3 lg:col-span-6">
          <div className="overflow-hidden rounded-3xl border border-white/[0.1] bg-[#071024] shadow-[0_16px_48px_rgba(2,7,18,0.65)]">
            {/* Viewfinder Canvas */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDropFile}
              className={`relative w-full overflow-hidden bg-[#050B18] transition-colors ${
                boardImage ? 'min-h-[300px]' : 'aspect-[4/4] max-h-[480px]'
              } ${isDragging ? 'ring-2 ring-inset ring-[#E6BC5C]' : ''}`}
            >
              {boardImage ? (
                <div className="relative bg-black pb-14 pt-14">
                  <img src={boardImage} alt="Pin board capture" className="block w-full object-contain" />
                  {entries.map((entry, idx) => {
                    const [ymin, xmin, ymax, xmax] = entry.detected.box2d;
                    const active = selectedIdx === idx;
                    const done = entry.photoAttached || Boolean(entry.createdPin);
                    const isLikelyFake = entry.detected.verdict === 'likely_fake';
                    const isSuspicious = entry.detected.verdict === 'suspicious';
                    return (
                      <button
                        key={entry.detected.id}
                        type="button"
                        onClick={() => setSelectedIdx(idx)}
                        style={{
                          top: `${ymin / 10}%`,
                          left: `${xmin / 10}%`,
                          width: `${(xmax - xmin) / 10}%`,
                          height: `${(ymax - ymin) / 10}%`,
                        }}
                        className={`absolute rounded-lg border-2 transition-colors ${
                          isLikelyFake
                            ? active
                              ? 'border-[#DC5353] bg-[#DC5353]/28 shadow-[0_0_0_2px_rgba(220,83,83,0.55)]'
                              : 'border-[#DC5353] bg-[#DC5353]/18'
                            : isSuspicious
                              ? active
                                ? 'border-[#E09F3E] bg-[#E09F3E]/25 shadow-[0_0_0_2px_rgba(224,159,62,0.5)]'
                                : 'border-[#E09F3E] bg-[#E09F3E]/15'
                              : active
                                ? 'border-[#E6BC5C] bg-[#E6BC5C]/18 shadow-[0_0_0_2px_rgba(212,168,83,0.45)]'
                                : done
                                  ? 'border-[#2EAD7A] bg-[#2EAD7A]/12'
                                  : 'border-[#F6DFA2]/80 hover:border-[#E6BC5C]'
                        }`}
                        aria-label={`Pin ${entry.detected.index}: ${entry.detected.pinName}${isLikelyFake ? ' (Likely Fake)' : isSuspicious ? ' (Possible Fake)' : ''}`}
                      >
                        <span
                          className={`absolute -left-2 -top-2 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 font-mono-data text-[10px] font-bold shadow ${
                            isLikelyFake
                              ? 'bg-[#DC5353] text-white'
                              : isSuspicious
                                ? 'bg-[#E09F3E] text-[#081228]'
                                : done
                                  ? 'bg-[#2EAD7A] text-[#071024]'
                                  : 'bg-[#E6BC5C] text-[#081228]'
                          }`}
                        >
                          {entry.detected.index}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                  />

                  {!cameraActive && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center px-6 pb-16 pt-16 text-center">
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E6BC5C]/30 bg-[#102044] text-[#E6BC5C]">
                        {loadingPhoto ? <Loader2 size={26} className="animate-spin" /> : <ImagePlus size={26} />}
                      </div>
                      <p className="mt-3.5 font-display text-base font-bold text-white">
                        {loadingPhoto ? 'Loading board photo…' : 'Scan an Entire Pin Board'}
                      </p>
                      <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#9EB2D8]">
                        {cameraError ||
                          'Upload a photo, take a picture, or start live camera. AI detects up to 20 pins, cuts out backgrounds, checks fakes, and syncs to catalog.'}
                      </p>
                      <div className="mt-4 flex flex-wrap justify-center gap-2">
                        <label
                          htmlFor="pinboard-file-input"
                          className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full bg-[#E6BC5C] px-4 text-xs font-bold text-[#081228] transition-colors hover:bg-[#F2CE78]"
                        >
                          <FolderOpen size={15} />
                          <span>Open File</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setInputMode('live');
                            void startCamera(facingMode);
                          }}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/15 bg-[#122248]/90 px-4 text-xs font-semibold text-white hover:border-[#E6BC5C]/50"
                        >
                          <Video size={14} className="text-[#E6BC5C]" />
                          <span>Start Live Camera</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {cameraActive && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-8">
                      <div className="relative h-[72%] w-[86%]">
                        <span className="absolute left-0 top-0 h-9 w-9 rounded-tl-2xl border-l-4 border-t-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                        <span className="absolute right-0 top-0 h-9 w-9 rounded-tr-2xl border-r-4 border-t-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                        <span className="absolute bottom-0 left-0 h-9 w-9 rounded-bl-2xl border-b-4 border-l-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                        <span className="absolute bottom-0 right-0 h-9 w-9 rounded-br-2xl border-b-4 border-r-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                        {(autoScan || scanning) && (!liveQuality || liveQuality.ok) && (
                          <div className="animate-scan-line absolute left-3 right-3 top-3 h-0.5 bg-[#E6BC5C] shadow-[0_0_14px_rgba(230,188,92,0.95)]" />
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Top Floating HUD */}
              <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between bg-gradient-to-b from-black/65 via-black/25 to-transparent px-4 pb-6 pt-3.5">
                <button
                  type="button"
                  onClick={() => setShowPictureSettings((v) => !v)}
                  className={`pointer-events-auto flex h-11 w-11 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                    showPictureSettings
                      ? 'border-[#E6BC5C] bg-[#E6BC5C] text-[#081228]'
                      : 'border-white/15 bg-black/45 text-white hover:border-[#E6BC5C]/60'
                  }`}
                  aria-label="Board picture & sync settings"
                  title="Picture & Sync Settings"
                >
                  <SlidersHorizontal size={18} />
                </button>

                <div className="pointer-events-auto inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 text-xs font-semibold text-white backdrop-blur-md">
                  <LayoutGrid size={13} className="text-[#E6BC5C]" />
                  <span className="font-mono-data">{entries.length}</span>
                </div>
              </div>

              {cameraActive && liveQuality && !liveQuality.ok && (
                <div className="pointer-events-none absolute left-4 right-4 top-20 z-10 flex items-center gap-2 rounded-2xl border border-[#E09F3E]/65 bg-[#1B1205]/90 px-3.5 py-2 text-xs text-[#FAD99E] shadow-lg backdrop-blur-md">
                  <Sun size={15} className="shrink-0 text-[#E6BC5C]" />
                  <div className="min-w-0">
                    <p className="font-semibold text-[#FDE5B7]">{liveQuality.headline}</p>
                    <p className="truncate text-[11px] text-[#E9C98E]">{liveQuality.advice}</p>
                  </div>
                </div>
              )}

              {/* Floating Guidance Bar (matches reference screenshot #3) */}
              <div className="pointer-events-none absolute inset-x-4 bottom-7 z-10">
                <div className="flex items-center gap-2.5 rounded-2xl border border-white/15 bg-black/60 px-3.5 py-2.5 text-xs text-white/95 shadow-lg backdrop-blur-md">
                  <LayoutGrid size={16} className="shrink-0 text-[#E6BC5C]" />
                  <span className="leading-snug">
                    Lay your pins flat and capture up to 20 at once for the best results.
                  </span>
                </div>
              </div>
            </div>

            {/* Curved Bottom Control Dock */}
            <div className="relative z-20 -mt-5 rounded-t-3xl border-t border-white/10 bg-[#0F1D3D] px-4 pb-5 pt-4">
              {modeSwitcher}

              {/* Signature 3-Button Shutter Row */}
              <div className="mt-5 flex items-center justify-around">
                {/* Left: Open File */}
                <div className="flex flex-col items-center gap-1.5">
                  <label
                    htmlFor="pinboard-file-input"
                    className="flex h-13 w-13 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-[#162852] text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                    title="Open File / Upload Board Photo"
                  >
                    <ImageIcon size={21} />
                  </label>
                  <span className="text-[11px] font-medium text-[#9EB2D8]">Open File</span>
                </div>

                {/* Center: Hero Capture / Scan Shutter */}
                <div className="flex flex-col items-center gap-1.5">
                  {cameraActive ? (
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => void captureBoardFrame(false)}
                      className="group relative flex h-[74px] w-[74px] items-center justify-center rounded-full border-2 border-[#E6BC5C]/65 bg-[#071024] p-1.5 shadow-[0_6px_24px_rgba(225,56,56,0.38)] transition-transform active:scale-95 disabled:opacity-60"
                      aria-label="Capture and scan pin board"
                    >
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-b from-[#EE3E3E] to-[#C8232C] text-white">
                        {scanning ? <Loader2 size={26} className="animate-spin" /> : <ScanLine size={28} strokeWidth={2.4} />}
                      </span>
                    </button>
                  ) : boardImage ? (
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => void handleScanBoard()}
                      className="group relative flex h-[74px] w-[74px] items-center justify-center rounded-full border-2 border-[#E6BC5C]/65 bg-[#071024] p-1.5 shadow-[0_6px_24px_rgba(225,56,56,0.38)] transition-transform active:scale-95 disabled:opacity-60"
                      aria-label="Scan pins on board"
                    >
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-b from-[#EE3E3E] to-[#C8232C] text-white">
                        {scanning ? <Loader2 size={26} className="animate-spin" /> : <ScanLine size={28} strokeWidth={2.4} />}
                      </span>
                    </button>
                  ) : (
                    <label
                      htmlFor="pinboard-camera-input"
                      className="group relative flex h-[74px] w-[74px] cursor-pointer items-center justify-center rounded-full border-2 border-[#E6BC5C]/65 bg-[#071024] p-1.5 shadow-[0_6px_24px_rgba(225,56,56,0.38)] transition-transform active:scale-95"
                      title="Take Picture of Pin Board"
                    >
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-b from-[#EE3E3E] to-[#C8232C] text-white">
                        <ScanLine size={28} strokeWidth={2.4} />
                      </span>
                    </label>
                  )}
                  <span className="text-[11px] font-semibold text-[#FAF6EC]">
                    {scanning
                      ? 'Scanning…'
                      : cameraActive
                        ? 'Scan Board'
                        : boardImage
                          ? entries.length
                            ? 'Rescan Board'
                            : 'Detect Pins'
                          : 'Take Picture'}
                  </span>
                </div>

                {/* Right: Live Camera / Flip Lens */}
                <div className="flex flex-col items-center gap-1.5">
                  {cameraActive ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const next = facingMode === 'environment' ? 'user' : 'environment';
                          setFacingMode(next);
                          void startCamera(next);
                        }}
                        className="flex h-13 w-13 items-center justify-center rounded-full border border-white/12 bg-[#162852] text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                        aria-label="Flip board camera lens"
                      >
                        <FlipHorizontal size={20} />
                      </button>
                      <span className="text-[11px] font-medium text-[#9EB2D8]">Flip Lens</span>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setInputMode('live');
                          setBoardImage(null);
                          void startCamera(facingMode);
                        }}
                        className="flex h-13 w-13 items-center justify-center rounded-full border border-white/12 bg-[#162852] text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                        aria-label="Start live board camera"
                      >
                        <Video size={20} />
                      </button>
                      <span className="text-[11px] font-medium text-[#9EB2D8]">Live Cam</span>
                    </>
                  )}
                </div>
              </div>

              {/* Compact Secondary Board Controls */}
              {(cameraActive || boardImage) && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor="pinboard-camera-input"
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[11px] font-medium text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                    >
                      <Camera size={12} className="text-[#E6BC5C]" />
                      <span>Take New Picture</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {cameraActive && (
                      <>
                        <button
                          type="button"
                          onClick={() => setAutoScan((v) => !v)}
                          className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold ${
                            autoScan
                              ? 'border-[#E6BC5C] bg-[#E6BC5C]/15 text-[#F6DFA2]'
                              : 'border-white/10 bg-[#0B1630] text-[#B4C4E4] hover:text-white'
                          }`}
                        >
                          <ScanLine size={12} />
                          <span>{autoScan ? 'Auto On' : 'Auto Off'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="inline-flex min-h-[34px] items-center rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[#B4C4E4] hover:text-white"
                          aria-label="Stop camera"
                        >
                          <VideoOff size={13} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Expandable Board Picture & Catalog Sync Settings Drawer */}
              {showPictureSettings && (
                <div className="mt-4 space-y-3 rounded-2xl border border-[#E6BC5C]/30 bg-[#0B1630] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Board Picture &amp; Catalog Sync Settings</span>
                    <button
                      type="button"
                      onClick={() => setShowPictureSettings(false)}
                      className="rounded-md p-1 text-[#9EB2D8] hover:text-white"
                      aria-label="Close board settings"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <p className="text-[11px] font-medium text-[#9EB2D8]">Camera Lens</p>
                      <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                        {(
                          [
                            ['environment', 'Rear Lens'],
                            ['user', 'Front Lens'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setFacingMode(val)}
                            className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                              facingMode === val ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-[#9EB2D8]">Board Resolution</p>
                      <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                        {(
                          [
                            ['ultra', 'Ultra Sharp'],
                            ['standard', 'Standard Fast'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setBoardResolution(val)}
                            className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                              boardResolution === val ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-[#9EB2D8]">Blur &amp; Low-Light Warning</p>
                      <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                        {(
                          [
                            [true, 'Warn On'],
                            [false, 'Off'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={String(val)}
                            type="button"
                            onClick={() => {
                              setLightingCheckEnabled(val);
                              if (!val) {
                                setBoardQuality(null);
                                setPendingPoorQualityBoard(null);
                              }
                            }}
                            className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                              lightingCheckEnabled === val
                                ? 'bg-[#E6BC5C] text-[#081228]'
                                : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-[#9EB2D8]">Auto-Scan After Upload</p>
                      <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                        {(
                          [
                            [false, 'Manual Tap'],
                            [true, 'Auto Start'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={String(val)}
                            type="button"
                            onClick={() => setAutoScanOnUpload(val)}
                            className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                              autoScanOnUpload === val ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <p className="text-[11px] font-medium text-[#9EB2D8]">
                        Catalog Sync (Internal + External DB Lookup &amp; Auto-Add New Pins)
                      </p>
                      <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                        {(
                          [
                            [true, 'Auto Search DBs & Add New Pins'],
                            [false, 'Manual Review First'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={String(val)}
                            type="button"
                            onClick={() => setAutoSyncToCatalog(val)}
                            className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                              autoSyncToCatalog === val ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <input
            id="pinboard-file-input"
            ref={fileRef}
            type="file"
            accept="image/*"
            onChange={handleSelectFile}
            className="sr-only"
          />
          <input
            id="pinboard-camera-input"
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture={facingMode}
            onChange={handleSelectFile}
            className="sr-only"
          />

          {boardImage && (
            <div className="space-y-2.5">
              {boardQuality && !boardQuality.ok && !pendingPoorQualityBoard && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#E09F3E]/45 bg-[#E09F3E]/12 p-3 text-xs text-[#F7DDA8]">
                  <Sun size={16} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
                  <div className="flex-1">
                    <p className="font-semibold text-[#FDE8BD]">{boardQuality.headline}</p>
                    <p className="mt-0.5 leading-relaxed text-[#EED39C]">{boardQuality.advice}</p>
                    <button
                      type="button"
                      onClick={() => setPhotoChoiceOpen('replace')}
                      className="mt-2 inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-[#E6BC5C] px-3 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78]"
                    >
                      <Camera size={12} />
                      <span>Retake in a Well-Lit Area</span>
                    </button>
                  </div>
                </div>
              )}

              {pendingPoorQualityBoard && (
                <div className="rounded-2xl border border-[#E09F3E]/55 bg-[#231807] p-4 text-xs text-[#F7DDA8] shadow-lg">
                  <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E09F3E]/45 bg-[#E09F3E]/15 text-[#E6BC5C]">
                      <Sun size={18} />
                    </div>
                    <div className="flex-1">
                      <p className="font-display text-sm font-bold text-[#FDE8BD]">
                        {pendingPoorQualityBoard.report.headline}
                      </p>
                      <p className="mt-1 leading-relaxed text-[#EED39C]">
                        {pendingPoorQualityBoard.report.advice} Blurry or poorly lit board photos make individual pins harder to identify and cut out cleanly.
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPendingPoorQualityBoard(null);
                            if (inputMode === 'live') {
                              setBoardImage(null);
                              void startCamera(facingMode);
                            } else {
                              setPhotoChoiceOpen('replace');
                            }
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
                        >
                          <Camera size={14} />
                          <span>Retake in a Well-Lit Area</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const img = pendingPoorQualityBoard.image;
                            setPendingPoorQualityBoard(null);
                            void handleScanBoard(img, true);
                          }}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3.5 text-xs font-medium text-white hover:border-white/30"
                        >
                          <span>Scan Board Anyway</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleScanBoard()}
                  disabled={scanning}
                  className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#E6BC5C] px-4 text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78] disabled:opacity-60"
                >
                  {scanning ? <Loader2 size={16} className="animate-spin" /> : <ScanLine size={16} />}
                  <span>{scanning ? 'Detecting pins on board…' : entries.length ? 'Rescan Board' : 'Detect Pins on Board'}</span>
                </button>
                {inputMode === 'live' ? (
                  <button
                    type="button"
                    onClick={() => {
                      scanGenRef.current += 1;
                      setPhotoChoiceOpen(null);
                      setBoardImage(null);
                      setBoardQuality(null);
                      setPendingPoorQualityBoard(null);
                      setEntries([]);
                      setBoardSummary(null);
                      setSyncProgress(null);
                      setSyncSummary(null);
                      setSelectedIdx(null);
                      void startCamera(facingMode);
                    }}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#142449] px-4 text-xs font-medium text-white hover:border-white/25"
                  >
                    <Video size={14} />
                    <span>Resume Camera</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPhotoChoiceOpen((curr) => (curr === 'replace' ? null : 'replace'))}
                    className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#142449] px-4 text-xs font-medium text-white hover:border-white/25"
                  >
                    <Upload size={14} />
                    <span>New Photo</span>
                  </button>
                )}
              </div>

              {photoChoiceOpen === 'replace' && (
                <div className="rounded-2xl border border-[#E6BC5C]/35 bg-[#0F1D3D] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Choose a new pinboard photo</span>
                    <button
                      type="button"
                      onClick={() => setPhotoChoiceOpen(null)}
                      className="rounded-md p-1 text-[#9EB2D8] hover:text-white"
                      aria-label="Close photo options"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label
                      htmlFor="pinboard-file-input"
                      className="flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#0B1630] px-3 text-xs font-semibold text-white transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                    >
                      <FolderOpen size={15} className="text-[#E6BC5C]" />
                      <span>Choose File</span>
                    </label>
                    <label
                      htmlFor="pinboard-camera-input"
                      className="flex min-h-[42px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#0B1630] px-3 text-xs font-semibold text-white transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                    >
                      <Camera size={15} className="text-[#E6BC5C]" />
                      <span>Take a Picture</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#0B1630]/80 px-3.5 py-2.5 text-[11px] text-[#9EB2D8]">
            <Sun size={14} className="shrink-0 text-[#E6BC5C]" />
            <span>
              <strong className="text-[#DCE5F7]">Well-lit area tip:</strong> Shoot straight-on in bright, even light with steady hands so every pin crops cleanly with no background.
            </span>
          </div>

          {error && (
            <div className="rounded-xl border border-[#DC5353]/35 bg-[#DC5353]/10 p-3 text-xs text-[#F4B4B4]">
              {error}
            </div>
          )}
        </div>

        {/* Right: Detected pins list + bulk actions */}
        <div className="space-y-4 lg:col-span-6">
          {entries.length === 0 && !scanning && (
            <div className="flex h-full min-h-[300px] flex-col justify-center rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-6">
              <h2 className="font-display text-lg font-bold text-white">How Pin Board Scanning Works</h2>
              <div className="mt-4 space-y-3 text-xs text-[#B4C4E4]">
                <div className="border-b border-white/[0.06] pb-3">
                  <p className="text-sm font-medium text-white">1. Multi-pin detection &amp; auto-cropping</p>
                  <p className="mt-0.5">AI spots every distinct pin on your board photo and crops each one into a square pin card photo.</p>
                </div>
                <div className="border-b border-white/[0.06] pb-3">
                  <p className="text-sm font-medium text-white">2. Auto-match internal 2,189-pin catalog</p>
                  <p className="mt-0.5">Real pins already in PinVault automatically get their clean cutout photo attached to their catalog card.</p>
                </div>
                <div>
                  <p className="text-sm font-medium text-white">3. Search external databases &amp; add new pins</p>
                  <p className="mt-0.5">Pins not in PinVault are automatically looked up across external Disney pin databases and added to the catalog with their cutout picture and full info (fakes are skipped).</p>
                </div>
              </div>
            </div>
          )}

          {scanning && (
            <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-8 text-center">
              <Loader2 size={28} className="animate-spin text-[#E6BC5C]" />
              <p className="mt-4 font-display text-base font-semibold text-white">Scanning your pin board…</p>
              <p className="mt-1 text-xs text-[#9EB2D8]">Locating each pin, cropping thumbnails, checking internal &amp; external databases, and filtering fakes.</p>
            </div>
          )}

          {entries.length > 0 && !scanning && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base font-bold text-white">
                        {entries.length - skippedFakeTotal} Real Pin{entries.length - skippedFakeTotal === 1 ? '' : 's'}
                        {skippedFakeTotal > 0 ? ` · ${skippedFakeTotal} Fake Skipped` : ' Detected'}
                      </h2>
                      {fakeCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded border border-[#DC5353]/45 bg-[#DC5353]/15 px-2 py-0.5 text-[11px] font-semibold text-[#F4B4B4]">
                          <ShieldAlert size={11} />
                          <span>{fakeCount} Likely Fake</span>
                        </span>
                      )}
                      {suspiciousCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded border border-[#E09F3E]/45 bg-[#E09F3E]/15 px-2 py-0.5 text-[11px] font-semibold text-[#F5D096]">
                          <AlertTriangle size={11} />
                          <span>{suspiciousCount} Possible Fake</span>
                        </span>
                      )}
                    </div>
                    {boardSummary && <p className="mt-0.5 text-xs text-[#9EB2D8]">{boardSummary}</p>}
                  </div>
                  {skippedFakeTotal > 0 && (
                    <button
                      type="button"
                      onClick={() => setHideSkippedFakes((v) => !v)}
                      className="inline-flex min-h-[32px] items-center rounded-lg border border-white/12 bg-[#0B1630] px-2.5 text-[11px] font-medium text-[#DCE5F7] hover:border-white/25 hover:text-white"
                    >
                      {hideSkippedFakes
                        ? `Show ${skippedFakeTotal} Skipped Fake${skippedFakeTotal === 1 ? '' : 's'}`
                        : `Hide ${skippedFakeTotal} Skipped Fake${skippedFakeTotal === 1 ? '' : 's'}`}
                    </button>
                  )}
                </div>

                {syncProgress && (
                  <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-[#E6BC5C]/40 bg-[#E6BC5C]/12 px-3 py-2 text-xs text-[#F6DFA2]">
                    <Loader2 size={14} className="shrink-0 animate-spin text-[#E6BC5C]" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#FAF6EC]">
                        Searching internal &amp; external databases &amp; adding to catalog ({syncProgress.done}/{syncProgress.total})…
                      </p>
                      <p className="text-[11px] text-[#E6BC5C]">
                        {syncProgress.matchedAdded} catalog photo{syncProgress.matchedAdded === 1 ? '' : 's'} updated ·{' '}
                        {syncProgress.newCreated} new pin{syncProgress.newCreated === 1 ? '' : 's'} added with cutouts
                        {syncProgress.fakesSkipped > 0 ? ` · ${syncProgress.fakesSkipped} fake skipped` : ''}
                      </p>
                    </div>
                  </div>
                )}

                {!syncProgress && syncSummary && (
                  <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 px-3 py-2 text-xs text-[#8BE2BC]">
                    <CheckCircle2 size={15} className="shrink-0 text-[#2EAD7A]" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#D6F7E8]">Catalog Sync Complete</p>
                      <p className="text-[11px] text-[#8BE2BC]">
                        {syncSummary.matchedAdded} existing catalog card{syncSummary.matchedAdded === 1 ? '' : 's'} updated with cutout photos ·{' '}
                        {syncSummary.newCreated} new pin{syncSummary.newCreated === 1 ? '' : 's'} searched externally &amp; added to catalog
                        {syncSummary.fakesSkipped > 0 ? ` · ${syncSummary.fakesSkipped} fake skipped` : ''}
                      </p>
                    </div>
                  </div>
                )}

                {(matchedUnattachedCount > 0 || missingCount > 0 || realBoardPinCount > 0) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {matchedUnattachedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleAttachAllMatched()}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#2EAD7A] px-3.5 text-xs font-semibold text-[#071024] hover:bg-[#38C48B]"
                      >
                        <CheckCircle2 size={14} />
                        <span>Attach {matchedUnattachedCount} Real Cutout Photos</span>
                      </button>
                    )}
                    {realBoardPinCount > 0 && (
                      <PinboardPicker
                        pinboards={pinboards}
                        onToggleBoard={(boardId) => {
                          void (async () => {
                            for (let idx = 0; idx < entries.length; idx++) {
                              const e = entries[idx];
                              if (isSuspectedFakeVerdict(e.detected.verdict)) continue;
                              const target = e.createdPin || e.matchedPin;
                              if (target) {
                                if (e.matchedPin && !e.photoAttached && (e.cutoutDataUrl || e.cropDataUrl)) {
                                  const cleanCutout = await ensureEntryCutout(idx, e);
                                  if (cleanCutout) {
                                    onSetPinPhoto(e.matchedPin.id, cleanCutout);
                                  }
                                }
                                onEnsurePinInBoard(boardId, target.id);
                              }
                            }
                            setEntries((prev) =>
                              prev.map((e) =>
                                e.matchedPin && (e.cutoutDataUrl || e.cropDataUrl) && !isSuspectedFakeVerdict(e.detected.verdict)
                                  ? { ...e, photoAttached: true }
                                  : e
                              )
                            );
                          })();
                        }}
                        onCreateBoard={onCreatePinboard}
                        label={`Add ${realBoardPinCount} Real to Pinboard`}
                        compact
                      />
                    )}
                    {missingCount > 0 && (
                      <button
                        type="button"
                        disabled={bulkBusy}
                        onClick={() => void handleLookupAllMissing()}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-60"
                      >
                        {bulkBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                        <span>
                          {bulkBusy && bulkProgress
                            ? `Looking up ${bulkProgress.done}/${bulkProgress.total}…`
                            : bulkBusy
                              ? 'Looking up missing pins…'
                              : `Look Up & Create ${missingCount} Missing Real Cards`}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="max-h-[60vh] space-y-2.5 overflow-y-auto pr-1">
                {entries.map((entry, idx) => {
                  const active = selectedIdx === idx;
                  const targetPin = entry.createdPin || entry.matchedPin;
                  const isLikelyFake = entry.detected.verdict === 'likely_fake';
                  const isSuspicious = entry.detected.verdict === 'suspicious';
                  const isFlaggedFake = isLikelyFake || isSuspicious;

                  if (hideSkippedFakes && isFlaggedFake) return null;

                  const displayRelease =
                    targetPin?.releaseDate ||
                    entry.detected.releaseDate ||
                    (entry.detected.releaseYear ? String(entry.detected.releaseYear) : 'Unknown');
                  const displayEdition =
                    targetPin?.editionType || entry.detected.editionType || 'Unknown';
                  const displayPark =
                    targetPin?.park || entry.detected.park || 'Disney Parks';
                  const displayCharacters =
                    (targetPin?.characters?.length ? targetPin.characters : entry.detected.characters).join(', ') ||
                    'Unidentified';

                  return (
                    <div
                      key={entry.detected.id}
                      onClick={() => setSelectedIdx(idx)}
                      className={`rounded-2xl border p-3 transition-colors ${
                        isLikelyFake
                          ? active
                            ? 'border-[#DC5353] bg-[#261326]'
                            : 'border-[#DC5353]/45 bg-[#221124] hover:border-[#DC5353]/70'
                          : isSuspicious
                            ? active
                              ? 'border-[#E09F3E] bg-[#241E14]'
                              : 'border-[#E09F3E]/40 bg-[#1E1914] hover:border-[#E09F3E]/70'
                            : active
                              ? 'border-[#E6BC5C]/65 bg-[#142449]'
                              : 'border-white/[0.08] bg-[#0F1D3D] hover:border-white/20'
                      }`}
                    >
                      <div className="flex gap-3">
                        <div className="relative flex h-20 w-20 shrink-0 items-center justify-center bg-transparent p-1">
                          {(entry.cutoutDataUrl || entry.cropDataUrl) && (
                            <img
                              src={entry.cutoutDataUrl || entry.cropDataUrl}
                              alt={entry.detected.pinName}
                              className={`h-full w-full object-contain drop-shadow-[0_8px_12px_rgba(2,7,18,0.72)] transition-opacity ${
                                isFlaggedFake ? 'opacity-65' : entry.cuttingOut ? 'opacity-75' : 'opacity-100'
                              }`}
                            />
                          )}
                          {entry.cuttingOut && (
                            <span
                              className="absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-full bg-[#071024]/90 text-[#E6BC5C]"
                              title="Removing background…"
                            >
                              <Loader2 size={11} className="animate-spin" />
                            </span>
                          )}
                          <span
                            className={`absolute left-0 top-0 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 font-mono-data text-[10px] font-bold ${
                              isLikelyFake
                                ? 'bg-[#DC5353] text-white'
                                : isSuspicious
                                  ? 'bg-[#E09F3E] text-[#081228]'
                                  : 'bg-[#040917]/80 text-[#F6DFA2]'
                            }`}
                          >
                            #{entry.detected.index}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isLikelyFake ? (
                              <span className="inline-flex items-center gap-1 rounded border border-[#DC5353]/50 bg-[#DC5353]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#F6B4B4]">
                                <ShieldAlert size={10} />
                                <span>Skipped · Likely Fake / Scrapper</span>
                              </span>
                            ) : isSuspicious ? (
                              <span className="inline-flex items-center gap-1 rounded border border-[#E09F3E]/50 bg-[#E09F3E]/18 px-1.5 py-0.5 text-[10px] font-semibold text-[#F5D096]">
                                <AlertTriangle size={10} />
                                <span>Skipped · Possible Fake</span>
                              </span>
                            ) : entry.detected.verdict === 'authentic' ? (
                              <span className="inline-flex items-center gap-1 rounded border border-[#2EAD7A]/40 bg-[#2EAD7A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#8BE2BC]">
                                <ShieldCheck size={10} />
                                <span>Likely Real</span>
                              </span>
                            ) : null}

                            {!isFlaggedFake && (
                              entry.createdPin ? (
                                <span className="rounded border border-[#2EAD7A]/40 bg-[#2EAD7A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#8BE2BC]">
                                  Card Created
                                </span>
                              ) : entry.matchedPin ? (
                                <span className="rounded border border-[#4E8FB8]/45 bg-[#4E8FB8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#9BD0F2]">
                                  In Catalog · {Math.round(entry.matchScore * 100)}%
                                </span>
                              ) : (
                                <span className="rounded border border-[#E6BC5C]/40 bg-[#E6BC5C]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F6DFA2]">
                                  Not in Catalog
                                </span>
                              )
                            )}
                            <span className="font-mono-data text-[10px] text-[#9EB2D8]">
                              {entry.detected.confidence}% AI ·{' '}
                              {targetPin ? `$${targetPin.lastSoldPrice.toFixed(2)}` : entry.detected.estimatedLastSold}
                            </span>
                          </div>

                          <p className="mt-1 line-clamp-1 text-sm font-semibold text-white">
                            {targetPin ? targetPin.title : entry.detected.pinName}
                          </p>
                          <p className="line-clamp-1 text-[11px] text-[#9EB2D8]">
                            {entry.createdPin
                              ? `${entry.createdPin.pinNumber} · ${entry.createdPin.setName}`
                              : entry.matchedPin
                                ? `Matched ${entry.matchedPin.pinNumber} (AI saw: ${entry.detected.pinName})`
                                : `${entry.detected.franchise}${entry.detected.setName ? ` · ${entry.detected.setName}` : ''}`}
                          </p>

                          {/* Collector details: Release Date, Edition, Park, Characters (+ Retail/Rarity when matched in DB) */}
                          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border border-white/[0.06] bg-[#0B1630] px-2.5 py-1.5 text-[10px]">
                            <div className="truncate">
                              <span className="text-[#839AC4]">Release: </span>
                              <span className="font-medium text-[#FAF6EC]">{displayRelease}</span>
                            </div>
                            <div className="truncate">
                              <span className="text-[#839AC4]">Edition: </span>
                              <span className="font-medium text-[#FAF6EC]">{displayEdition}</span>
                            </div>
                            <div className="truncate">
                              <span className="text-[#839AC4]">Park: </span>
                              <span className="font-medium text-[#FAF6EC]">{displayPark}</span>
                            </div>
                            <div className="truncate">
                              <span className="text-[#839AC4]">Character: </span>
                              <span className="font-medium text-[#FAF6EC]">{displayCharacters}</span>
                            </div>
                            {targetPin && (
                              <>
                                <div className="truncate">
                                  <span className="text-[#839AC4]">Retail / Resell: </span>
                                  <span className="font-mono-data font-medium text-[#FAF6EC]">
                                    ${targetPin.originalRetailPrice.toFixed(2)} · ${targetPin.currentResellLow.toFixed(0)}–${targetPin.currentResellHigh.toFixed(0)}
                                  </span>
                                </div>
                                <div className="truncate">
                                  <span className="text-[#839AC4]">Rarity / Risk: </span>
                                  <span className="font-medium text-[#FAF6EC]">
                                    {targetPin.rarity} · {targetPin.scrapperRisk} Risk
                                  </span>
                                </div>
                              </>
                            )}
                          </div>

                          {isFlaggedFake && (
                            <div
                              className={`mt-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                isLikelyFake
                                  ? 'border-[#DC5353]/35 bg-[#DC5353]/10 text-[#F4B4B4]'
                                  : 'border-[#E09F3E]/35 bg-[#E09F3E]/10 text-[#F5D096]'
                              }`}
                            >
                              <p className="font-semibold">
                                {isLikelyFake
                                  ? 'Fake / Scrapper Detected — Automatically skipped & blocked from catalog'
                                  : 'Possible Fake Detected — Automatically skipped & photo not added'}
                              </p>
                              {(entry.detected.fakeReasons?.length ? entry.detected.fakeReasons : entry.detected.quickNote ? [entry.detected.quickNote] : []).length > 0 && (
                                <p className="mt-0.5 text-[10px] opacity-90">
                                  {(entry.detected.fakeReasons?.length
                                    ? entry.detected.fakeReasons
                                    : [entry.detected.quickNote]
                                  ).join(' · ')}
                                </p>
                              )}
                            </div>
                          )}

                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {isFlaggedFake ? (
                              <>
                                <span className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#DC5353]/35 bg-[#DC5353]/10 px-2.5 text-[11px] font-semibold text-[#F4B4B4]">
                                  <ShieldAlert size={12} />
                                  <span>Skipped (Fake)</span>
                                </span>
                                {entry.matchedPin && (
                                  <button
                                    type="button"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      onSelectPin(entry.matchedPin!);
                                    }}
                                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-white/12 px-2.5 text-[11px] font-medium text-white hover:border-[#E6BC5C]/50"
                                  >
                                    <span>Compare Real Card</span>
                                    <ExternalLink size={11} />
                                  </button>
                                )}
                              </>
                            ) : (
                              <>
                                {entry.matchedPin && !entry.createdPin && (
                                  <button
                                    type="button"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      void handleAttachPhoto(idx);
                                    }}
                                    className={`inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${
                                      entry.photoAttached
                                        ? 'border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 text-[#8BE2BC]'
                                        : 'bg-[#E6BC5C] text-[#081228] hover:bg-[#F2CE78]'
                                    }`}
                                  >
                                    <CheckCircle2 size={12} />
                                    <span>{entry.photoAttached ? 'Cutout Set on Card' : 'Set Cutout on Card'}</span>
                                  </button>
                                )}

                                {!entry.matchedPin && !entry.createdPin && (
                                  <button
                                    type="button"
                                    disabled={entry.lookingUp}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      void handleLookupAndCreate(idx);
                                    }}
                                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#E6BC5C] px-2.5 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-60"
                                  >
                                    {entry.lookingUp ? (
                                      <Loader2 size={12} className="animate-spin" />
                                    ) : (
                                      <Globe size={12} />
                                    )}
                                    <span>{entry.lookingUp ? 'Searching web data…' : 'Look Up & Create Card'}</span>
                                  </button>
                                )}

                                {entry.matchedPin && !entry.createdPin && !entry.photoAttached && (
                                  <button
                                    type="button"
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      setEntries((prev) =>
                                        prev.map((e, i) =>
                                          i === idx ? { ...e, matchedPin: null, matchScore: 0 } : e
                                        )
                                      );
                                    }}
                                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-white/10 px-2.5 text-[11px] text-[#B4C4E4] hover:text-white"
                                  >
                                    <Plus size={11} />
                                    <span>Not this pin</span>
                                  </button>
                                )}

                                {targetPin && (
                                  <>
                                    <PinboardPicker
                                      pinboards={pinboards}
                                      selectedPinId={targetPin.id}
                                      onToggleBoard={(boardId) => {
                                        void (async () => {
                                          if (entry.matchedPin && !entry.photoAttached && (entry.cutoutDataUrl || entry.cropDataUrl)) {
                                            const cleanCutout = await ensureEntryCutout(idx, entry);
                                            if (cleanCutout) {
                                              onSetPinPhoto(entry.matchedPin.id, cleanCutout);
                                            }
                                            setEntries((prev) =>
                                              prev.map((e, i) =>
                                                i === idx
                                                  ? { ...e, cutoutDataUrl: cleanCutout || e.cutoutDataUrl, photoAttached: true }
                                                  : e
                                              )
                                            );
                                          }
                                          onTogglePinInBoard(boardId, targetPin.id);
                                        })();
                                      }}
                                      onCreateBoard={onCreatePinboard}
                                      label="Board"
                                      compact
                                    />
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        onSelectPin(targetPin);
                                      }}
                                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-white/12 px-2.5 text-[11px] font-medium text-white hover:border-[#E6BC5C]/50"
                                    >
                                      <span>Open Card</span>
                                      <ExternalLink size={11} />
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </div>

                          {entry.lookupError && (
                            <p className="mt-1.5 text-[11px] text-[#F4B4B4]">{entry.lookupError}</p>
                          )}

                          {(entry.createdPin || entry.matchedPin) && entry.sources.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] text-[#9EB2D8]">
                              <span>Matched sources:</span>
                              {entry.sources.slice(0, 3).map((s) => (
                                <a
                                  key={s.url}
                                  href={s.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(ev) => ev.stopPropagation()}
                                  className="text-[#E6BC5C] hover:underline"
                                >
                                  {(() => {
                                    try {
                                      return new URL(s.url).hostname.replace(/^www\./, '');
                                    } catch {
                                      return 'source';
                                    }
                                  })()}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  scanGenRef.current += 1;
                  setBoardImage(null);
                  setBoardQuality(null);
                  setPendingPoorQualityBoard(null);
                  setEntries([]);
                  setBoardSummary(null);
                  setSyncProgress(null);
                  setSyncSummary(null);
                  setSelectedIdx(null);
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 px-3 text-xs font-medium text-[#B4C4E4] hover:text-white"
              >
                <RefreshCw size={13} />
                <span>Clear Board Scan</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
