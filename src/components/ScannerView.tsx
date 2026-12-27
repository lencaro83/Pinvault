import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  BookmarkPlus,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FlipHorizontal,
  FolderOpen,
  Globe,
  HelpCircle,
  History,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  Plus,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Video,
  VideoOff,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import type { DisneyPin, PinBoard, PinBoardTheme, SavedScanEntry, ScanResult } from '../types/pin';
import { BoardScannerPanel } from './BoardScannerPanel';
import { PinboardPicker } from './PinboardPicker';
import { PinVisual } from './PinVisual';
import {
  buildTradeItemFromCatalogPin,
  buildTradeItemFromScan,
  getPinAgeInfo,
  TradeScannerPanel,
  type TradePinItem,
} from './TradeScannerPanel';
import { SessionScannerPanel, type SessionScanItem } from './SessionScannerPanel';
import {
  AUTO_CATALOG_MATCH_THRESHOLD,
  buildPinFromLookup,
  findTopCatalogMatches,
  isSuspectedFakeVerdict,
  parsePriceNumber,
} from '../utils/pinMatch';
import {
  compositeCutoutOnWhite,
  cutoutPinBackground,
  hasAlphaTransparency,
  resizeTransparentCutout,
} from '../utils/pinCutout';
import {
  assessPhotoQuality,
  cropVideoToRoi,
  DEFAULT_PIN_ROI,
  type PhotoQualityReport,
} from '../utils/photoQuality';

type ScannerTabMode = 'single' | 'session' | 'board' | 'trade';

interface VisualCandidateMatch {
  title: string;
  source: string;
  price?: string;
  url: string;
  imageUrl?: string;
  isVisualMatch?: boolean;
}

interface ScannerViewProps {
  pins: DisneyPin[];
  history: SavedScanEntry[];
  onSaveScan: (entry: SavedScanEntry) => void;
  onUpdateScan?: (id: string, patch: Partial<SavedScanEntry>) => void;
  onDeleteScan: (id: string) => void;
  onAddPinFromScan: (result: ScanResult, imageUrl: string, targetBoardId?: string) => string;
  onSetPinPhoto: (pinId: string, photoUrl: string | null) => void;
  onCreatePinCard: (pin: DisneyPin) => void;
  onAutoShareNewPin?: (
    pin: DisneyPin,
    opts?: {
      imageDataUrl?: string | null;
      officialDisneyStoreImageUrl?: string | null;
      verifiedDatabases?: string[];
      isFake?: boolean;
      allowPhotoReplace?: boolean;
    }
  ) => Promise<DisneyPin | null>;
  onMarkOwned: (pinId: string) => void;
  pinboards: PinBoard[];
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onTogglePinInBoard: (boardId: string, pinId: string) => void;
  onEnsurePinInBoard: (boardId: string, pinId: string) => void;
  onSelectPin: (pin: DisneyPin) => void;
  onSearchLive: (query: string) => void;
}

function isOfficialDisneyStoreUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      h.endsWith('disneystore.com') ||
      h.endsWith('shopdisney.com') ||
      h.endsWith('disneypinsblog.com') ||
      h === 'cdn-ssl.s7.disneystore.com' ||
      h === 'cdn-ssl.s7.shopdisney.com'
    );
  } catch {
    return false;
  }
}

function extractVerifiedDatabases(
  sources: Array<{ url: string; title: string }>,
  candidates: VisualCandidateMatch[]
): string[] {
  const found = new Set<string>();
  const inspect = (text: string) => {
    const t = text.toLowerCase();
    if (t.includes('pinpics')) found.add('PinPics');
    if (t.includes('pinandpop') || t.includes('pin & pop')) found.add('Pin & Pop');
    if (t.includes('pintradingdb') || t.includes('pin trading database')) found.add('PinTradingDB');
    if (t.includes('disneystore.com') || t.includes('shopdisney.com') || t.includes('disney store')) {
      found.add('Disney Store Official');
    }
    if (t.includes('disneypinsblog')) found.add('Disney Pins Blog');
  };
  for (const s of sources) inspect(`${s.url} ${s.title}`);
  for (const c of candidates) inspect(`${c.source} ${c.url} ${c.imageUrl || ''}`);
  return Array.from(found);
}

function findAccurateDisneyStoreImage(
  candidates: VisualCandidateMatch[],
  refPhoto?: string | null
): string | null {
  if (isOfficialDisneyStoreUrl(refPhoto)) return refPhoto!.trim();
  const visualMatch = candidates.find(
    (c) => c.isVisualMatch && (isOfficialDisneyStoreUrl(c.imageUrl) || isOfficialDisneyStoreUrl(c.url))
  );
  if (visualMatch && isOfficialDisneyStoreUrl(visualMatch.imageUrl)) {
    return visualMatch.imageUrl!.trim();
  }
  const topStore = candidates.find(
    (c) => isOfficialDisneyStoreUrl(c.imageUrl) && !c.imageUrl!.toLowerCase().includes('pinpics')
  );
  return topStore?.imageUrl?.trim() || null;
}

async function compressDataUrl(dataUrl: string, maxDim = 1024, quality = 0.82): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function loadPinImageFile(file: File, maxDim = 1024, quality = 0.82): Promise<string> {
  // Prefer createImageBitmap with EXIF orientation support so phone camera snaps are never rotated sideways
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try {
        const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/jpeg', quality);
        }
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to object URL / FileReader decoding
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('This photo format could not be read. Please use JPG, PNG, or WebP.'));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const VERDICT_META: Record<
  ScanResult['verdict'],
  { label: string; colorClass: string; bgClass: string; Icon: React.ElementType }
> = {
  authentic: {
    label: 'Likely Authentic',
    colorClass: 'text-[#2EAD7A]',
    bgClass: 'border-[#2EAD7A]/35 bg-[#2EAD7A]/10',
    Icon: ShieldCheck,
  },
  suspicious: {
    label: 'Needs Closer Check',
    colorClass: 'text-[#E09F3E]',
    bgClass: 'border-[#E09F3E]/35 bg-[#E09F3E]/10',
    Icon: AlertTriangle,
  },
  likely_fake: {
    label: 'Likely Fake / Scrapper',
    colorClass: 'text-[#DC5353]',
    bgClass: 'border-[#DC5353]/35 bg-[#DC5353]/10',
    Icon: ShieldAlert,
  },
  uncertain: {
    label: 'Uncertain — Retake Closer',
    colorClass: 'text-[#B4C4E4]',
    bgClass: 'border-white/15 bg-white/[0.04]',
    Icon: HelpCircle,
  },
};

