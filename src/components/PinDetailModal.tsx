import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  Camera,
  CheckCircle2,
  Edit3,
  ExternalLink,
  FolderOpen,
  Link as LinkIcon,
  Loader2,
  ScanLine,
  Scissors,
  Send,
  ShieldCheck,
  ShoppingBag,
  Star,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { CollectionStatus, DisneyPin, PinBoard, PinBoardTheme } from '../types/pin';
import type { SubmitPinEditRequestInput } from '../services/cloudSync';
import { cutoutPinBackground, requestAiPinCutout } from '../utils/pinCutout';
import { assessPhotoQuality, type PhotoQualityReport } from '../utils/photoQuality';
import { PinVisual } from './PinVisual';
import { PinboardPicker } from './PinboardPicker';
import { LiveListingsPanel } from './LiveListingsPanel';
import {
  buildEbayActiveUrl,
  buildEbaySoldUrl,
  buildGoogleImagesUrl,
  buildMercariUrl,
  buildPinSearchQuery,
} from '../utils/pinSearch';

interface PinDetailModalProps {
  pin: DisneyPin;
  isAdmin?: boolean;
  isSignedIn?: boolean;
  onRequestSignIn?: () => void;
  statuses: CollectionStatus[];
  pinboards: PinBoard[];
  onToggleStatus: (pinId: string, status: CollectionStatus) => void;
  onTogglePinInBoard: (boardId: string, pinId: string) => void;
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onSetPinPhoto: (pinId: string, photoUrl: string | null) => void;
  onSubmitInfoChange?: (input: Omit<SubmitPinEditRequestInput, 'requesterName'>) => Promise<void>;
  onAdminDeletePin?: (pinId: string) => Promise<void>;
  onClose: () => void;
  onSearchLive: (query: string) => void;
  onOpenScanner: () => void;
}

