import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { DisneyPin, PinBoard, PinBoardTheme } from '../types/pin';
import {
  AUTO_CATALOG_MATCH_THRESHOLD,
  buildPinFromLookup,
  findTopCatalogMatches,
  isSuspectedFakeVerdict,
  parsePriceNumber,
} from '../utils/pinMatch';
import { buildEbaySoldUrl, buildGoogleImagesUrl } from '../utils/pinSearch';
import { compositeCutoutOnWhite, cutoutPinBackground } from '../utils/pinCutout';
import { assessPhotoQuality, type PhotoQualityReport } from '../utils/photoQuality';
import { PinboardPicker } from './PinboardPicker';

interface ReverseImageSearchModalProps {
  pins: DisneyPin[];
  pinboards: PinBoard[];
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onTogglePinInBoard: (boardId: string, pinId: string) => void;
  onSetPinPhoto: (pinId: string, photoUrl: string | null) => void;
  onCreatePinCard: (pin: DisneyPin) => void;
  onMarkOwned: (pinId: string) => void;
  onSelectPin: (pin: DisneyPin) => void;
  onClose: () => void;
}

interface AltMatchSuggestion {
  title: string;
  pinNumber?: string;
  setName?: string;
  reason?: string;
}

interface ReverseVisualCandidate {
  title: string;
  source: string;
  price?: string;
  url: string;
  imageUrl?: string;
  isVisualMatch?: boolean;
}

