import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { DisneyPin, ScanResult } from '../types/pin';
import { isSuspectedFakeVerdict, parsePriceNumber } from '../utils/pinMatch';

export interface TradePinItem {
  id: string;
  side: 'yours' | 'theirs';
  imageUrl?: string;
  title: string;
  pinNumber: string;
  setName: string;
  franchise: string;
  park: string;
  releaseDate: string;
  releaseYear: number | null;
  editionType: string;
  rarity: string;
  category: 'official' | 'third_party' | 'unknown';
  retailPrice: number;
  resellLow: number;
  resellHigh: number;
  marketWorth: number;
  verdict: ScanResult['verdict'];
  confidence: number;
  redFlags: string[];
  summary: string;
  matchedPin: DisneyPin | null;
  matchScore: number;
  lookupBusy?: boolean;
  isFromCatalog?: boolean;
}

export function getPinAgeInfo(releaseDate?: string, releaseYear?: number | null): {
  year: number | null;
  ageYears: number | null;
  tierLabel: string;
  tierTone: 'vintage' | 'retired' | 'recent' | 'unknown';
} {
  const currentYear = new Date().getFullYear();
  if (releaseDate && releaseDate.trim().toLowerCase() === 'unknown') {
    return { year: null, ageYears: null, tierLabel: 'Age Unknown', tierTone: 'unknown' };
  }
  let year =
    typeof releaseYear === 'number' && releaseYear >= 1980 && releaseYear <= currentYear + 1
      ? Math.round(releaseYear)
      : null;

  if (!year && releaseDate) {
    const match = releaseDate.match(/(19[89]\d|20[0-3]\d)/);
    if (match) year = Number(match[1]);
  }

  if (!year) {
    return { year: null, ageYears: null, tierLabel: 'Age Unknown', tierTone: 'unknown' };
  }

  const age = Math.max(0, currentYear - year);
  if (age >= 15) {
    return {
      year,
      ageYears: age,
      tierLabel: `Classic Vintage · ${age} yrs old (${year})`,
      tierTone: 'vintage',
    };
  }
  if (age >= 7) {
    return {
      year,
      ageYears: age,
      tierLabel: `Older / Retired · ${age} yrs old (${year})`,
      tierTone: 'vintage',
    };
  }
  if (age >= 3) {
    return {
      year,
      ageYears: age,
      tierLabel: `Retired · ${age} yrs old (${year})`,
      tierTone: 'retired',
    };
  }
  return {
    year,
    ageYears: age,
    tierLabel: age === 0 ? `New Release (${year})` : `Recent · ${age} yr${age === 1 ? '' : 's'} old (${year})`,
    tierTone: 'recent',
  };
}

