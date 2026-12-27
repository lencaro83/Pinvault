import React, { useRef, useState } from 'react';
import { Camera, CheckCircle2, FolderOpen, Loader2, Plus, Scissors } from 'lucide-react';
import { cutoutPinBackground, requestAiPinCutout } from '../utils/pinCutout';
import {
  ATTRACTIONS_LIST,
  CRUISE_LINE_LIST,
  DISNEY_MOVIES_AND_SHOWS,
  DISNEY_OWNED_ENTITIES,
  PARKS_LIST,
  RESORTS_LIST,
} from '../data/taxonomy';
import type { DisneyPin, PinCategory, RarityTier } from '../types/pin';

interface SubmitPinViewProps {
  onSubmitPin: (pin: DisneyPin) => void;
}

export const SubmitPinView: React.FC<SubmitPinViewProps> = ({ onSubmitPin }) => {
  const [started, setStarted] = useState(false);
  const [submittedTitle, setSubmittedTitle] = useState<string | null>(null);

  const [rawPhoto, setRawPhoto] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [cuttingOut, setCuttingOut] = useState(false);
  const [title, setTitle] = useState('');
  const [pinNumber, setPinNumber] = useState('');
  const [category, setCategory] = useState<PinCategory>('official');
  const [manufacturer, setManufacturer] = useState('Disney Parks Official');
  const [ownedEntity, setOwnedEntity] = useState<string>('Disney Parks Official');
  const [setName, setSetName] = useState('');
  const [releaseDate, setReleaseDate] = useState('2026-12-26');
  const [editionType, setEditionType] = useState('Open Edition');
  const [rarity, setRarity] = useState<RarityTier>('Common');
  const [park, setPark] = useState<string>('Walt Disney World');
  const [resort, setResort] = useState<string>('None / Park-Wide');
  const [cruiseLine, setCruiseLine] = useState<string>('None');
  const [attraction, setAttraction] = useState<string>('None');
  const [movieOrShow, setMovieOrShow] = useState<string>('Disney Parks Icons');
  const [characters, setCharacters] = useState('');
  const [retailPrice, setRetailPrice] = useState('14.99');
  const [lastSoldPrice, setLastSoldPrice] = useState('18.00');
  const [backstamp, setBackstamp] = useState('');
  const [historySummary, setHistorySummary] = useState('');

  const uploadFileRef = useRef<HTMLInputElement | null>(null);
  const cameraFileRef = useRef<HTMLInputElement | null>(null);

  const loadPhotoFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== 'string') return;
      const rawUrl = reader.result;
      setRawPhoto(rawUrl);
      setCuttingOut(true);
      try {
        const cutout = await cutoutPinBackground(rawUrl, { maxDim: 680, force: true });
        setPhoto(cutout);
      } catch {
        setPhoto(rawUrl);
      } finally {
        setCuttingOut(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    loadPhotoFile(file);
  };

  const handleAiCutout = async () => {
    const source = rawPhoto || photo;
    if (!source || cuttingOut) return;
    setCuttingOut(true);
    try {
      const refined = await requestAiPinCutout(source, { maxDim: 680 });
      setPhoto(refined);
    } finally {
      setCuttingOut(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const retail = Math.max(0, Number(retailPrice) || 14.99);
    const sold = Math.max(0, Number(lastSoldPrice) || retail);
    const newPin: DisneyPin = {
      id: `user-pin-${Date.now()}`,
      pinNumber: pinNumber.trim() || `USR-${String(Date.now()).slice(-5)}`,
      pinventoryCode: `PV-${String(Date.now()).slice(-6)}`,
      title: title.trim(),
      category,
      manufacturer: manufacturer.trim() || (category === 'official' ? 'Disney Parks Official' : 'Licensed 3rd Party'),
      approvedForParkTrading: category === 'official',
      setName: setName.trim() || 'Community Submitted Set',
      seriesWave: 'Community Entry',
      releaseDate,
      releaseYear: Number(releaseDate.slice(0, 4)) || 2026,
      editionType: editionType.trim() || 'Open Edition',
      editionSize: null,
      rarity,
      park,
      resort,
      cruiseLine,
      attraction,
      characters: characters
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      movieOrShow,
      ownedEntity,
      mediaType: 'Movie',
      era: '2020s',
      dimensions: 'Standard Pin',
      metalFinish: 'Enamel Finish',
      backstamp: backstamp.trim() || 'Verify backstamp in person',
      postStyle: 'Standard clutch post',
      originalRetailPrice: retail,
      currentResellLow: Math.max(1, Math.round(sold * 0.85)),
      currentResellHigh: Math.round(sold * 1.2),
      lastSoldPrice: sold,
      lastSoldDate: releaseDate,
      priceHistory: [
        { date: 'Retail', price: retail },
        { date: 'Latest', price: sold },
      ],
      recentSales: [
        { date: 'Latest entry', price: sold, marketplace: 'Pin Trade Market', condition: 'New on Card' },
      ],
      scrapperRisk: 'Low',
      fakeDetectionTips: ['Compare enamel smoothness and backstamp alignment directly against your saved photo.'],
      authenticChecklist: ['Community submitted record — add clear backstamp photos for verification.'],
      historySummary: historySummary.trim() || 'Submitted directly to your PinVault database.',
      sourceCatalogs: ['Pin & Pop'],
      imageUrl: photo || undefined,
      isUserSubmitted: true,
    };

    onSubmitPin(newPin);
    setSubmittedTitle(newPin.title);
    setTitle('');
    setPinNumber('');
    setSetName('');
    setCharacters('');
    setBackstamp('');
    setHistorySummary('');
    setRawPhoto(null);
    setPhoto(null);
  };

  if (!started) {
    return (
      <div className="mx-auto max-w-xl py-8 text-center">
        <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-3xl border border-[#E6BC5C]/35 bg-[#0F1D3D] text-[#E6BC5C]">
          <Camera size={38} />
        </div>
        <h1 className="mt-6 font-display text-3xl font-bold text-white">Submit New Pin</h1>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#B4C4E4]">
          Found a missing pin or brand-new release? Snap a photo inside the app, enter its park, movie, edition, and price history, and add it directly to the searchable PinVault catalog.
        </p>
        <button
          type="button"
          onClick={() => setStarted(true)}
          className="mt-7 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white px-8 text-sm font-semibold text-[#081228] transition-colors hover:bg-[#FAF6EC]"
        >
          <Plus size={16} />
          <span>Get Started</span>
        </button>
      </div>
    );
  }

  const inputClass =
    'min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] px-3 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-white md:text-3xl">Submit New Pin</h1>
        <p className="mt-1 text-sm text-[#B4C4E4]">
          Take a picture or upload one from your phone. Saved pins immediately appear in Explore search &amp; filters.
        </p>
      </div>

      {submittedTitle && (
        <div className="flex items-center gap-3 rounded-xl border border-[#2EAD7A]/35 bg-[#2EAD7A]/10 p-4 text-sm text-[#9FE7C9]">
          <CheckCircle2 size={18} />
          <span>“{submittedTitle}” was added to your PinVault catalog and is now searchable.</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-5 md:p-6">
        {/* Photo picker */}
        <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
          <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-2xl border border-dashed border-[#E6BC5C]/30 bg-transparent p-2">
            {cuttingOut ? (
              <Loader2 size={24} className="animate-spin text-[#E6BC5C]" />
            ) : photo ? (
              <img
                src={photo}
                alt="Cutout pin preview"
                className="h-full w-full object-contain drop-shadow-[0_10px_14px_rgba(2,7,18,0.7)]"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[#839AC4]">
                <Camera size={26} />
              </div>
            )}
          </div>
          <div>
            <p className="text-sm font-semibold text-white">Pin Photo (Auto Background Cutout)</p>
            <p className="mt-0.5 text-xs text-[#9EB2D8]">
              Take a live photo or choose from your gallery—we automatically cut out the background so your pin floats cleanly.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => uploadFileRef.current?.click()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/15 bg-[#192B54] px-4 text-xs font-semibold text-white hover:border-[#E6BC5C]/60"
              >
                <FolderOpen size={14} className="text-[#E6BC5C]" />
                <span>{photo ? 'Open File' : 'Upload File'}</span>
              </button>
              <button
                type="button"
                onClick={() => cameraFileRef.current?.click()}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E6BC5C]/45 bg-[#E6BC5C]/15 px-4 text-xs font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/25"
              >
                <Camera size={14} />
                <span>Take Picture</span>
              </button>
              {photo && (
                <button
                  type="button"
                  onClick={handleAiCutout}
                  disabled={cuttingOut}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E6BC5C]/45 bg-[#E6BC5C]/12 px-3.5 text-xs font-semibold text-[#F6DFA2] hover:bg-[#E6BC5C]/22 disabled:opacity-50"
                >
                  {cuttingOut ? <Loader2 size={13} className="animate-spin" /> : <Scissors size={13} />}
                  <span>AI Precision Cutout</span>
                </button>
              )}
            </div>
            <input
              ref={uploadFileRef}
              type="file"
              accept="image/*"
              onChange={handlePhoto}
              className="hidden"
            />
            <input
              ref={cameraFileRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhoto}
              className="hidden"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-[#B4C4E4]">Pin Title *</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} placeholder="e.g. Figment EPCOT 2026 Flower & Garden Crest" />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Trading Category</label>
            <select value={category} onChange={(e) => setCategory(e.target.value as PinCategory)} className={inputClass}>
              <option value="official">Official Disney Approved Trading Pin</option>
              <option value="third_party">3rd Party Licensed / Fantasy Pin</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Pin # / SKU (PinPics / Pin &amp; Pop)</label>
            <input value={pinNumber} onChange={(e) => setPinNumber(e.target.value)} className={inputClass} placeholder="PP-161234" />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Disney-Owned Entity / Studio</label>
            <select value={ownedEntity} onChange={(e) => setOwnedEntity(e.target.value)} className={inputClass}>
              {DISNEY_OWNED_ENTITIES.map((ent) => (
                <option key={ent} value={ent}>{ent}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Movie / TV Show / Franchise</label>
            <select value={movieOrShow} onChange={(e) => setMovieOrShow(e.target.value)} className={inputClass}>
              {DISNEY_MOVIES_AND_SHOWS.map((m) => (
                <option key={m.title} value={m.title}>{m.title}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Manufacturer</label>
            <input value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} className={inputClass} />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Set / Series Name</label>
            <input value={setName} onChange={(e) => setSetName(e.target.value)} className={inputClass} placeholder="e.g. Hidden Disney 2026 Wave A" />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Park / Origin</label>
            <select value={park} onChange={(e) => setPark(e.target.value)} className={inputClass}>
              {PARKS_LIST.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Resort</label>
            <select value={resort} onChange={(e) => setResort(e.target.value)} className={inputClass}>
              <option value="None / Park-Wide">None / Park-Wide</option>
              {RESORTS_LIST.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Cruise Line / Island</label>
            <select value={cruiseLine} onChange={(e) => setCruiseLine(e.target.value)} className={inputClass}>
              <option value="None">None</option>
              {CRUISE_LINE_LIST.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Attraction</label>
            <select value={attraction} onChange={(e) => setAttraction(e.target.value)} className={inputClass}>
              <option value="None">None</option>
              {ATTRACTIONS_LIST.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Characters (comma separated)</label>
            <input value={characters} onChange={(e) => setCharacters(e.target.value)} className={inputClass} placeholder="Figment, Mickey Mouse" />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Edition Size / Type</label>
            <input value={editionType} onChange={(e) => setEditionType(e.target.value)} className={inputClass} placeholder="LE 2000, Open Edition, Chaser" />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Rarity</label>
            <select value={rarity} onChange={(e) => setRarity(e.target.value as RarityTier)} className={inputClass}>
              {['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'].map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Release Date</label>
            <input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} className={inputClass} />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Original Retail ($)</label>
            <input type="number" step="0.01" value={retailPrice} onChange={(e) => setRetailPrice(e.target.value)} className={inputClass} />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#B4C4E4]">Last Sold / Market ($)</label>
            <input type="number" step="0.01" value={lastSoldPrice} onChange={(e) => setLastSoldPrice(e.target.value)} className={inputClass} />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-[#B4C4E4]">Backstamp / FAC Notes</label>
            <input value={backstamp} onChange={(e) => setBackstamp(e.target.value)} className={inputClass} placeholder="e.g. Official Pin Trading 2026 · FAC-000122-26011" />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-[#B4C4E4]">History / Notes</label>
            <textarea rows={3} value={historySummary} onChange={(e) => setHistorySummary(e.target.value)} className="w-full rounded-xl border border-white/10 bg-[#0B1630] p-3 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none" placeholder="Release location, backstory, or counterfeit tells…" />
          </div>
        </div>

        <button
          type="submit"
          className="min-h-[48px] w-full rounded-xl bg-[#E6BC5C] text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]"
        >
          Add Pin to Database
        </button>
      </form>
    </div>
  );
};
