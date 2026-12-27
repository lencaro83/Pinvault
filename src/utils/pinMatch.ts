import type { DisneyPin, PinCategory, RarityTier, ScrapperRisk } from '../types/pin';

const STOP_WORDS = new Set([
  'disney',
  'pin',
  'pins',
  'the',
  'and',
  'of',
  'for',
  'with',
  'in',
  'on',
  'at',
  'to',
  'a',
  'an',
  'enamel',
  'parks',
  'park',
  'limited',
  'edition',
  'open',
  'release',
  'series',
  'official',
  'walt',
  'trading',
]);

function stemToken(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('es') && token.length > 4 && /(ch|sh|x|s|z)es$/.test(token)) {
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

export function normalizeMatchTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
      .map(stemToken)
  );
}

function normalizeCode(raw?: string): string {
  if (!raw) return '';
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export interface CatalogMatchCandidate {
  pinName: string;
  pinNumber?: string;
  setName?: string;
  franchise?: string;
  characters?: string[];
  detectedText?: string;
}

export interface ScoredCatalogMatch {
  pin: DisneyPin;
  score: number;
}

export function findTopCatalogMatches(
  candidate: CatalogMatchCandidate,
  catalog: DisneyPin[],
  limit = 3
): ScoredCatalogMatch[] {
  const detTitleNorm = (candidate.pinName || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const detCode = normalizeCode(candidate.pinNumber);
  const validCode =
    detCode.length >= 4 && detCode !== 'unknown' && detCode !== 'none' && /\d/.test(detCode);

  // Extract any numeric pin/SKU/FAC codes printed on the pin or backstamp (4-7 digits)
  const detectedCodes = new Set<string>();
  if (validCode) detectedCodes.add(detCode);
  const textCodeMatches = `${candidate.pinNumber || ''} ${candidate.detectedText || ''}`.match(
    /(?:pp|pinpics|sku|fac|dp)?[-#\s]*\d{4,7}/gi
  );
  if (textCodeMatches) {
    for (const m of textCodeMatches) {
      const cleaned = normalizeCode(m);
      if (cleaned.length >= 4 && !/^(19|20)\d{2}$/.test(cleaned)) {
        detectedCodes.add(cleaned);
        const digitsOnly = cleaned.replace(/\D+/g, '');
        if (digitsOnly.length >= 4) detectedCodes.add(digitsOnly);
      }
    }
  }

  const detNameTokens = normalizeMatchTokens(candidate.pinName || '');
  const detCharTokens = normalizeMatchTokens((candidate.characters || []).join(' '));
  const detSetTokens = normalizeMatchTokens(candidate.setName || '');
  const detTextTokens = normalizeMatchTokens(candidate.detectedText || '');
  const detTokens = normalizeMatchTokens(
    [
      candidate.pinName,
      candidate.setName || '',
      candidate.franchise || '',
      candidate.detectedText || '',
      ...(candidate.characters || []),
    ].join(' ')
  );

  if (detectedCodes.size === 0 && detNameTokens.size === 0 && detCharTokens.size === 0) return [];

  const scored: ScoredCatalogMatch[] = [];

  for (const pin of catalog) {
    // Instant strong match on exact pin number / SKU / Pinventory code (including codes read from detectedText)
    if (detectedCodes.size > 0) {
      const pCode = normalizeCode(pin.pinNumber);
      const pDigits = pCode.replace(/\D+/g, '');
      const pvCode = normalizeCode(pin.pinventoryCode);
      const pvDigits = pvCode.replace(/\D+/g, '');
      const matchedByCode =
        (pCode && detectedCodes.has(pCode)) ||
        (pvCode && detectedCodes.has(pvCode)) ||
        (pDigits.length >= 4 && detectedCodes.has(pDigits)) ||
        (pvDigits.length >= 4 && detectedCodes.has(pvDigits));
      if (matchedByCode) {
        scored.push({ pin, score: 0.99 });
        continue;
      }
    }

    const pinTitleNorm = pin.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (detTitleNorm && pinTitleNorm === detTitleNorm) {
      scored.push({ pin, score: 1 });
      continue;
    }

    const pinNameTokens = normalizeMatchTokens(pin.title);
    const pinCharTokens = normalizeMatchTokens(pin.characters.join(' '));
    const pinSetTokens = normalizeMatchTokens(pin.setName);
    const pinTokens = normalizeMatchTokens(
      [pin.title, pin.setName, pin.movieOrShow, pin.attraction, pin.backstamp, ...pin.characters].join(' ')
    );

    let nameOverlap = 0;
    for (const t of detNameTokens) {
      if (pinNameTokens.has(t) || pinTokens.has(t)) nameOverlap += 1;
    }

    let charOverlap = 0;
    for (const t of detCharTokens) {
      if (pinCharTokens.has(t) || pinNameTokens.has(t)) charOverlap += 1;
    }

    let setOverlap = 0;
    for (const t of detSetTokens) {
      if (pinSetTokens.has(t) || pinNameTokens.has(t)) setOverlap += 1;
    }

    let textOverlap = 0;
    for (const t of detTextTokens) {
      if (pinTokens.has(t)) textOverlap += 1;
    }

    const isSubstringTitle =
      detTitleNorm.length >= 6 &&
      pinTitleNorm.length >= 6 &&
      (pinTitleNorm.includes(detTitleNorm) || detTitleNorm.includes(pinTitleNorm));

    const hasEnoughOverlap =
      isSubstringTitle ||
      nameOverlap >= 2 ||
      (charOverlap >= 1 && setOverlap >= 1) ||
      (charOverlap >= 1 && textOverlap >= 1) ||
      (detNameTokens.size === 1 && nameOverlap === 1 && pinNameTokens.has([...detNameTokens][0]));

    if (!hasEnoughOverlap) continue;

    // Count non-character distinctive words (outfit/prop/theme/series/year) that match vs conflict
    const detDistinctive = [...detNameTokens].filter((t) => !detCharTokens.has(t));
    const pinDistinctive = [...pinNameTokens].filter((t) => !pinCharTokens.has(t));
    let distinctiveOverlap = 0;
    for (const t of detDistinctive) {
      if (pinTokens.has(t)) distinctiveOverlap += 1;
    }

    // If both scanned pin and catalog pin have distinctive non-character words (e.g. "surfing" vs "pineapple")
    // and ZERO of those distinctive words overlap, cap score low so it never auto-overwrites!
    const hasDistinctiveConflict =
      detDistinctive.length >= 1 && pinDistinctive.length >= 1 && distinctiveOverlap === 0 && !isSubstringTitle;

    let fullOverlap = 0;
    for (const t of detTokens) {
      if (pinTokens.has(t)) fullOverlap += 1;
    }

    const nameRatio = detNameTokens.size > 0 ? nameOverlap / detNameTokens.size : 0;
    const pinNameCoverage = pinNameTokens.size > 0 ? Math.min(1, nameOverlap / pinNameTokens.size) : 0;
    const fullRatio = detTokens.size > 0 ? fullOverlap / detTokens.size : 0;
    const charBonus = detCharTokens.size > 0 ? (charOverlap / detCharTokens.size) * 0.08 : 0;
    const setBonus = detSetTokens.size > 0 ? (setOverlap / detSetTokens.size) * 0.1 : 0;
    const textBonus = detTextTokens.size > 0 ? (textOverlap / detTextTokens.size) * 0.08 : 0;
    const substringBonus = isSubstringTitle ? 0.14 : 0;

    // Require BOTH scanned title and catalog title to cover each other symmetrically
    const symmetricTitleScore =
      nameRatio > 0 && pinNameCoverage > 0
        ? (2 * nameRatio * pinNameCoverage) / (nameRatio + pinNameCoverage)
        : 0;

    let score = Math.min(
      0.98,
      symmetricTitleScore * 0.56 +
        fullRatio * 0.2 +
        charBonus +
        setBonus +
        textBonus +
        substringBonus
    );

    if (hasDistinctiveConflict) {
      score = Math.min(score, 0.52);
    }

    if (score >= 0.45) {
      scored.push({ pin, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export const AUTO_CATALOG_MATCH_THRESHOLD = 0.72;

export function findBestCatalogMatch(
  candidate: CatalogMatchCandidate,
  catalog: DisneyPin[]
): { pin: DisneyPin | null; score: number } {
  const top = findTopCatalogMatches(candidate, catalog, 1);
  if (top.length > 0 && top[0].score >= AUTO_CATALOG_MATCH_THRESHOLD) {
    return top[0];
  }
  return { pin: null, score: 0 };
}

export function parsePriceNumber(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
  if (typeof val === 'string') {
    const m = val.match(/\d+(\.\d+)?/);
    if (m) return Number(m[0]);
  }
  return fallback;
}

export function mapCatalogNames(raw: unknown): DisneyPin['sourceCatalogs'] {
  const allowed: DisneyPin['sourceCatalogs'] = [
    'Pin & Pop',
    'Disney Pinventory',
    'PinPics',
    'PinTradingDB',
    'Disney Pins Blog',
    'Disney Store Official',
    'PinVault Community',
    'Retail Archive',
  ];
  if (!Array.isArray(raw)) return ['PinPics', 'Pin & Pop', 'PinTradingDB'];
  const matched = raw
    .map((s) => (typeof s === 'string' ? s.toLowerCase() : ''))
    .flatMap((s) => {
      if (s.includes('pin & pop') || s.includes('pinandpop')) return ['Pin & Pop'] as const;
      if (s.includes('pintradingdb')) return ['PinTradingDB'] as const;
      if (s.includes('pinventory')) return ['Disney Pinventory'] as const;
      if (s.includes('pinpics')) return ['PinPics'] as const;
      if (s.includes('disney store') || s.includes('shopdisney')) return ['Disney Store Official'] as const;
      if (s.includes('pinvault community')) return ['PinVault Community'] as const;
      if (s.includes('blog')) return ['Disney Pins Blog'] as const;
      return [] as const;
    });
  const unique = Array.from(new Set(matched)).filter((c) => allowed.includes(c));
  return unique.length > 0 ? unique : ['Retail Archive'];
}

export function isSuspectedFakeVerdict(verdict?: string | null): boolean {
  return verdict === 'likely_fake' || verdict === 'suspicious';
}

export function buildPinFromLookup(params: {
  idPrefix: string;
  codePrefix: string;
  data: Record<string, unknown>;
  fallbackName: string;
  fallbackSet?: string;
  fallbackFranchise?: string;
  fallbackCharacters?: string[];
  fallbackManufacturer?: string;
  fallbackCategory?: 'official' | 'third_party' | 'unknown';
  fallbackReleaseDate?: string;
  fallbackYear?: number | null;
  fallbackEditionType?: string;
  fallbackPark?: string;
  fallbackRarity?: string;
  fallbackMetalFinish?: string;
  fallbackVerdict?: 'authentic' | 'suspicious' | 'likely_fake' | 'uncertain';
  fallbackRetail?: string;
  fallbackLastSold?: string;
  fallbackNote?: string;
  imageUrl?: string;
}): DisneyPin {
  const d = params.data;
  const retail = parsePriceNumber(
    d.originalRetailPrice,
    parsePriceNumber(params.fallbackRetail, 16.99)
  );
  const lastSold = parsePriceNumber(
    d.lastSoldPrice,
    parsePriceNumber(params.fallbackLastSold, retail)
  );
  const validRarities: RarityTier[] = ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'];
  const rarity: RarityTier = validRarities.includes(d.rarity as RarityTier)
    ? (d.rarity as RarityTier)
    : validRarities.includes(params.fallbackRarity as RarityTier)
      ? (params.fallbackRarity as RarityTier)
      : 'Uncommon';
  const photoVerdict =
    typeof d.photoVerdict === 'string' ? d.photoVerdict : params.fallbackVerdict;
  const validRisks: ScrapperRisk[] = ['Low', 'Moderate', 'High', 'Extreme'];
  const scrapperRisk: ScrapperRisk = validRisks.includes(d.scrapperRisk as ScrapperRisk)
    ? (d.scrapperRisk as ScrapperRisk)
    : photoVerdict === 'likely_fake'
      ? 'High'
      : photoVerdict === 'suspicious'
        ? 'Moderate'
        : 'Low';
  const category: PinCategory =
    d.category === 'third_party' || params.fallbackCategory === 'third_party'
      ? 'third_party'
      : 'official';
  const explicitUnknown =
    typeof d.releaseDate === 'string' && d.releaseDate.trim().toLowerCase() === 'unknown';
  const rawReleaseDate =
    typeof d.releaseDate === 'string' && d.releaseDate.trim() && !explicitUnknown
      ? d.releaseDate.trim()
      : !explicitUnknown &&
          params.fallbackReleaseDate &&
          params.fallbackReleaseDate.trim() &&
          params.fallbackReleaseDate.trim().toLowerCase() !== 'unknown'
        ? params.fallbackReleaseDate.trim()
        : '';
  const dateYearMatch = rawReleaseDate.match(/(19[89]\d|20[0-3]\d)/);
  const verifiedYear =
    !explicitUnknown && typeof d.releaseYear === 'number' && d.releaseYear >= 1980 && d.releaseYear <= 2030
      ? Math.round(d.releaseYear)
      : dateYearMatch
        ? Number(dateYearMatch[0])
        : !explicitUnknown &&
            typeof params.fallbackYear === 'number' &&
            params.fallbackYear >= 1980 &&
            params.fallbackYear <= 2030
          ? Math.round(params.fallbackYear)
          : null;
  const year = verifiedYear ?? new Date().getFullYear();
  const validMediaTypes: DisneyPin['mediaType'][] = [
    'Movie',
    'TV Show',
    'Park Original',
    'Short',
    'Franchise',
  ];
  const mediaType: DisneyPin['mediaType'] = validMediaTypes.includes(
    d.mediaType as DisneyPin['mediaType']
  )
    ? (d.mediaType as DisneyPin['mediaType'])
    : 'Movie';
  const stamp = String(Date.now());
  const blockFakeImage = isSuspectedFakeVerdict(photoVerdict);

  return {
    id: `${params.idPrefix}-${stamp}`,
    pinNumber:
      typeof d.pinNumber === 'string' && d.pinNumber.trim() && d.pinNumber.trim() !== 'Unknown'
        ? d.pinNumber.trim()
        : `${params.codePrefix}-${stamp.slice(-5)}`,
    pinventoryCode: `PV-${params.codePrefix}-${stamp.slice(-4)}`,
    title: typeof d.title === 'string' && d.title.trim() ? d.title.trim() : params.fallbackName,
    category,
    manufacturer:
      typeof d.manufacturer === 'string' && d.manufacturer.trim()
        ? d.manufacturer.trim()
        : params.fallbackManufacturer || 'Disney Parks Official',
    approvedForParkTrading: category === 'official',
    setName:
      typeof d.setName === 'string' && d.setName.trim()
        ? d.setName.trim()
        : params.fallbackSet || 'Database Discovery',
    seriesWave:
      typeof d.seriesWave === 'string' && d.seriesWave.trim()
        ? d.seriesWave.trim()
        : 'Web Database Lookup',
    releaseDate: rawReleaseDate || (verifiedYear ? `${verifiedYear}` : 'Unknown'),
    releaseYear: year,
    editionType:
      typeof d.editionType === 'string' && d.editionType.trim() && d.editionType.trim().toLowerCase() !== 'unknown'
        ? d.editionType.trim()
        : params.fallbackEditionType && params.fallbackEditionType.trim()
          ? params.fallbackEditionType.trim()
          : 'Open Edition / Unverified',
    editionSize: typeof d.editionSize === 'number' && d.editionSize > 0 ? d.editionSize : null,
    rarity,
    park:
      typeof d.park === 'string' && d.park.trim() && d.park.trim().toLowerCase() !== 'unknown'
        ? d.park.trim()
        : params.fallbackPark && params.fallbackPark.trim()
          ? params.fallbackPark.trim()
          : category === 'third_party'
            ? 'Licensed Retail (Online / Stores)'
            : 'Walt Disney World',
    resort:
      typeof d.resort === 'string' && d.resort.trim() ? d.resort.trim() : 'None / Park-Wide',
    cruiseLine:
      typeof d.cruiseLine === 'string' && d.cruiseLine.trim() ? d.cruiseLine.trim() : 'None',
    attraction:
      typeof d.attraction === 'string' && d.attraction.trim() ? d.attraction.trim() : 'None',
    characters:
      Array.isArray(d.characters) && d.characters.length
        ? d.characters.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        : params.fallbackCharacters || [],
    movieOrShow:
      typeof d.movieOrShow === 'string' && d.movieOrShow.trim()
        ? d.movieOrShow.trim()
        : params.fallbackFranchise || 'Disney Parks',
    mediaType,
    era: year >= 2020 ? '2020s' : year >= 2010 ? '2010s' : 'Classic',
    dimensions:
      typeof d.dimensions === 'string' && d.dimensions.trim() ? d.dimensions.trim() : 'Standard Pin',
    metalFinish:
      typeof d.metalFinish === 'string' && d.metalFinish.trim()
        ? d.metalFinish.trim()
        : params.fallbackMetalFinish && params.fallbackMetalFinish.trim()
          ? params.fallbackMetalFinish.trim()
          : 'Enamel Finish',
    backstamp:
      typeof d.backstamp === 'string' && d.backstamp.trim()
        ? d.backstamp.trim()
        : 'Scan the back of this pin to verify waffle & FAC markings.',
    postStyle:
      typeof d.postStyle === 'string' && d.postStyle.trim()
        ? d.postStyle.trim()
        : 'Standard clutch post',
    originalRetailPrice: retail,
    currentResellLow: parsePriceNumber(d.currentResellLow, Math.max(1, Math.round(lastSold * 0.8))),
    currentResellHigh: parsePriceNumber(d.currentResellHigh, Math.max(2, Math.round(lastSold * 1.2))),
    lastSoldPrice: lastSold,
    lastSoldDate: new Date().toISOString().slice(0, 10),
    priceHistory: [
      { date: 'Retail', price: retail },
      { date: 'Est. Now', price: lastSold },
    ],
    recentSales: [],
    scrapperRisk,
    fakeDetectionTips:
      Array.isArray(d.fakeDetectionTips) && d.fakeDetectionTips.length
        ? d.fakeDetectionTips.filter((t): t is string => typeof t === 'string')
        : ['Inspect enamel flatness and backstamp border edge in person.'],
    authenticChecklist:
      Array.isArray(d.authenticChecklist) && d.authenticChecklist.length
        ? d.authenticChecklist.filter((t): t is string => typeof t === 'string')
        : ['Created from scan + live database lookup.'],
    historySummary:
      typeof d.historySummary === 'string' && d.historySummary.trim()
        ? d.historySummary.trim()
        : params.fallbackNote || 'Identified across external Disney pin databases.',
    sourceCatalogs: mapCatalogNames(d.matchedCatalogs),
    sourceUrl: typeof d.sourceUrl === 'string' && d.sourceUrl.trim() ? d.sourceUrl.trim() : undefined,
    imageUrl: blockFakeImage ? undefined : params.imageUrl || undefined,
    isUserSubmitted: true,
  };
}