export function buildTradeItemFromScan(params: {
  side: 'yours' | 'theirs';
  result: ScanResult;
  imageUrl?: string;
  matchedPin: DisneyPin | null;
  matchScore: number;
}): TradePinItem {
  const { side, result, imageUrl, matchedPin, matchScore } = params;
  const retail = matchedPin
    ? matchedPin.originalRetailPrice
    : parsePriceNumber(result.estimatedRetailPrice, 16.99);
  const worth = matchedPin
    ? matchedPin.lastSoldPrice
    : parsePriceNumber(result.estimatedLastSold, retail);
  const resellLow = matchedPin
    ? matchedPin.currentResellLow
    : Math.max(1, Math.round(worth * 0.82));
  const resellHigh = matchedPin
    ? matchedPin.currentResellHigh
    : Math.max(2, Math.round(worth * 1.18));
  const releaseDate = matchedPin?.releaseDate || result.releaseDate || 'Unknown';
  const yearMatch = releaseDate.match(/(19[89]\d|20[0-3]\d)/);
  const releaseYear = matchedPin?.releaseYear || (yearMatch ? Number(yearMatch[1]) : null);

  return {
    id: `trade-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    side,
    imageUrl: imageUrl || matchedPin?.imageUrl,
    title: matchedPin ? matchedPin.title : result.pinName,
    pinNumber: matchedPin ? matchedPin.pinNumber : result.pinNumber || 'Unknown',
    setName: matchedPin ? matchedPin.setName : result.setName || 'Unknown Set',
    franchise: matchedPin ? matchedPin.movieOrShow : result.franchise || 'Disney Parks',
    park: matchedPin ? matchedPin.park : result.parkOrOrigin || 'Disney Parks',
    releaseDate,
    releaseYear,
    editionType: matchedPin
      ? matchedPin.editionSize && matchedPin.editionSize > 0
        ? `${matchedPin.editionType} (${matchedPin.editionSize.toLocaleString()})`
        : matchedPin.editionType
      : result.editionSize || 'Unknown Edition',
    rarity: matchedPin ? matchedPin.rarity : result.rarity || 'Uncommon',
    category: matchedPin ? matchedPin.category : result.pinCategory,
    retailPrice: retail,
    resellLow,
    resellHigh,
    marketWorth: worth,
    verdict: result.verdict,
    confidence: Math.round(result.confidence || 0),
    redFlags: result.redFlags || [],
    summary: result.summary || '',
    matchedPin,
    matchScore,
  };
}

export function buildTradeItemFromCatalogPin(side: 'yours' | 'theirs', pin: DisneyPin): TradePinItem {
  return {
    id: `trade-cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    side,
    imageUrl: pin.imageUrl,
    title: pin.title,
    pinNumber: pin.pinNumber,
    setName: pin.setName,
    franchise: pin.movieOrShow,
    park: pin.park,
    releaseDate: pin.releaseDate,
    releaseYear: pin.releaseYear,
    editionType:
      pin.editionSize && pin.editionSize > 0
        ? `${pin.editionType} (${pin.editionSize.toLocaleString()})`
        : pin.editionType,
    rarity: pin.rarity,
    category: pin.category,
    retailPrice: pin.originalRetailPrice,
    resellLow: pin.currentResellLow,
    resellHigh: pin.currentResellHigh,
    marketWorth: pin.lastSoldPrice,
    verdict: 'authentic',
    confidence: 95,
    redFlags:
      pin.scrapperRisk === 'High' || pin.scrapperRisk === 'Extreme'
        ? [`Catalog note: ${pin.scrapperRisk} scrapper risk — inspect physical backstamp carefully.`]
        : [],
    summary: 'Loaded directly from PinVault catalog.',
    matchedPin: pin,
    matchScore: 1,
    isFromCatalog: true,
  };
}

interface TradeScannerPanelProps {
  pins: DisneyPin[];
  activeSide: 'yours' | 'theirs';
  onChangeActiveSide: (side: 'yours' | 'theirs') => void;
  items: TradePinItem[];
  onRemoveItem: (id: string) => void;
  onSwapSide: (id: string) => void;
  onAddCatalogPin: (side: 'yours' | 'theirs', pin: DisneyPin) => void;
  onClearAll: () => void;
  onCompleteTrade: () => void;
  onSelectPin: (pin: DisneyPin) => void;
}

