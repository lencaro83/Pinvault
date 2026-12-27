import type { DisneyPin } from '../types/pin';

const GENERIC_SET_NAMES =
  /^(disney pins master archive|character series|holiday series|film\s*&\s*tv series|attraction series|event series|anniversary series|general release|community submitted set|scanned collection|none)$/i;

const STOP_WORDS = new Set(['the', 'and', 'of', 'for', 'with', 'in', 'on', 'at', 'to', 'a', 'an']);

function normalizeWords(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function getTokens(value: string): string[] {
  return normalizeWords(value)
    .split(' ')
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
}

export function buildPinSearchQuery(pin: DisneyPin, options?: { includeYear?: boolean }): string {
  const parts: string[] = [];
  const cleanTitle = pin.title.replace(/[,:;—–]+/g, ' ').replace(/\s+/g, ' ').trim();
  const titleNorm = normalizeWords(cleanTitle);
  const titleTokens = new Set(getTokens(cleanTitle));

  const hasPin = titleTokens.has('pin') || titleTokens.has('pins') || titleTokens.has('figpin');
  if (!hasPin) {
    parts.push('Disney pin');
  } else if (!titleTokens.has('disney') && !titleTokens.has('disneyland') && !titleTokens.has('epcot')) {
    parts.push('Disney');
  }

  parts.push(cleanTitle);

  const cleanSet = (pin.setName || '').replace(/[,:;—–]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleanSet && !GENERIC_SET_NAMES.test(cleanSet)) {
    const setTokens = getTokens(cleanSet);
    const novelSetTokens = setTokens.filter((w) => !titleTokens.has(w));
    const overlapRatio = setTokens.length > 0 ? 1 - novelSetTokens.length / setTokens.length : 1;

    if (overlapRatio < 0.5 && novelSetTokens.length > 0) {
      parts.push(cleanSet);
    } else if (options?.includeYear) {
      const yearToken = novelSetTokens.find((w) => /^(19|20)\d{2}$/.test(w));
      if (yearToken && !titleNorm.includes(yearToken)) {
        parts.push(yearToken);
      }
    }
  }

  if (options?.includeYear && pin.releaseYear >= 1990 && pin.releaseYear <= 2030) {
    const yearStr = String(pin.releaseYear);
    if (!normalizeWords(parts.join(' ')).includes(yearStr)) {
      parts.push(yearStr);
    }
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function buildGoogleImagesUrl(pin: DisneyPin): string {
  const query = buildPinSearchQuery(pin, { includeYear: true });
  return `https://www.google.com/search?udm=2&q=${encodeURIComponent(query)}`;
}

export function buildEbaySoldUrl(pin: DisneyPin): string {
  const query = buildPinSearchQuery(pin, { includeYear: false });
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(query)}&LH_Sold=1&LH_Complete=1`;
}

export function buildEbayActiveUrl(pin: DisneyPin): string {
  const query = buildPinSearchQuery(pin, { includeYear: false });
  return `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(query)}`;
}

export function buildMercariUrl(pin: DisneyPin): string {
  const query = buildPinSearchQuery(pin, { includeYear: false });
  return `https://www.mercari.com/search/?keyword=${encodeURIComponent(query)}`;
}

export function classifyListingSource(url: string): { label: string; host: string; kind: 'buy' | 'photo' | 'info' } {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host.includes('ebay.')) return { label: 'eBay Listing', host, kind: 'buy' };
    if (host.includes('mercari.')) return { label: 'Mercari', host, kind: 'buy' };
    if (host.includes('disneypinsblog.')) return { label: 'Official Release', host, kind: 'photo' };
    if (host.includes('pinpics.') || host.includes('pinandpop.') || host.includes('disneypinventory.') || host.includes('thepinpal.') || host.includes('parkboundapps.')) {
      return { label: 'Pin Catalog', host, kind: 'photo' };
    }
    return { label: 'Web Source', host, kind: 'info' };
  } catch {
    return { label: 'Web Link', host: url, kind: 'info' };
  }
}