async function loadExifSafePhoto(file: File, maxDim = 1024, quality = 0.82): Promise<string> {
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
      // Fall through to object URL decoding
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
      img.onerror = () => reject(new Error('Could not decode this photo. Please use JPG, PNG, or WebP.'));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function compressPhoto(dataUrl: string, maxDim = 1024, quality = 0.82): Promise<string> {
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

export const ReverseImageSearchModal: React.FC<ReverseImageSearchModalProps> = ({
  pins,
  pinboards,
  onCreatePinboard,
  onTogglePinInBoard,
  onSetPinPhoto,
  onCreatePinCard,
  onMarkOwned,
  onSelectPin,
  onClose,
}) => {
  const uploadFileRef = useRef<HTMLInputElement | null>(null);
  const cameraFileRef = useRef<HTMLInputElement | null>(null);
  const backUploadRef = useRef<HTMLInputElement | null>(null);
  const backCameraRef = useRef<HTMLInputElement | null>(null);
  const cutoutRef = useRef<string | null>(null);
  const cutoutPromiseRef = useRef<Promise<string> | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [image, setImage] = useState<string | null>(null);
  const [hiResImage, setHiResImage] = useState<string | null>(null);
  const [backImage, setBackImage] = useState<string | null>(null);
  const [qualityReport, setQualityReport] = useState<PhotoQualityReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [identifiedPin, setIdentifiedPin] = useState<DisneyPin | null>(null);
  const [matchConfidence, setMatchConfidence] = useState<number | null>(null);
  const [photoVerdict, setPhotoVerdict] = useState<'authentic' | 'suspicious' | 'likely_fake' | 'uncertain' | null>(null);
  const [photoFakeReasons, setPhotoFakeReasons] = useState<string[]>([]);
  const [detectedText, setDetectedText] = useState('');
  const [visualClues, setVisualClues] = useState<string[]>([]);
  const [altWebMatches, setAltWebMatches] = useState<AltMatchSuggestion[]>([]);
  const [matchedPin, setMatchedPin] = useState<DisneyPin | null>(null);
  const [matchScore, setMatchScore] = useState(0);
  const [altCatalogMatches, setAltCatalogMatches] = useState<Array<{ pin: DisneyPin; score: number }>>([]);
  const [candidateMatches, setCandidateMatches] = useState<ReverseVisualCandidate[]>([]);
  const [visualMatchConfirmed, setVisualMatchConfirmed] = useState(false);
  const [visualMatchReason, setVisualMatchReason] = useState<string | null>(null);
  const [refineHint, setRefineHint] = useState('');
  const [sources, setSources] = useState<Array<{ url: string; title: string }>>([]);
  const [photoAttached, setPhotoAttached] = useState(false);
  const [cardSaved, setCardSaved] = useState(false);
  const [cuttingOut, setCuttingOut] = useState(false);

  const runReverseSearch = async (
    frontHiRes: string,
    cardPhoto: string,
    backHiRes?: string | null,
    customHint?: string
  ) => {
    setLoading(true);
    setError(null);
    setIdentifiedPin(null);
    setMatchConfidence(null);
    setPhotoVerdict(null);
    setPhotoFakeReasons([]);
    setDetectedText('');
    setVisualClues([]);
    setAltWebMatches([]);
    setMatchedPin(null);
    setMatchScore(0);
    setAltCatalogMatches([]);
    setCandidateMatches([]);
    setVisualMatchConfirmed(false);
    setVisualMatchReason(null);
    setSources([]);
    setPhotoAttached(false);
    setCardSaved(false);

    try {
      const croppedStudioPin = await compositeCutoutOnWhite(cutoutRef.current || cardPhoto, 1024, 0.86);
      const resp = await fetch('/api/pin-identify-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: frontHiRes,
          croppedPinBase64: croppedStudioPin || undefined,
          backImageBase64: backHiRes || undefined,
          hintName: customHint?.trim() || undefined,
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload.error || 'Could not reverse-search this pin.');
      }

      const d = (payload.pinData || {}) as Record<string, unknown>;
      const detectedVerdict =
        d.photoVerdict === 'authentic' ||
        d.photoVerdict === 'suspicious' ||
        d.photoVerdict === 'likely_fake' ||
        d.photoVerdict === 'uncertain'
          ? d.photoVerdict
          : null;
      const fakeReasons = Array.isArray(d.photoFakeReasons)
        ? d.photoFakeReasons.filter((r): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 4)
        : [];
      setPhotoVerdict(detectedVerdict);
      setPhotoFakeReasons(fakeReasons);
      setVisualMatchConfirmed(Boolean(d.visualMatchConfirmed));
      setVisualMatchReason(
        typeof d.visualMatchReason === 'string' && d.visualMatchReason.trim()
          ? d.visualMatchReason.trim()
          : null
      );
      setCandidateMatches(
        Array.isArray(payload.candidateMatches)
          ? (payload.candidateMatches as ReverseVisualCandidate[])
          : []
      );

      const latestCutout = cutoutRef.current || cardPhoto;
      const built = buildPinFromLookup({
        idPrefix: 'rev-pin',
        codePrefix: 'REV',
        data: d,
        fallbackName: 'Identified Disney Pin',
        fallbackVerdict: detectedVerdict || undefined,
        imageUrl: isSuspectedFakeVerdict(detectedVerdict) ? undefined : latestCutout,
      });

      const readText = typeof d.detectedText === 'string' ? d.detectedText.trim() : '';
      setIdentifiedPin(built);
      setMatchConfidence(
        typeof d.matchConfidence === 'number' && Number.isFinite(d.matchConfidence)
          ? Math.max(0, Math.min(100, Math.round(d.matchConfidence)))
          : null
      );
      setDetectedText(readText);
      setVisualClues(
        Array.isArray(d.visualClues)
          ? d.visualClues.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 5)
          : []
      );
      setAltWebMatches(
        Array.isArray(d.alternativeMatches)
          ? (d.alternativeMatches as AltMatchSuggestion[])
              .filter((m) => m && typeof m.title === 'string' && m.title.trim())
              .slice(0, 3)
          : []
      );
      setSources(Array.isArray(payload.sources) ? payload.sources : []);

      const topMatches = findTopCatalogMatches(
        {
          pinName: built.title,
          pinNumber: built.pinNumber,
          setName: built.setName,
          franchise: built.movieOrShow,
          characters: built.characters,
          detectedText: readText,
        },
        pins,
        3
      );
      if (topMatches.length > 0 && topMatches[0].score >= AUTO_CATALOG_MATCH_THRESHOLD) {
        setMatchedPin(topMatches[0].pin);
        setMatchScore(topMatches[0].score);
        setAltCatalogMatches(topMatches.slice(1));
      } else {
        setMatchedPin(null);
        setMatchScore(0);
        setAltCatalogMatches(topMatches);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to identify this pin right now.');
    } finally {
      setLoading(false);
    }
  };

  const processFrontFile = (file: File) => {
    void (async () => {
      try {
        setError(null);
        const hiRes = await loadExifSafePhoto(file, 1024, 0.82);
        const instantPreview = await compressPhoto(hiRes, 640, 0.8);
        cutoutRef.current = null;
        setHiResImage(hiRes);
        setImage(instantPreview);
        setQualityReport(null);
        setCuttingOut(true);

        // Assess Laplacian blur variance & brightness right away
        void assessPhotoQuality(hiRes).then((rep) => setQualityReport(rep));

        // Run neural background cutout truly in parallel with reverse web search
        const cutoutTask = cutoutPinBackground(hiRes, { maxDim: 640, force: true })
          .then((cutout) => {
            cutoutRef.current = cutout;
            setImage(cutout);
            setIdentifiedPin((prev) =>
              prev && !isSuspectedFakeVerdict(photoVerdict) ? { ...prev, imageUrl: cutout } : prev
            );
            return cutout;
          })
          .catch(() => instantPreview)
          .finally(() => setCuttingOut(false));
        cutoutPromiseRef.current = cutoutTask;

        // Give neural cutout up to 2.2s so reverse search receives the distraction-free tight pin close-up!
        const quickCutout = await Promise.race([
          cutoutTask,
          new Promise<string>((resolve) => window.setTimeout(() => resolve(instantPreview), 2200)),
        ]);
        void runReverseSearch(hiRes, quickCutout || instantPreview, backImage);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Could not read that photo file. Please try a JPG, PNG, or WebP image.'
        );
      }
    })();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    processFrontFile(file);
  };

  const handleBackFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void (async () => {
      try {
        const backHiRes = await loadExifSafePhoto(file, 1024, 0.82);
        setBackImage(backHiRes);
        if (hiResImage && image) {
          void runReverseSearch(hiResImage, cutoutRef.current || image, backHiRes);
        }
      } catch {
        setError('Could not read backstamp photo. Please use JPG, PNG, or WebP.');
      }
    })();
  };

  const isFlaggedFake = isSuspectedFakeVerdict(photoVerdict);

  const resolveFinalCutout = async (): Promise<string> => {
    if (cutoutRef.current) return cutoutRef.current;
    if (cutoutPromiseRef.current) {
      const finished = await cutoutPromiseRef.current;
      if (finished) return finished;
    }
    return image || '';
  };

  const handleAttachToMatch = async () => {
    if (!matchedPin || !image || isFlaggedFake) return;
    const cleanPhoto = await resolveFinalCutout();
    if (!cleanPhoto) return;
    onSetPinPhoto(matchedPin.id, cleanPhoto);
    onMarkOwned(matchedPin.id);
    setPhotoAttached(true);
  };

  const handleSaveNewCard = async () => {
    if (!identifiedPin || cardSaved) return;
    const cleanPhoto = isFlaggedFake ? undefined : await resolveFinalCutout();
    const finalPin = { ...identifiedPin, imageUrl: cleanPhoto || undefined };
    setIdentifiedPin(finalPin);
    onCreatePinCard(finalPin);
    setCardSaved(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#040917]/85 backdrop-blur-sm md:items-center md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reverse-search-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl border border-[#E6BC5C]/25 bg-[#0B1630] shadow-2xl md:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.1] px-5 py-4">
          <div>
            <h2 id="reverse-search-title" className="font-display text-lg font-bold text-[#FAF6EC]">
              Reverse Image Pin Search
            </h2>
            <p className="text-xs text-[#9EB2D8]">
              Upload or snap a pin photo to look up its name, set, release year, value, and fake-check info.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl text-[#B4C4E4] hover:bg-white/5 hover:text-white"
            aria-label="Close reverse image search"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-5 md:p-6">
          <input
            ref={uploadFileRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <input
            ref={cameraFileRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileChange}
            className="hidden"
          />
          <input
            ref={backUploadRef}
            type="file"
            accept="image/*"
            onChange={handleBackFileChange}
            className="hidden"
          />
          <input
            ref={backCameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleBackFileChange}
            className="hidden"
          />

          {!image ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file && file.type.startsWith('image/')) {
                  processFrontFile(file);
                }
              }}
              className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-12 text-center transition-colors ${
                isDragging ? 'border-[#E6BC5C] bg-[#E6BC5C]/10' : 'border-white/15 bg-[#0B1630]'
              }`}
            >
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E6BC5C]/35 bg-[#142449] text-[#E6BC5C]">
                <Camera size={26} />
              </div>
              <p className="mt-4 font-display text-base font-semibold text-white">Drop, upload, or snap a pin photo</p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-[#9EB2D8]">
                Searches PinVault’s 2,189-pin catalog plus PinPics, The Pin Pal, ParkBound, Pin &amp; Pop, Disney Pinventory, Disney Pins Blog, and English eBay listings.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => uploadFileRef.current?.click()}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]"
                >
                  <FolderOpen size={16} />
                  <span>Upload Photo</span>
                </button>
                <button
                  type="button"
                  onClick={() => cameraFileRef.current?.click()}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#E6BC5C]/45 bg-[#E6BC5C]/15 px-5 text-sm font-semibold text-[#F6DFA2] transition-colors hover:bg-[#E6BC5C]/25"
                >
                  <Camera size={16} />
                  <span>Take a Picture</span>
                </button>
              </div>
              <div className="mt-4 flex flex-wrap justify-center gap-2 text-[11px]">
                <a
                  href="https://lens.google.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0F1D3D] px-3 py-1.5 text-[#B4C4E4] hover:text-white"
                >
                  <span>Google Lens</span>
                  <ExternalLink size={11} />
                </a>
                <a
                  href="https://thepinpal.com/catalog/image-search"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0F1D3D] px-3 py-1.5 text-[#B4C4E4] hover:text-white"
                >
                  <span>The Pin Pal Visual Search</span>
                  <ExternalLink size={11} />
                </a>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
              {/* Left preview */}
              <div className="space-y-3 md:col-span-4">
                <div className="relative flex aspect-square items-center justify-center bg-transparent p-3">
                  <img
                    src={image}
                    alt="Cutout pin for reverse search"
                    className="h-full w-full object-contain drop-shadow-[0_12px_18px_rgba(2,7,18,0.72)]"
                  />
                  {cuttingOut && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl bg-[#040917]/60 backdrop-blur-[2px]">
                      <Loader2 size={22} className="animate-spin text-[#E6BC5C]" />
                      <span className="mt-1.5 text-[11px] font-semibold text-[#FAF6EC]">Cutting out pin…</span>
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => uploadFileRef.current?.click()}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#142449] px-2.5 text-xs font-medium text-white hover:border-white/25"
                  >
                    <FolderOpen size={13} />
                    <span>Upload</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => cameraFileRef.current?.click()}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E6BC5C]/35 bg-[#E6BC5C]/12 px-2.5 text-xs font-medium text-[#F6DFA2] hover:bg-[#E6BC5C]/22"
                  >
                    <Camera size={13} />
                    <span>Camera</span>
                  </button>
                  <button
                    type="button"
                    disabled={loading || !hiResImage}
                    onClick={() => hiResImage && image && void runReverseSearch(hiResImage, image, backImage)}
                    className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-white/12 bg-[#142449] px-3 text-[#E6BC5C] hover:border-[#E6BC5C]/50 disabled:opacity-50"
                    aria-label="Retry reverse search"
                  >
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0F1D3D] px-3 py-2 text-[11px]">
                  <span className="text-[#B4C4E4]">
                    {backImage ? 'Backstamp attached' : 'Add back photo for stronger match'}
                  </span>
                  {backImage ? (
                    <button
                      type="button"
                      onClick={() => setBackImage(null)}
                      className="shrink-0 font-semibold text-[#E6BC5C] hover:underline"
                    >
                      Remove
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => backUploadRef.current?.click()}
                        className="font-semibold text-[#E6BC5C] hover:underline"
                      >
                        Upload
                      </button>
                      <span className="text-[#6F84AE]">·</span>
                      <button
                        type="button"
                        onClick={() => backCameraRef.current?.click()}
                        className="font-semibold text-[#E6BC5C] hover:underline"
                      >
                        Snap
                      </button>
                    </div>
                  )}
                </div>

                {identifiedPin && (
                  <div className="grid grid-cols-2 gap-2">
                    <a
                      href={buildGoogleImagesUrl(identifiedPin)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-white/10 bg-[#0F1D3D] px-2 text-[11px] font-medium text-white hover:border-[#E6BC5C]/50"
                    >
                      <span>Google</span>
                      <ExternalLink size={10} />
                    </a>
                    <a
                      href={buildEbaySoldUrl(identifiedPin)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-white/10 bg-[#0F1D3D] px-2 text-[11px] font-medium text-white hover:border-[#E6BC5C]/50"
                    >
                      <span>eBay Sold</span>
                      <ExternalLink size={10} />
                    </a>
                  </div>
                )}
              </div>

              {/* Right result */}
              <div className="space-y-4 md:col-span-8">
                {qualityReport && !qualityReport.ok && (
                  <div className="flex flex-col gap-2.5 rounded-xl border border-[#E09F3E]/55 bg-[#E09F3E]/15 p-3.5 text-xs text-[#FCE2B4]">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[#F4B85B]" />
                      <div>
                        <p className="font-semibold text-[#FFF1D6]">{qualityReport.headline}</p>
                        <p className="mt-0.5 leading-relaxed text-[#F5D8A8]">{qualityReport.advice}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => cameraFileRef.current?.click()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#E6BC5C] px-3 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78]"
                      >
                        <Camera size={12} />
                        <span>Retake in a Well-Lit Area</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => uploadFileRef.current?.click()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 text-[11px] font-medium text-white hover:border-white/30"
                      >
                        <FolderOpen size={12} />
                        <span>Upload Better Photo</span>
                      </button>
                    </div>
                  </div>
                )}

                {loading && (
                  <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-6 text-center">
                    <Loader2 size={26} className="animate-spin text-[#E6BC5C]" />
                    <p className="mt-3 font-display text-sm font-semibold text-white">Reverse-searching this pin…</p>
                    <p className="mt-1 text-xs text-[#9EB2D8]">Matching visual artwork across Disney pin databases in English.</p>
                  </div>
                )}

                {error && !loading && (
                  <div className="flex flex-col gap-3 rounded-2xl border border-[#DC5353]/35 bg-[#DC5353]/10 p-4 text-xs text-[#F4B4B4]">
                    <div className="flex items-start gap-2">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                      <span>{error}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => hiResImage && image && void runReverseSearch(hiResImage, image, backImage)}
                      className="inline-flex min-h-[36px] w-fit items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B1630] px-3 text-xs font-semibold text-white"
                    >
                      <RefreshCw size={12} />
                      <span>Retry Search</span>
                    </button>
                  </div>
                )}

                {identifiedPin && !loading && (
                  <div className="space-y-4">
                    {isFlaggedFake && (
                      <div
                        className={`rounded-xl border p-3.5 text-xs ${
                          photoVerdict === 'likely_fake'
                            ? 'border-[#DC5353]/45 bg-[#DC5353]/12 text-[#F4B4B4]'
                            : 'border-[#E09F3E]/45 bg-[#E09F3E]/12 text-[#F5D096]'
                        }`}
                      >
                        <div className="flex items-start gap-2">
                          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
                          <div>
                            <p className="font-semibold">
                              {photoVerdict === 'likely_fake'
                                ? 'Likely Fake / Scrapper Detected — Photo Blocked from Catalog'
                                : 'Possible Fake / Scrapper — Photo Will Not Be Added to Catalog'}
                            </p>
                            {photoFakeReasons.length > 0 && (
                              <p className="mt-1 text-[11px] opacity-90">{photoFakeReasons.join(' · ')}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Catalog match status */}
                    <div className="rounded-xl border border-white/[0.08] bg-[#142449] p-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {cardSaved ? (
                          <span className="rounded border border-[#2EAD7A]/40 bg-[#2EAD7A]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#8BE2BC]">
                            {isFlaggedFake ? 'Saved to PinVault (No Fake Photo)' : 'Saved to PinVault'}
                          </span>
                        ) : matchedPin ? (
                          <span className="rounded border border-[#4E8FB8]/45 bg-[#4E8FB8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#9BD0F2]">
                            Found in PinVault · {Math.round(matchScore * 100)}%
                          </span>
                        ) : (
                          <span className="rounded border border-[#E6BC5C]/40 bg-[#E6BC5C]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F6DFA2]">
                            New Pin Identified
                          </span>
                        )}
                        <span className="font-mono-data text-[10px] text-[#9EB2D8]">
                          {identifiedPin.pinNumber} · {identifiedPin.category === 'official' ? 'Official Disney' : '3rd Party'}
                          {matchConfidence !== null ? ` · ${matchConfidence}% AI match` : ''}
                        </span>
                      </div>
                      <h3 className="mt-1.5 font-display text-lg font-bold leading-snug text-white">
                        {matchedPin ? matchedPin.title : identifiedPin.title}
                      </h3>

                      <div className="mt-3 flex flex-wrap gap-2">
                        {matchedPin && !cardSaved ? (
                          <>
                            {isFlaggedFake ? (
                              <span className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#DC5353]/40 bg-[#DC5353]/12 px-3.5 text-xs font-semibold text-[#F4B4B4]">
                                <ShieldAlert size={14} />
                                <span>Fake Photo Blocked</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleAttachToMatch()}
                                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold ${
                                  photoAttached
                                    ? 'border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 text-[#8BE2BC]'
                                    : 'bg-[#E6BC5C] text-[#081228] hover:bg-[#F2CE78]'
                                }`}
                              >
                                <CheckCircle2 size={14} />
                                <span>{photoAttached ? 'Photo Set on Card' : 'Set Photo on Catalog Card'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onSelectPin(matchedPin);
                              }}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B1630] px-3.5 text-xs font-medium text-white hover:border-[#E6BC5C]/50"
                            >
                              <span>Open Catalog Card</span>
                              <ExternalLink size={12} />
                            </button>
                            {!photoAttached && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMatchedPin(null);
                                  setMatchScore(0);
                                }}
                                className="inline-flex min-h-[38px] items-center rounded-xl border border-white/10 px-3 text-xs text-[#B4C4E4] hover:text-white"
                              >
                                Save as New Pin
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={cardSaved}
                              onClick={() => void handleSaveNewCard()}
                              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold ${
                                cardSaved
                                  ? 'border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 text-[#8BE2BC]'
                                  : 'bg-[#E6BC5C] text-[#081228] hover:bg-[#F2CE78]'
                              }`}
                            >
                              {cardSaved ? <CheckCircle2 size={14} /> : <Plus size={14} />}
                              <span>
                                {cardSaved
                                  ? 'Saved New Card'
                                  : isFlaggedFake
                                    ? 'Save Real Pin Info (No Fake Photo)'
                                    : 'Save New Pin Card with Photo'}
                              </span>
                            </button>
                            {cardSaved && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onSelectPin(identifiedPin);
                                }}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/15 bg-[#0B1630] px-3.5 text-xs font-medium text-white hover:border-[#E6BC5C]/50"
                              >
                                <span>Open New Card</span>
                                <ExternalLink size={12} />
                              </button>
                            )}
                          </>
                        )}
                        <PinboardPicker
                          pinboards={pinboards}
                          selectedPinId={matchedPin && !cardSaved ? matchedPin.id : cardSaved ? identifiedPin.id : null}
                          onToggleBoard={(boardId) => {
                            void (async () => {
                              const cleanPhoto = isFlaggedFake ? '' : await resolveFinalCutout();
                              if (matchedPin && !cardSaved) {
                                if (cleanPhoto && !photoAttached && !isFlaggedFake) {
                                  onSetPinPhoto(matchedPin.id, cleanPhoto);
                                  setPhotoAttached(true);
                                }
                                onTogglePinInBoard(boardId, matchedPin.id);
                              } else {
                                if (!cardSaved) {
                                  onCreatePinCard(
                                    isFlaggedFake
                                      ? { ...identifiedPin, imageUrl: undefined }
                                      : { ...identifiedPin, imageUrl: cleanPhoto || identifiedPin.imageUrl }
                                  );
                                  setCardSaved(true);
                                }
                                onTogglePinInBoard(boardId, identifiedPin.id);
                              }
                            })();
                          }}
                          onCreateBoard={onCreatePinboard}
                          label="Add to Pinboard"
                          compact
                        />
                      </div>

                      {/* Live Visual Reverse-Image Photo Candidates + Quick Name Refine */}
                      {candidateMatches.length > 0 && (
                        <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-3">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <p className="text-[11px] font-semibold text-white">
                              {visualMatchConfirmed
                                ? 'Visual Reverse-Image Match Confirmed'
                                : 'Live Visual Photo Matches'}
                            </p>
                            {visualMatchReason && (
                              <span className="text-[10px] text-[#9EB2D8]">{visualMatchReason}</span>
                            )}
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {candidateMatches.slice(0, 6).map((cand) => (
                              <div
                                key={cand.url}
                                className={`flex items-center gap-2 rounded-xl border p-2 ${
                                  cand.isVisualMatch
                                    ? 'border-[#2EAD7A]/55 bg-[#2EAD7A]/10'
                                    : 'border-white/[0.08] bg-[#0B1630]'
                                }`}
                              >
                                {cand.imageUrl && (
                                  <img
                                    src={cand.imageUrl}
                                    alt={cand.title}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="h-11 w-11 shrink-0 rounded-lg bg-[#071024] object-contain p-0.5"
                                  />
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-[10px] text-[#9EB2D8]">{cand.source}</p>
                                  <p className="truncate text-[11px] font-semibold text-white">{cand.title}</p>
                                  <div className="mt-1 flex items-center gap-2 text-[10px]">
                                    {cand.price && (
                                      <span className="font-mono-data font-semibold text-[#E6BC5C]">{cand.price}</span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const parsedPrice = cand.price ? parsePriceNumber(cand.price, 0) : 0;
                                        setMatchedPin(null);
                                        setMatchScore(0);
                                        setIdentifiedPin((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                title: cand.title,
                                                sourceUrl: cand.url,
                                                lastSoldPrice: parsedPrice > 0 ? parsedPrice : prev.lastSoldPrice,
                                              }
                                            : prev
                                        );
                                        setCandidateMatches((prev) =>
                                          prev.map((c) => ({ ...c, isVisualMatch: c.url === cand.url }))
                                        );
                                        setVisualMatchConfirmed(true);
                                      }}
                                      className="rounded border border-[#E6BC5C]/40 bg-[#E6BC5C]/12 px-1.5 py-0.5 font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/25"
                                    >
                                      Use Match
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

                      {hiResImage && image && !cardSaved && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!refineHint.trim()) return;
                            void runReverseSearch(hiResImage, image, backImage, refineHint.trim());
                          }}
                          className="mt-2.5 flex items-center gap-1.5 border-t border-white/[0.06] pt-2.5"
                        >
                          <input
                            type="text"
                            value={refineHint}
                            onChange={(e) => setRefineHint(e.target.value)}
                            placeholder="Wrong pin name? Type a 2-word hint & re-search…"
                            className="min-h-[34px] flex-1 rounded-lg border border-white/10 bg-[#071024] px-2.5 text-[11px] text-white placeholder-[#7A90B8] focus:border-[#E6BC5C]/60 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={!refineHint.trim()}
                            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-[#E6BC5C]/40 bg-[#E6BC5C]/15 px-2.5 text-[11px] font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/25 disabled:opacity-45"
                          >
                            <Search size={11} />
                            <span>Refine</span>
                          </button>
                        </form>
                      )}
                    </div>

                    {/* Key Specs */}
                    <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-3 text-center">
                      <div>
                        <p className="text-[10px] text-[#9EB2D8]">Est. Retail</p>
                        <p className="mt-0.5 font-mono-data text-sm font-semibold text-white">
                          ${identifiedPin.originalRetailPrice.toFixed(2)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#9EB2D8]">Resell Range</p>
                        <p className="mt-0.5 font-mono-data text-sm font-semibold text-white">
                          ${identifiedPin.currentResellLow}–${identifiedPin.currentResellHigh}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#9EB2D8]">Last Sold</p>
                        <p className="mt-0.5 font-mono-data text-sm font-semibold text-[#E6BC5C]">
                          ${identifiedPin.lastSoldPrice.toFixed(2)}
                        </p>
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                      {[
                        ['Set / Series', identifiedPin.setName],
                        ['Edition / Rarity', `${identifiedPin.editionType} · ${identifiedPin.rarity}`],
                        ['Release', identifiedPin.releaseDate],
                        ['Park / Origin', identifiedPin.park],
                        ['Movie / Show', identifiedPin.movieOrShow],
                        ['Characters', identifiedPin.characters.join(', ') || 'Unknown'],
                      ].map(([label, val]) => (
                        <div key={label} className="border-b border-white/[0.05] pb-1.5">
                          <dt className="text-[#839AC4]">{label}</dt>
                          <dd className="font-medium text-[#FAF6EC]">{val}</dd>
                        </div>
                      ))}
                    </dl>

                    <p className="text-xs leading-relaxed text-[#B4C4E4]">{identifiedPin.historySummary}</p>

                    {(detectedText || visualClues.length > 0) && (
                      <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-[#0B1630] p-3 text-[11px]">
                        {detectedText && (
                          <p className="text-[#DCE5F7]">
                            <span className="font-semibold text-[#9EB2D8]">Text / Stamp Read: </span>
                            <span className="font-mono-data">{detectedText}</span>
                          </p>
                        )}
                        {visualClues.length > 0 && (
                          <p className="text-[#B4C4E4]">
                            <span className="font-semibold text-[#9EB2D8]">Visual Clues: </span>
                            {visualClues.join(' · ')}
                          </p>
                        )}
                      </div>
                    )}

                    {(altCatalogMatches.length > 0 || altWebMatches.length > 0) && !cardSaved && (
                      <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-3">
                        <p className="text-[11px] font-semibold text-white">Other Possible Matches</p>
                        {altCatalogMatches.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {altCatalogMatches.map((alt) => (
                              <button
                                key={alt.pin.id}
                                type="button"
                                onClick={() => {
                                  setMatchedPin(alt.pin);
                                  setMatchScore(alt.score);
                                  setPhotoAttached(false);
                                }}
                                className="rounded-lg border border-white/10 bg-[#0B1630] px-2.5 py-1 text-[10px] text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                              >
                                Catalog: {alt.pin.title} ({Math.round(alt.score * 100)}%)
                              </button>
                            ))}
                          </div>
                        )}
                        {altWebMatches.length > 0 && (
                          <div className="space-y-1 text-[11px] text-[#B4C4E4]">
                            {altWebMatches.map((m, idx) => (
                              <p key={idx}>
                                • <span className="font-medium text-[#FAF6EC]">{m.title}</span>
                                {m.pinNumber && m.pinNumber !== 'Unknown' ? ` (${m.pinNumber})` : ''}
                                {m.setName ? ` · ${m.setName}` : ''}
                                {m.reason ? ` — ${m.reason}` : ''}
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {identifiedPin.fakeDetectionTips.length > 0 && (
                      <div className="space-y-1.5 rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-3">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
                          <ShieldCheck size={13} className="text-[#E6BC5C]" />
                          <span>Fake-Check Tips ({identifiedPin.scrapperRisk} Risk)</span>
                        </p>
                        {identifiedPin.fakeDetectionTips.slice(0, 3).map((tip, idx) => (
                          <p key={idx} className="text-[11px] text-[#DCE5F7]">
                            • {tip}
                          </p>
                        ))}
                      </div>
                    )}

                    {sources.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-[#B4C4E4]">
                          <Globe size={12} className="text-[#E6BC5C]" />
                          <span>Matched Web Sources</span>
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {sources.slice(0, 6).map((s) => (
                            <a
                              key={s.url}
                              href={s.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0F1D3D] px-2.5 py-1 text-[11px] text-[#E6BC5C] hover:border-[#E6BC5C]/50"
                            >
                              <Search size={10} />
                              <span className="max-w-[180px] truncate">
                                {(() => {
                                  try {
                                    return s.title || new URL(s.url).hostname.replace(/^www\./, '');
                                  } catch {
                                    return 'Source';
                                  }
                                })()}
                              </span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