export const TradeScannerPanel: React.FC<TradeScannerPanelProps> = ({
  pins,
  activeSide,
  onChangeActiveSide,
  items,
  onRemoveItem,
  onSwapSide,
  onAddCatalogPin,
  onClearAll,
  onCompleteTrade,
  onSelectPin,
}) => {
  const [catalogSearch, setCatalogSearch] = useState('');
  const [showPicker, setShowPicker] = useState(false);
  const [completedNotice, setCompletedNotice] = useState(false);

  const yourPins = useMemo(() => items.filter((i) => i.side === 'yours'), [items]);
  const theirPins = useMemo(() => items.filter((i) => i.side === 'theirs'), [items]);

  const yourWorth = useMemo(
    () => yourPins.reduce((sum, p) => sum + (isSuspectedFakeVerdict(p.verdict) ? 0 : p.marketWorth), 0),
    [yourPins]
  );
  const theirWorth = useMemo(
    () => theirPins.reduce((sum, p) => sum + (isSuspectedFakeVerdict(p.verdict) ? 0 : p.marketWorth), 0),
    [theirPins]
  );

  const theirFakePins = theirPins.filter((p) => isSuspectedFakeVerdict(p.verdict));
  const yourFakePins = yourPins.filter((p) => isSuspectedFakeVerdict(p.verdict));
  const theirThirdParty = theirPins.filter((p) => p.category === 'third_party');
  const yourOfficial = yourPins.filter((p) => p.category === 'official');

  const yourOldestYear = useMemo(() => {
    const yrs = yourPins.map((p) => getPinAgeInfo(p.releaseDate, p.releaseYear).year).filter((y): y is number => y !== null);
    return yrs.length ? Math.min(...yrs) : null;
  }, [yourPins]);
  const theirOldestYear = useMemo(() => {
    const yrs = theirPins.map((p) => getPinAgeInfo(p.releaseDate, p.releaseYear).year).filter((y): y is number => y !== null);
    return yrs.length ? Math.min(...yrs) : null;
  }, [theirPins]);

  const diff = theirWorth - yourWorth;
  const maxSide = Math.max(yourWorth, theirWorth, 1);
  const pctDiff = Math.abs(diff) / maxSide;

  const verdict = useMemo(() => {
    if (theirPins.length === 0 && yourPins.length === 0) {
      return null;
    }
    if (theirFakePins.length > 0) {
      return {
        tone: 'danger' as const,
        headline: 'Do Not Trade — Possible Fake / Scrapper Detected',
        detail: `${theirFakePins.length} pin${theirFakePins.length === 1 ? '' : 's'} on their side triggered fake or scrapper flags. Inspect the backstamp, waffle edge, and weight closely before trading.`,
      };
    }
    if (theirPins.length === 0) {
      return {
        tone: 'neutral' as const,
        headline: 'Now scan or add their pin to compare',
        detail: `Your side is valued at $${yourWorth.toFixed(2)}. Switch target to "Their Pin (Receiving)" and scan or upload a photo to check fairness and fakes.`,
      };
    }
    if (yourPins.length === 0) {
      return {
        tone: 'neutral' as const,
        headline: `Their pin${theirPins.length === 1 ? '' : 's'} look${theirPins.length === 1 ? 's' : ''} authentic — valued at $${theirWorth.toFixed(2)}`,
        detail: 'Add your pin on "Your Pin (Giving)" to compare trade value, age, and rarity side-by-side.',
      };
    }
    if (pctDiff <= 0.15 || Math.abs(diff) <= 3) {
      return {
        tone: 'good' as const,
        headline: 'Fair & Balanced Trade',
        detail: `Both sides are within $${Math.abs(diff).toFixed(2)} of each other ($${yourWorth.toFixed(2)} vs. $${theirWorth.toFixed(2)}) with no counterfeit flags.`,
      };
    }
    if (diff > 0) {
      return {
        tone: 'good' as const,
        headline: `Great Trade in Your Favor (+$${diff.toFixed(2)})`,
        detail: `You are receiving roughly $${diff.toFixed(2)} more estimated market value ($${theirWorth.toFixed(2)} vs. $${yourWorth.toFixed(2)}).`,
      };
    }
    return {
      tone: 'warn' as const,
      headline: `Uneven Trade — You're Giving $${Math.abs(diff).toFixed(2)} More`,
      detail: `Your side ($${yourWorth.toFixed(2)}) is worth noticeably more than theirs ($${theirWorth.toFixed(2)}). Consider asking for an additional pin or checking edition rarity.`,
    };
  }, [diff, pctDiff, theirFakePins.length, theirPins.length, theirWorth, yourPins.length, yourWorth]);

  const catalogSuggestions = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return pins.slice(0, 6);
    return pins
      .filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.pinNumber.toLowerCase().includes(q) ||
          p.setName.toLowerCase().includes(q) ||
          p.characters.some((c) => c.toLowerCase().includes(q))
      )
      .slice(0, 8);
  }, [catalogSearch, pins]);

  const renderSideList = (side: 'yours' | 'theirs', list: TradePinItem[], total: number) => {
    const isTarget = activeSide === side;
    return (
      <div
        className={`rounded-2xl border p-3.5 transition-colors ${
          isTarget
            ? 'border-[#E6BC5C]/55 bg-[#122248]'
            : 'border-white/[0.08] bg-[#0B1630]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onChangeActiveSide(side)}
            className="text-left"
          >
            <p className="text-xs font-semibold text-white">
              {side === 'theirs' ? 'Their Pins (Receiving)' : 'Your Pins (Giving)'}
            </p>
            <p className="text-[11px] text-[#9EB2D8]">
              {isTarget ? 'Active scan target' : 'Tap to scan into this side'}
            </p>
          </button>
          <div className="text-right">
            <p className="font-mono-data text-base font-bold text-[#E6BC5C]">${total.toFixed(2)}</p>
            <p className="text-[10px] text-[#9EB2D8]">
              {list.length} pin{list.length === 1 ? '' : 's'}
            </p>
          </div>
        </div>

        {list.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed border-white/10 bg-[#081126] px-3 py-4 text-center text-xs text-[#839AC4]">
            {side === 'theirs'
              ? 'Scan or upload the pin being offered to check if it is old, fake, and what it is worth.'
              : 'Scan your pin or add it from the catalog below.'}
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            {list.map((item) => {
              const age = getPinAgeInfo(item.releaseDate, item.releaseYear);
              const isFake = item.verdict === 'likely_fake';
              const isSuspicious = item.verdict === 'suspicious';
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-2.5 ${
                    isFake
                      ? 'border-[#DC5353]/55 bg-[#261124]'
                      : isSuspicious
                        ? 'border-[#E09F3E]/50 bg-[#231B0E]'
                        : 'border-white/[0.07] bg-[#0F1D3D]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        className="h-14 w-14 shrink-0 bg-transparent object-contain drop-shadow-[0_6px_10px_rgba(2,7,18,0.7)]"
                      />
                    ) : (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-[#081126] text-[10px] text-[#839AC4]">
                        No Photo
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-1 text-xs font-semibold text-white">{item.title}</p>
                        <span className="shrink-0 font-mono-data text-xs font-bold text-[#E6BC5C]">
                          {isFake ? '$0 (Fake)' : `$${item.marketWorth.toFixed(2)}`}
                        </span>
                      </div>

                      {/* Unboxed clean metadata line: authenticity · age · pin # */}
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            isFake
                              ? 'text-[#F48A8A]'
                              : isSuspicious
                                ? 'text-[#F2C36B]'
                                : 'text-[#6FE2B3]'
                          }`}
                        >
                          {isFake ? (
                            <ShieldAlert size={11} />
                          ) : isSuspicious ? (
                            <AlertTriangle size={11} />
                          ) : (
                            <ShieldCheck size={11} />
                          )}
                          <span>
                            {isFake
                              ? 'Likely Fake'
                              : isSuspicious
                                ? 'Suspicious'
                                : 'Likely Real'}
                          </span>
                        </span>
                        <span className="text-[#566C96]" aria-hidden="true">·</span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            age.tierTone === 'vintage'
                              ? 'text-[#F6DFA2]'
                              : age.tierTone === 'retired'
                                ? 'text-[#9BD0F2]'
                                : 'text-[#B4C4E4]'
                          }`}
                        >
                          <Calendar size={10} />
                          <span>{age.tierLabel}</span>
                        </span>
                      </div>

                      {/* Worth, Set, Edition, Park details */}
                      <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#B4C4E4]">
                        <p className="truncate">
                          <span className="text-[#839AC4]">Set: </span>
                          <span className="text-[#FAF6EC]">{item.setName}</span>
                        </p>
                        <p className="truncate">
                          <span className="text-[#839AC4]">Edition: </span>
                          <span className="text-[#FAF6EC]">{item.editionType}</span>
                        </p>
                        <p className="truncate font-mono-data">
                          <span className="font-sans text-[#839AC4]">Range: </span>
                          <span className="text-[#FAF6EC]">
                            ${item.resellLow.toFixed(0)}–${item.resellHigh.toFixed(0)} (Ret. ${item.retailPrice.toFixed(2)})
                          </span>
                        </p>
                        <p className="truncate">
                          <span className="text-[#839AC4]">Origin: </span>
                          <span className="text-[#FAF6EC]">
                            {item.park} · {item.rarity}
                          </span>
                        </p>
                      </div>

                      {item.category === 'third_party' && (
                        <p className="mt-1 text-[10px] font-medium text-[#F5D096]">
                          3rd-Party Licensed / Fantasy pin — not official Disney Parks tradable.
                        </p>
                      )}

                      {item.redFlags.length > 0 && (
                        <p className="mt-1 text-[10px] text-[#F4B4B4]">
                          Warning: {item.redFlags[0]}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {item.matchedPin && (
                          <button
                            type="button"
                            onClick={() => onSelectPin(item.matchedPin!)}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-white/12 px-2 text-[10px] font-medium text-white hover:border-[#E6BC5C]/50"
                          >
                            <span>Full Pin Info</span>
                            <ExternalLink size={10} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSwapSide(item.id)}
                          className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-white/10 px-2 text-[10px] text-[#B4C4E4] hover:text-white"
                        >
                          <ArrowLeftRight size={10} />
                          <span>Move to {side === 'theirs' ? 'Yours' : 'Theirs'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveItem(item.id)}
                          className="inline-flex min-h-[28px] items-center gap-1 rounded-lg px-1.5 text-[10px] text-[#839AC4] hover:text-[#DC5353]"
                          aria-label={`Remove ${item.title}`}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4 sm:p-5">
      {/* Header + active scan side switch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-white">Live Trade Check</h2>
          <p className="text-xs text-[#9EB2D8]">
            Scan or upload both sides to check fakes, vintage age, set details, and fair market value.
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-white/10 bg-[#081126] p-1 text-xs">
          <button
            type="button"
            onClick={() => onChangeActiveSide('theirs')}
            className={`min-h-[34px] whitespace-nowrap rounded-lg px-3 font-semibold transition-colors ${
              activeSide === 'theirs'
                ? 'bg-[#E6BC5C] text-[#081228]'
                : 'text-[#B4C4E4] hover:text-white'
            }`}
          >
            Scan Their Pin
          </button>
          <button
            type="button"
            onClick={() => onChangeActiveSide('yours')}
            className={`min-h-[34px] whitespace-nowrap rounded-lg px-3 font-semibold transition-colors ${
              activeSide === 'yours'
                ? 'bg-[#E6BC5C] text-[#081228]'
                : 'text-[#B4C4E4] hover:text-white'
            }`}
          >
            Scan Your Pin
          </button>
        </div>
      </div>

      {/* Live Fairness & Safety Verdict */}
      {verdict && (
        <div
          className={`rounded-xl border p-3.5 ${
            verdict.tone === 'danger'
              ? 'border-[#DC5353]/55 bg-[#DC5353]/15 text-[#FAD0D0]'
              : verdict.tone === 'warn'
                ? 'border-[#E09F3E]/50 bg-[#E09F3E]/12 text-[#F7DDA8]'
                : verdict.tone === 'good'
                  ? 'border-[#2EAD7A]/45 bg-[#2EAD7A]/12 text-[#B8F2D8]'
                  : 'border-white/10 bg-[#0B1630] text-[#DCE5F7]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {verdict.tone === 'danger' ? (
              <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[#F48A8A]" />
            ) : verdict.tone === 'warn' ? (
              <AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
            ) : verdict.tone === 'good' ? (
              <Scale size={18} className="mt-0.5 shrink-0 text-[#2EAD7A]" />
            ) : (
              <Sparkles size={18} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-bold text-white">{verdict.headline}</p>
              <p className="mt-0.5 text-xs leading-relaxed opacity-95">{verdict.detail}</p>
              {/* Extra age & eligibility trade insights */}
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] opacity-90">
                {yourOldestYear && theirOldestYear && Math.abs(yourOldestYear - theirOldestYear) >= 3 && (
                  <span>
                    Age note:{' '}
                    {theirOldestYear < yourOldestYear
                      ? `Their pin is ${yourOldestYear - theirOldestYear} yrs older (${theirOldestYear} vs ${yourOldestYear}).`
                      : `Your pin is ${theirOldestYear - yourOldestYear} yrs older (${yourOldestYear} vs ${theirOldestYear}).`}
                  </span>
                )}
                {theirThirdParty.length > 0 && yourOfficial.length > 0 && (
                  <span className="font-semibold text-[#F7DDA8]">
                    Note: Their side includes a 3rd-party pin not eligible for Disney Parks board trading.
                  </span>
                )}
                {yourFakePins.length > 0 && (
                  <span className="font-semibold text-[#F4B4B4]">
                    Heads up: {yourFakePins.length} pin on your side also shows scrapper warning signs.
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Two-sided comparison */}
      <div className="grid grid-cols-1 gap-3">
        {renderSideList('theirs', theirPins, theirWorth)}
        {renderSideList('yours', yourPins, yourWorth)}
      </div>

      {/* Add from PinVault Catalog shortcut */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0B1630] p-3">
        <button
          type="button"
          onClick={() => setShowPicker((v) => !v)}
          className="flex w-full items-center justify-between text-xs font-semibold text-[#DCE5F7] hover:text-white"
        >
          <span className="inline-flex items-center gap-1.5">
            <Search size={13} className="text-[#E6BC5C]" />
            <span>
              Add a pin from PinVault database to {activeSide === 'theirs' ? 'Their Side' : 'Your Side'}
            </span>
          </span>
          <span className="text-[#E6BC5C]">{showPicker ? 'Hide' : 'Search 2,189 Pins'}</span>
        </button>

        {showPicker && (
          <div className="mt-2.5 space-y-2">
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Search pin name, set, character, or PinPics #…"
              className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#081126] px-3 text-xs text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
            />
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {catalogSuggestions.map((pin) => (
                <div
                  key={pin.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0F1D3D] px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-white">{pin.title}</p>
                    <p className="truncate text-[10px] text-[#9EB2D8]">
                      {pin.pinNumber} · {pin.releaseDate === 'Unknown' ? 'Date Unknown' : pin.releaseYear} · {pin.setName} · ${pin.lastSoldPrice.toFixed(2)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddCatalogPin(activeSide, pin)}
                    className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg bg-[#E6BC5C] px-2.5 text-[11px] font-semibold text-[#081228] hover:bg-[#F2CE78]"
                  >
                    <Plus size={11} />
                    <span>Add</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Footer actions */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              setCompletedNotice(false);
              onClearAll();
            }}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 px-3 text-xs font-medium text-[#B4C4E4] hover:text-white"
          >
            <RefreshCw size={13} />
            <span>Reset Trade</span>
          </button>

          {theirPins.some((p) => !isSuspectedFakeVerdict(p.verdict)) && (
            <button
              type="button"
              onClick={() => {
                onCompleteTrade();
                setCompletedNotice(true);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#2EAD7A] px-4 text-xs font-semibold text-[#071024] hover:bg-[#38C48B]"
            >
              <CheckCircle2 size={14} />
              <span>
                {completedNotice ? 'Received Pins Saved to Collection' : 'Complete Trade & Save Received Pins'}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