export const ScannerView: React.FC<ScannerViewProps> = ({
  pins,
  history,
  onSaveScan,
  onUpdateScan,
  onDeleteScan,
  onAddPinFromScan,
  onSetPinPhoto,
  onCreatePinCard,
  onAutoShareNewPin,
  onMarkOwned,
  pinboards,
  onCreatePinboard,
  onTogglePinInBoard,
  onEnsurePinInBoard,
  onSelectPin,
  onSearchLive,
}) => {
  const [scannerMode, setScannerMode] = useState<ScannerTabMode>('single');

  const initialCamSettings = useMemo(() => {
    try {
      const raw = localStorage.getItem('pinvault_camera_settings_v1');
      if (!raw) return null;
      return JSON.parse(raw) as Partial<{
        captureMode: 'live' | 'picture';
        captureLens: 'environment' | 'user';
        photoQualityPreset: 'standard' | 'high';
        lightingCheckEnabled: boolean;
        cutoutQualityPreset: 'high' | 'fast';
        autoScanOnSnap: boolean;
        autoOpenMatchedCard: boolean;
        pinTypeHint: 'auto' | 'official' | 'third_party';
      }>;
    } catch {
      return null;
    }
  }, []);

  const [captureMode, setCaptureMode] = useState<'live' | 'picture'>(
    initialCamSettings?.captureMode === 'live' ? 'live' : 'picture'
  );
  const [autoScanOnSnap, setAutoScanOnSnap] = useState<boolean>(
    initialCamSettings?.autoScanOnSnap !== undefined ? Boolean(initialCamSettings.autoScanOnSnap) : true
  );
  const [pictureNeedsScan, setPictureNeedsScan] = useState(false);

  const [pinTypeHint, setPinTypeHint] = useState<'auto' | 'official' | 'third_party'>(
    initialCamSettings?.pinTypeHint || 'auto'
  );
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>(
    initialCamSettings?.captureLens === 'user' ? 'user' : 'environment'
  );
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [autoScan, setAutoScan] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);

  // Front / Back photos & quality checks
  const [frontImage, setFrontImage] = useState<string | null>(null);
  const [backImage, setBackImage] = useState<string | null>(null);
  const [liveQuality, setLiveQuality] = useState<PhotoQualityReport | null>(null);
  const [frontQuality, setFrontQuality] = useState<PhotoQualityReport | null>(null);
  const [pendingPoorQualityScan, setPendingPoorQualityScan] = useState<{
    front: string;
    back?: string | null;
    source: 'live' | 'photo';
    report: PhotoQualityReport;
  } | null>(null);

  // Single-scan state
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);
  const [activeThumb, setActiveThumb] = useState<string | null>(null);
  const [cuttingThumb, setCuttingThumb] = useState(false);

  const [matchedPin, setMatchedPin] = useState<DisneyPin | null>(null);
  const [matchScore, setMatchScore] = useState(0);
  const [altCatalogMatches, setAltCatalogMatches] = useState<Array<{ pin: DisneyPin; score: number }>>([]);
  const [photoAttached, setPhotoAttached] = useState(false);
  const [createdCard, setCreatedCard] = useState<DisneyPin | null>(null);
  const [lookupPinDraft, setLookupPinDraft] = useState<DisneyPin | null>(null);
  const [savedScanPinId, setSavedScanPinId] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupSources, setLookupSources] = useState<Array<{ url: string; title: string }>>([]);
  const [lookupCandidates, setLookupCandidates] = useState<VisualCandidateMatch[]>([]);
  const [visualMatchConfirmed, setVisualMatchConfirmed] = useState(false);
  const [visualMatchRefPhoto, setVisualMatchRefPhoto] = useState<string | null>(null);
  const [visualMatchReason, setVisualMatchReason] = useState<string | null>(null);
  const [externalHitsCount, setExternalHitsCount] = useState(0);
  const [refineQuery, setRefineQuery] = useState('');
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number; locked: boolean } | null>(null);

  // Interactive "Wrong Match / Correct Match" visual photo picker state
  const [matchFeedback, setMatchFeedback] = useState<'none' | 'correct' | 'wrong'>('none');
  const [browseMoreOpen, setBrowseMoreOpen] = useState(false);
  const [browseQuery, setBrowseQuery] = useState('');
  const [browsePage, setBrowsePage] = useState(0);
  const [browseHasMore, setBrowseHasMore] = useState(true);
  const [browseBusy, setBrowseBusy] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [browsePhotos, setBrowsePhotos] = useState<VisualCandidateMatch[]>([]);
  const [selectedMatchUrl, setSelectedMatchUrl] = useState<string | null>(null);
  const [brokenCompareImg, setBrokenCompareImg] = useState(false);
  const [sharedToDbMessage, setSharedToDbMessage] = useState<string | null>(null);

  // Session mode state
  const [sessionItems, setSessionItems] = useState<SessionScanItem[]>([]);

  // Trade mode state
  const [tradeSide, setTradeSide] = useState<'yours' | 'theirs'>('theirs');
  const [tradeItems, setTradeItems] = useState<TradePinItem[]>([]);

  // Picture Settings state
  const [showPictureSettings, setShowPictureSettings] = useState(false);
  const [captureLens, setCaptureLens] = useState<'environment' | 'user'>(
    initialCamSettings?.captureLens === 'user' ? 'user' : 'environment'
  );
  const [photoQualityPreset, setPhotoQualityPreset] = useState<'standard' | 'high'>(
    initialCamSettings?.photoQualityPreset === 'standard' ? 'standard' : 'high'
  );
  const [lightingCheckEnabled, setLightingCheckEnabled] = useState(
    initialCamSettings?.lightingCheckEnabled !== undefined ? Boolean(initialCamSettings.lightingCheckEnabled) : true
  );
  const [cutoutQualityPreset, setCutoutQualityPreset] = useState<'high' | 'fast'>(
    initialCamSettings?.cutoutQualityPreset === 'high' ? 'high' : 'fast'
  );
  const [autoOpenMatchedCard, setAutoOpenMatchedCard] = useState(Boolean(initialCamSettings?.autoOpenMatchedCard));
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(
        'pinvault_camera_settings_v1',
        JSON.stringify({
          captureMode,
          captureLens,
          photoQualityPreset,
          lightingCheckEnabled,
          cutoutQualityPreset,
          autoScanOnSnap,
          autoOpenMatchedCard,
          pinTypeHint,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [
    autoOpenMatchedCard,
    autoScanOnSnap,
    captureLens,
    captureMode,
    cutoutQualityPreset,
    lightingCheckEnabled,
    photoQualityPreset,
    pinTypeHint,
  ]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const frontUploadRef = useRef<HTMLInputElement | null>(null);
  const frontCameraRef = useRef<HTMLInputElement | null>(null);
  const backUploadRef = useRef<HTMLInputElement | null>(null);
  const backCameraRef = useRef<HTMLInputElement | null>(null);
  const resultPanelRef = useRef<HTMLDivElement | null>(null);
  const historySectionRef = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const lookupGenRef = useRef(0);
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
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user' = facingMode) => {
      setCameraError(null);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Live camera is unavailable in this browser view. Tap Open File or Take Picture below to scan.'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const track = stream.getVideoTracks()[0];
        const caps =
          track && typeof track.getCapabilities === 'function'
            ? (track.getCapabilities() as {
                torch?: boolean;
                focusMode?: string[];
                exposureMode?: string[];
                whiteBalanceMode?: string[];
              })
            : {};
        setTorchSupported(Boolean(caps?.torch));
        setTorchOn(false);

        // Engage continuous auto-focus, exposure, and white balance when camera hardware supports it
        if (track && typeof track.applyConstraints === 'function') {
          const advanced: Record<string, unknown> = {};
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            advanced.focusMode = 'continuous';
          }
          if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
            advanced.exposureMode = 'continuous';
          }
          if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes('continuous')) {
            advanced.whiteBalanceMode = 'continuous';
          }
          if (Object.keys(advanced).length > 0) {
            void track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] }).catch(() => {});
          }
        }

        setFrontImage(null);
        setCameraActive(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Camera permission denied.';
        setCameraError(
          msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')
            ? 'Camera access was blocked. Allow camera permission in your browser, or use Open File / Take Picture.'
            : 'Could not start live camera right now. Use Take Picture or Open File below.'
        );
        setCameraActive(false);
      }
    },
    [facingMode]
  );

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn, torchSupported]);

  const handleTapToFocus = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      if (!cameraActive) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height));
      setFocusReticle({ x: nx * 100, y: ny * 100, locked: false });

      const track = streamRef.current?.getVideoTracks()[0];
      if (track && typeof track.applyConstraints === 'function') {
        try {
          const caps =
            typeof track.getCapabilities === 'function'
              ? (track.getCapabilities() as { focusMode?: string[]; exposureMode?: string[] })
              : {};
          const focusConstraint: Record<string, unknown> = {
            pointsOfInterest: [{ x: nx, y: ny }],
          };
          if (Array.isArray(caps.focusMode)) {
            if (caps.focusMode.includes('single-shot')) focusConstraint.focusMode = 'single-shot';
            else if (caps.focusMode.includes('continuous')) focusConstraint.focusMode = 'continuous';
          }
          if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('single-shot')) {
            focusConstraint.exposureMode = 'single-shot';
          }
          await track.applyConstraints({ advanced: [focusConstraint as MediaTrackConstraintSet] });
        } catch {
          // Graceful fallback on browsers that don't expose pointsOfInterest
        }
      }

      setFocusReticle({ x: nx * 100, y: ny * 100, locked: true });
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = window.setTimeout(() => {
        setFocusReticle(null);
        // Re-engage continuous auto-focus after lock preview clears so moving to the next pin stays sharp
        const activeTrack = streamRef.current?.getVideoTracks()[0];
        if (activeTrack && typeof activeTrack.applyConstraints === 'function') {
          void activeTrack
            .applyConstraints({
              advanced: [{ focusMode: 'continuous', exposureMode: 'continuous' } as MediaTrackConstraintSet],
            })
            .catch(() => {});
        }
      }, 1900);
    },
    [cameraActive]
  );

  useEffect(() => {
    return () => {
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Continuously monitor live camera ROI lighting & Laplacian blur sharpness
  useEffect(() => {
    if (!cameraActive || scannerMode === 'board' || !lightingCheckEnabled) {
      setLiveQuality(null);
      liveQualityOkRef.current = true;
      return;
    }
    let cancelled = false;
    const checkFrame = async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const report = await assessPhotoQuality(video, DEFAULT_PIN_ROI);
      if (cancelled) return;
      setLiveQuality(report);
      liveQualityOkRef.current = report.ok;
    };
    const timer = window.setInterval(() => {
      void checkFrame();
    }, 850);
    void checkFrame();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [cameraActive, lightingCheckEnabled, scannerMode]);

  const ensureCleanCutout = useCallback(async (img: string | null | undefined): Promise<string> => {
    if (!img) return '';
    try {
      const transparent = await hasAlphaTransparency(img);
      if (transparent) return img;
      return await cutoutPinBackground(img, { maxDim: 640, force: true });
    } catch {
      return img;
    }
  }, []);

  const fetchMoreVisualMatches = useCallback(
    async (opts: { query: string; page: number; append: boolean; existingUrls?: string[] }) => {
      const q = opts.query.trim();
      if (!q) return;
      setBrowseBusy(true);
      setBrowseError(null);
      try {
        const resp = await fetch('/api/pin-visual-browse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: q,
            page: opts.page,
            excludeUrls: opts.append ? opts.existingUrls || [] : [],
          }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Unable to load pin photos.');
        const incoming: VisualCandidateMatch[] = Array.isArray(data.items)
          ? data.items.map(
              (it: {
                title: string;
                source: string;
                price?: string;
                url: string;
                imageUrl?: string;
              }) => ({
                title: it.title,
                source: it.source,
                price: it.price,
                url: it.url,
                imageUrl: it.imageUrl,
                isVisualMatch: false,
              })
            )
          : [];
        setBrowsePhotos((prev) => {
          if (!opts.append) return incoming;
          const seen = new Set(prev.map((p) => (p.imageUrl || p.url).toLowerCase()));
          const merged = [...prev];
          for (const item of incoming) {
            const k = (item.imageUrl || item.url).toLowerCase();
            if (!seen.has(k)) {
              seen.add(k);
              merged.push(item);
            }
          }
          return merged;
        });
        setBrowsePage(opts.page);
        setBrowseHasMore(Boolean(data.hasMore));
      } catch (err) {
        setBrowseError(err instanceof Error ? err.message : 'Unable to load more pin photos.');
      } finally {
        setBrowseBusy(false);
      }
    },
    []
  );

  const handleSelectVisualCandidate = useCallback(
    (cand: VisualCandidateMatch, catalogOverride?: DisneyPin | null) => {
      setBrokenCompareImg(false);
      setSelectedMatchUrl(cand.imageUrl || cand.url);
      setVisualMatchConfirmed(true);
      setVisualMatchRefPhoto(cand.imageUrl || catalogOverride?.imageUrl || null);
      setVisualMatchReason(`Selected match from ${cand.source}`);
      setMatchFeedback('correct');

      if (catalogOverride) {
        setMatchedPin(catalogOverride);
        setMatchScore(1);
        setCreatedCard(null);
        setLookupPinDraft(null);
        setPhotoAttached(false);
        setScanResult((prev) =>
          prev
            ? {
                ...prev,
                pinName: catalogOverride.title,
                pinNumber: catalogOverride.pinNumber || prev.pinNumber,
                setName: catalogOverride.setName || prev.setName,
                franchise: catalogOverride.movieOrShow || prev.franchise,
                manufacturer: catalogOverride.manufacturer || prev.manufacturer,
                parkOrOrigin: catalogOverride.park || prev.parkOrOrigin,
                releaseDate: catalogOverride.releaseDate || prev.releaseDate,
                editionSize:
                  catalogOverride.editionSize && catalogOverride.editionSize > 0
                    ? `${catalogOverride.editionType} (${catalogOverride.editionSize.toLocaleString()})`
                    : catalogOverride.editionType || prev.editionSize,
                rarity: catalogOverride.rarity || prev.rarity,
                estimatedRetailPrice: `$${catalogOverride.originalRetailPrice.toFixed(2)}`,
                estimatedResellRange: `$${catalogOverride.currentResellLow.toFixed(0)}–$${catalogOverride.currentResellHigh.toFixed(0)}`,
                estimatedLastSold: `$${catalogOverride.lastSoldPrice.toFixed(2)}`,
              }
            : prev
        );
        return;
      }

      const parsedPrice = cand.price ? parsePriceNumber(cand.price, 0) : 0;
      // Check if this picked external pin matches one in our local catalog by title
      const quickLocal = findTopCatalogMatches(
        { pinName: cand.title, setName: '', franchise: '', characters: [] },
        pins,
        1
      );
      if (quickLocal.length > 0 && quickLocal[0].score >= 0.88) {
        setMatchedPin(quickLocal[0].pin);
        setMatchScore(quickLocal[0].score);
        setCreatedCard(null);
      } else {
        setMatchedPin(null);
        setMatchScore(0);
        setCreatedCard(null);
      }

      setScanResult((prev) =>
        prev
          ? {
              ...prev,
              pinName: cand.title,
              estimatedLastSold: parsedPrice > 0 ? `$${parsedPrice.toFixed(2)}` : prev.estimatedLastSold,
            }
          : prev
      );
      setLookupPinDraft((prev) =>
        prev
          ? {
              ...prev,
              title: cand.title,
              sourceUrl: cand.url,
              imageUrl: cand.imageUrl || prev.imageUrl,
              lastSoldPrice: parsedPrice > 0 ? parsedPrice : prev.lastSoldPrice,
            }
          : prev
      );
      setLookupCandidates((prev) =>
        prev.map((c) => ({ ...c, isVisualMatch: (c.imageUrl || c.url) === (cand.imageUrl || cand.url) }))
      );

      // Share user-confirmed match with clean cutout (or official Disney Store image) to shared DB
      if (onAutoShareNewPin && !isSuspectedFakeVerdict(scanResult?.verdict)) {
        const officialStoreImg = isOfficialDisneyStoreUrl(cand.imageUrl) ? cand.imageUrl! : null;
        const confirmedPin: DisneyPin | null =
          quickLocal.length > 0 && quickLocal[0].score >= 0.88
            ? quickLocal[0].pin
            : lookupPinDraft
              ? {
                  ...lookupPinDraft,
                  title: cand.title,
                  sourceUrl: cand.url,
                  lastSoldPrice: parsedPrice > 0 ? parsedPrice : lookupPinDraft.lastSoldPrice,
                }
              : null;
        if (confirmedPin) {
          void onAutoShareNewPin(confirmedPin, {
            imageDataUrl: activeThumb || frontImage || undefined,
            officialDisneyStoreImageUrl: officialStoreImg,
            verifiedDatabases: extractVerifiedDatabases(lookupSources, [cand]),
            isFake: false,
          }).then((saved) => {
            if (saved) {
              setSharedToDbMessage(
                officialStoreImg
                  ? 'Updated shared database with official Disney Store cutout'
                  : 'Updated shared database with your clean pin cutout'
              );
            }
          });
        }
      }
    },
    [activeThumb, frontImage, lookupPinDraft, lookupSources, onAutoShareNewPin, pins, scanResult?.verdict]
  );

  const runExternalDatabaseLookup = useCallback(
    async (opts: {
      targetResult: ScanResult;
      /** Cutout or thumbnail image used for saving onto catalog cards */
      imgSource: string;
      /** Original crisp full-frame photo sent to vision & reverse-image comparison */
      rawFrontImg?: string | null;
      backImg?: string | null;
      scanId?: string | null;
      autoSaveCard?: boolean;
      tradeItemId?: string;
      sessionItemId?: string;
      customHint?: string;
    }) => {
      const myGen = ++lookupGenRef.current;
      setLookupBusy(true);
      setLookupError(null);
      setSharedToDbMessage(null);

      try {
        // Send BOTH the original crisp ROI photo AND the distraction-free tight pin close-up (when neural cutout is ready)
        const visionFront = opts.rawFrontImg || opts.imgSource;
        const [hiResFront, croppedStudioPin, hiResBack] = await Promise.all([
          visionFront ? compressDataUrl(visionFront, 1024, 0.82) : Promise.resolve(''),
          opts.imgSource ? compositeCutoutOnWhite(opts.imgSource, 1024, 0.86) : Promise.resolve(null),
          opts.backImg ? compressDataUrl(opts.backImg, 1024, 0.82) : Promise.resolve(undefined),
        ]);
        const effectiveHintName = opts.customHint?.trim() || opts.targetResult.pinName;

        const resp = await fetch('/api/pin-identify-lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: hiResFront,
            croppedPinBase64: croppedStudioPin || undefined,
            backImageBase64: hiResBack,
            hintName: effectiveHintName,
            hintSet: opts.targetResult.setName,
            hintFranchise: opts.targetResult.franchise,
            hintCharacters: opts.targetResult.characters,
            hintText: opts.customHint?.trim()
              ? [opts.targetResult.detectedText, opts.customHint.trim()].filter(Boolean).join(' ')
              : opts.targetResult.detectedText,
            hintVisualClues: opts.targetResult.visualClues,
            hintPark: opts.targetResult.parkOrOrigin,
            hintEdition: opts.targetResult.editionSize,
            hintReleaseDate: opts.targetResult.releaseDate,
            hintVerdict: opts.targetResult.verdict,
          }),
        });
        const payload = await resp.json();
        if (lookupGenRef.current !== myGen) return;
        if (!resp.ok) throw new Error(payload.error || 'Database lookup failed.');

        const d = (payload.pinData || {}) as Record<string, unknown>;
        const sources = Array.isArray(payload.sources)
          ? (payload.sources as Array<{ url: string; title: string }>)
          : [];
        const candidates = Array.isArray(payload.candidateMatches)
          ? (payload.candidateMatches as VisualCandidateMatch[])
          : [];
        const hitsCount = Number(payload.externalHitsCount || 0);
        const isConfirmedVisual = Boolean(d.visualMatchConfirmed);
        const lookupConfidence =
          typeof d.matchConfidence === 'number' && Number.isFinite(d.matchConfidence)
            ? d.matchConfidence
            : 0;

        setLookupCandidates(candidates);
        setVisualMatchConfirmed(isConfirmedVisual);
        setVisualMatchRefPhoto(
          typeof d.referenceImageUrl === 'string' && d.referenceImageUrl.trim()
            ? d.referenceImageUrl.trim()
            : null
        );
        setVisualMatchReason(
          typeof d.visualMatchReason === 'string' && d.visualMatchReason.trim()
            ? d.visualMatchReason.trim()
            : null
        );

        const blockFakePhoto =
          isSuspectedFakeVerdict(opts.targetResult.verdict) ||
          isSuspectedFakeVerdict(typeof d.photoVerdict === 'string' ? d.photoVerdict : null);

        const cleanPhoto = blockFakePhoto ? '' : await ensureCleanCutout(opts.imgSource || visionFront);
        if (lookupGenRef.current !== myGen) return;
        if (cleanPhoto) {
          setActiveThumb(cleanPhoto);
        }

        const yearMatch = (opts.targetResult.releaseDate || '').match(/(19|20)\d{2}/);
        const resolvedPin = buildPinFromLookup({
          idPrefix: 'scan-db-pin',
          codePrefix: 'SCN',
          data: d,
          fallbackName: opts.targetResult.pinName,
          fallbackSet: opts.targetResult.setName,
          fallbackFranchise: opts.targetResult.franchise,
          fallbackCharacters: opts.targetResult.characters,
          fallbackManufacturer: opts.targetResult.manufacturer,
          fallbackCategory: opts.targetResult.pinCategory,
          fallbackReleaseDate: opts.targetResult.releaseDate,
          fallbackYear: yearMatch ? Number(yearMatch[0]) : null,
          fallbackEditionType: opts.targetResult.editionSize,
          fallbackPark: opts.targetResult.parkOrOrigin,
          fallbackRarity: opts.targetResult.rarity,
          fallbackVerdict: opts.targetResult.verdict,
          fallbackRetail: opts.targetResult.estimatedRetailPrice,
          fallbackLastSold: opts.targetResult.estimatedLastSold,
          fallbackNote: opts.targetResult.historyNotes,
          imageUrl: blockFakePhoto ? undefined : cleanPhoto,
        });

        // Prevent low-confidence unconfirmed lookup guesses from overwriting a solid visual read
        const initialNameIsSpecific =
          Boolean(opts.targetResult.pinName) &&
          !/^(unknown|disney pin|scanned disney pin|pin #|no physical pin)/i.test(opts.targetResult.pinName.trim());
        const shouldAdoptLookupName =
          Boolean(opts.customHint?.trim()) ||
          isConfirmedVisual ||
          lookupConfidence >= 68 ||
          !initialNameIsSpecific;

        const mergedResult: ScanResult = {
          ...opts.targetResult,
          pinName: shouldAdoptLookupName && resolvedPin.title ? resolvedPin.title : opts.targetResult.pinName,
          pinNumber:
            resolvedPin.pinNumber && !resolvedPin.pinNumber.startsWith('SCN-')
              ? resolvedPin.pinNumber
              : opts.targetResult.pinNumber,
          setName: resolvedPin.setName || opts.targetResult.setName,
          franchise: resolvedPin.movieOrShow || opts.targetResult.franchise,
          characters:
            resolvedPin.characters.length > 0 ? resolvedPin.characters : opts.targetResult.characters,
          manufacturer: resolvedPin.manufacturer || opts.targetResult.manufacturer,
          pinCategory: resolvedPin.category || opts.targetResult.pinCategory,
          releaseDate: resolvedPin.releaseDate || opts.targetResult.releaseDate,
          editionSize: resolvedPin.editionType || opts.targetResult.editionSize,
          parkOrOrigin: resolvedPin.park || opts.targetResult.parkOrOrigin,
          rarity: resolvedPin.rarity || opts.targetResult.rarity,
          estimatedRetailPrice:
            resolvedPin.originalRetailPrice > 0
              ? `$${resolvedPin.originalRetailPrice.toFixed(2)}`
              : opts.targetResult.estimatedRetailPrice,
          estimatedResellRange:
            resolvedPin.currentResellLow > 0 && resolvedPin.currentResellHigh > 0
              ? `$${resolvedPin.currentResellLow.toFixed(0)}–$${resolvedPin.currentResellHigh.toFixed(0)}`
              : opts.targetResult.estimatedResellRange,
          estimatedLastSold:
            resolvedPin.lastSoldPrice > 0
              ? `$${resolvedPin.lastSoldPrice.toFixed(2)}`
              : opts.targetResult.estimatedLastSold,
          historyNotes: resolvedPin.historySummary || opts.targetResult.historyNotes,
        };

        setScanResult(mergedResult);
        if (opts.scanId && onUpdateScan) {
          onUpdateScan(opts.scanId, { result: mergedResult });
        }

        const refreshedMatches = findTopCatalogMatches(
          {
            pinName: mergedResult.pinName,
            pinNumber: mergedResult.pinNumber,
            setName: mergedResult.setName,
            franchise: mergedResult.franchise,
            characters: mergedResult.characters,
            detectedText: mergedResult.detectedText,
          },
          pins,
          3
        );

        setLookupSources(sources);
        setExternalHitsCount(hitsCount);

        const bestCatalogMatch =
          refreshedMatches.length > 0 &&
          refreshedMatches[0].score >= (isConfirmedVisual ? 0.86 : AUTO_CATALOG_MATCH_THRESHOLD)
            ? refreshedMatches[0]
            : null;

        // Also enrich Trade / Session item if this scan belongs to one
        if (opts.tradeItemId) {
          const authoritative = bestCatalogMatch?.pin || resolvedPin;
          setTradeItems((prev) =>
            prev.map((item) =>
              item.id === opts.tradeItemId
                ? {
                    ...item,
                    title: authoritative.title,
                    pinNumber: authoritative.pinNumber,
                    setName: authoritative.setName,
                    franchise: authoritative.movieOrShow,
                    park: authoritative.park,
                    releaseDate: authoritative.releaseDate,
                    releaseYear: authoritative.releaseYear,
                    editionType:
                      authoritative.editionSize && authoritative.editionSize > 0
                        ? `${authoritative.editionType} (${authoritative.editionSize.toLocaleString()})`
                        : authoritative.editionType,
                    rarity: authoritative.rarity,
                    category: authoritative.category,
                    retailPrice: authoritative.originalRetailPrice,
                    resellLow: authoritative.currentResellLow,
                    resellHigh: authoritative.currentResellHigh,
                    marketWorth: authoritative.lastSoldPrice,
                    matchedPin: bestCatalogMatch?.pin || item.matchedPin,
                    matchScore: bestCatalogMatch?.score || item.matchScore,
                    lookupBusy: false,
                  }
                : item
            )
          );
        }

        if (opts.sessionItemId) {
          setSessionItems((prev) =>
            prev.map((item) =>
              item.id === opts.sessionItemId
                ? {
                    ...item,
                    result: mergedResult,
                    matchedPin: bestCatalogMatch?.pin || item.matchedPin,
                    matchScore: bestCatalogMatch?.score || item.matchScore,
                  }
                : item
            )
          );
        }

        const verifiedDbs = extractVerifiedDatabases(sources, candidates);
        const officialStoreImg = findAccurateDisneyStoreImage(
          candidates,
          typeof d.referenceImageUrl === 'string' ? d.referenceImageUrl : null
        );
        const isSpecificTitle =
          Boolean(resolvedPin.title) &&
          !/^(unknown|disney pin|scanned disney pin|scanned pin|pin #|no physical pin)/i.test(
            resolvedPin.title.trim()
          );
        const isVerifiedByPinDb =
          verifiedDbs.length > 0 || isConfirmedVisual || lookupConfidence >= 72;

        if (bestCatalogMatch) {
          const bestPin = bestCatalogMatch.pin;
          setMatchedPin(bestPin);
          setMatchScore(bestCatalogMatch.score);
          setAltCatalogMatches(refreshedMatches.slice(1));
          setLookupPinDraft(null);
          if (opts.autoSaveCard && !blockFakePhoto && cleanPhoto) {
            onSetPinPhoto(bestPin.id, cleanPhoto);
            onMarkOwned(bestPin.id);
            setPhotoAttached(true);
          }
          // If this catalog pin has no photo yet (or Disney Store has an official one), share clean cutout
          if (
            onAutoShareNewPin &&
            !blockFakePhoto &&
            isVerifiedByPinDb &&
            (!bestPin.imageUrl || Boolean(officialStoreImg)) &&
            (Boolean(officialStoreImg) || Boolean(cleanPhoto))
          ) {
            void onAutoShareNewPin(bestPin, {
              imageDataUrl: cleanPhoto || undefined,
              officialDisneyStoreImageUrl: officialStoreImg,
              verifiedDatabases: verifiedDbs,
              isFake: false,
            }).then((saved) => {
              if (saved && lookupGenRef.current === myGen) {
                setSharedToDbMessage(
                  officialStoreImg
                    ? 'Attached official Disney Store cutout to shared database'
                    : 'Attached clean cutout photo to shared database'
                );
              }
            });
          }
          if (autoOpenMatchedCard && scannerMode === 'single') {
            onSelectPin(bestPin);
          }
        } else {
          setMatchedPin(null);
          setMatchScore(0);
          setAltCatalogMatches(refreshedMatches);
          setLookupPinDraft(resolvedPin);
          if (opts.autoSaveCard) {
            onCreatePinCard(resolvedPin);
            setCreatedCard(resolvedPin);
          }
          // Pin wasn't in our database yet — auto-upload verified info + background-cropped photo so others get it!
          if (
            onAutoShareNewPin &&
            !blockFakePhoto &&
            isSpecificTitle &&
            isVerifiedByPinDb &&
            (Boolean(officialStoreImg) || Boolean(cleanPhoto))
          ) {
            void onAutoShareNewPin(resolvedPin, {
              imageDataUrl: cleanPhoto || undefined,
              officialDisneyStoreImageUrl: officialStoreImg,
              verifiedDatabases: verifiedDbs,
              isFake: false,
            }).then((saved) => {
              if (saved && lookupGenRef.current === myGen) {
                setSharedToDbMessage(
                  officialStoreImg
                    ? 'Added to shared database with official Disney Store cutout'
                    : 'Added to shared database with background-removed cutout'
                );
              }
            });
          }
        }
      } catch (err) {
        if (lookupGenRef.current !== myGen) return;
        setLookupError(err instanceof Error ? err.message : 'Unable to search databases right now.');
      } finally {
        if (lookupGenRef.current === myGen) {
          setLookupBusy(false);
        }
      }
    },
    [
      autoOpenMatchedCard,
      ensureCleanCutout,
      onAutoShareNewPin,
      onCreatePinCard,
      onMarkOwned,
      onSelectPin,
      onSetPinPhoto,
      onUpdateScan,
      pins,
      scannerMode,
    ]
  );

  const analyzeImages = useCallback(
    async (
      frontDataUrl: string,
      backDataUrl?: string | null,
      source: 'live' | 'photo' = 'photo',
      bypassQualityCheck = false,
      isAutoTick = false
    ) => {
      if (busyRef.current) return;

      if (!bypassQualityCheck && lightingCheckEnabled) {
        const report = await assessPhotoQuality(frontDataUrl);
        if (!report.ok) {
          if (isAutoTick) {
            setLiveQuality(report);
            return;
          }
          setPendingPoorQualityScan({
            front: frontDataUrl,
            back: backDataUrl,
            source,
            report,
          });
          return;
        }
      }

      setPendingPoorQualityScan(null);
      busyRef.current = true;
      setIsScanning(true);
      setScanError(null);
      lookupGenRef.current += 1;

      try {
        // Smart compression: 1024x1024 max, 80-84% JPEG for fast upload + peak vision accuracy
        const maxUploadDim = photoQualityPreset === 'high' ? 1024 : 960;
        const jpegQ = photoQualityPreset === 'high' ? 0.84 : 0.8;
        const hiResFront = await compressDataUrl(frontDataUrl, maxUploadDim, jpegQ);
        const hiResBack = backDataUrl ? await compressDataUrl(backDataUrl, maxUploadDim, jpegQ) : undefined;

        // Start fast neural background cutout in the background so it NEVER delays scan results!
        let resolvedCutout: string | null = null;
        const cutoutPromise = cutoutPinBackground(hiResFront, {
          maxDim: 640,
          quality: cutoutQualityPreset,
          force: true,
        })
          .then((cut) => {
            resolvedCutout = cut;
            return cut;
          })
          .catch(() => hiResFront);

        const resp = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: hiResFront,
            mimeType: 'image/jpeg',
            backImageBase64: hiResBack,
            backMimeType: hiResBack ? 'image/jpeg' : undefined,
            mode: source,
            pinTypeHint,
          }),
        });

        const payload = await resp.json();
        if (!resp.ok) {
          throw new Error(payload.error || 'Analysis failed.');
        }

        // Use cutout immediately if it already finished in parallel with /api/scan, else show hiResFront instantly and upgrade live
        const cardPhoto = resolvedCutout || hiResFront;
        const result = payload.result as ScanResult;
        const newScanId = `scan-${Date.now()}`;
        setActiveScanId(newScanId);
        setActiveThumb(cardPhoto);
        setPhotoAttached(false);
        setCreatedCard(null);
        setLookupPinDraft(null);
        setSavedScanPinId(null);
        setLookupError(null);
        setLookupSources([]);
        setLookupCandidates([]);
        setVisualMatchConfirmed(false);
        setVisualMatchRefPhoto(null);
        setVisualMatchReason(null);
        setExternalHitsCount(0);
        setMatchFeedback('none');
        setBrowseMoreOpen(false);
        setBrowsePhotos([]);
        setBrowsePage(0);
        setBrowseHasMore(true);
        setBrowseError(null);
        setSelectedMatchUrl(null);
        setBrokenCompareImg(false);

        const topMatches = findTopCatalogMatches(
          {
            pinName: result.pinName,
            pinNumber: result.pinNumber,
            setName: result.setName,
            franchise: result.franchise,
            characters: result.characters,
            detectedText: result.detectedText,
          },
          pins,
          3
        );
        const hasCatalogMatch = topMatches.length > 0 && topMatches[0].score >= AUTO_CATALOG_MATCH_THRESHOLD;
        const catalogPin = hasCatalogMatch ? topMatches[0].pin : null;

        const enrichedResult: ScanResult = catalogPin
          ? {
              ...result,
              pinName: catalogPin.title,
              pinNumber: catalogPin.pinNumber || result.pinNumber,
              manufacturer: catalogPin.manufacturer || result.manufacturer,
              pinCategory: catalogPin.category || result.pinCategory,
              setName: catalogPin.setName || result.setName,
              releaseDate: catalogPin.releaseDate || result.releaseDate,
              editionSize:
                catalogPin.editionSize && catalogPin.editionSize > 0
                  ? `${catalogPin.editionType} (${catalogPin.editionSize.toLocaleString()})`
                  : catalogPin.editionType || result.editionSize,
              rarity: catalogPin.rarity || result.rarity,
              parkOrOrigin: catalogPin.park || result.parkOrOrigin,
              franchise: catalogPin.movieOrShow || result.franchise,
              characters: catalogPin.characters.length > 0 ? catalogPin.characters : result.characters,
              estimatedRetailPrice: `$${catalogPin.originalRetailPrice.toFixed(2)}`,
              estimatedResellRange: `$${catalogPin.currentResellLow.toFixed(0)}–$${catalogPin.currentResellHigh.toFixed(0)}`,
              estimatedLastSold: `$${catalogPin.lastSoldPrice.toFixed(2)}`,
              historyNotes: catalogPin.historySummary || result.historyNotes,
            }
          : result;

        setScanResult(enrichedResult);

        if (catalogPin) {
          setMatchedPin(catalogPin);
          setMatchScore(topMatches[0].score);
          setAltCatalogMatches(topMatches.slice(1));
        } else {
          setMatchedPin(null);
          setMatchScore(0);
          setAltCatalogMatches(topMatches);
        }

        if (enrichedResult.isPinVisible || source === 'photo') {
          const thumbSmall = resolvedCutout
            ? await resizeTransparentCutout(resolvedCutout, 280)
            : await compressDataUrl(hiResFront, 280, 0.72);
          onSaveScan({
            id: newScanId,
            scannedAt: new Date().toISOString(),
            frontImage: thumbSmall,
            backImage: hiResBack ? await compressDataUrl(hiResBack, 280, 0.72) : undefined,
            mode: source,
            result: enrichedResult,
          });
        }

        // Route into Session stack or Trade scale when those modes are active
        let createdTradeId: string | undefined;
        let createdSessionId: string | undefined;

        if (scannerMode === 'trade' && (enrichedResult.isPinVisible || source === 'photo')) {
          const tradeItem = buildTradeItemFromScan({
            side: tradeSide,
            result: enrichedResult,
            imageUrl: cardPhoto,
            matchedPin: catalogPin,
            matchScore: catalogPin ? topMatches[0].score : 0,
          });
          createdTradeId = tradeItem.id;
          setTradeItems((prev) => [tradeItem, ...prev]);
        } else if (scannerMode === 'session' && (enrichedResult.isPinVisible || source === 'photo')) {
          const sessionItem: SessionScanItem = {
            id: `sess-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            scannedAt: new Date().toISOString(),
            cutoutUrl: cardPhoto,
            result: enrichedResult,
            matchedPin: catalogPin,
            matchScore: catalogPin ? topMatches[0].score : 0,
            createdPin: null,
          };
          createdSessionId = sessionItem.id;
          setSessionItems((prev) => [sessionItem, ...prev]);
        }

        // Upgrade thumbnail seamlessly to transparent neural cutout once ready (without blocking scan speed)
        if (!resolvedCutout) {
          void cutoutPromise.then(async (cut) => {
            if (!cut || cut === hiResFront) return;
            setActiveThumb(cut);
            const smallCut = await resizeTransparentCutout(cut, 280);
            onUpdateScan?.(newScanId, { frontImage: smallCut });
            if (createdSessionId) {
              setSessionItems((prev) =>
                prev.map((item) => (item.id === createdSessionId ? { ...item, cutoutUrl: cut } : item))
              );
            }
            if (createdTradeId) {
              setTradeItems((prev) =>
                prev.map((item) => (item.id === createdTradeId ? { ...item, imageUrl: cut } : item))
              );
            }
          });
        }

        // In Single / Trade mode, pause auto-scan on confident/matched pin; Session keeps rolling!
        if (
          source === 'live' &&
          scannerMode !== 'session' &&
          (hasCatalogMatch || (enrichedResult.isPinVisible && enrichedResult.confidence >= 80))
        ) {
          setAutoScan(false);
        }

        if (catalogPin && autoOpenMatchedCard && scannerMode === 'single') {
          onSelectPin(catalogPin);
        } else if (!isAutoTick && window.innerWidth < 1024) {
          window.requestAnimationFrame(() => {
            resultPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
        }

        // ALWAYS search external Disney pin trading databases (PinPics, Pin & Pop, PinTradingDB,
        // Collect Random, Disney Pins Blog, BoxLunch, Hot Topic, eBay) & Google — never rely only on PinVault's local catalog!
        if (enrichedResult.isPinVisible || source === 'photo') {
          void runExternalDatabaseLookup({
            targetResult: result,
            imgSource: resolvedCutout || hiResFront,
            rawFrontImg: hiResFront,
            backImg: hiResBack,
            scanId: newScanId,
            autoSaveCard: false,
            tradeItemId: createdTradeId,
            sessionItemId: createdSessionId,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to scan right now.';
        setScanError(msg);
        setAutoScan(false);
      } finally {
        busyRef.current = false;
        setIsScanning(false);
      }
    },
    [
      autoOpenMatchedCard,
      cutoutQualityPreset,
      lightingCheckEnabled,
      onSaveScan,
      onSelectPin,
      photoQualityPreset,
      pinTypeHint,
      pins,
      runExternalDatabaseLookup,
      scannerMode,
      tradeSide,
    ]
  );

  const handleSetPhotoOnMatched = async () => {
    const rawImg = activeThumb || frontImage;
    if (!matchedPin || !rawImg || isSuspectedFakeVerdict(scanResult?.verdict)) return;
    setCuttingThumb(true);
    try {
      const cleanImg = await ensureCleanCutout(rawImg);
      setActiveThumb(cleanImg);
      onSetPinPhoto(matchedPin.id, cleanImg);
      onMarkOwned(matchedPin.id);
      setPhotoAttached(true);
    } finally {
      setCuttingThumb(false);
    }
  };

  const handleLookupAndCreateFromScan = async (forceReSearch = false) => {
    if (!scanResult || lookupBusy) return;
    if (!forceReSearch && lookupPinDraft && !createdCard) {
      const isFake = isSuspectedFakeVerdict(scanResult.verdict);
      const cleanImg = isFake ? '' : await ensureCleanCutout(lookupPinDraft.imageUrl || activeThumb || frontImage);
      const finalCard: DisneyPin = {
        ...lookupPinDraft,
        imageUrl: isFake ? undefined : cleanImg || lookupPinDraft.imageUrl,
      };
      onCreatePinCard(finalCard);
      setCreatedCard(finalCard);
      return;
    }

    const imgSource = activeThumb || frontImage || '';
    await runExternalDatabaseLookup({
      targetResult: scanResult,
      imgSource,
      rawFrontImg: frontImage || imgSource,
      backImg: backImage,
      scanId: activeScanId,
      autoSaveCard: !forceReSearch,
    });
  };

  const handleSelectSavedScan = useCallback(
    async (entry: SavedScanEntry) => {
      if (scannerMode !== 'single') {
        setScannerMode('single');
      }
      lookupGenRef.current += 1;
      setPendingPoorQualityScan(null);
      setFrontQuality(null);
      setScanError(null);
      setActiveScanId(entry.id);
      setScanResult(entry.result);
      setFrontImage(entry.frontImage);
      setBackImage(entry.backImage || null);
      setActiveThumb(entry.frontImage);
      setPhotoAttached(false);
      setCreatedCard(null);
      setLookupPinDraft(null);
      setSavedScanPinId(null);
      setLookupError(null);
      setLookupSources([]);
      setLookupCandidates([]);
      setVisualMatchConfirmed(false);
      setVisualMatchRefPhoto(null);
      setVisualMatchReason(null);
      setExternalHitsCount(0);

      const topMatches = findTopCatalogMatches(
        {
          pinName: entry.result.pinName,
          pinNumber: entry.result.pinNumber,
          setName: entry.result.setName,
          franchise: entry.result.franchise,
          characters: entry.result.characters,
          detectedText: entry.result.detectedText,
        },
        pins,
        3
      );
      const hasCatalogMatch = topMatches.length > 0 && topMatches[0].score >= AUTO_CATALOG_MATCH_THRESHOLD;
      if (hasCatalogMatch) {
        setMatchedPin(topMatches[0].pin);
        setMatchScore(topMatches[0].score);
        setAltCatalogMatches(topMatches.slice(1));
      } else {
        setMatchedPin(null);
        setMatchScore(0);
        setAltCatalogMatches(topMatches);
      }

      window.requestAnimationFrame(() => {
        resultPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });

      let cleanThumb = entry.frontImage;
      if (entry.frontImage && !(await hasAlphaTransparency(entry.frontImage))) {
        setCuttingThumb(true);
        try {
          const cut = await cutoutPinBackground(entry.frontImage, { maxDim: 640, force: true });
          cleanThumb = cut;
          setActiveThumb(cut);
          setFrontImage(cut);
          const smallCut = await resizeTransparentCutout(cut, 280);
          onUpdateScan?.(entry.id, { frontImage: smallCut });
        } finally {
          setCuttingThumb(false);
        }
      }

      if (!hasCatalogMatch) {
        void runExternalDatabaseLookup({
          targetResult: entry.result,
          imgSource: cleanThumb,
          backImg: entry.backImage,
          scanId: entry.id,
          autoSaveCard: false,
        });
      }
    },
    [onUpdateScan, pins, runExternalDatabaseLookup, scannerMode]
  );

  const captureVideoFrame = useCallback((): string | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;
    // Crop tightly to the on-screen ROI framing guide and compress to 1024x1024 JPEG (82%)
    return cropVideoToRoi(video, DEFAULT_PIN_ROI, 1024, 0.82);
  }, []);

  const handleLiveCapture = useCallback(
    async (isAutoTick = false) => {
      const frame = captureVideoFrame();
      if (!frame) {
        if (!isAutoTick) {
          setScanError('Camera frame is still loading. Wait a second and try again.');
        }
        return;
      }
      if (captureMode === 'picture' && !isAutoTick) {
        // Picture Mode with live viewfinder: snap still photo, freeze preview, and scan (or let user review)
        stopCamera();
        setFrontImage(frame);
        setActiveThumb(null);
        setPendingPoorQualityScan(null);
        setFrontQuality(null);
        if (lightingCheckEnabled) {
          void assessPhotoQuality(frame).then((report) => setFrontQuality(report));
        }
        if (autoScanOnSnap) {
          setPictureNeedsScan(false);
          await analyzeImages(frame, backImage, 'photo', false, false);
        } else {
          setPictureNeedsScan(true);
        }
        return;
      }

      if (scannerMode !== 'session') {
        setFrontImage(frame);
      }
      setPictureNeedsScan(false);
      await analyzeImages(frame, backImage, 'live', false, isAutoTick);
    },
    [
      analyzeImages,
      autoScanOnSnap,
      backImage,
      captureMode,
      captureVideoFrame,
      lightingCheckEnabled,
      scannerMode,
      stopCamera,
    ]
  );

  const handleSwitchCaptureMode = useCallback(
    (nextMode: 'live' | 'picture') => {
      setCaptureMode(nextMode);
      setCameraError(null);
      if (nextMode === 'live') {
        setPictureNeedsScan(false);
        if (!cameraActive && scannerMode !== 'board') {
          void startCamera(captureLens);
        }
      } else {
        setAutoScan(false);
      }
    },
    [cameraActive, captureLens, scannerMode, startCamera]
  );

  useEffect(() => {
    if (!autoScan || !cameraActive || captureMode !== 'live' || scannerMode === 'board') return;
    const interval = window.setInterval(() => {
      if (!busyRef.current && liveQualityOkRef.current) {
        void handleLiveCapture(true);
      }
    }, scannerMode === 'session' ? 4200 : 5500);
    return () => window.clearInterval(interval);
  }, [autoScan, cameraActive, captureMode, handleLiveCapture, scannerMode]);

  const loadSelectedPinFile = useCallback(
    (target: 'front' | 'back', file: File) => {
      void (async () => {
        try {
          setScanError(null);
          const maxDim = photoQualityPreset === 'high' ? 1024 : 960;
          const jpegQ = photoQualityPreset === 'high' ? 0.84 : 0.8;
          const url = await loadPinImageFile(file, maxDim, jpegQ);
          if (target === 'front') {
            if (cameraActive) stopCamera();
            setFrontImage(url);
            setActiveThumb(null);
            setPendingPoorQualityScan(null);
            setFrontQuality(null);
            if (lightingCheckEnabled) {
              void assessPhotoQuality(url).then((report) => setFrontQuality(report));
            }
            if (captureMode === 'picture' && !autoScanOnSnap) {
              setPictureNeedsScan(true);
            } else {
              setPictureNeedsScan(false);
              void analyzeImages(url, backImage, 'photo');
            }
          } else {
            setBackImage(url);
          }
        } catch (err) {
          setScanError(
            err instanceof Error
              ? err.message
              : 'Could not read that photo file. Please try a JPG, PNG, or WebP image.'
          );
        }
      })();
    },
    [
      analyzeImages,
      autoScanOnSnap,
      backImage,
      cameraActive,
      captureMode,
      lightingCheckEnabled,
      photoQualityPreset,
      stopCamera,
    ]
  );

  const handleFileChange = (target: 'front' | 'back') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    loadSelectedPinFile(target, file);
  };

  const handleDropPhoto = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      loadSelectedPinFile('front', file);
    }
  };

  // Session totals for top-right HUD pill
  const sessionStats = useMemo(() => {
    const real = sessionItems.filter((i) => !isSuspectedFakeVerdict(i.result.verdict));
    const total = real.reduce((sum, item) => {
      const t = item.createdPin || item.matchedPin;
      return (
        sum +
        (t
          ? t.lastSoldPrice
          : parsePriceNumber(
              item.result.estimatedLastSold,
              parsePriceNumber(item.result.estimatedRetailPrice, 15)
            ))
      );
    }, 0);
    return { count: sessionItems.length, realCount: real.length, total };
  }, [sessionItems]);

  // Trade totals for top-right HUD pill
  const tradeStats = useMemo(() => {
    const theirs = tradeItems
      .filter((i) => i.side === 'theirs' && !isSuspectedFakeVerdict(i.verdict))
      .reduce((s, i) => s + i.marketWorth, 0);
    const yours = tradeItems
      .filter((i) => i.side === 'yours' && !isSuspectedFakeVerdict(i.verdict))
      .reduce((s, i) => s + i.marketWorth, 0);
    return { theirs, yours };
  }, [tradeItems]);

  const handleSaveAllSessionReal = () => {
    setSessionItems((prev) =>
      prev.map((item) => {
        if (item.savedToCollection || isSuspectedFakeVerdict(item.result.verdict)) return item;
        const target = item.createdPin || item.matchedPin;
        if (target) {
          onMarkOwned(target.id);
          if (item.cutoutUrl) onSetPinPhoto(target.id, item.cutoutUrl);
          return { ...item, savedToCollection: true };
        }
        onAddPinFromScan(item.result, item.cutoutUrl);
        return { ...item, savedToCollection: true };
      })
    );
  };

  const handleAddAllSessionRealToBoard = (boardId: string) => {
    setSessionItems((prev) =>
      prev.map((item) => {
        if (isSuspectedFakeVerdict(item.result.verdict)) return item;
        const target = item.createdPin || item.matchedPin;
        if (target) {
          onMarkOwned(target.id);
          if (item.cutoutUrl) onSetPinPhoto(target.id, item.cutoutUrl);
          onEnsurePinInBoard(boardId, target.id);
          return { ...item, savedToCollection: true };
        }
        const id = onAddPinFromScan(item.result, item.cutoutUrl, boardId);
        return id ? { ...item, savedToCollection: true } : item;
      })
    );
  };

  const handleCompleteTrade = () => {
    for (const item of tradeItems) {
      if (item.side !== 'theirs' || isSuspectedFakeVerdict(item.verdict)) continue;
      if (item.matchedPin) {
        onMarkOwned(item.matchedPin.id);
        if (item.imageUrl && item.imageUrl !== item.matchedPin.imageUrl) {
          onSetPinPhoto(item.matchedPin.id, item.imageUrl);
        }
      } else {
        onCreatePinCard({
          id: `trade-pin-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          pinNumber: item.pinNumber !== 'Unknown' ? item.pinNumber : `TRD-${String(Date.now()).slice(-5)}`,
          pinventoryCode: `PV-TRD-${String(Date.now()).slice(-4)}`,
          title: item.title,
          category: item.category === 'third_party' ? 'third_party' : 'official',
          manufacturer: item.category === 'third_party' ? 'Licensed 3rd Party' : 'Disney Parks Official',
          approvedForParkTrading: item.category !== 'third_party',
          setName: item.setName,
          seriesWave: 'Trade Verified Entry',
          releaseDate: item.releaseDate,
          releaseYear: item.releaseYear || new Date().getFullYear(),
          editionType: item.editionType,
          editionSize: null,
          rarity: (['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'].includes(item.rarity)
            ? item.rarity
            : 'Uncommon') as DisneyPin['rarity'],
          park: item.park,
          resort: 'None / Park-Wide',
          cruiseLine: 'None',
          attraction: 'None',
          characters: [],
          movieOrShow: item.franchise,
          mediaType: 'Movie',
          era: (item.releaseYear || 2024) >= 2020 ? '2020s' : (item.releaseYear || 2024) >= 2010 ? '2010s' : 'Classic',
          dimensions: 'Standard Pin',
          metalFinish: 'Enamel Finish',
          backstamp: 'Verified during live trade scan',
          postStyle: 'Standard clutch post',
          originalRetailPrice: item.retailPrice,
          currentResellLow: item.resellLow,
          currentResellHigh: item.resellHigh,
          lastSoldPrice: item.marketWorth,
          lastSoldDate: new Date().toISOString().slice(0, 10),
          priceHistory: [
            { date: 'Retail', price: item.retailPrice },
            { date: 'Trade', price: item.marketWorth },
          ],
          recentSales: [],
          scrapperRisk: 'Low',
          fakeDetectionTips: ['Always double-check backstamp and weight in person.'],
          authenticChecklist: ['Added from PinVault Live Trade Check.'],
          historySummary: item.summary || 'Acquired via PinVault live trade evaluator.',
          sourceCatalogs: ['Pin & Pop'],
          imageUrl: item.imageUrl,
          isUserSubmitted: true,
        });
      }
    }
  };

  const handleSwitchMode = (next: ScannerTabMode) => {
    if (next === 'board') {
      stopCamera();
    }
    setScannerMode(next);
  };

  const renderModeSwitcher = () => {
    const tabs: Array<{ key: ScannerTabMode; label: string; Icon: React.ElementType }> = [
      { key: 'single', label: 'Single', Icon: ScanLine },
      { key: 'session', label: 'Session', Icon: Layers },
      { key: 'board', label: 'Board', Icon: LayoutGrid },
      { key: 'trade', label: 'Trade', Icon: ArrowLeftRight },
    ];
    return (
      <div className="grid grid-cols-4 gap-1 rounded-full border border-white/[0.08] bg-[#071024] p-1">
        {tabs.map(({ key, label, Icon }) => {
          const active = scannerMode === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleSwitchMode(key)}
              className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#E6BC5C] text-[#081228] shadow-sm'
                  : 'text-[#9EB2D8] hover:text-white'
              }`}
            >
              {active && <Icon size={13} className="shrink-0" />}
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    );
  };

  const guidanceBanner =
    scannerMode === 'session'
      ? {
          Icon: Layers,
          text:
            captureMode === 'live'
              ? 'Live Session: scan pin after pin continuously from the viewfinder.'
              : 'Picture Session: snap each pin photo to add and identify it rapidly.',
        }
      : scannerMode === 'trade'
        ? {
            Icon: ArrowLeftRight,
            text:
              tradeSide === 'theirs'
                ? 'Scanning Their Pin (Receiving) — checks fake, age, set & worth.'
                : 'Scanning Your Pin (Giving) — checks age, set & market worth.',
          }
        : captureMode === 'live'
          ? {
              Icon: Video,
              text: 'Live Scan: aim pin in box, tap to focus, then scan instantly.',
            }
          : {
              Icon: Camera,
              text: pictureNeedsScan
                ? 'Photo captured! Tap Scan Picture below or add a backstamp photo first.'
                : 'Picture Mode: take a clear photo of your pin and PinVault scans it.',
            };

  const GuidanceIcon = guidanceBanner.Icon;
  const verdictMeta = scanResult ? VERDICT_META[scanResult.verdict] : null;
  const VerdictIcon = verdictMeta?.Icon;

  return (
    <div className="space-y-6">
      {/* Compact Header */}
      <div>
        <h1 className="font-display text-2xl font-bold text-white md:text-3xl">AI Pin Scanner</h1>
        <p className="mt-1 text-sm text-[#B4C4E4]">
          Instant single scans, rapid sessions, full pin boards, and live trade value &amp; fake checks.
        </p>
      </div>

      {scannerMode === 'board' ? (
        <BoardScannerPanel
          pins={pins}
          pinboards={pinboards}
          onCreatePinboard={onCreatePinboard}
          onTogglePinInBoard={onTogglePinInBoard}
          onEnsurePinInBoard={onEnsurePinInBoard}
          onSetPinPhoto={onSetPinPhoto}
          onCreatePinCard={onCreatePinCard}
          onMarkOwned={onMarkOwned}
          onSelectPin={onSelectPin}
          modeSwitcher={renderModeSwitcher()}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT: Sleek Camera-First Viewfinder + Curved Bottom Dock */}
          <div className="space-y-4 lg:col-span-6">
            <div className="overflow-hidden rounded-3xl border border-white/[0.1] bg-[#071024] shadow-[0_16px_48px_rgba(2,7,18,0.65)]">
              {/* Viewfinder Viewport (supports Tap-to-Focus & Exposure Lock when camera is live) */}
              <div
                onClick={(e) => {
                  if (cameraActive) void handleTapToFocus(e);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDropPhoto}
                className={`relative aspect-[4/4] max-h-[480px] w-full overflow-hidden bg-[#050B18] transition-colors ${
                  cameraActive ? 'cursor-crosshair' : ''
                } ${isDragging ? 'ring-2 ring-inset ring-[#E6BC5C]' : ''}`}
              >
                {/* Live Camera Feed */}
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                />

                {/* Uploaded / Snapped Photo Preview when camera isn't streaming */}
                {!cameraActive && frontImage && (
                  <div className="absolute inset-0 flex items-center justify-center bg-[#081228] p-8">
                    <img
                      src={activeThumb || frontImage}
                      alt="Captured pin preview"
                      className="max-h-full max-w-full object-contain drop-shadow-[0_14px_24px_rgba(0,0,0,0.75)]"
                    />
                    {pictureNeedsScan && !isScanning && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute inset-x-4 bottom-20 z-20 flex items-center justify-center gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPictureNeedsScan(false);
                            void analyzeImages(frontImage, backImage, 'photo');
                          }}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#E6BC5C] px-5 text-xs font-bold text-[#081228] shadow-xl hover:bg-[#F2CE78]"
                        >
                          <ScanLine size={15} />
                          <span>Scan Picture</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPictureNeedsScan(false);
                            setFrontImage(null);
                            setActiveThumb(null);
                            frontCameraRef.current?.click();
                          }}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/20 bg-black/70 px-4 text-xs font-semibold text-white backdrop-blur-md hover:border-[#E6BC5C]/60"
                        >
                          <Camera size={14} />
                          <span>Retake</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Idle Camera Start / Drag-Drop Ready Overlay */}
                {!cameraActive && !frontImage && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center px-6 pb-16 pt-16 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E6BC5C]/30 bg-[#102044] text-[#E6BC5C]">
                      {captureMode === 'live' ? <Video size={26} /> : <Camera size={26} />}
                    </div>
                    <p className="mt-3.5 font-display text-base font-bold text-white">
                      {scannerMode === 'trade'
                        ? `Scan ${tradeSide === 'theirs' ? 'Their' : 'Your'} Pin to Check Trade`
                        : captureMode === 'live'
                          ? 'Live Camera Scan Mode'
                          : 'Picture Mode — Snap & Scan'}
                    </p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#9EB2D8]">
                      {cameraError ||
                        (captureMode === 'live'
                          ? 'Start live camera to frame pins in real time with tap-to-focus & auto-scan.'
                          : 'Take a crisp picture with your camera or open a photo, then scan it across Disney pin databases.')}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {captureMode === 'live' ? (
                        <button
                          type="button"
                          onClick={() => void startCamera(captureLens)}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#E6BC5C] px-5 text-xs font-bold text-[#081228] transition-colors hover:bg-[#F2CE78]"
                        >
                          <Video size={15} />
                          <span>Start Live Camera</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => frontCameraRef.current?.click()}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#E6BC5C] px-5 text-xs font-bold text-[#081228] transition-colors hover:bg-[#F2CE78]"
                          >
                            <Camera size={15} />
                            <span>Take Picture</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void startCamera(captureLens)}
                            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/15 bg-[#122248]/90 px-4 text-xs font-semibold text-white hover:border-[#E6BC5C]/50"
                          >
                            <Video size={14} className="text-[#E6BC5C]" />
                            <span>Camera Preview</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => frontUploadRef.current?.click()}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/15 bg-[#122248]/90 px-4 text-xs font-semibold text-white hover:border-[#E6BC5C]/50"
                      >
                        <FolderOpen size={14} className="text-[#E6BC5C]" />
                        <span>Open File</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Top Floating Frosted HUD (Settings | Live/Picture Toggle | History/Session/Trade Pill) */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 via-black/30 to-transparent px-4 pb-6 pt-3.5"
                >
                  <button
                    type="button"
                    onClick={() => setShowPictureSettings((v) => !v)}
                    className={`pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                      showPictureSettings
                        ? 'border-[#E6BC5C] bg-[#E6BC5C] text-[#081228]'
                        : 'border-white/15 bg-black/45 text-white hover:border-[#E6BC5C]/60'
                    }`}
                    aria-label="Camera and scanner settings"
                    title="Camera & Scanner Settings"
                  >
                    <SlidersHorizontal size={18} />
                  </button>

                  {/* Center Live Scan vs Picture Mode Quick Switcher */}
                  <div className="pointer-events-auto inline-flex items-center rounded-full border border-white/15 bg-black/55 p-1 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => handleSwitchCaptureMode('live')}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors ${
                        captureMode === 'live'
                          ? 'bg-[#E6BC5C] text-[#081228]'
                          : 'text-[#DCE5F7] hover:text-white'
                      }`}
                    >
                      <Video size={13} />
                      <span>Live Scan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchCaptureMode('picture')}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors ${
                        captureMode === 'picture'
                          ? 'bg-[#E6BC5C] text-[#081228]'
                          : 'text-[#DCE5F7] hover:text-white'
                      }`}
                    >
                      <Camera size={13} />
                      <span>Picture</span>
                    </button>
                  </div>

                  {scannerMode === 'session' ? (
                    <button
                      type="button"
                      onClick={() => resultPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
                      className="pointer-events-auto inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 text-xs font-semibold text-white backdrop-blur-md hover:border-[#E6BC5C]/60"
                    >
                      <Layers size={14} className="text-[#E6BC5C]" />
                      <span className="font-mono-data">{sessionStats.count}</span>
                      <span className="text-white/40">·</span>
                      <span className="font-mono-data text-[#F6DFA2]">${sessionStats.total.toFixed(0)}</span>
                    </button>
                  ) : scannerMode === 'trade' ? (
                    <button
                      type="button"
                      onClick={() => resultPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}
                      className="pointer-events-auto inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-black/50 px-3 text-[11px] font-semibold text-white backdrop-blur-md hover:border-[#E6BC5C]/60"
                    >
                      <ArrowLeftRight size={13} className="text-[#E6BC5C]" />
                      <span className="font-mono-data text-[#F6DFA2]">
                        ${tradeStats.theirs.toFixed(0)} / ${tradeStats.yours.toFixed(0)}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      }
                      className="pointer-events-auto relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md transition-colors hover:border-[#E6BC5C]/60"
                      aria-label="Recent scan history"
                      title="Recent Scans"
                    >
                      <History size={18} />
                      {history.length > 0 && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E6BC5C] px-1 font-mono-data text-[9px] font-bold text-[#081228]">
                          {history.length}
                        </span>
                      )}
                    </button>
                  )}
                </div>

                {/* Live Low-Light (Auto-Torch Suggestion) & Laplacian Blur Warning Banner */}
                {cameraActive && liveQuality && (!liveQuality.ok || (liveQuality.suggestTorch && !torchOn)) && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-4 right-4 top-16 z-20 flex items-center justify-between gap-2.5 rounded-2xl border border-[#E09F3E]/65 bg-[#1B1205]/92 px-3.5 py-2 text-xs text-[#FAD99E] shadow-lg backdrop-blur-md"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Sun size={15} className="shrink-0 text-[#E6BC5C]" />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#FDE5B7]">
                          {liveQuality.ok && liveQuality.suggestTorch
                            ? 'Low light detected'
                            : liveQuality.headline}
                        </p>
                        <p className="truncate text-[11px] text-[#E9C98E]">
                          {liveQuality.ok && liveQuality.suggestTorch
                            ? 'Turn on the flashlight for sharper enamel colors & details.'
                            : liveQuality.advice}
                        </p>
                      </div>
                    </div>
                    {liveQuality.suggestTorch && torchSupported && !torchOn && (
                      <button
                        type="button"
                        onClick={() => void toggleTorch()}
                        className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#E6BC5C] px-2.5 py-1.5 text-[11px] font-bold text-[#081228] hover:bg-[#F2CE78]"
                      >
                        <Zap size={12} />
                        <span>Flash On</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Tap-to-Focus Reticle Ring */}
                {cameraActive && focusReticle && (
                  <div
                    style={{ left: `${focusReticle.x}%`, top: `${focusReticle.y}%` }}
                    className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
                  >
                    <div
                      className={`h-14 w-14 rounded-full border-2 transition-transform duration-200 ${
                        focusReticle.locked
                          ? 'scale-90 border-[#E6BC5C] shadow-[0_0_16px_rgba(230,188,92,0.75)]'
                          : 'scale-110 border-white/90'
                      }`}
                    />
                    {focusReticle.locked && (
                      <span className="mt-1 block text-center text-[10px] font-semibold text-[#F6DFA2] drop-shadow">
                        Focus Locked
                      </span>
                    )}
                  </div>
                )}

                {/* ROI Framing Guide (Auto-cropped to this exact Region of Interest before upload) */}
                {(cameraActive || isScanning) && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-8">
                    <div
                      className="relative h-[58%] w-[58%] max-h-[260px] max-w-[260px] rounded-2xl shadow-[0_0_0_9999px_rgba(3,8,20,0.42)]"
                    >
                      <span className="absolute left-0 top-0 h-10 w-10 rounded-tl-2xl border-l-4 border-t-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                      <span className="absolute right-0 top-0 h-10 w-10 rounded-tr-2xl border-r-4 border-t-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                      <span className="absolute bottom-0 left-0 h-10 w-10 rounded-bl-2xl border-b-4 border-l-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                      <span className="absolute bottom-0 right-0 h-10 w-10 rounded-br-2xl border-b-4 border-r-4 border-white/95 drop-shadow-[0_2px_6px_rgba(0,0,0,0.7)]" />
                      {cameraActive && !isScanning && (
                        <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] font-medium text-white/80 drop-shadow">
                          Center pin inside box · Tap to focus
                        </span>
                      )}
                      {(autoScan || isScanning) && (!liveQuality || liveQuality.ok) && (
                        <div className="animate-scan-line absolute left-3 right-3 top-3 h-0.5 bg-[#E6BC5C] shadow-[0_0_14px_rgba(230,188,92,0.95)]" />
                      )}
                    </div>
                  </div>
                )}

                {/* Scanning status scrim */}
                {isScanning && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-black/35 backdrop-blur-[1px]">
                    <div className="inline-flex items-center gap-2 rounded-full border border-[#E6BC5C]/45 bg-[#071024]/90 px-4 py-2 text-xs font-semibold text-[#FAF6EC] shadow-xl">
                      <Loader2 size={15} className="animate-spin text-[#E6BC5C]" />
                      <span>Cutting out pin &amp; checking database…</span>
                    </div>
                  </div>
                )}

                {/* Floating Translucent Guidance Bar near Bottom of Viewfinder */}
                <div className="pointer-events-none absolute inset-x-4 bottom-7 z-10">
                  <div className="flex items-center gap-2.5 rounded-2xl border border-white/15 bg-black/60 px-3.5 py-2.5 text-xs text-white/95 shadow-lg backdrop-blur-md">
                    <GuidanceIcon size={16} className="shrink-0 text-[#E6BC5C]" />
                    <span className="leading-snug">{guidanceBanner.text}</span>
                  </div>
                </div>
              </div>

              {/* CURVED BOTTOM CONTROL DOCK (matches reference screenshots, styled in PinVault palette) */}
              <div className="relative z-20 -mt-5 rounded-t-3xl border-t border-white/10 bg-[#0F1D3D] px-4 pb-5 pt-4">
                {/* 4-Mode Segmented Control: Single | Session | Board | Trade */}
                {renderModeSwitcher()}

                {/* Trade Mode Quick Side Target Bar */}
                {scannerMode === 'trade' && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0B1630] px-3 py-2 text-xs">
                    <span className="text-[#9EB2D8]">Next scan adds to:</span>
                    <div className="inline-flex rounded-lg bg-[#071024] p-0.5">
                      <button
                        type="button"
                        onClick={() => setTradeSide('theirs')}
                        className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                          tradeSide === 'theirs'
                            ? 'bg-[#E6BC5C] text-[#081228]'
                            : 'text-[#B4C4E4] hover:text-white'
                        }`}
                      >
                        Their Pin
                      </button>
                      <button
                        type="button"
                        onClick={() => setTradeSide('yours')}
                        className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition-colors ${
                          tradeSide === 'yours'
                            ? 'bg-[#E6BC5C] text-[#081228]'
                            : 'text-[#B4C4E4] hover:text-white'
                        }`}
                      >
                        Your Pin
                      </button>
                    </div>
                  </div>
                )}

                {/* Signature 3-Control Shutter Row: Open File | Big Capture Shutter | Flash / Live Cam */}
                <div className="mt-5 flex items-center justify-around">
                  {/* Left: Open File / Upload Photo */}
                  <div className="flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => frontUploadRef.current?.click()}
                      className="flex h-13 w-13 items-center justify-center rounded-full border border-white/12 bg-[#162852] text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                      aria-label="Open file to upload pin photo"
                      title="Open File / Upload Photo"
                    >
                      <ImageIcon size={21} />
                    </button>
                    <span className="text-[11px] font-medium text-[#9EB2D8]">Open File</span>
                  </div>

                  {/* Center: Signature Red/Gold Hero Shutter Button */}
                  <div className="flex flex-col items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isScanning}
                      onClick={() => {
                        if (captureMode === 'live') {
                          if (cameraActive) {
                            void handleLiveCapture(false);
                          } else {
                            void startCamera(captureLens);
                          }
                          return;
                        }
                        // Picture Mode
                        if (cameraActive) {
                          void handleLiveCapture(false);
                        } else if (pictureNeedsScan && frontImage) {
                          setPictureNeedsScan(false);
                          void analyzeImages(frontImage, backImage, 'photo');
                        } else {
                          frontCameraRef.current?.click();
                        }
                      }}
                      className="group relative flex h-[74px] w-[74px] items-center justify-center rounded-full border-2 border-[#E6BC5C]/65 bg-[#071024] p-1.5 shadow-[0_6px_24px_rgba(225,56,56,0.38)] transition-transform active:scale-95 disabled:opacity-60"
                      aria-label={
                        captureMode === 'live'
                          ? cameraActive
                            ? 'Scan live camera frame'
                            : 'Start live scan camera'
                          : cameraActive
                            ? 'Snap still pin picture'
                            : pictureNeedsScan
                              ? 'Scan captured pin picture'
                              : 'Take picture of pin'
                      }
                    >
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-b from-[#EE3E3E] to-[#C8232C] text-white transition-colors group-hover:from-[#F44B4B] group-hover:to-[#D42B34]">
                        {isScanning ? (
                          <Loader2 size={26} className="animate-spin" />
                        ) : captureMode === 'picture' && !pictureNeedsScan ? (
                          <Camera size={28} strokeWidth={2.3} />
                        ) : (
                          <ScanLine size={28} strokeWidth={2.4} />
                        )}
                      </span>
                    </button>
                    <span className="text-[11px] font-semibold text-[#FAF6EC]">
                      {isScanning
                        ? 'Scanning…'
                        : captureMode === 'live'
                          ? cameraActive
                            ? 'Scan Now'
                            : 'Start Live'
                          : cameraActive
                            ? 'Snap Photo'
                            : pictureNeedsScan
                              ? 'Scan Picture'
                              : frontImage
                                ? 'New Picture'
                                : 'Take Picture'}
                    </span>
                  </div>

                  {/* Right: Flash/Torch (if live camera supports it) OR Flip Lens OR Camera Preview / Settings */}
                  <div className="flex flex-col items-center gap-1.5">
                    {cameraActive && torchSupported ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void toggleTorch()}
                          className={`flex h-13 w-13 items-center justify-center rounded-full border transition-colors ${
                            torchOn
                              ? 'border-[#E6BC5C] bg-[#E6BC5C] text-[#081228]'
                              : 'border-white/12 bg-[#162852] text-[#FAF6EC] hover:border-[#E6BC5C]/60'
                          }`}
                          aria-label={torchOn ? 'Turn flash off' : 'Turn flash on'}
                        >
                          {torchOn ? <Zap size={20} /> : <ZapOff size={20} />}
                        </button>
                        <span className="text-[11px] font-medium text-[#9EB2D8]">
                          {torchOn ? 'Flash On' : 'Flash Off'}
                        </span>
                      </>
                    ) : cameraActive ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const next = captureLens === 'environment' ? 'user' : 'environment';
                            setCaptureLens(next);
                            setFacingMode(next);
                            void startCamera(next);
                          }}
                          className="flex h-13 w-13 items-center justify-center rounded-full border border-white/12 bg-[#162852] text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                          aria-label="Flip camera lens"
                        >
                          <FlipHorizontal size={20} />
                        </button>
                        <span className="text-[11px] font-medium text-[#9EB2D8]">Flip Lens</span>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void startCamera(captureLens)}
                          className="flex h-13 w-13 items-center justify-center rounded-full border border-white/12 bg-[#162852] text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
                          aria-label="Open camera viewfinder"
                        >
                          <Video size={20} />
                        </button>
                        <span className="text-[11px] font-medium text-[#9EB2D8]">
                          {captureMode === 'live' ? 'Live Cam' : 'Cam View'}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Compact Secondary Controls Row: Backstamp Upload/Take + Live Auto-Scan / Flip / Stop Cam */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3.5 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {backImage ? (
                      <div className="inline-flex min-h-[34px] items-center gap-2 rounded-lg border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 px-2.5 text-[11px] font-semibold text-[#8BE2BC]">
                        <CheckCircle2 size={13} />
                        <span>Backstamp Ready</span>
                        <button
                          type="button"
                          onClick={() => setBackImage(null)}
                          className="text-[#DCE5F7] hover:text-white"
                          aria-label="Remove backstamp photo"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => backUploadRef.current?.click()}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[11px] font-medium text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                        >
                          <FolderOpen size={12} className="text-[#E6BC5C]" />
                          <span>Upload Back</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => backCameraRef.current?.click()}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[11px] font-medium text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                        >
                          <Camera size={12} className="text-[#E6BC5C]" />
                          <span>Snap Back</span>
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {cameraActive && (
                      <>
                        {captureMode === 'live' && (
                          <button
                            type="button"
                            onClick={() => setAutoScan((v) => !v)}
                            className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                              autoScan
                                ? 'border-[#E6BC5C] bg-[#E6BC5C]/15 text-[#F6DFA2]'
                                : 'border-white/10 bg-[#0B1630] text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            <ScanLine size={12} />
                            <span>{autoScan ? 'Auto On' : 'Auto Off'}</span>
                          </button>
                        )}
                        {torchSupported && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = captureLens === 'environment' ? 'user' : 'environment';
                              setCaptureLens(next);
                              setFacingMode(next);
                              void startCamera(next);
                            }}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[11px] text-[#B4C4E4] hover:text-white"
                            aria-label="Switch camera lens"
                            title="Switch Camera Lens"
                          >
                            <FlipHorizontal size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={stopCamera}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[11px] text-[#B4C4E4] hover:text-white"
                          aria-label="Stop live camera"
                          title="Close Camera Preview"
                        >
                          <VideoOff size={13} />
                        </button>
                      </>
                    )}
                    {!cameraActive && frontImage && !isScanning && (
                      <button
                        type="button"
                        onClick={() => {
                          setPictureNeedsScan(false);
                          void analyzeImages(frontImage, backImage, 'photo');
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#E6BC5C] px-3 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78]"
                      >
                        <RefreshCw size={12} />
                        <span>{pictureNeedsScan ? 'Scan Picture' : 'Rescan Photo'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable Camera & Scanner Settings Drawer (triggered from top-left Sliders icon) */}
                {showPictureSettings && (
                  <div className="mt-4 space-y-3 rounded-2xl border border-[#E6BC5C]/30 bg-[#0B1630] p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">Camera &amp; Scanner Settings</span>
                      <button
                        type="button"
                        onClick={() => setShowPictureSettings(false)}
                        className="rounded-md p-1 text-[#9EB2D8] hover:text-white"
                        aria-label="Close settings"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {/* Capture Mode: Live Scan vs Picture Mode */}
                      <div className="sm:col-span-2">
                        <p className="text-[11px] font-medium text-[#9EB2D8]">Camera Capture Mode</p>
                        <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => handleSwitchCaptureMode('live')}
                            className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-md px-2 font-medium transition-colors ${
                              captureMode === 'live'
                                ? 'bg-[#E6BC5C] text-[#081228]'
                                : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            <Video size={13} />
                            <span>Live Scan</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSwitchCaptureMode('picture')}
                            className={`inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-md px-2 font-medium transition-colors ${
                              captureMode === 'picture'
                                ? 'bg-[#E6BC5C] text-[#081228]'
                                : 'text-[#B4C4E4] hover:text-white'
                            }`}
                          >
                            <Camera size={13} />
                            <span>Picture Mode</span>
                          </button>
                        </div>
                        <p className="mt-1 text-[10px] text-[#839AC4]">
                          {captureMode === 'live'
                            ? 'Live camera scans pins directly from the viewfinder (supports Auto-Scan & tap-to-focus).'
                            : 'Take a crisp picture first, then PinVault scans it across official & external databases.'}
                        </p>
                      </div>

                      {/* Picture Mode Behavior OR Live Auto-Scan */}
                      {captureMode === 'picture' ? (
                        <div className="sm:col-span-2">
                          <p className="text-[11px] font-medium text-[#9EB2D8]">After Taking a Picture</p>
                          <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                            {(
                              [
                                [true, 'Scan Immediately'],
                                [false, 'Review Photo First'],
                              ] as const
                            ).map(([val, label]) => (
                              <button
                                key={String(val)}
                                type="button"
                                onClick={() => setAutoScanOnSnap(val)}
                                className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                  autoScanOnSnap === val
                                    ? 'bg-[#E6BC5C] text-[#081228]'
                                    : 'text-[#B4C4E4] hover:text-white'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="sm:col-span-2">
                          <p className="text-[11px] font-medium text-[#9EB2D8]">Live Continuous Auto-Scan</p>
                          <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                            {(
                              [
                                [false, 'Manual Tap to Scan'],
                                [true, 'Auto-Scan Hands-Free'],
                              ] as const
                            ).map(([val, label]) => (
                              <button
                                key={String(val)}
                                type="button"
                                onClick={() => {
                                  setAutoScan(val);
                                  if (val && !cameraActive) {
                                    void startCamera(captureLens);
                                  }
                                }}
                                className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                  autoScan === val
                                    ? 'bg-[#E6BC5C] text-[#081228]'
                                    : 'text-[#B4C4E4] hover:text-white'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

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
                              onClick={() => {
                                setCaptureLens(val);
                                setFacingMode(val);
                                if (cameraActive) {
                                  void startCamera(val);
                                }
                              }}
                              className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                captureLens === val ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <p className="text-[11px] font-medium text-[#9EB2D8]">Photo Detail</p>
                        <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                          {(
                            [
                              ['high', 'High Detail'],
                              ['standard', 'Fast Standard'],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setPhotoQualityPreset(val)}
                              className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                photoQualityPreset === val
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
                        <p className="text-[11px] font-medium text-[#9EB2D8]">Cutout Precision</p>
                        <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                          {(
                            [
                              ['high', 'High Precision'],
                              ['fast', 'Fast Cutout'],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setCutoutQualityPreset(val)}
                              className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                cutoutQualityPreset === val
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
                                  setFrontQuality(null);
                                  setPendingPoorQualityScan(null);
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

                      {cameraActive && torchSupported && (
                        <div className="sm:col-span-2">
                          <p className="text-[11px] font-medium text-[#9EB2D8]">Camera Flashlight</p>
                          <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                            {(
                              [
                                [false, 'Flash Off'],
                                [true, 'Flash On'],
                              ] as const
                            ).map(([val, label]) => (
                              <button
                                key={String(val)}
                                type="button"
                                onClick={() => {
                                  if (torchOn !== val) void toggleTorch();
                                }}
                                className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                  torchOn === val
                                    ? 'bg-[#E6BC5C] text-[#081228]'
                                    : 'text-[#B4C4E4] hover:text-white'
                                }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="sm:col-span-2">
                        <p className="text-[11px] font-medium text-[#9EB2D8]">Pin Category Hint</p>
                        <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                          {(
                            [
                              ['auto', 'Auto Detect'],
                              ['official', 'Official Parks'],
                              ['third_party', '3rd Party'],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setPinTypeHint(val)}
                              className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                pinTypeHint === val
                                  ? 'bg-[#E6BC5C] text-[#081228]'
                                  : 'text-[#B4C4E4] hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="sm:col-span-2">
                        <p className="text-[11px] font-medium text-[#9EB2D8]">When Pin Matches Database</p>
                        <div className="mt-1 inline-flex w-full rounded-lg border border-white/10 bg-[#071024] p-0.5 text-xs">
                          {(
                            [
                              [false, 'Show Full Info Inline'],
                              [true, 'Auto-Open Pin Popup'],
                            ] as const
                          ).map(([val, label]) => (
                            <button
                              key={String(val)}
                              type="button"
                              onClick={() => setAutoOpenMatchedCard(val)}
                              className={`min-h-[30px] flex-1 rounded-md px-2 font-medium transition-colors ${
                                autoOpenMatchedCard === val
                                  ? 'bg-[#E6BC5C] text-[#081228]'
                                  : 'text-[#B4C4E4] hover:text-white'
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

            {/* Blurry / Low-Light pre-scan gate */}
            {pendingPoorQualityScan && (
              <div className="rounded-2xl border border-[#E09F3E]/55 bg-[#231807] p-4 text-xs text-[#F7DDA8] shadow-lg">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E09F3E]/45 bg-[#E09F3E]/15 text-[#E6BC5C]">
                    <Sun size={18} />
                  </div>
                  <div className="flex-1">
                    <p className="font-display text-sm font-bold text-[#FDE8BD]">
                      {pendingPoorQualityScan.report.headline}
                    </p>
                    <p className="mt-1 leading-relaxed text-[#EED39C]">
                      {pendingPoorQualityScan.report.advice} Blurry or dim photos can miss authentic enamel details or cause wrong matches.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const src = pendingPoorQualityScan.source;
                          setPendingPoorQualityScan(null);
                          if (src === 'photo') {
                            frontCameraRef.current?.click();
                          }
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-3 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
                      >
                        <Camera size={13} />
                        <span>Retake in a Well-Lit Area</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingPoorQualityScan(null);
                          frontUploadRef.current?.click();
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[#E6BC5C]/40 bg-[#E6BC5C]/12 px-3 text-xs font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/20"
                      >
                        <FolderOpen size={13} />
                        <span>Open File</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const pending = pendingPoorQualityScan;
                          setPendingPoorQualityScan(null);
                          void analyzeImages(pending.front, pending.back, pending.source, true);
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 text-xs font-medium text-white hover:border-white/30"
                      >
                        <span>Scan Anyway</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Non-blocking quality nudge for already-uploaded photo */}
            {lightingCheckEnabled && frontQuality && !frontQuality.ok && !pendingPoorQualityScan && (
              <div className="flex items-center gap-2.5 rounded-xl border border-[#E09F3E]/40 bg-[#E09F3E]/10 px-3.5 py-2.5 text-xs text-[#F7DDA8]">
                <Sun size={15} className="shrink-0 text-[#E6BC5C]" />
                <span>
                  <strong className="text-[#FDE8BD]">{frontQuality.headline}:</strong> {frontQuality.advice}
                </span>
              </div>
            )}

            {/* Shared Hidden File & Camera Inputs */}
            <input
              ref={frontUploadRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange('front')}
              className="hidden"
            />
            <input
              ref={frontCameraRef}
              type="file"
              accept="image/*"
              capture={captureLens}
              onChange={handleFileChange('front')}
              className="hidden"
            />
            <input
              ref={backUploadRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange('back')}
              className="hidden"
            />
            <input
              ref={backCameraRef}
              type="file"
              accept="image/*"
              capture={captureLens}
              onChange={handleFileChange('back')}
              className="hidden"
            />
          </div>

          {/* RIGHT: Mode-Specific Live Panel (Trade Evaluator | Session Stack | Single Pin Results) */}
          <div ref={resultPanelRef} className="lg:col-span-6">
            {scanError && (
              <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-[#DC5353]/35 bg-[#DC5353]/10 p-4 text-sm text-[#F4B4B4]">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle size={18} className="mt-0.5 shrink-0" />
                  <span>{scanError}</span>
                </div>
                <button type="button" onClick={() => setScanError(null)} aria-label="Dismiss error">
                  <X size={16} />
                </button>
              </div>
            )}

            {scannerMode === 'trade' ? (
              <TradeScannerPanel
                pins={pins}
                activeSide={tradeSide}
                onChangeActiveSide={setTradeSide}
                items={tradeItems}
                onRemoveItem={(id) => setTradeItems((prev) => prev.filter((i) => i.id !== id))}
                onSwapSide={(id) =>
                  setTradeItems((prev) =>
                    prev.map((i) =>
                      i.id === id ? { ...i, side: i.side === 'theirs' ? 'yours' : 'theirs' } : i
                    )
                  )
                }
                onAddCatalogPin={(side, pin) =>
                  setTradeItems((prev) => [buildTradeItemFromCatalogPin(side, pin), ...prev])
                }
                onClearAll={() => setTradeItems([])}
                onCompleteTrade={handleCompleteTrade}
                onSelectPin={onSelectPin}
              />
            ) : scannerMode === 'session' ? (
              <SessionScannerPanel
                items={sessionItems}
                pinboards={pinboards}
                onCreatePinboard={onCreatePinboard}
                onSaveAllReal={handleSaveAllSessionReal}
                onAddAllRealToBoard={handleAddAllSessionRealToBoard}
                onRemoveItem={(id) => setSessionItems((prev) => prev.filter((i) => i.id !== id))}
                onClearSession={() => setSessionItems([])}
                onSelectPin={onSelectPin}
                onInspectItem={(item) => {
                  setScanResult(item.result);
                  setActiveThumb(item.cutoutUrl);
                  setFrontImage(item.cutoutUrl);
                  setMatchedPin(item.matchedPin);
                  setMatchScore(item.matchScore);
                  setCreatedCard(item.createdPin);
                  setScannerMode('single');
                }}
              />
            ) : (
              /* SINGLE MODE RESULTS PANEL */
              <>
                {!scanResult && !isScanning && (
                  <div className="flex h-full min-h-[360px] flex-col justify-center rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-6">
                    <h2 className="font-display text-lg font-bold text-white">What PinVault Checks Instantly</h2>
                    <div className="mt-4 space-y-3 text-sm text-[#B4C4E4]">
                      <div className="border-b border-white/[0.06] pb-3">
                        <p className="font-medium text-white">Real vs. fake &amp; scrapper forensics</p>
                        <p className="mt-0.5 text-xs">
                          Inspects enamel dips, cloisonné lines, color accuracy, Hidden Mickey icons, and backstamp waffles/FAC codes.
                        </p>
                      </div>
                      <div className="border-b border-white/[0.06] pb-3">
                        <p className="font-medium text-white">Instant database lookup &amp; clean cutout</p>
                        <p className="mt-0.5 text-xs">
                          Removes backgrounds automatically, pulls up full pin info when already in the 2,189-pin database, and searches external databases for new pins.
                        </p>
                      </div>
                      <div>
                        <p className="font-medium text-white">Age, rarity, sets &amp; trade worth</p>
                        <p className="mt-0.5 text-xs">
                          Shows release year &amp; vintage age, set/series, edition size, retail price, resell range, and recent sold value. Switch to Trade to compare both sides live.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {isScanning && (
                  <div className="flex min-h-[360px] flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-8 text-center">
                    <Loader2 size={28} className="animate-spin text-[#E6BC5C]" />
                    <p className="mt-4 font-display text-base font-semibold text-white">Inspecting pin details…</p>
                    <p className="mt-1 text-xs text-[#9EB2D8]">
                      Cutting out background, checking authenticity, and matching PinVault&apos;s database.
                    </p>
                  </div>
                )}

                {scanResult && verdictMeta && VerdictIcon && !isScanning && (() => {
                  const activeCatalogPin = createdCard || matchedPin;
                  const displayTitle = activeCatalogPin ? activeCatalogPin.title : scanResult.pinName;
                  const displayPinNumber = activeCatalogPin ? activeCatalogPin.pinNumber : scanResult.pinNumber;
                  const displayManufacturer = activeCatalogPin ? activeCatalogPin.manufacturer : scanResult.manufacturer;
                  const displayCategory = activeCatalogPin ? activeCatalogPin.category : scanResult.pinCategory;
                  const displayRetail = activeCatalogPin
                    ? `$${activeCatalogPin.originalRetailPrice.toFixed(2)}`
                    : scanResult.estimatedRetailPrice;
                  const displayResell = activeCatalogPin
                    ? `$${activeCatalogPin.currentResellLow.toFixed(0)}–$${activeCatalogPin.currentResellHigh.toFixed(0)}`
                    : scanResult.estimatedResellRange;
                  const displayLastSold = activeCatalogPin
                    ? `$${activeCatalogPin.lastSoldPrice.toFixed(2)}`
                    : scanResult.estimatedLastSold;
                  const displaySet = activeCatalogPin
                    ? activeCatalogPin.seriesWave && activeCatalogPin.seriesWave !== activeCatalogPin.setName
                      ? `${activeCatalogPin.setName} · ${activeCatalogPin.seriesWave}`
                      : activeCatalogPin.setName
                    : scanResult.setName;
                  const displayEdition = activeCatalogPin
                    ? activeCatalogPin.editionSize && activeCatalogPin.editionSize > 0
                      ? `${activeCatalogPin.editionType} (${activeCatalogPin.editionSize.toLocaleString()})`
                      : activeCatalogPin.editionType
                    : scanResult.editionSize;
                  const displayRelease = activeCatalogPin ? activeCatalogPin.releaseDate : scanResult.releaseDate;
                  const displayRarity = activeCatalogPin ? activeCatalogPin.rarity : scanResult.rarity;
                  const displayPark = activeCatalogPin ? activeCatalogPin.park : scanResult.parkOrOrigin;
                  const displayFranchise = activeCatalogPin ? activeCatalogPin.movieOrShow : scanResult.franchise;
                  const displayCharacters = activeCatalogPin
                    ? activeCatalogPin.characters.join(', ') || 'None listed'
                    : scanResult.characters.join(', ') || 'None detected';
                  const ageInfo = getPinAgeInfo(displayRelease, activeCatalogPin?.releaseYear);

                  const specRows: Array<[string, string]> = [
                    ['Set / Series', displaySet],
                    ['Release & Age', `${displayRelease} · ${ageInfo.tierLabel}`],
                    ['Edition Size', displayEdition],
                    ['Rarity', displayRarity],
                    ['Park / Origin', displayPark],
                    ['Movie / Show', displayFranchise],
                    ['Characters', displayCharacters],
                  ];
                  if (activeCatalogPin) {
                    if (
                      activeCatalogPin.resort &&
                      activeCatalogPin.resort !== 'None / Park-Wide' &&
                      activeCatalogPin.resort !== 'None'
                    ) {
                      specRows.push(['Resort', activeCatalogPin.resort]);
                    }
                    if (activeCatalogPin.attraction && activeCatalogPin.attraction !== 'None') {
                      specRows.push(['Attraction', activeCatalogPin.attraction]);
                    }
                    specRows.push(['Metal & Size', `${activeCatalogPin.metalFinish} · ${activeCatalogPin.dimensions}`]);
                    specRows.push(['Scrapper Risk', activeCatalogPin.scrapperRisk]);
                    specRows.push(['Official Backstamp', activeCatalogPin.backstamp]);
                    specRows.push(['Post Style', activeCatalogPin.postStyle]);
                    if (activeCatalogPin.sourceCatalogs.length > 0) {
                      specRows.push(['Catalog Sources', activeCatalogPin.sourceCatalogs.join(' · ')]);
                    }
                  }

                  // Build unified list of visual pin photo candidates for the "Wrong Match" visual picker
                  const primaryVisualMatchUrl =
                    visualMatchRefPhoto ||
                    lookupCandidates.find((c) => c.isVisualMatch && c.imageUrl)?.imageUrl ||
                    activeCatalogPin?.imageUrl ||
                    lookupCandidates.find((c) => c.imageUrl)?.imageUrl ||
                    null;

                  const carouselCandidates: Array<{
                    key: string;
                    cand: VisualCandidateMatch;
                    catalogPin?: DisneyPin;
                  }> = [];
                  const seenCarouselKeys = new Set<string>();
                  const pushCandidate = (cand: VisualCandidateMatch, catalogPin?: DisneyPin) => {
                    const img = cand.imageUrl || catalogPin?.imageUrl || '';
                    const key = (img || cand.url || cand.title).toLowerCase();
                    if (!key || seenCarouselKeys.has(key)) return;
                    seenCarouselKeys.add(key);
                    carouselCandidates.push({ key, cand: { ...cand, imageUrl: img || undefined }, catalogPin });
                  };

                  for (const c of lookupCandidates) {
                    if (c.imageUrl) pushCandidate(c);
                  }
                  for (const alt of altCatalogMatches) {
                    pushCandidate(
                      {
                        title: alt.pin.title,
                        source: 'PinVault Catalog',
                        price: `$${alt.pin.lastSoldPrice.toFixed(0)}`,
                        url: alt.pin.sourceUrl || `#catalog-${alt.pin.id}`,
                        imageUrl: alt.pin.imageUrl,
                      },
                      alt.pin
                    );
                  }
                  for (const bp of browsePhotos) {
                    if (bp.imageUrl) pushCandidate(bp);
                  }

                  // Sibling pins from the same series / set or character ("More from this series/set")
                  const relatedSeriesPins = pins
                    .filter((p) => {
                      if (activeCatalogPin && p.id === activeCatalogPin.id) return false;
                      const sameSet =
                        displaySet &&
                        displaySet !== 'General Release' &&
                        displaySet !== 'Unknown' &&
                        p.setName.toLowerCase() === (activeCatalogPin?.setName || scanResult.setName || '').toLowerCase();
                      const sharedChar =
                        scanResult.characters.length > 0 &&
                        p.characters.some((c) =>
                          scanResult.characters.some((sc) => sc.toLowerCase() === c.toLowerCase())
                        );
                      return sameSet || sharedChar;
                    })
                    .slice(0, 10);

                  const defaultBrowseSeed = [
                    scanResult.characters[0] || '',
                    scanResult.franchise && scanResult.franchise !== 'Disney Parks Icons' ? scanResult.franchise : '',
                    !scanResult.characters[0] ? displayTitle : '',
                  ]
                    .filter(Boolean)
                    .join(' ')
                    .trim() || displayTitle;

                  const triggerAddCurrentPinToCollection = () => {
                    void (async () => {
                      const isFake = isSuspectedFakeVerdict(scanResult.verdict);
                      const safePhoto = isFake
                        ? ''
                        : await ensureCleanCutout(activeThumb || frontImage || '');
                      if (activeCatalogPin) {
                        onMarkOwned(activeCatalogPin.id);
                        if (matchedPin && !createdCard && safePhoto && !photoAttached) {
                          onSetPinPhoto(matchedPin.id, safePhoto);
                          setPhotoAttached(true);
                        }
                        setSavedScanPinId(activeCatalogPin.id);
                        return;
                      }
                      const id = onAddPinFromScan(scanResult, safePhoto);
                      setSavedScanPinId(id);
                    })();
                  };

                  return (
                    <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-5">
                      {/* SIDE-BY-SIDE COMPARISON: Your Scan vs Top Match */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-[#081228]">
                          {(frontImage || activeThumb) ? (
                            <img
                              src={frontImage || activeThumb || ''}
                              alt="Your scanned pin"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-xs text-[#839AC4]">
                              Your Scan
                            </div>
                          )}
                          <span className="absolute left-2.5 top-2.5 rounded-full bg-[#071024]/85 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                            Your Scan
                          </span>
                        </div>

                        <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-[#FAF6EC]">
                          {primaryVisualMatchUrl && !brokenCompareImg ? (
                            <img
                              src={primaryVisualMatchUrl}
                              alt={displayTitle}
                              referrerPolicy="no-referrer"
                              onError={() => setBrokenCompareImg(true)}
                              className="h-full w-full object-contain p-2.5"
                            />
                          ) : activeCatalogPin ? (
                            <div className="h-full w-full bg-[#081228] p-2">
                              <PinVisual pin={activeCatalogPin} className="h-full w-full" />
                            </div>
                          ) : (
                            <div className="flex h-full w-full flex-col items-center justify-center bg-[#081228] p-4 text-center">
                              {lookupBusy ? (
                                <>
                                  <Loader2 size={22} className="animate-spin text-[#E6BC5C]" />
                                  <p className="mt-2 text-[11px] font-medium text-[#B4C4E4]">Finding pin photo…</p>
                                </>
                              ) : (
                                <>
                                  <ImageIcon size={22} className="text-[#5E76A8]" />
                                  <p className="mt-2 text-[11px] text-[#9EB2D8]">Tap Wrong Match to browse photos</p>
                                </>
                              )}
                            </div>
                          )}
                          <span className="absolute left-2.5 top-2.5 rounded-full bg-[#071024]/85 px-2.5 py-1 text-[11px] font-semibold text-[#F6DFA2] backdrop-blur-sm">
                            {selectedMatchUrl ? 'Selected Match' : 'Top Match'}
                          </span>
                          {lookupBusy && primaryVisualMatchUrl && (
                            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-[#071024]/85 px-2 py-0.5 text-[10px] font-medium text-[#E6BC5C]">
                              <Loader2 size={10} className="animate-spin" />
                              Refining…
                            </span>
                          )}
                        </div>
                      </div>

                      {/* WRONG MATCH / CORRECT MATCH FEEDBACK BAR */}
                      <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-white/[0.08] bg-[#0B1630] p-2">
                        <button
                          type="button"
                          onClick={() => {
                            setMatchFeedback('wrong');
                            if (carouselCandidates.length < 3 && !browseBusy) {
                              setBrowseQuery(defaultBrowseSeed);
                              void fetchMoreVisualMatches({
                                query: defaultBrowseSeed,
                                page: 0,
                                append: false,
                              });
                            }
                          }}
                          className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors ${
                            matchFeedback === 'wrong'
                              ? 'border-[#E6BC5C]/65 bg-[#E6BC5C]/15 text-[#F6DFA2]'
                              : 'border-white/[0.07] bg-[#122042] text-[#DCE5F7] hover:border-white/20 hover:text-white'
                          }`}
                        >
                          <ThumbsDown size={14} />
                          <span>Wrong Match</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMatchFeedback('correct');
                            setBrowseMoreOpen(false);
                            if (onAutoShareNewPin && !isSuspectedFakeVerdict(scanResult?.verdict)) {
                              const targetPin = matchedPin || lookupPinDraft;
                              if (targetPin) {
                                const officialStoreImg = findAccurateDisneyStoreImage(
                                  lookupCandidates,
                                  visualMatchRefPhoto
                                );
                                void onAutoShareNewPin(targetPin, {
                                  imageDataUrl: activeThumb || frontImage || undefined,
                                  officialDisneyStoreImageUrl: officialStoreImg,
                                  verifiedDatabases: extractVerifiedDatabases(lookupSources, lookupCandidates),
                                  isFake: false,
                                }).then((saved) => {
                                  if (saved) {
                                    setSharedToDbMessage(
                                      officialStoreImg
                                        ? 'Confirmed & shared with official Disney Store cutout'
                                        : 'Confirmed & shared to PinVault database with clean cutout'
                                    );
                                  }
                                });
                              }
                            }
                          }}
                          className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors ${
                            matchFeedback === 'correct'
                              ? 'border-[#2EAD7A]/60 bg-[#2EAD7A]/18 text-[#8BE2BC]'
                              : 'border-white/[0.07] bg-[#122042] text-[#DCE5F7] hover:border-white/20 hover:text-white'
                          }`}
                        >
                          <ThumbsUp size={14} />
                          <span>Correct Match</span>
                        </button>
                      </div>

                      {sharedToDbMessage && (
                        <div className="flex items-center gap-2 rounded-xl border border-[#2EAD7A]/35 bg-[#2EAD7A]/10 px-3 py-2 text-xs text-[#8BE2BC]">
                          <CheckCircle2 size={14} className="shrink-0" />
                          <span>{sharedToDbMessage}</span>
                        </div>
                      )}

                      {/* INTERACTIVE VISUAL PIN PICKER (opens immediately when user taps Wrong Match) */}
                      {matchFeedback === 'wrong' && (
                        <div className="space-y-3 rounded-2xl border border-[#E6BC5C]/30 bg-[#0B1630] p-4">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="font-display text-sm font-bold text-white">
                                Select the correct pin match
                              </p>
                              <p className="text-[11px] text-[#9EB2D8]">
                                Tap any pin photo to compare side-by-side with your scan
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setMatchFeedback('none')}
                              aria-label="Close match picker"
                              className="rounded-lg p-1.5 text-[#9EB2D8] hover:bg-white/[0.06] hover:text-white"
                            >
                              <X size={15} />
                            </button>
                          </div>

                          {carouselCandidates.length > 0 ? (
                            <div
                              className={
                                browseMoreOpen
                                  ? 'grid max-h-[380px] grid-cols-3 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-4'
                                  : 'flex gap-3 overflow-x-auto pb-2 [scrollbar-width:thin]'
                              }
                            >
                              {carouselCandidates.map(({ key, cand, catalogPin }) => {
                                const isPicked = selectedMatchUrl === (cand.imageUrl || cand.url);
                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => handleSelectVisualCandidate(cand, catalogPin)}
                                    className={`group flex flex-col overflow-hidden rounded-2xl border text-left transition-all ${
                                      browseMoreOpen ? 'w-full' : 'w-28 shrink-0 sm:w-32'
                                    } ${
                                      isPicked
                                        ? 'border-[#E6BC5C] bg-[#152852] ring-2 ring-[#E6BC5C]/40'
                                        : 'border-white/10 bg-[#0F1D3D] hover:border-[#E6BC5C]/60'
                                    }`}
                                  >
                                    <div className="relative aspect-square w-full overflow-hidden bg-[#FAF6EC] p-2">
                                      {cand.imageUrl ? (
                                        <img
                                          src={cand.imageUrl}
                                          alt={cand.title}
                                          referrerPolicy="no-referrer"
                                          loading="lazy"
                                          className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-105"
                                        />
                                      ) : catalogPin ? (
                                        <div className="h-full w-full bg-[#081228]">
                                          <PinVisual pin={catalogPin} className="h-full w-full" />
                                        </div>
                                      ) : null}
                                    </div>
                                    <div className="p-2">
                                      <p className="line-clamp-2 text-[10px] font-semibold leading-tight text-white group-hover:text-[#F6DFA2]">
                                        {cand.title}
                                      </p>
                                      <p className="mt-0.5 truncate text-[9px] text-[#9EB2D8]">
                                        {cand.price ? `${cand.price} · ` : ''}
                                        {cand.source}
                                      </p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          ) : browseBusy ? (
                            <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#F6DFA2]">
                              <Loader2 size={16} className="animate-spin text-[#E6BC5C]" />
                              <span>Loading Disney pin photos to browse…</span>
                            </div>
                          ) : (
                            <p className="py-4 text-center text-xs text-[#9EB2D8]">
                              Tap &ldquo;None of these are correct&rdquo; below to search more pin photos.
                            </p>
                          )}

                          {/* Prominent "None of these are correct" button -> opens expanded paginated photo browser */}
                          <button
                            type="button"
                            disabled={browseBusy}
                            onClick={() => {
                              const nextQuery = (browseQuery || defaultBrowseSeed).trim();
                              setBrowseQuery(nextQuery);
                              setBrowseMoreOpen(true);
                              const nextPage = browsePhotos.length > 0 ? browsePage + 1 : 0;
                              void fetchMoreVisualMatches({
                                query: nextQuery,
                                page: nextPage,
                                append: browsePhotos.length > 0,
                                existingUrls: carouselCandidates.map((c) => c.cand.imageUrl || c.cand.url),
                              });
                            }}
                            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#FAF6EC] px-4 text-xs font-bold text-[#B93838] shadow-sm transition-colors hover:bg-white disabled:opacity-60"
                          >
                            {browseBusy ? (
                              <Loader2 size={15} className="animate-spin text-[#B93838]" />
                            ) : (
                              <AlertCircle size={15} />
                            )}
                            <span>
                              {browseBusy
                                ? 'Loading more pin photos…'
                                : browseMoreOpen && browsePhotos.length > 0
                                  ? 'Still not listed — Load More Pin Photos'
                                  : 'None of these are correct'}
                            </span>
                          </button>

                          {/* Expanded Pin Image Search & Quick Filter Bar when browsing more */}
                          {browseMoreOpen && (
                            <div className="space-y-2.5 border-t border-white/[0.08] pt-3">
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (!browseQuery.trim()) return;
                                  void fetchMoreVisualMatches({
                                    query: browseQuery.trim(),
                                    page: 0,
                                    append: false,
                                  });
                                }}
                                className="flex items-center gap-2"
                              >
                                <input
                                  type="text"
                                  value={browseQuery}
                                  onChange={(e) => setBrowseQuery(e.target.value)}
                                  placeholder="Search pin photos (character, movie, color, series)…"
                                  className="min-h-[38px] flex-1 rounded-xl border border-white/12 bg-[#071024] px-3 text-xs text-white placeholder-[#7A90B8] focus:border-[#E6BC5C] focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={browseBusy || !browseQuery.trim()}
                                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-50"
                                >
                                  <Search size={13} />
                                  <span>Browse</span>
                                </button>
                              </form>

                              {/* 1-tap refine keywords */}
                              <div className="flex flex-wrap gap-1.5">
                                {Array.from(
                                  new Set(
                                    [
                                      ...scanResult.characters.slice(0, 2),
                                      scanResult.characters[0] ? `${scanResult.characters[0]} Hidden Disney` : '',
                                      scanResult.characters[0] ? `${scanResult.characters[0]} Loungefly` : '',
                                      scanResult.franchise && scanResult.franchise !== 'Disney Parks Icons'
                                        ? `${scanResult.franchise} pin`
                                        : '',
                                    ].filter(Boolean)
                                  )
                                ).map((chip) => (
                                  <button
                                    key={chip}
                                    type="button"
                                    onClick={() => {
                                      setBrowseQuery(chip);
                                      void fetchMoreVisualMatches({
                                        query: chip,
                                        page: 0,
                                        append: false,
                                      });
                                    }}
                                    className="rounded-lg border border-white/10 bg-[#0F1D3D] px-2.5 py-1 text-[11px] font-medium text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-[#F6DFA2]"
                                  >
                                    {chip}
                                  </button>
                                ))}
                              </div>

                              {browseError && <p className="text-[11px] text-[#F4B4B4]">{browseError}</p>}
                              {!browseHasMore && browsePhotos.length > 0 && (
                                <p className="text-[11px] text-[#9EB2D8]">
                                  Try another keyword above (like the character name or color) to see even more pin photos.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* PIN TITLE, SERIES & PROMINENT ADD TO COLLECTION CTA */}
                      <div className="space-y-3 text-center">
                        <div>
                          <h3 className="font-display text-xl font-bold text-white">{displayTitle}</h3>
                          <p className="mt-0.5 text-xs text-[#9EB2D8]">{displaySet}</p>
                        </div>

                        <button
                          type="button"
                          onClick={triggerAddCurrentPinToCollection}
                          className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold transition-colors ${
                            savedScanPinId
                              ? 'border border-[#2EAD7A]/50 bg-[#12382B] text-[#8BE2BC]'
                              : 'bg-[#FAF6EC] text-[#081228] hover:bg-white'
                          }`}
                        >
                          {savedScanPinId ? <CheckCircle2 size={16} /> : <BookmarkPlus size={16} />}
                          <span>{savedScanPinId ? 'Saved to My Collection' : 'Add to Collection'}</span>
                        </button>
                      </div>

                      {/* Authenticity Verdict */}
                      <div className={`flex items-start justify-between gap-4 rounded-xl border p-4 ${verdictMeta.bgClass}`}>
                        <div className="flex items-start gap-3">
                          <VerdictIcon size={22} className={`mt-0.5 shrink-0 ${verdictMeta.colorClass}`} />
                          <div>
                            <p className={`font-display text-base font-bold ${verdictMeta.colorClass}`}>
                              {verdictMeta.label}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-[#FAF6EC]">{scanResult.summary}</p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-mono-data text-lg font-semibold text-white">
                            {Math.round(scanResult.confidence)}%
                          </p>
                          <p className="text-[10px] text-[#B4C4E4]">confidence</p>
                        </div>
                      </div>

                      {/* Database Match & Cutout Banner */}
                      <div
                        className={`rounded-xl border p-3.5 ${
                          activeCatalogPin
                            ? 'border-[#2EAD7A]/40 bg-[#0B1F2E]'
                            : 'border-white/[0.08] bg-[#0B1630]'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="flex shrink-0 items-center gap-2">
                            {activeCatalogPin?.imageUrl &&
                              activeCatalogPin.imageUrl !== (activeThumb || frontImage) && (
                                <div className="relative h-16 w-16 shrink-0 rounded-lg border border-[#2EAD7A]/35 bg-[#071024]/70 p-1">
                                  <img
                                    src={activeCatalogPin.imageUrl}
                                    alt={activeCatalogPin.title}
                                    className="h-full w-full bg-transparent object-contain drop-shadow-[0_6px_10px_rgba(2,7,18,0.65)]"
                                  />
                                  <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-[#071024] px-1 text-[8px] font-semibold text-[#8BE2BC]">
                                    Catalog
                                  </span>
                                </div>
                              )}
                            {(activeThumb || frontImage) && (
                              <div className="relative h-16 w-16 shrink-0">
                                <img
                                  src={activeThumb || frontImage || ''}
                                  alt={displayTitle}
                                  className="h-16 w-16 bg-transparent object-contain drop-shadow-[0_8px_12px_rgba(2,7,18,0.72)]"
                                />
                                {cuttingThumb && (
                                  <span className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#071024] text-[#E6BC5C]">
                                    <Loader2 size={11} className="animate-spin" />
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                              {createdCard ? (
                                <span className="font-semibold text-[#6FE2B3]">Added to Database</span>
                              ) : matchedPin ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-[#6FE2B3]">
                                  <CheckCircle2 size={11} />
                                  <span>Found in Database · {Math.round(matchScore * 100)}% Match</span>
                                </span>
                              ) : lookupBusy ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-[#F6DFA2]">
                                  <Loader2 size={11} className="animate-spin" />
                                  <span>Reverse-Searching External Databases…</span>
                                </span>
                              ) : lookupPinDraft ? (
                                <span className="font-semibold text-[#6FE2B3]">
                                  {externalHitsCount > 0
                                    ? `Verified · ${externalHitsCount} Live DB Match${externalHitsCount === 1 ? '' : 'es'}`
                                    : 'External DB Lookup Ready'}
                                </span>
                              ) : (
                                <span className="font-semibold text-[#F6DFA2]">Not in Catalog Yet</span>
                              )}
                              <span className="text-[#566C96]" aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-[#DCE5F7]">
                                <Calendar size={10} className="text-[#E6BC5C]" />
                                <span>{ageInfo.tierLabel}</span>
                              </span>
                            </div>

                            <p className="mt-1 truncate text-xs font-semibold text-white">
                              {activeCatalogPin
                                ? activeCatalogPin.title
                                : lookupPinDraft
                                  ? lookupPinDraft.title
                                  : scanResult.pinName}
                            </p>
                            <p className="truncate text-[11px] text-[#9EB2D8]">
                              {activeCatalogPin
                                ? `${activeCatalogPin.pinNumber} · ${activeCatalogPin.setName}`
                                : lookupBusy
                                  ? 'Checking Disney Pins Blog, PinPics & collector archives…'
                                  : lookupPinDraft
                                    ? `${lookupPinDraft.pinNumber} · ${lookupPinDraft.setName} · Ready to save with cutout`
                                    : 'Search external databases to verify & create a card with your cutout photo.'}
                            </p>

                            <div className="mt-2.5 flex flex-wrap gap-2">
                              {activeCatalogPin && (
                                <button
                                  type="button"
                                  onClick={() => onSelectPin(activeCatalogPin)}
                                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#E6BC5C] px-3 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78]"
                                >
                                  <span>Open Full Pin Info</span>
                                  <ExternalLink size={11} />
                                </button>
                              )}

                              {matchedPin && !createdCard && (
                                <>
                                  {isSuspectedFakeVerdict(scanResult.verdict) ? (
                                    <span className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DC5353]/40 bg-[#DC5353]/12 px-3 text-[11px] font-semibold text-[#F4B4B4]">
                                      <ShieldAlert size={12} />
                                      <span>Fake Photo Blocked</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={cuttingThumb}
                                      onClick={() => void handleSetPhotoOnMatched()}
                                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-[11px] font-semibold disabled:opacity-60 ${
                                        photoAttached
                                          ? 'border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 text-[#8BE2BC]'
                                          : 'border border-white/15 bg-[#142449] text-white hover:border-[#E6BC5C]/50'
                                      }`}
                                    >
                                      {cuttingThumb ? (
                                        <Loader2 size={12} className="animate-spin" />
                                      ) : (
                                        <CheckCircle2 size={12} />
                                      )}
                                      <span>{photoAttached ? 'Cutout Set on Card' : 'Set Cutout on Card'}</span>
                                    </button>
                                  )}
                                  {!photoAttached && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setMatchedPin(null);
                                        setMatchScore(0);
                                          void runExternalDatabaseLookup({
                                            targetResult: scanResult,
                                            imgSource: activeThumb || frontImage || '',
                                            rawFrontImg: frontImage || activeThumb || '',
                                            backImg: backImage,
                                            scanId: activeScanId,
                                            autoSaveCard: false,
                                          });
                                      }}
                                      className="inline-flex min-h-[34px] items-center rounded-lg border border-white/10 px-2.5 text-[11px] text-[#B4C4E4] hover:text-white"
                                    >
                                      Not this pin — Search DBs
                                    </button>
                                  )}
                                </>
                              )}

                              {!matchedPin && !createdCard && (
                                <>
                                  <button
                                    type="button"
                                    disabled={lookupBusy}
                                    onClick={() => void handleLookupAndCreateFromScan(false)}
                                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#E6BC5C] px-3 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-60"
                                  >
                                    {lookupBusy ? <Loader2 size={12} className="animate-spin" /> : <Globe size={12} />}
                                    <span>
                                      {lookupBusy
                                        ? 'Searching databases…'
                                        : lookupPinDraft
                                          ? isSuspectedFakeVerdict(scanResult.verdict)
                                            ? 'Save Info Card (No Fake Photo)'
                                            : 'Save Verified Card to Catalog'
                                          : isSuspectedFakeVerdict(scanResult.verdict)
                                            ? 'Look Up Real Info (No Fake Photo)'
                                            : 'Look Up & Create Card'}
                                    </span>
                                  </button>
                                  {lookupPinDraft && !lookupBusy && (
                                    <button
                                      type="button"
                                      onClick={() => void handleLookupAndCreateFromScan(true)}
                                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/12 px-2.5 text-[11px] font-medium text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                                    >
                                      <RefreshCw size={11} />
                                      <span>Re-Search DBs</span>
                                    </button>
                                  )}
                                </>
                              )}

                              {/* 1-Tap Send This Scanned Pin to Trade Mode */}
                              <button
                                type="button"
                                onClick={() => {
                                  const tradeItem = buildTradeItemFromScan({
                                    side: 'theirs',
                                    result: scanResult,
                                    imageUrl: activeThumb || frontImage || undefined,
                                    matchedPin: activeCatalogPin,
                                    matchScore,
                                  });
                                  setTradeItems((prev) => [tradeItem, ...prev]);
                                  setTradeSide('yours');
                                  setScannerMode('trade');
                                }}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/12 bg-[#142449] px-2.5 text-[11px] font-medium text-[#F6DFA2] hover:border-[#E6BC5C]/50"
                              >
                                <ArrowLeftRight size={11} />
                                <span>Check in Trade</span>
                              </button>
                            </div>

                            {lookupError && <p className="mt-1.5 text-[11px] text-[#F4B4B4]">{lookupError}</p>}

                            {lookupBusy && (
                              <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-[#E6BC5C]/25 bg-[#E6BC5C]/10 px-3 py-2 text-[11px] text-[#F6DFA2]">
                                <Loader2 size={13} className="shrink-0 animate-spin text-[#E6BC5C]" />
                                <span>
                                  Searching PinPics, Pin &amp; Pop, Collect Random, Disney Pins Blog, eBay &amp; Google…
                                </span>
                              </div>
                            )}

                            {(visualMatchRefPhoto || lookupCandidates.length > 0) && !lookupBusy && (
                              <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-[11px] font-semibold text-white">
                                    {visualMatchConfirmed
                                      ? 'Visual Reverse-Image Match Confirmed'
                                      : 'Live Visual & External Photo Matches'}
                                  </p>
                                  {visualMatchReason && (
                                    <span className="text-[10px] text-[#9EB2D8]">{visualMatchReason}</span>
                                  )}
                                </div>
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  {lookupCandidates.slice(0, 6).map((cand) => (
                                    <div
                                      key={cand.url}
                                      className={`flex items-center gap-2.5 rounded-xl border p-2 transition-colors ${
                                        cand.isVisualMatch
                                          ? 'border-[#2EAD7A]/55 bg-[#2EAD7A]/10'
                                          : 'border-white/[0.08] bg-[#0F1D3D] hover:border-[#E6BC5C]/50'
                                      }`}
                                    >
                                      {cand.imageUrl && (
                                        <img
                                          src={cand.imageUrl}
                                          alt={cand.title}
                                          referrerPolicy="no-referrer"
                                          loading="lazy"
                                          className="h-12 w-12 shrink-0 rounded-lg bg-[#071024] object-contain p-0.5"
                                        />
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5">
                                          {cand.isVisualMatch && (
                                            <span className="text-[9px] font-bold uppercase tracking-wider text-[#6FE2B3]">
                                              Visual Match
                                            </span>
                                          )}
                                          <span className="truncate text-[10px] text-[#9EB2D8]">{cand.source}</span>
                                        </div>
                                        <p className="truncate text-[11px] font-semibold text-white">{cand.title}</p>
                                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px]">
                                          {cand.price && (
                                            <span className="font-mono-data font-semibold text-[#E6BC5C]">
                                              {cand.price}
                                            </span>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const parsedPrice = cand.price ? parsePriceNumber(cand.price, 0) : 0;
                                              setScanResult((prev) =>
                                                prev
                                                  ? {
                                                      ...prev,
                                                      pinName: cand.title,
                                                      estimatedLastSold:
                                                        parsedPrice > 0 ? `$${parsedPrice.toFixed(2)}` : prev.estimatedLastSold,
                                                    }
                                                  : prev
                                              );
                                              setLookupPinDraft((prev) =>
                                                prev
                                                  ? {
                                                      ...prev,
                                                      title: cand.title,
                                                      sourceUrl: cand.url,
                                                      lastSoldPrice: parsedPrice > 0 ? parsedPrice : prev.lastSoldPrice,
                                                    }
                                                  : prev
                                              );
                                              setLookupCandidates((prev) =>
                                                prev.map((c) => ({ ...c, isVisualMatch: c.url === cand.url }))
                                              );
                                              setVisualMatchConfirmed(true);
                                              setVisualMatchRefPhoto(cand.imageUrl || null);
                                              setVisualMatchReason(`Selected verified match from ${cand.source}.`);
                                            }}
                                            className="rounded border border-[#E6BC5C]/40 bg-[#E6BC5C]/12 px-1.5 py-0.5 font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/25"
                                          >
                                            Use This Pin
                                          </button>
                                          <a
                                            href={cand.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-0.5 text-[#9EB2D8] hover:text-white"
                                          >
                                            <span>Open</span>
                                            <ExternalLink size={9} />
                                          </a>
                                        </div>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* Quick Name Correction / Refine Reverse Search Bar */}
                            {!lookupBusy && !createdCard && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (!refineQuery.trim() || !scanResult) return;
                                  setMatchedPin(null);
                                  setMatchScore(0);
                                  void runExternalDatabaseLookup({
                                    targetResult: scanResult,
                                    imgSource: activeThumb || frontImage || '',
                                    rawFrontImg: frontImage || activeThumb || '',
                                    backImg: backImage,
                                    scanId: activeScanId,
                                    autoSaveCard: false,
                                    customHint: refineQuery.trim(),
                                  });
                                }}
                                className="mt-2.5 flex items-center gap-1.5 border-t border-white/[0.06] pt-2.5"
                              >
                                <input
                                  type="text"
                                  value={refineQuery}
                                  onChange={(e) => setRefineQuery(e.target.value)}
                                  placeholder="Wrong name? Add 2-word hint (e.g. Dale popcorn)…"
                                  className="min-h-[34px] flex-1 rounded-lg border border-white/10 bg-[#071024] px-2.5 text-[11px] text-white placeholder-[#7A90B8] focus:border-[#E6BC5C]/60 focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  disabled={!refineQuery.trim()}
                                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[#E6BC5C]/40 bg-[#E6BC5C]/15 px-2.5 text-[11px] font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/25 disabled:opacity-45"
                                >
                                  <Search size={11} />
                                  <span>Refine</span>
                                </button>
                              </form>
                            )}

                            {lookupSources.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] text-[#9EB2D8]">
                                <span>External databases:</span>
                                {lookupSources.slice(0, 5).map((s) => (
                                  <a
                                    key={s.url}
                                    href={s.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 text-[#E6BC5C] hover:underline"
                                  >
                                    <span>
                                      {s.title ||
                                        (() => {
                                          try {
                                            return new URL(s.url).hostname.replace(/^www\./, '');
                                          } catch {
                                            return 'source';
                                          }
                                        })()}
                                    </span>
                                    <ExternalLink size={9} />
                                  </a>
                                ))}
                              </div>
                            )}

                            {altCatalogMatches.length > 0 && !createdCard && (
                              <div className="mt-2.5 border-t border-white/[0.06] pt-2">
                                <p className="text-[10px] font-semibold text-[#9EB2D8]">Other close matches in database:</p>
                                <div className="mt-1 flex flex-wrap gap-1.5">
                                  {altCatalogMatches.map((alt) => (
                                    <button
                                      key={alt.pin.id}
                                      type="button"
                                      onClick={() => {
                                        setMatchedPin(alt.pin);
                                        setMatchScore(alt.score);
                                        setPhotoAttached(false);
                                      }}
                                      className="rounded-lg border border-white/10 bg-[#0F1D3D] px-2 py-1 text-[10px] text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                                    >
                                      {alt.pin.title} ({Math.round(alt.score * 100)}%)
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {scanResult.detectedText && scanResult.detectedText.trim() && (
                        <div className="rounded-xl border border-white/[0.06] bg-[#0B1630] px-3 py-2 text-[11px] text-[#DCE5F7]">
                          <span className="font-semibold text-[#B4C4E4]">Text / Stamp Read: </span>
                          <span className="font-mono-data">{scanResult.detectedText}</span>
                        </div>
                      )}

                      {/* Verified Pin Info & Worth */}
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="font-display text-lg font-bold text-white">{displayTitle}</h3>
                          {activeCatalogPin && (
                            <span className="text-[11px] font-semibold text-[#6FE2B3]">Verified Catalog Data</span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono-data text-xs text-[#9EB2D8]">
                          {displayPinNumber} · {displayManufacturer} ·{' '}
                          {displayCategory === 'official'
                            ? 'Official Approved'
                            : displayCategory === 'third_party'
                              ? '3rd Party Licensed'
                              : 'Category Unknown'}
                        </p>

                        <div className="mt-3 grid grid-cols-3 gap-3 rounded-xl bg-[#0B1630] p-3">
                          <div>
                            <p className="text-[11px] text-[#9EB2D8]">Orig. Retail</p>
                            <p className="mt-0.5 font-mono-data text-sm font-semibold text-white">{displayRetail}</p>
                          </div>
                          <div>
                            <p className="text-[11px] text-[#9EB2D8]">
                              {activeCatalogPin ? 'Resell Range' : 'Resell Est.'}
                            </p>
                            <p className="mt-0.5 font-mono-data text-sm font-semibold text-white">{displayResell}</p>
                          </div>
                          <div>
                            <p className="text-[11px] text-[#9EB2D8]">
                              {activeCatalogPin ? 'Last Sold' : 'Last Sold Est.'}
                            </p>
                            <p className="mt-0.5 font-mono-data text-sm font-semibold text-[#E6BC5C]">
                              {displayLastSold}
                            </p>
                          </div>
                        </div>

                        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                          {specRows.map(([k, v]) => (
                            <div key={k} className="border-b border-white/[0.05] pb-1.5">
                              <dt className="text-[#839AC4]">{k}</dt>
                              <dd className="font-medium text-[#FAF6EC]">{v}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>

                      {activeCatalogPin &&
                        (activeCatalogPin.authenticChecklist.length > 0 ||
                          activeCatalogPin.fakeDetectionTips.length > 0) && (
                          <div className="space-y-2.5 rounded-xl border border-[#2EAD7A]/25 bg-[#0B1630] p-3.5 text-xs">
                            <p className="font-semibold text-[#8BE2BC]">Database Authentication Reference</p>
                            {activeCatalogPin.authenticChecklist.length > 0 && (
                              <ul className="space-y-1 text-[#DCE5F7]">
                                {activeCatalogPin.authenticChecklist.slice(0, 3).map((tip, i) => (
                                  <li key={i} className="flex items-start gap-2">
                                    <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-[#2EAD7A]" />
                                    <span>{tip}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {activeCatalogPin.fakeDetectionTips.length > 0 && (
                              <ul className="space-y-1 border-t border-white/[0.06] pt-2 text-[#F4C4C4]">
                                {activeCatalogPin.fakeDetectionTips.slice(0, 3).map((tip, i) => (
                                  <li key={i} className="flex items-start gap-2">
                                    <AlertTriangle size={13} className="mt-0.5 shrink-0 text-[#E09F3E]" />
                                    <span>{tip}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                      {/* AI Photo Inspection Checklist */}
                      <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                        <p className="text-xs font-semibold text-white">AI Photo Inspection Checklist</p>
                        {[...scanResult.frontChecks, ...scanResult.backChecks].map((chk, idx) => (
                          <div key={idx} className="flex items-start gap-2.5 text-xs">
                            {chk.status === 'pass' ? (
                              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-[#2EAD7A]" />
                            ) : chk.status === 'warn' ? (
                              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#E09F3E]" />
                            ) : (
                              <ShieldAlert size={14} className="mt-0.5 shrink-0 text-[#DC5353]" />
                            )}
                            <div>
                              <span className="font-medium text-white">{chk.label}: </span>
                              <span className="text-[#B4C4E4]">{chk.detail}</span>
                            </div>
                          </div>
                        ))}
                      </div>

                      {scanResult.redFlags.length > 0 && (
                        <div className="rounded-xl border border-[#DC5353]/25 bg-[#DC5353]/5 p-3 text-xs">
                          <p className="font-semibold text-[#F1A3A3]">Watch out for</p>
                          <ul className="mt-1.5 space-y-1 text-[#D8C5C5]">
                            {scanResult.redFlags.map((rf, i) => (
                              <li key={i}>• {rf}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <p className="text-xs leading-relaxed text-[#B4C4E4]">
                        <strong className="text-white">History &amp; tip:</strong>{' '}
                        {activeCatalogPin?.historySummary || scanResult.historyNotes} {scanResult.nextSteps}
                      </p>

                      {/* More from this series/set */}
                      {relatedSeriesPins.length > 0 && (
                        <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-display text-sm font-bold text-white">
                              More from this series / character
                            </p>
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#E6BC5C]">
                              <span>{relatedSeriesPins.length} pins</span>
                              <ChevronRight size={12} />
                            </span>
                          </div>
                          <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
                            {relatedSeriesPins.map((relPin) => (
                              <div
                                key={relPin.id}
                                className="group relative flex w-28 shrink-0 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B1630] transition-colors hover:border-[#E6BC5C]/50"
                              >
                                <button
                                  type="button"
                                  onClick={() => onSelectPin(relPin)}
                                  className="flex flex-1 flex-col text-left"
                                >
                                  <div className="aspect-square w-full p-1.5">
                                    <PinVisual pin={relPin} className="h-full w-full" />
                                  </div>
                                  <div className="p-2 pt-0.5">
                                    <p className="line-clamp-2 text-[10px] font-semibold leading-tight text-white group-hover:text-[#F6DFA2]">
                                      {relPin.title}
                                    </p>
                                    <p className="mt-0.5 truncate font-mono-data text-[9px] text-[#9EB2D8]">
                                      {relPin.editionType}
                                    </p>
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onMarkOwned(relPin.id)}
                                  aria-label={`Add ${relPin.title} to collection`}
                                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-[#071024]/90 text-white hover:border-[#E6BC5C] hover:bg-[#E6BC5C] hover:text-[#081228]"
                                >
                                  <Plus size={12} />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Bottom Actions */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={triggerAddCurrentPinToCollection}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-4 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
                        >
                          {savedScanPinId ? <CheckCircle2 size={14} /> : <Plus size={14} />}
                          <span>{savedScanPinId ? 'Saved to My Collection' : 'Add to My Collection'}</span>
                        </button>
                        <PinboardPicker
                          pinboards={pinboards}
                          selectedPinId={createdCard?.id || matchedPin?.id || savedScanPinId}
                          onToggleBoard={(boardId) => {
                            void (async () => {
                              const isFake = isSuspectedFakeVerdict(scanResult.verdict);
                              const safePhoto = isFake
                                ? ''
                                : await ensureCleanCutout(activeThumb || frontImage || '');
                              const existingId = createdCard?.id || matchedPin?.id || savedScanPinId;
                              if (existingId) {
                                if (matchedPin && !createdCard && safePhoto && !photoAttached) {
                                  onSetPinPhoto(matchedPin.id, safePhoto);
                                  setPhotoAttached(true);
                                }
                                onTogglePinInBoard(boardId, existingId);
                              } else {
                                const createdId = onAddPinFromScan(scanResult, safePhoto, boardId);
                                setSavedScanPinId(createdId);
                              }
                            })();
                          }}
                          onCreateBoard={onCreatePinboard}
                          label="Add to Pinboard"
                        />
                        <button
                          type="button"
                          onClick={() => onSearchLive(`${displayTitle} ${displaySet} sold price`)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/12 bg-[#192B54] px-4 text-xs font-medium text-white hover:border-white/25"
                        >
                          <Search size={14} />
                          <span>Verify Sold Prices</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            lookupGenRef.current += 1;
                            setScanResult(null);
                            setActiveScanId(null);
                            setFrontImage(null);
                            setBackImage(null);
                            setFrontQuality(null);
                            setPendingPoorQualityScan(null);
                            setMatchedPin(null);
                            setMatchScore(0);
                            setAltCatalogMatches([]);
                            setPhotoAttached(false);
                            setCreatedCard(null);
                            setLookupPinDraft(null);
                            setSavedScanPinId(null);
                            setLookupError(null);
                            setLookupSources([]);
                            setLookupCandidates([]);
                            setVisualMatchConfirmed(false);
                            setVisualMatchRefPhoto(null);
                            setVisualMatchReason(null);
                            setExternalHitsCount(0);
                          }}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/10 px-3 text-xs font-medium text-[#B4C4E4] hover:text-white"
                        >
                          <RefreshCw size={13} />
                          <span>New Scan</span>
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}

      {/* Recent Scan History */}
      {history.length > 0 && (
        <section ref={historySectionRef} className="border-t border-white/[0.08] pt-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg font-bold text-white">Recent Scans</h2>
              <p className="text-xs text-[#9EB2D8]">
                Tap any scan to pull up its catalog info or reverse-search external databases.
              </p>
            </div>
            <span className="font-mono-data text-xs text-[#9EB2D8]">{history.length} saved</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {history.slice(0, 9).map((entry) => {
              const meta = VERDICT_META[entry.result.verdict];
              const isSelected = activeScanId === entry.id;
              return (
                <div
                  key={entry.id}
                  className={`flex items-center gap-3 rounded-xl border p-3 transition-colors ${
                    isSelected
                      ? 'border-[#E6BC5C]/60 bg-[#142449]'
                      : 'border-white/[0.08] bg-[#0F1D3D] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectSavedScan(entry)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    <img
                      src={entry.frontImage}
                      alt={entry.result.pinName}
                      className="h-14 w-14 shrink-0 bg-transparent object-contain drop-shadow-[0_6px_10px_rgba(2,7,18,0.65)]"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">{entry.result.pinName}</p>
                      <p className={`text-xs font-medium ${meta.colorClass}`}>{meta.label}</p>
                      <p className="font-mono-data text-[11px] text-[#839AC4]">
                        {entry.result.estimatedLastSold} · {new Date(entry.scannedAt).toLocaleDateString()}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteScan(entry.id)}
                    className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-[#839AC4] hover:bg-white/5 hover:text-[#DC5353]"
                    aria-label="Delete saved scan"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