const PriceSparkline: React.FC<{ points: DisneyPin['priceHistory'] }> = ({ points }) => {
  if (!points || points.length < 2) return null;
  const width = 460;
  const height = 112;
  const padX = 12;
  const padY = 14;
  const values = points.map((p) => p.price);
  const min = Math.min(...values) * 0.9;
  const max = Math.max(...values) * 1.08 || 1;
  const range = Math.max(max - min, 1);

  const coords = points.map((p, idx) => {
    const x = padX + (idx / (points.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (p.price - min) / range) * (height - padY * 2 - 18);
    return { x, y, ...p };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${height - 20} L ${coords[0].x} ${height - 20} Z`;

  return (
    <div className="w-full overflow-hidden">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-28 w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id="pv-price-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#E6BC5C" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#E6BC5C" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#pv-price-grad)" />
        <path d={linePath} fill="none" stroke="#E6BC5C" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
        {coords.map((c) => (
          <circle key={c.date} cx={c.x} cy={c.y} r="3.2" fill="#071024" stroke="#E6BC5C" strokeWidth="2" />
        ))}
        {coords.map((c, i) =>
          i === 0 || i === coords.length - 1 || i === Math.floor(coords.length / 2) ? (
            <text
              key={`lbl-${c.date}`}
              x={c.x}
              y={height - 4}
              textAnchor={i === 0 ? 'start' : i === coords.length - 1 ? 'end' : 'middle'}
              fill="#839AC4"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              {c.date}
            </text>
          ) : null
        )}
      </svg>
    </div>
  );
};

function compressImageFile(dataUrl: string, maxDim = 800, quality = 0.78): Promise<string> {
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
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export const PinDetailModal: React.FC<PinDetailModalProps> = ({
  pin,
  isAdmin = false,
  isSignedIn = false,
  onRequestSignIn,
  statuses,
  pinboards,
  onToggleStatus,
  onTogglePinInBoard,
  onCreatePinboard,
  onSetPinPhoto,
  onSubmitInfoChange,
  onAdminDeletePin,
  onClose,
  onSearchLive,
  onOpenScanner,
}) => {
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [cuttingOut, setCuttingOut] = useState(false);
  const [rawUploadedPhoto, setRawUploadedPhoto] = useState<string | null>(null);
  const [photoQuality, setPhotoQuality] = useState<PhotoQualityReport | null>(null);

  // Request Info Change inline state
  const [showEditForm, setShowEditForm] = useState(false);
  const [editTitle, setEditTitle] = useState(pin.title);
  const [editPinNumber, setEditPinNumber] = useState(pin.pinNumber);
  const [editSetName, setEditSetName] = useState(pin.setName);
  const [editReleaseDate, setEditReleaseDate] = useState(pin.releaseDate);
  const [editEditionType, setEditEditionType] = useState(pin.editionType);
  const [editPark, setEditPark] = useState(pin.park);
  const [editCharacters, setEditCharacters] = useState(pin.characters.join(', '));
  const [editSummary, setEditSummary] = useState(pin.historySummary);
  const [editProofUrl, setEditProofUrl] = useState('');
  const [editReason, setEditReason] = useState('');
  const [submittingEdit, setSubmittingEdit] = useState(false);
  const [editSubmittedOk, setEditSubmittedOk] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deletingPin, setDeletingPin] = useState(false);

  const uploadPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const delta = pin.lastSoldPrice - pin.originalRetailPrice;
  const pct = pin.originalRetailPrice > 0 ? Math.round((delta / pin.originalRetailPrice) * 100) : 0;

  const handleSubmitEditRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSubmitInfoChange || submittingEdit) return;
    if (!isSignedIn) {
      onRequestSignIn?.();
      return;
    }
    if (!editReason.trim()) {
      setEditError('Please briefly explain what should be corrected.');
      return;
    }
    setSubmittingEdit(true);
    setEditError(null);
    try {
      const yearMatch = editReleaseDate.match(/\b(19[89]\d|20[0-2]\d)\b/);
      const parsedYear = yearMatch ? Number(yearMatch[1]) : 0;
      await onSubmitInfoChange({
        pinId: pin.id,
        pinTitle: pin.title,
        proposedTitle: editTitle.trim(),
        proposedPinNumber: editPinNumber.trim(),
        proposedReleaseDate: editReleaseDate.trim(),
        proposedReleaseYear: parsedYear,
        proposedSetName: editSetName.trim(),
        proposedEditionType: editEditionType.trim(),
        proposedPark: editPark.trim(),
        proposedCharacters: editCharacters
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 12),
        proposedHistorySummary: editSummary.trim(),
        sourceProofUrl: editProofUrl.trim(),
        reason: editReason.trim(),
      });
      setEditSubmittedOk(true);
      setShowEditForm(false);
      setEditReason('');
      setEditProofUrl('');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not submit request right now.');
    } finally {
      setSubmittingEdit(false);
    }
  };

  const handlePhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const raw = await compressImageFile(reader.result, 960, 0.88);
        setRawUploadedPhoto(raw);
        setCuttingOut(true);
        try {
          const [report, cutout] = await Promise.all([
            assessPhotoQuality(raw),
            cutoutPinBackground(raw, { maxDim: 680, force: true }),
          ]);
          setPhotoQuality(report);
          onSetPinPhoto(pin.id, cutout);
        } catch {
          onSetPinPhoto(pin.id, raw);
        } finally {
          setCuttingOut(false);
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAiCutout = async () => {
    const source = rawUploadedPhoto || pin.imageUrl;
    if (!source || cuttingOut) return;
    setCuttingOut(true);
    try {
      const refined = await requestAiPinCutout(source, { maxDim: 680 });
      onSetPinPhoto(pin.id, refined);
    } finally {
      setCuttingOut(false);
    }
  };

  const handleSaveUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (/^https?:\/\//i.test(trimmed)) {
      setRawUploadedPhoto(trimmed);
      setUrlDraft('');
      setShowUrlInput(false);
      setPhotoQuality(null);
      setCuttingOut(true);
      try {
        const cutout = await cutoutPinBackground(trimmed, { maxDim: 680, force: true });
        onSetPinPhoto(pin.id, cutout);
      } catch {
        onSetPinPhoto(pin.id, trimmed);
      } finally {
        setCuttingOut(false);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#040917]/85 backdrop-blur-sm md:items-center md:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-detail-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-[#E6BC5C]/25 bg-[#0B1630] shadow-2xl md:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.1] px-5 py-4 md:px-6">
          <div className="min-w-0">
            <p className="truncate font-mono-data text-xs text-[#E6BC5C]">
              {pin.pinNumber} · {pin.category === 'official' ? 'Official Disney Approved' : '3rd Party Licensed'}
            </p>
            <h2 id="pin-detail-title" className="truncate font-display text-lg font-bold text-[#FAF6EC] md:text-xl">
              {pin.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#B4C4E4] transition-colors hover:bg-white/5 hover:text-white"
            aria-label="Close pin details"
          >
            <X size={20} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="overflow-y-auto px-5 py-5 md:px-6 md:py-6">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
            {/* Left media + quick actions */}
            <div className="md:col-span-5">
              <div className="relative flex aspect-square w-full items-center justify-center">
                <PinVisual pin={pin} size="lg" className="h-full w-full" />
                {cuttingOut && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl bg-[#040917]/65 backdrop-blur-[2px]">
                    <Loader2 size={26} className="animate-spin text-[#E6BC5C]" />
                    <span className="mt-2 text-xs font-semibold text-[#FAF6EC]">Cutting out pin…</span>
                  </div>
                )}
              </div>

              {/* Shop listings & reference searches */}
              <div className="mt-3 space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={buildEbayActiveUrl(pin)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#2EAD7A]/45 bg-[#2EAD7A]/12 px-2.5 text-xs font-semibold text-[#8BE2BC] transition-colors hover:bg-[#2EAD7A]/22"
                  >
                    <ShoppingBag size={12} />
                    <span>Buy on eBay</span>
                  </a>
                  <a
                    href={buildMercariUrl(pin)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#2EAD7A]/35 bg-[#142449] px-2.5 text-xs font-semibold text-[#C5E9D9] transition-colors hover:border-[#2EAD7A]/60"
                  >
                    <ShoppingBag size={12} />
                    <span>Buy on Mercari</span>
                  </a>
                  <a
                    href={buildGoogleImagesUrl(pin)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#142449] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#E6BC5C]/50 hover:text-[#F6DFA2]"
                  >
                    <ExternalLink size={12} />
                    <span>Google Photos</span>
                  </a>
                  <a
                    href={buildEbaySoldUrl(pin)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#142449] px-2.5 text-xs font-semibold text-white transition-colors hover:border-[#E6BC5C]/50 hover:text-[#F6DFA2]"
                  >
                    <ExternalLink size={12} />
                    <span>eBay Sold</span>
                  </a>
                </div>
              </div>

              {/* Admin-only photo upload / cutout controls */}
              {isAdmin && (
                <>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                    <button
                      type="button"
                      onClick={() => uploadPhotoInputRef.current?.click()}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#142449] px-3 text-xs font-medium text-white transition-colors hover:border-[#E6BC5C]/50 hover:text-[#F6DFA2]"
                    >
                      <FolderOpen size={13} className="text-[#E6BC5C]" />
                      <span>{pin.imageUrl ? 'Open File' : 'Upload File'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraPhotoInputRef.current?.click()}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#E6BC5C]/40 bg-[#E6BC5C]/15 px-3 text-xs font-semibold text-[#F6DFA2] transition-colors hover:bg-[#E6BC5C]/25"
                    >
                      <Camera size={13} />
                      <span>Take Picture</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowUrlInput((v) => !v)}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-white/10 bg-[#0F1D3D] px-2.5 text-xs font-medium text-[#B4C4E4] hover:border-white/25 hover:text-white"
                    >
                      <LinkIcon size={12} />
                      <span>URL</span>
                    </button>
                    {pin.imageUrl && (
                      <button
                        type="button"
                        onClick={handleAiCutout}
                        disabled={cuttingOut}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-[#E6BC5C]/45 bg-[#E6BC5C]/12 px-2.5 text-xs font-semibold text-[#F6DFA2] transition-colors hover:bg-[#E6BC5C]/22 disabled:opacity-50"
                        title="Trace & remove background around this pin with AI"
                      >
                        {cuttingOut ? <Loader2 size={12} className="animate-spin" /> : <Scissors size={12} />}
                        <span>AI Cutout</span>
                      </button>
                    )}
                    {pin.imageUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setRawUploadedPhoto(null);
                          onSetPinPhoto(pin.id, null);
                        }}
                        className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-white/10 bg-[#0F1D3D] px-2.5 text-[#B4C4E4] hover:text-[#DC5353]"
                        aria-label="Remove attached photo"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                    <input
                      ref={uploadPhotoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoFile}
                      className="hidden"
                    />
                    <input
                      ref={cameraPhotoInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handlePhotoFile}
                      className="hidden"
                    />
                  </div>

                  {photoQuality && !photoQuality.ok && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-[#E09F3E]/45 bg-[#E09F3E]/12 p-2.5 text-[11px] text-[#F7DDA8]">
                      <Sun size={14} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
                      <div className="flex-1">
                        <p className="font-semibold text-[#FDE8BD]">{photoQuality.headline}</p>
                        <p className="mt-0.5 text-[#EED39C]">{photoQuality.advice}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => cameraPhotoInputRef.current?.click()}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-[#E6BC5C] px-2.5 text-[10px] font-semibold text-[#081228] hover:bg-[#F2CE78]"
                          >
                            <Camera size={11} />
                            <span>Retake in a Well-Lit Area</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => uploadPhotoInputRef.current?.click()}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-white/15 bg-white/[0.06] px-2.5 text-[10px] font-medium text-white hover:border-white/30"
                          >
                            <FolderOpen size={11} />
                            <span>Open File</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {showUrlInput && (
                    <form onSubmit={handleSaveUrl} className="mt-2 flex gap-1.5">
                      <input
                        type="url"
                        required
                        value={urlDraft}
                        onChange={(e) => setUrlDraft(e.target.value)}
                        placeholder="Paste direct https:// image URL"
                        className="min-h-[36px] flex-1 rounded-lg border border-white/15 bg-[#0B1630] px-2.5 text-xs text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="min-h-[36px] rounded-lg bg-[#E6BC5C] px-3 text-xs font-semibold text-[#081228]"
                      >
                        Save
                      </button>
                    </form>
                  )}
                </>
              )}

              <div className="mt-4 grid grid-cols-3 gap-2">
                {(
                  [
                    { key: 'owned', label: 'Own It', Icon: Bookmark },
                    { key: 'trader', label: 'Trader', Icon: ArrowLeftRight },
                    { key: 'iso', label: 'ISO Want', Icon: Star },
                  ] as const
                ).map(({ key, label, Icon }) => {
                  const active = statuses.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onToggleStatus(pin.id, key)}
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#E6BC5C] bg-[#E6BC5C]/15 text-[#F6DFA2]'
                          : 'border-white/10 bg-[#142449] text-[#DCE5F7] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <Icon size={14} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#142449] px-3 py-2">
                <span className="truncate text-[11px] text-[#B4C4E4]">
                  {(() => {
                    const member = pinboards.filter((b) => b.pinIds.includes(pin.id));
                    return member.length > 0
                      ? `On: ${member.map((b) => b.name).join(', ')}`
                      : 'Mount on a custom pinboard';
                  })()}
                </span>
                <PinboardPicker
                  pinboards={pinboards}
                  selectedPinId={pin.id}
                  onToggleBoard={(boardId) => onTogglePinInBoard(boardId, pin.id)}
                  onCreateBoard={onCreatePinboard}
                  label="Pinboards"
                  compact
                  align="right"
                />
              </div>

              <div className="mt-3 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenScanner();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#E6BC5C] text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]"
                >
                  <ScanLine size={16} />
                  <span>Scan This Pin for Fakes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSearchLive(buildPinSearchQuery(pin, { includeYear: true }));
                  }}
                  className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#142449] text-xs font-medium text-[#DCE5F7] transition-colors hover:border-white/25 hover:text-white"
                >
                  <ExternalLink size={14} />
                  <span>Check Live Web Prices &amp; Sources</span>
                </button>
                {onSubmitInfoChange && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!isSignedIn) {
                        onRequestSignIn?.();
                        return;
                      }
                      setEditSubmittedOk(false);
                      setShowEditForm((v) => !v);
                    }}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[#E6BC5C]/35 bg-[#E6BC5C]/10 text-xs font-semibold text-[#F6DFA2] transition-colors hover:bg-[#E6BC5C]/18"
                  >
                    <Edit3 size={14} />
                    <span>{showEditForm ? 'Hide Info Change Form' : 'Request Info Change'}</span>
                  </button>
                )}
                {isAdmin && onAdminDeletePin && pin.isUserSubmitted && (
                  <button
                    type="button"
                    disabled={deletingPin}
                    onClick={async () => {
                      setDeletingPin(true);
                      try {
                        await onAdminDeletePin(pin.id);
                        onClose();
                      } finally {
                        setDeletingPin(false);
                      }
                    }}
                    className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[#DC5353]/40 bg-[#DC5353]/12 text-xs font-semibold text-[#F4B4B4] transition-colors hover:bg-[#DC5353]/22 disabled:opacity-50"
                  >
                    {deletingPin ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                    <span>Admin: Delete Pin from Database</span>
                  </button>
                )}
              </div>

              {editSubmittedOk && (
                <div className="mt-3 rounded-xl border border-[#2EAD7A]/40 bg-[#2EAD7A]/12 p-3 text-xs text-[#8BE2BC]">
                  <p className="font-semibold">Info change request sent for admin approval!</p>
                  <p className="mt-0.5 text-[#C5E9D9]">
                    Once approved, this pin will update automatically for everyone in the database.
                  </p>
                </div>
              )}

              {showEditForm && (
                <form
                  onSubmit={handleSubmitEditRequest}
                  className="mt-3 space-y-2.5 rounded-2xl border border-[#E6BC5C]/30 bg-[#081228] p-3.5 text-xs"
                >
                  <p className="font-display text-sm font-semibold text-[#FAF6EC]">
                    Submit Accurate Pin Info
                  </p>
                  <p className="text-[11px] text-[#9EB2D8]">
                    Update any incorrect fields below. The database admin will review and approve your update for everyone.
                  </p>
                  <div className="space-y-2">
                    <label className="block">
                      <span className="text-[11px] text-[#9EB2D8]">Pin Title</span>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[11px] text-[#9EB2D8]">Pin # (PinPics / PTDB / SKU)</span>
                        <input
                          type="text"
                          value={editPinNumber}
                          onChange={(e) => setEditPinNumber(e.target.value)}
                          className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#9EB2D8]">Release Date</span>
                        <input
                          type="text"
                          value={editReleaseDate}
                          onChange={(e) => setEditReleaseDate(e.target.value)}
                          placeholder="YYYY-MM-DD or YYYY"
                          className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-[11px] text-[#9EB2D8]">Set / Series</span>
                        <input
                          type="text"
                          value={editSetName}
                          onChange={(e) => setEditSetName(e.target.value)}
                          className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="text-[11px] text-[#9EB2D8]">Edition</span>
                        <input
                          type="text"
                          value={editEditionType}
                          onChange={(e) => setEditEditionType(e.target.value)}
                          className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                        />
                      </label>
                    </div>
                    <label className="block">
                      <span className="text-[11px] text-[#9EB2D8]">Park / Origin</span>
                      <input
                        type="text"
                        value={editPark}
                        onChange={(e) => setEditPark(e.target.value)}
                        className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-[#9EB2D8]">Characters (comma separated)</span>
                      <input
                        type="text"
                        value={editCharacters}
                        onChange={(e) => setEditCharacters(e.target.value)}
                        className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-[#9EB2D8]">Database Proof Link (optional https://)</span>
                      <input
                        type="url"
                        value={editProofUrl}
                        onChange={(e) => setEditProofUrl(e.target.value)}
                        placeholder="https://www.pintradingdb.com/pin/..."
                        className="mt-1 min-h-[36px] w-full rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs text-white placeholder-[#6D84B0] focus:border-[#E6BC5C] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-[#9EB2D8]">Summary / Notes</span>
                      <textarea
                        rows={2}
                        value={editSummary}
                        onChange={(e) => setEditSummary(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-white/12 bg-[#142449] p-2 text-xs text-white focus:border-[#E6BC5C] focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-[#9EB2D8]">What is wrong / reason for change *</span>
                      <textarea
                        required
                        rows={2}
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        placeholder="e.g. Correct release date is 2019 per PinTradingDB #27810 and PinPics"
                        className="mt-1 w-full rounded-lg border border-white/12 bg-[#142449] p-2 text-xs text-white placeholder-[#6D84B0] focus:border-[#E6BC5C] focus:outline-none"
                      />
                    </label>
                  </div>
                  {editError && <p className="text-[11px] text-[#F4B4B4]">{editError}</p>}
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowEditForm(false)}
                      className="min-h-[34px] rounded-lg border border-white/12 px-3 text-xs text-[#B4C4E4] hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submittingEdit}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-50"
                    >
                      {submittingEdit ? <Loader2 size={13} className="animate-spin" /> : <Send size={12} />}
                      <span>Send Request</span>
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Right data */}
            <div className="space-y-6 md:col-span-7">
              {/* Auto-loaded real marketplace listings & release pages */}
              <LiveListingsPanel pin={pin} />

              {/* Price metrics */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#142449] p-4">
                <div className="grid grid-cols-3 gap-4 border-b border-white/[0.06] pb-4">
                  <div>
                    <p className="text-xs text-[#9EB2D8]">Original Retail</p>
                    <p className="mt-1 font-mono-data text-lg font-semibold text-white">
                      ${pin.originalRetailPrice.toFixed(2)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#9EB2D8]">Resell Range</p>
                    <p className="mt-1 font-mono-data text-lg font-semibold text-white">
                      ${pin.currentResellLow}–${pin.currentResellHigh}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#9EB2D8]">Last Sold</p>
                    <p className="mt-1 font-mono-data text-lg font-semibold text-[#E6BC5C]">
                      ${pin.lastSoldPrice.toFixed(2)}
                    </p>
                    <p className={`font-mono-data text-[11px] ${delta >= 0 ? 'text-[#2EAD7A]' : 'text-[#DC5353]'}`}>
                      {delta >= 0 ? '+' : ''}
                      {pct}% vs retail
                    </p>
                  </div>
                </div>
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-xs text-[#9EB2D8]">
                    <span>Sold price history</span>
                    <span className="font-mono-data">Updated {pin.lastSoldDate}</span>
                  </div>
                  <PriceSparkline points={pin.priceHistory} />
                </div>
                {pin.recentSales.length > 0 && (
                  <div className="mt-3 border-t border-white/[0.06] pt-3">
                    <p className="mb-2 text-xs font-medium text-[#B4C4E4]">Recent completed sales</p>
                    <div className="space-y-1.5">
                      {pin.recentSales.map((sale, idx) => (
                        <div key={idx} className="flex items-center justify-between text-xs">
                          <span className="text-[#B4C4E4]">
                            {sale.date} · {sale.marketplace} · {sale.condition}
                          </span>
                          <span className="font-mono-data font-medium text-white">${sale.price.toFixed(2)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Release & catalog specs */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white">Pin Specifications</h3>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
                  {[
                    ['Set / Series', pin.setName],
                    ['Wave / Edition', `${pin.seriesWave} · ${pin.editionType}`],
                    ['Release Date', pin.releaseDate],
                    ['Rarity', pin.rarity],
                    ['Manufacturer', pin.manufacturer],
                    ['Park / Origin', pin.park],
                    ['Resort', pin.resort],
                    ['Cruise Line', pin.cruiseLine],
                    ['Attraction', pin.attraction],
                    ['Movie / Show', pin.movieOrShow],
                    ...(pin.ownedEntity ? [['Studio / Entity', pin.ownedEntity]] : []),
                    ['Characters', pin.characters.length > 0 ? pin.characters.join(', ') : 'Ensemble / None listed'],
                    ['Metal & Size', `${pin.metalFinish} · ${pin.dimensions}`],
                    ['Park Trading', pin.approvedForParkTrading ? 'Approved for Cast Boards' : 'Peer-to-Peer Only (3rd Party)'],
                    ['Pinventory Ref', pin.pinventoryCode],
                  ].map(([label, val]) => (
                    <div key={label} className="border-b border-white/[0.05] pb-2">
                      <dt className="text-xs text-[#839AC4]">{label}</dt>
                      <dd className="mt-0.5 font-medium text-[#FAF6EC]">{val}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-3 text-xs text-[#B4C4E4]">
                  <span className="text-[#839AC4]">Backstamp: </span>
                  <span className="font-mono-data text-[#DCE5F7]">{pin.backstamp}</span>
                </div>
              </div>

              {/* Fake detection & authenticity */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#142449] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-white">Authenticity &amp; Fake Detection</h3>
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono-data text-xs font-medium ${
                      pin.scrapperRisk === 'Low'
                        ? 'text-[#2EAD7A]'
                        : pin.scrapperRisk === 'Moderate'
                          ? 'text-[#E09F3E]'
                          : 'text-[#DC5353]'
                    }`}
                  >
                    <AlertTriangle size={13} />
                    {pin.scrapperRisk} scrapper risk
                  </span>
                </div>

                <div className="mt-3 space-y-2">
                  {pin.authenticChecklist.map((item, i) => (
                    <div key={`a-${i}`} className="flex items-start gap-2 text-xs text-[#DCE5F7]">
                      <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-[#2EAD7A]" />
                      <span>{item}</span>
                    </div>
                  ))}
                  {pin.fakeDetectionTips.map((item, i) => (
                    <div key={`f-${i}`} className="flex items-start gap-2 text-xs text-[#DCE5F7]">
                      <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* History */}
              <div>
                <h3 className="font-display text-sm font-semibold text-white">Release History</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#B4C4E4]">{pin.historySummary}</p>
                <p className="mt-2 text-xs text-[#839AC4]">
                  Catalog references: {pin.sourceCatalogs.join(' · ')}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
