import { GoogleGenAI } from '@google/genai';
import { removeBackground } from '@imgly/background-removal-node';
import crypto from 'crypto';
import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

const COMMUNITY_UPLOADS_DIR = path.resolve(__dirname, 'public', 'uploads', 'community-pins');
const COMMUNITY_PINS_PATH = path.resolve(__dirname, 'public', 'data', 'community-pins.json');
try {
  fs.mkdirSync(COMMUNITY_UPLOADS_DIR, { recursive: true });
} catch {
  // ignore mkdir errors
}
app.use('/uploads', express.static(path.resolve(__dirname, 'public', 'uploads'), { maxAge: '7d' }));

class InvalidImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidImageError';
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function stripDataUrl(raw: string): { data: string; mimeType: string } {
  const trimmed = raw.trim();
  const match = trimmed.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/i);
  if (match) {
    return {
      mimeType: match[1].trim().toLowerCase(),
      data: match[2].replace(/\s+/g, ''),
    };
  }
  return { mimeType: 'image/jpeg', data: trimmed.replace(/\s+/g, '') };
}

function parseRawImageToBuffer(raw: string): Buffer {
  const parsed = stripDataUrl(raw);
  if (!parsed.data || parsed.data.length < 24) {
    throw new InvalidImageError('The submitted photo is empty or unreadable. Please retake or pick a JPG/PNG image.');
  }
  const buf = Buffer.from(parsed.data, 'base64');
  if (buf.length < 32 || buf.length > 15 * 1024 * 1024) {
    throw new InvalidImageError('Image file size is invalid. Please upload a valid photo under 15 MB.');
  }
  return buf;
}

/**
 * Validates and normalizes any incoming image (base64/data URL or Buffer) into a clean,
 * EXIF-oriented, baseline JPEG sized to maxDim (default 1024px) at 84% quality.
 * Prevents Gemini 400 "Unable to process input image" errors from corrupt/HEIC/mislabeled MIME data.
 */
async function normalizeImageForVision(
  input: string | Buffer,
  maxDim = 1024,
  quality = 84
): Promise<{ data: string; mimeType: 'image/jpeg'; buffer: Buffer; width: number; height: number }> {
  const rawBuf = typeof input === 'string' ? parseRawImageToBuffer(input) : input;
  if (!rawBuf || rawBuf.length < 32) {
    throw new InvalidImageError('Invalid or empty image payload.');
  }
  try {
    const meta = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 40_000_000 }).metadata();
    if (!meta.width || !meta.height || meta.width < 8 || meta.height < 8) {
      throw new InvalidImageError('Photo dimensions are too small or unreadable. Please upload a clear JPG, PNG, or WebP photo.');
    }
    const { data: outBuf, info } = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return {
      data: outBuf.toString('base64'),
      mimeType: 'image/jpeg',
      buffer: outBuf,
      width: info.width,
      height: info.height,
    };
  } catch (err) {
    if (err instanceof InvalidImageError) throw err;
    throw new InvalidImageError('Could not decode this photo format. Please use a standard JPG, PNG, or WebP image.');
  }
}

/**
 * Validates and re-encodes any incoming image to a clean, standards-compliant RGBA PNG buffer
 * before passing it to @imgly/background-removal-node (libspng). Eliminates libspng read errors.
 */
async function normalizeImageForCutout(input: string | Buffer, maxDim = 768): Promise<Buffer> {
  const rawBuf = typeof input === 'string' ? parseRawImageToBuffer(input) : input;
  if (!rawBuf || rawBuf.length < 32) {
    throw new InvalidImageError('Invalid or empty image payload.');
  }
  try {
    const meta = await sharp(rawBuf, { failOn: 'none', limitInputPixels: 40_000_000 }).metadata();
    if (!meta.width || !meta.height || meta.width < 8 || meta.height < 8) {
      throw new InvalidImageError('Photo dimensions are too small for cutout.');
    }
    return await sharp(rawBuf, { failOn: 'none', limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .png({ compressionLevel: 6 })
      .toBuffer();
  } catch (err) {
    if (err instanceof InvalidImageError) throw err;
    throw new InvalidImageError('Could not decode photo for background cutout. Please try a JPG, PNG, or WebP photo.');
  }
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  if (err instanceof InvalidImageError) {
    return { status: 400, message: err.message };
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('GEMINI_API_KEY is not configured')) {
    return { status: 500, message: 'Server API key is not configured. Check Settings > Secrets.' };
  }
  if (msg.includes('PERMISSION_DENIED') || msg.includes('403') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'API key was rejected. Please verify your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'Live AI search rate limit reached. Wait a moment and try again, or use the direct Buy on eBay / eBay Sold buttons.',
    };
  }
  if (msg.includes('Unable to process input image')) {
    return {
      status: 400,
      message: 'The photo could not be read cleanly. Please retake or pick a clear JPG or PNG photo.',
    };
  }
  return { status: 500, message: msg || 'Failed to complete request.' };
}

function isRetryableGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('TIMEOUT') ||
    msg.includes('timed out')
  );
}

async function runWithTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type InteractionCreateArg = Parameters<GoogleGenAI['interactions']['create']>[0];
type InteractionResult = Exclude<
  Awaited<ReturnType<GoogleGenAI['interactions']['create']>>,
  AsyncIterable<unknown>
>;

// Track genuine 429 rate-limit & slow-upstream cooldowns so we never stall waiting on a degraded model
let searchGroundingCooldownUntil = 0;
let heliumQuotaCooldownUntil = 0;
let heliumSlowCooldownUntil = 0;

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('quota') ||
    msg.includes('Rate limit')
  );
}

function isTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('timed out') || msg.includes('TIMEOUT') || msg.includes('DEADLINE_EXCEEDED');
}

function buildLiteFallbackParams(
  baseParams: Record<string, unknown>,
  liteThinkingLevel: 'low' | 'medium' | 'high' = 'high'
): InteractionCreateArg {
  const liteParams = { ...baseParams, model: 'gemini-3.5-flash-lite' } as Record<string, unknown>;
  delete liteParams.tools;
  // CRITICAL: Preserve thinking_level on gemini-3.5-flash-lite so vision & pin reading stay sharp!
  liteParams.generation_config = {
    ...(typeof baseParams.generation_config === 'object' && baseParams.generation_config !== null
      ? (baseParams.generation_config as Record<string, unknown>)
      : {}),
    thinking_level: liteThinkingLevel,
  };
  return liteParams as InteractionCreateArg;
}

async function createResilientInteraction(
  ai: GoogleGenAI,
  params: InteractionCreateArg,
  opts: {
    groundedTimeoutMs?: number;
    primaryTimeoutMs?: number;
    fallbackWithoutTools?: boolean;
    liteThinkingLevel?: 'low' | 'medium' | 'high';
  } = {}
): Promise<{ interaction: InteractionResult; usedFallback: boolean; usedModel: string }> {
  const hasTools =
    Array.isArray((params as { tools?: unknown[] }).tools) &&
    ((params as { tools?: unknown[] }).tools?.length ?? 0) > 0;
  const groundedTimeoutMs = opts.groundedTimeoutMs ?? 3800;
  const primaryTimeoutMs = opts.primaryTimeoutMs ?? 3800;
  const fallbackWithoutTools = opts.fallbackWithoutTools ?? true;
  const liteThinkingLevel = opts.liteThinkingLevel ?? 'high';
  const requestedModel = (params as { model?: string }).model || 'gemini-helium';

  const heliumInCooldown =
    requestedModel === 'gemini-helium' &&
    (Date.now() < heliumQuotaCooldownUntil || Date.now() < heliumSlowCooldownUntil);

  // Fast path: if gemini-helium recently hit quota or stalled (>5.5s), go straight to fast high-thinking flash-lite (~1.8s)
  if (heliumInCooldown && fallbackWithoutTools) {
    const liteParams = buildLiteFallbackParams(params as Record<string, unknown>, liteThinkingLevel);
    const interaction = (await runWithTimeout(
      ai.interactions.create(liteParams),
      20000,
      'gemini-lite-direct'
    )) as InteractionResult;
    return { interaction, usedFallback: true, usedModel: 'gemini-3.5-flash-lite' };
  }

  // If google_search grounding recently hit 429, skip straight to ungrounded call
  if (hasTools && Date.now() < searchGroundingCooldownUntil && fallbackWithoutTools) {
    const withoutTools = { ...params } as Record<string, unknown>;
    delete withoutTools.tools;
    try {
      const interaction = (await runWithTimeout(
        ai.interactions.create(withoutTools as InteractionCreateArg),
        primaryTimeoutMs,
        'gemini-ungrounded'
      )) as InteractionResult;
      return { interaction, usedFallback: true, usedModel: requestedModel };
    } catch (err) {
      if (!isRetryableGeminiError(err)) throw err;
      if (requestedModel === 'gemini-helium') {
        if (isQuotaOrRateLimitError(err)) heliumQuotaCooldownUntil = Date.now() + 10 * 60 * 1000;
        else if (isTimeoutError(err)) heliumSlowCooldownUntil = Date.now() + 5 * 60 * 1000;
      }
      const liteParams = buildLiteFallbackParams(withoutTools, liteThinkingLevel);
      const interaction = (await runWithTimeout(
        ai.interactions.create(liteParams),
        20000,
        'gemini-lite'
      )) as InteractionResult;
      return { interaction, usedFallback: true, usedModel: 'gemini-3.5-flash-lite' };
    }
  }

  try {
    const interaction = (await runWithTimeout(
      ai.interactions.create(params),
      hasTools ? groundedTimeoutMs : primaryTimeoutMs,
      hasTools ? 'gemini-grounded' : 'gemini-primary'
    )) as InteractionResult;
    return { interaction, usedFallback: false, usedModel: requestedModel };
  } catch (err) {
    if (!isRetryableGeminiError(err)) throw err;
    if (hasTools) {
      searchGroundingCooldownUntil = Date.now() + 5 * 60 * 1000;
      if (!fallbackWithoutTools) throw err;
    }
    if (requestedModel === 'gemini-helium') {
      if (isQuotaOrRateLimitError(err)) heliumQuotaCooldownUntil = Date.now() + 10 * 60 * 1000;
      else if (isTimeoutError(err)) heliumSlowCooldownUntil = Date.now() + 5 * 60 * 1000;
    }

    // First try fast gemini-3.5-flash-lite WITH google_search grounding preserved when tools were requested
    if (hasTools && Date.now() >= searchGroundingCooldownUntil) {
      try {
        const groundedLiteParams = buildLiteFallbackParams(params as Record<string, unknown>, liteThinkingLevel);
        const interaction = (await runWithTimeout(
          ai.interactions.create(groundedLiteParams),
          14000,
          'gemini-lite-grounded'
        )) as InteractionResult;
        return { interaction, usedFallback: true, usedModel: 'gemini-3.5-flash-lite' };
      } catch (errGroundedLite) {
        if (isQuotaOrRateLimitError(errGroundedLite)) {
          searchGroundingCooldownUntil = Date.now() + 5 * 60 * 1000;
        }
      }
    }

    const withoutTools = { ...params } as Record<string, unknown>;
    delete withoutTools.tools;

    // Only retry ungrounded gemini-helium if helium itself isn't in quota/slow cooldown
    if (
      hasTools &&
      Date.now() >= heliumQuotaCooldownUntil &&
      Date.now() >= heliumSlowCooldownUntil
    ) {
      try {
        const interaction = (await runWithTimeout(
          ai.interactions.create(withoutTools as InteractionCreateArg),
          primaryTimeoutMs,
          'gemini-ungrounded-fallback'
        )) as InteractionResult;
        return { interaction, usedFallback: true, usedModel: requestedModel };
      } catch (err2) {
        if (!isRetryableGeminiError(err2)) throw err2;
        if (requestedModel === 'gemini-helium') {
          if (isQuotaOrRateLimitError(err2)) heliumQuotaCooldownUntil = Date.now() + 10 * 60 * 1000;
          else if (isTimeoutError(err2)) heliumSlowCooldownUntil = Date.now() + 5 * 60 * 1000;
        }
      }
    }

    // Fast, high-reasoning fallback on gemini-3.5-flash-lite
    const liteParams = buildLiteFallbackParams(withoutTools, liteThinkingLevel);
    const interaction = (await runWithTimeout(
      ai.interactions.create(liteParams),
      20000,
      'gemini-lite-fallback'
    )) as InteractionResult;
    return { interaction, usedFallback: true, usedModel: 'gemini-3.5-flash-lite' };
  }
}

function buildDirectPinSources(query: string): Array<{ url: string; title: string }> {
  const q = encodeURIComponent(`${query} disney pin`);
  const qClean = encodeURIComponent(query);
  return [
    {
      url: `https://www.google.com/search?q=${q}`,
      title: `Google Web Search — ${query}`,
    },
    {
      url: `https://www.google.com/search?tbm=isch&q=${q}`,
      title: `Google Pin Photos — ${query}`,
    },
    {
      url: `https://www.pinpics.com/pins?search=${qClean}`,
      title: `PinPics Database — ${query}`,
    },
    {
      url: `https://pinandpop.com/pins?search=${qClean}`,
      title: `Pin & Pop Database — ${query}`,
    },
    {
      url: `https://www.pintradingdb.com/pinList.php?name=${qClean}`,
      title: `PinTradingDB — ${query}`,
    },
    {
      url: `https://disneypinsblog.com/search?q=${qClean}`,
      title: `Disney Pins Blog — ${query}`,
    },
    {
      url: `https://thepinpal.com/catalog?q=${qClean}`,
      title: `The Pin Pal — ${query}`,
    },
    {
      url: `https://www.ebay.com/sch/i.html?_nkw=${q}`,
      title: `eBay Active Listings — ${query}`,
    },
    {
      url: `https://www.ebay.com/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1`,
      title: `eBay Recently Sold — ${query}`,
    },
  ];
}

interface ExternalPinHit {
  title: string;
  url: string;
  source: string;
  kind: 'product' | 'article' | 'catalog';
  price?: string;
  imageUrl?: string;
  snippet: string;
  relevanceScore?: number;
  meta?: {
    pinNumber?: string;
    setName?: string;
    park?: string;
    releaseDate?: string;
    editionType?: string;
    characters?: string[];
  };
}

function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const externalSearchCache = new Map<string, { hits: ExternalPinHit[]; expiresAt: number }>();

interface ShopifyPinCatalogSource {
  id: string;
  baseUrl: string;
  label: string;
  articleLabel?: string;
  includeArticles?: boolean;
  /** Optional filter to keep only Disney/pin relevant products from multi-fandom shops */
  requirePinOrDisney?: boolean;
}

const LIVE_EXTERNAL_PIN_STORES: ShopifyPinCatalogSource[] = [
  {
    id: 'dpb',
    baseUrl: 'https://disneypinsblog.com',
    label: 'Disney Pins Blog Store',
    articleLabel: 'Disney Pins Blog',
    includeArticles: true,
  },
  {
    id: 'distrading',
    baseUrl: 'https://distradingpins4u.com',
    label: 'DisTradingPins4U Archive',
  },
  {
    id: 'gopinpro',
    baseUrl: 'https://gopinpro.com',
    label: 'GoPinPro Pin Catalog',
  },
  {
    id: 'pinstopshop',
    baseUrl: 'https://pinstopshop.com',
    label: 'PinStopShop',
    requirePinOrDisney: true,
  },
  {
    id: 'artland',
    baseUrl: 'https://pulse.gallery',
    label: 'Artland / Pulse Gallery',
    requirePinOrDisney: true,
  },
];

function normalizeShopifyImage(raw?: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://')) return trimmed.replace(/^http:\/\//i, 'https://');
  return trimmed.startsWith('https://') ? trimmed : undefined;
}

function isNonPinMerchTitle(title: string, extra = ''): boolean {
  const text = `${title} ${extra}`.toLowerCase();
  // Reject obvious non-pin items (keychains, magnets, mugs, lanyards, bags, plush, pin backs/boards, apparel)
  const nonPinRegex =
    /\b(keychain|keychains|key\s*ring|lanyard(?!\s*medal)|lanyards|magnet|magnets|backpack|backpacks|mini\s*backpack|wallet|wallets|crossbody|tote\s*bag|purse|mug|mugs|tumbler|water\s*bottle|ornament|ornaments|plush|plushie|doll|figurine|statue|ear\s*headband|mickey\s*ears|minnie\s*ears|headband|t-shirt|tee\s*shirt|hoodie|sweatshirt|jacket|beanie|baseball\s*cap|patch|patches|sticker|stickers|decal|decals|coaster|coasters|notebook|journal|blanket|towel|pillow|funko\s*pop|vinylmation|badge\s*reel|card\s*holder|magicband|phone\s*case|airpods|pin\s*folio|pin\s*book|pin\s*board|cork\s*board|display\s*case|locking\s*pin\s*backs|rubber\s*pin\s*backs|mickey\s*pin\s*backs|pin\s*backs|pin\s*trading\s*bag)\b/i;
  return nonPinRegex.test(text);
}

function isWatermarkedPinPicsPhoto(imgUrl = '', source = '', pageUrl = ''): boolean {
  const hay = `${imgUrl} ${source} ${pageUrl}`.toLowerCase();
  if (hay.includes('watermark')) return true;
  if (hay.includes('pinpics.com') || hay.includes('pinpics.s3') || hay.includes('pinpics_')) return true;
  if (source.toLowerCase().trim() === 'pinpics') return true;
  return false;
}

function isOfficialDisneyStoreImageUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host.endsWith('disneystore.com') ||
      host.endsWith('shopdisney.com') ||
      host.endsWith('disneypinsblog.com') ||
      host === 'cdn-ssl.s7.disneystore.com' ||
      host === 'cdn-ssl.s7.shopdisney.com'
    );
  } catch {
    return false;
  }
}

async function queryShopifyPinStore(
  store: ShopifyPinCatalogSource,
  query: string
): Promise<ExternalPinHit[]> {
  const key = `${store.id}::${query.toLowerCase()}`;
  const cached = externalSearchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.hits;
  }

  try {
    const resourceTypes = store.includeArticles ? 'product,article' : 'product';
    const url = `${store.baseUrl}/search/suggest.json?q=${encodeURIComponent(
      query
    )}&resources[type]=${resourceTypes}&resources[limit]=6`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(2600),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) return [];
    const ct = resp.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('json')) return [];

    const json = (await resp.json()) as {
      resources?: {
        results?: {
          products?: Array<{
            title?: string;
            url?: string;
            price?: string;
            image?: string;
            body?: string;
            type?: string;
            vendor?: string;
          }>;
          articles?: Array<{
            title?: string;
            url?: string;
            image?: string;
            body?: string;
          }>;
        };
      };
    };

    const hits: ExternalPinHit[] = [];
    for (const prod of json?.resources?.results?.products ?? []) {
      if (!prod.title || !prod.url) continue;
      const titleClean = prod.title.trim();
      const bodyClean = stripHtmlTags(prod.body || '').slice(0, 320);
      if (isNonPinMerchTitle(titleClean, prod.type || '')) continue;
      if (store.requirePinOrDisney) {
        const hay = `${titleClean} ${prod.type || ''} ${prod.vendor || ''} ${bodyClean}`.toLowerCase();
        if (!/\b(pin|pins|disney|loungefly|artland|enamel)\b/.test(hay)) continue;
      }
      const cleanPath = prod.url.split('?')[0];
      const fullUrl = cleanPath.startsWith('http') ? cleanPath : `${store.baseUrl}${cleanPath}`;
      hits.push({
        title: titleClean,
        url: fullUrl,
        source: store.label,
        kind: 'product',
        price: prod.price && Number(prod.price) > 0 ? `$${Number(prod.price).toFixed(2)}` : undefined,
        imageUrl: normalizeShopifyImage(prod.image),
        snippet: bodyClean,
      });
    }

    for (const art of json?.resources?.results?.articles ?? []) {
      if (!art.title || !art.url) continue;
      const cleanPath = art.url.split('?')[0];
      const fullUrl = cleanPath.startsWith('http') ? cleanPath : `${store.baseUrl}${cleanPath}`;
      hits.push({
        title: art.title.trim(),
        url: fullUrl,
        source: store.articleLabel || store.label,
        kind: 'article',
        imageUrl: normalizeShopifyImage(art.image),
        snippet: stripHtmlTags(art.body || '').slice(0, 360),
      });
    }

    externalSearchCache.set(key, { hits, expiresAt: Date.now() + 20 * 60 * 1000 });
    return hits;
  } catch {
    return [];
  }
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(Number(dec)));
}

function classifyPinSourceFromUrl(rawUrl: string): {
  label: string;
  kind: 'product' | 'article' | 'catalog';
  domainBoost: number;
  blocked: boolean;
} {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    if (
      /(facebook\.com|instagram\.com|tiktok\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|pinterest\.|reddit\.com|tenor\.com|giphy\.com|wikimedia\.org|shutterstock\.|istockphoto\.|dreamstime\.|alamy\.|gettyimages\.)/.test(
        host
      )
    ) {
      return { label: host, kind: 'article', domainBoost: -10, blocked: true };
    }
    if (host.includes('pinpics.com')) return { label: 'PinPics', kind: 'catalog', domainBoost: 4.5, blocked: false };
    if (host.includes('pinandpop.com')) return { label: 'Pin & Pop', kind: 'catalog', domainBoost: 4.5, blocked: false };
    if (host.includes('pintradingdb.com')) return { label: 'PinTradingDB', kind: 'catalog', domainBoost: 4.2, blocked: false };
    if (host.includes('thepinpal.com')) return { label: 'The Pin Pal', kind: 'catalog', domainBoost: 4.2, blocked: false };
    if (host.includes('disneypinsblog.com')) return { label: 'Disney Pins Blog', kind: 'article', domainBoost: 4.0, blocked: false };
    if (host.includes('collectrandom.com')) return { label: 'Collect Random', kind: 'product', domainBoost: 3.8, blocked: false };
    if (host.includes('distradingpins4u.com')) return { label: 'DisTradingPins4U', kind: 'product', domainBoost: 3.6, blocked: false };
    if (host.includes('boxlunch.com')) return { label: 'BoxLunch', kind: 'product', domainBoost: 3.6, blocked: false };
    if (host.includes('hottopic.com')) return { label: 'Hot Topic', kind: 'product', domainBoost: 3.6, blocked: false };
    if (host.includes('loungefly.com')) return { label: 'Loungefly', kind: 'product', domainBoost: 3.6, blocked: false };
    if (host.includes('disneystore.com') || host.includes('shopdisney.com')) {
      return { label: 'Disney Store', kind: 'product', domainBoost: 3.8, blocked: false };
    }
    if (host.includes('pinkalamode.com')) return { label: 'Pink a la Mode', kind: 'product', domainBoost: 3.5, blocked: false };
    if (host.includes('ebay.')) return { label: 'eBay', kind: 'product', domainBoost: 3.2, blocked: false };
    if (host.includes('worthpoint.com')) return { label: 'WorthPoint Archive', kind: 'catalog', domainBoost: 3.2, blocked: false };
    if (host.includes('mercari.com')) return { label: 'Mercari', kind: 'product', domainBoost: 3.0, blocked: false };
    if (host.includes('poshmark.com')) return { label: 'Poshmark', kind: 'product', domainBoost: 2.5, blocked: false };
    if (host.includes('etsy.com')) return { label: 'Etsy', kind: 'product', domainBoost: 1.5, blocked: false };
    if (host.includes('amazon.')) return { label: 'Amazon', kind: 'product', domainBoost: 1.5, blocked: false };
    if (host.includes('walmart.') || host.includes('target.')) return { label: host.split('.')[0], kind: 'product', domainBoost: 1.5, blocked: false };
    return { label: host, kind: 'article', domainBoost: 1.0, blocked: false };
  } catch {
    return { label: 'Web Pin Catalog', kind: 'article', domainBoost: 0, blocked: true };
  }
}

/**
 * Live WooCommerce Store JSON API connector for Collect Random — massive Disney Parks,
 * WDI, DSSH, Loungefly, BoxLunch, FiGPiN, Hidden Mickey, and vintage Disney pin catalog.
 */
async function queryCollectRandomStore(query: string): Promise<ExternalPinHit[]> {
  const key = `collectrandom::${query.toLowerCase()}`;
  const cached = externalSearchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.hits;
  }

  try {
    const url = `https://collectrandom.com/wp-json/wc/store/v1/products?search=${encodeURIComponent(
      query
    )}&per_page=8`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(2600),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });
    if (!resp.ok) return [];
    const ct = resp.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('json')) return [];

    const items = (await resp.json()) as Array<{
      name?: string;
      permalink?: string;
      short_description?: string;
      description?: string;
      prices?: { price?: string; currency_minor_unit?: number };
      images?: Array<{ src?: string; thumbnail?: string }>;
    }>;

    const hits: ExternalPinHit[] = [];
    for (const p of Array.isArray(items) ? items : []) {
      const title = decodeHtmlEntities(stripHtmlTags(p.name || '')).trim();
      const permalink = safeHttpsUrl(p.permalink);
      if (!title || !permalink) continue;
      if (isNonPinMerchTitle(title)) continue;
      const minor = Number(p.prices?.currency_minor_unit ?? 2);
      const rawPrice = Number(p.prices?.price ?? 0);
      const priceStr =
        Number.isFinite(rawPrice) && rawPrice > 0
          ? `$${(rawPrice / Math.pow(10, minor)).toFixed(2)}`
          : undefined;
      const imgUrl = normalizeShopifyImage(p.images?.[0]?.src || p.images?.[0]?.thumbnail);
      const snippet = stripHtmlTags(p.short_description || p.description || '').slice(0, 320);
      hits.push({
        title,
        url: permalink,
        source: 'Collect Random',
        kind: 'product',
        price: priceStr,
        imageUrl: imgUrl,
        snippet,
      });
    }

    externalSearchCache.set(key, { hits, expiresAt: Date.now() + 20 * 60 * 1000 });
    return hits;
  } catch {
    return [];
  }
}

/**
 * Live Web Pin Visual Search via Bing Images Async index — covers PinPics, Pin & Pop,
 * BoxLunch, Hot Topic, Loungefly, Disney Store, eBay, WorthPoint, Mercari, and Disney Pins Blog
 * with fast, never-403-blocked Bing CDN thumbnails (ts*.mm.bing.net).
 */
async function searchBingPinImages(
  query: string,
  opts: { prefix?: string } = {}
): Promise<ExternalPinHit[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const searchStr = opts.prefix
    ? `${opts.prefix} ${cleanQ}`
    : /\bpin\b/i.test(cleanQ)
      ? /\bdisney\b/i.test(cleanQ)
        ? cleanQ
        : `disney ${cleanQ}`
      : `disney enamel pin ${cleanQ}`;

  const key = `bingimg::${searchStr.toLowerCase()}`;
  const cached = externalSearchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.hits;
  }

  try {
    const url = `https://www.bing.com/images/async?q=${encodeURIComponent(
      searchStr
    )}&first=1&count=16&mmasync=1`;
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(2600),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!resp.ok) return [];
    const html = await resp.text();

    const hits: ExternalPinHit[] = [];
    const seen = new Set<string>();
    const metaRegex = /\bm="([^"]*?&quot;murl&quot;[^"]*?)"/g;
    let match: RegExpExecArray | null;

    while ((match = metaRegex.exec(html)) !== null && hits.length < 12) {
      try {
        const parsed = JSON.parse(decodeHtmlEntities(match[1])) as {
          t?: string;
          purl?: string;
          murl?: string;
          turl?: string;
          desc?: string;
        };
        const pageUrl = safeHttpsUrl(parsed.purl);
        if (!pageUrl || seen.has(pageUrl)) continue;
        const classified = classifyPinSourceFromUrl(pageUrl);
        if (classified.blocked) continue;

        const rawTitle = decodeHtmlEntities(stripHtmlTags(parsed.t || parsed.desc || '')).trim();
        if (!rawTitle || rawTitle.length < 4) continue;
        if (isNonPinMerchTitle(rawTitle, pageUrl)) continue;

        // Filter out non-pin merch unless from a dedicated pin database
        const titleHay = `${rawTitle} ${pageUrl}`.toLowerCase();
        if (
          classified.domainBoost < 3.5 &&
          !/\b(pin|pins|enamel|loungefly|boxlunch|hottopic|disney|brooch|badge)\b/.test(titleHay)
        ) {
          continue;
        }

        // Prefer official Disney Store high-res photo when available; strip PinPics watermarked photos
        const rawMurl = safeHttpsUrl(parsed.murl) || '';
        const watermarkedPinPics = isWatermarkedPinPicsPhoto(rawMurl, classified.label, pageUrl);
        const thumbUrl = watermarkedPinPics
          ? undefined
          : isOfficialDisneyStoreImageUrl(rawMurl)
            ? rawMurl
            : safeHttpsUrl(parsed.turl) || rawMurl || undefined;
        if (!thumbUrl && classified.label !== 'PinPics') continue;

        const priceMatch = rawTitle.match(/\$\d+(?:\.\d{2})?/);
        seen.add(pageUrl);
        hits.push({
          title: rawTitle.replace(/\s*\|\s*(eBay|Mercari|Poshmark|BoxLunch|Hot Topic|WorthPoint|Etsy)\s*$/i, '').trim(),
          url: pageUrl,
          source: classified.label,
          kind: classified.kind,
          price: priceMatch ? priceMatch[0] : undefined,
          imageUrl: thumbUrl,
          snippet: decodeHtmlEntities(stripHtmlTags(parsed.desc || rawTitle)).slice(0, 260),
        });
      } catch {
        // skip malformed metadata block
      }
    }

    externalSearchCache.set(key, { hits, expiresAt: Date.now() + 20 * 60 * 1000 });
    return hits;
  } catch {
    return [];
  }
}

function isMajorPinDatabaseSource(source: string): boolean {
  const s = source.toLowerCase();
  return (
    s.includes('pinpics') ||
    s.includes('pin & pop') ||
    s.includes('pinandpop') ||
    s.includes('pintradingdb') ||
    s.includes('the pin pal') ||
    s.includes('disney pins blog') ||
    s.includes('disney store') ||
    s.includes('pinvault official') ||
    s.includes('pinvault community')
  );
}

/**
 * Extracts verified historical release date, PinPics/DB ID, edition, park, and retail price
 * from major pin database snippets and HTML pages — ignoring site copyright footers.
 */
function extractPinMetadataFromText(
  rawText: string,
  pageUrl = '',
  googleDate = ''
): {
  releaseDate?: string;
  releaseYear?: number;
  pinNumber?: string;
  editionType?: string;
  park?: string;
  price?: string;
} {
  const text = rawText.replace(/\s+/g, ' ').trim();
  const out: {
    releaseDate?: string;
    releaseYear?: number;
    pinNumber?: string;
    editionType?: string;
    park?: string;
    price?: string;
  } = {};

  // 1. PinPics / Pin & Pop / PinTradingDB ID
  const ppMatch =
    text.match(/\b(?:PinPics|PP)\s*(?:ID|#|:|No\.?)?\s*#?\s*(\d{4,6})\b/i) ||
    pageUrl.match(/pinpics\.com\/(?:pin|pins)\/(\d{4,6})/i) ||
    pageUrl.match(/pinandpop\.com\/pins\/(\d{4,6})/i) ||
    pageUrl.match(/pintradingdb\.com\/pin\/(\d{4,6})/i);
  if (ppMatch) {
    if (pageUrl.toLowerCase().includes('pinpics.com') || /\b(?:pinpics|pp)\b/i.test(ppMatch[0])) {
      out.pinNumber = `PP${ppMatch[1]}`;
    } else if (pageUrl.toLowerCase().includes('pinandpop.com')) {
      out.pinNumber = `P&P-${ppMatch[1]}`;
    } else if (pageUrl.toLowerCase().includes('pintradingdb.com')) {
      out.pinNumber = `PTDB-${ppMatch[1]}`;
    }
  }

  // 2. Explicit structured release date labels (highest confidence)
  const monthPat =
    '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const explicitDateRegex = new RegExp(
    `(?:Release\\s*Date|Date\\s*Released|Released(?:\\s*on|\\s*in)?|Original\\s*Release(?:\\s*Date)?|Debut(?:ed)?|Year\\s*Released)\\s*[:\\-–]?\\s*(${monthPat}\\s+\\d{1,2},?\\s+(?:19[89]\\d|20[0-2]\\d)|${monthPat}\\s+(?:19[89]\\d|20[0-2]\\d)|\\d{1,2}[\\/-]\\d{1,2}[\\/-](?:19[89]\\d|20[0-2]\\d)|(?:19[89]\\d|20[0-2]\\d)-\\d{2}-\\d{2}|(?:19[89]\\d|20[0-2]\\d))\\b`,
    'i'
  );
  const explicitMatch = text.match(explicitDateRegex);
  if (explicitMatch && explicitMatch[1]) {
    const cleanDate = explicitMatch[1].replace(/\s+/g, ' ').trim();
    const yr = cleanDate.match(/(19[89]\d|20[0-2]\d)/);
    if (yr) {
      out.releaseDate = cleanDate;
      out.releaseYear = Number(yr[1]);
    }
  }

  // 3. Explicit series/wave year in title/snippet (e.g. "Hidden Mickey 2019", "2018 Wave B", "(2014)", "2021 Release")
  if (!out.releaseDate) {
    // Strip copyright notices like "© 2026 PinPics" so we never pick up website footer years
    const stripped = text.replace(/(?:©|copyright|\(c\))\s*(?:19|20)\d{2}/gi, ' ');
    const seriesYearMatch =
      stripped.match(
        /\b((?:19[89]\d|20[0-2]\d))\s+(?:Hidden\s*(?:Mickey|Disney)|Wave\s*[A-D]|Disney\s*Pins?|Pin\s*Series|Release|Collection|Anniversary|Halloween|Christmas|Holiday|Festival|Food\s*&?\s*Wine|Flower\s*&?\s*Garden|RunDisney|D23|Cast\s*Member)\b/i
      ) ||
      stripped.match(
        /\b(?:Hidden\s*(?:Mickey|Disney)|Series|Wave\s*[A-D]|Cast\s*Lanyard|Collection|Released|Debut)\s*(?:Series\s*)?((?:19[89]\d|20[0-2]\d))\b/i
      ) ||
      stripped.match(/\(((?:19[89]\d|20[0-2]\d))\)/);
    if (seriesYearMatch && seriesYearMatch[1]) {
      out.releaseDate = seriesYearMatch[1];
      out.releaseYear = Number(seriesYearMatch[1]);
    }
  }

  // 4. Disney Pins Blog post URL date or Google article date (only for official release blog posts!)
  if (!out.releaseDate && pageUrl.toLowerCase().includes('disneypinsblog.com')) {
    const urlDateMatch = pageUrl.match(/\/((?:201\d|202\d))\/(0[1-9]|1[0-2])\//);
    if (urlDateMatch) {
      out.releaseDate = `${urlDateMatch[1]}-${urlDateMatch[2]}`;
      out.releaseYear = Number(urlDateMatch[1]);
    } else if (googleDate) {
      const gYear = googleDate.match(/(19[89]\d|20[0-2]\d)/);
      if (gYear) {
        out.releaseDate = googleDate.trim();
        out.releaseYear = Number(gYear[1]);
      }
    }
  }

  // 5. Edition type
  const edMatch =
    text.match(/\b(Limited\s*Edition\s*(?:of\s*)?\d{2,5}|LE\s*\d{2,5})\b/i) ||
    text.match(/\b(Limited\s*Release|Open\s*Edition|Hidden\s*(?:Mickey|Disney)|Chaser|Cast\s*Member\s*Exclusive|Artist\s*Proof|Pre-Production)\b/i);
  if (edMatch) {
    out.editionType = edMatch[1].replace(/\s+/g, ' ').trim();
  }

  // 6. Park / Origin
  const parkMatch = text.match(
    /\b(Walt Disney World|Disneyland Resort|Disneyland Paris|Tokyo DisneySea|Tokyo Disneyland|Hong Kong Disneyland|Shanghai Disneyland|Disney Cruise Line|EPCOT|Disney Store|ShopDisney|Disney Studio Store Hollywood|DSSH|Walt Disney Imagineering|WDI|D23|WDW|DLR|DLP|DCL)\b/i
  );
  if (parkMatch) {
    const p = parkMatch[1];
    out.park =
      /^wdw$/i.test(p)
        ? 'Walt Disney World'
        : /^dlr$/i.test(p)
          ? 'Disneyland Resort'
          : /^dlp$/i.test(p)
            ? 'Disneyland Paris'
            : /^dcl$/i.test(p)
              ? 'Disney Cruise Line'
              : p;
  }

  // 7. Retail price
  const priceMatch = text.match(/(?:Original\s*Price|Retail(?:\s*Price)?|Price)\s*[:\-]?\s*(\$\d+(?:\.\d{2})?)/i);
  if (priceMatch) {
    out.price = priceMatch[1];
  }

  return out;
}

/**
 * Fetches live HTML metadata from top allowlisted major pin database pages
 * (PinPics, Pin & Pop, PinTradingDB, Disney Pins Blog) when the search snippet
 * didn't include the full Release Date / Edition / Pin # fields.
 */
async function enrichMajorDbHitFromPage(hit: ExternalPinHit): Promise<void> {
  if (!hit.url) return;
  if (hit.meta?.releaseDate && hit.meta?.pinNumber) return;

  let host = '';
  try {
    const u = new URL(hit.url);
    if (u.protocol !== 'https:') return;
    host = u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return;
  }

  const allowlisted =
    host === 'pinpics.com' ||
    host.endsWith('.pinpics.com') ||
    host === 'pinandpop.com' ||
    host.endsWith('.pinandpop.com') ||
    host === 'pintradingdb.com' ||
    host.endsWith('.pintradingdb.com') ||
    host === 'disneypinsblog.com' ||
    host.endsWith('.disneypinsblog.com') ||
    host === 'thepinpal.com' ||
    host.endsWith('.thepinpal.com');
  if (!allowlisted) return;

  try {
    const resp = await fetch(hit.url, {
      signal: AbortSignal.timeout(2400),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!resp.ok) return;
    const ct = resp.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('html')) return;
    const html = (await resp.text()).slice(0, 120_000);

    const metaDescMatch =
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
    const metaDesc = metaDescMatch ? decodeHtmlEntities(metaDescMatch[1]) : '';

    // Extract JSON-LD datePublished if present (especially Disney Pins Blog / Pin & Pop)
    const ldDateMatch = html.match(/"datePublished"\s*:\s*"((?:19|20)\d{2}-\d{2}-\d{2})/i);

    // Strip HTML to inspect structured fields (Release Date, Origin, Edition, SKU, PinPics #)
    const plain = decodeHtmlEntities(stripHtmlTags(html)).slice(0, 14_000);
    const extracted = extractPinMetadataFromText(
      `${hit.title} ${metaDesc} ${plain}`,
      hit.url,
      ldDateMatch ? ldDateMatch[1] : ''
    );

    if (!extracted.releaseDate && ldDateMatch && host.includes('disneypinsblog.com')) {
      extracted.releaseDate = ldDateMatch[1];
      extracted.releaseYear = Number(ldDateMatch[1].slice(0, 4));
    }

    hit.meta = {
      ...(hit.meta || {}),
      releaseDate: hit.meta?.releaseDate || extracted.releaseDate,
      pinNumber: hit.meta?.pinNumber || extracted.pinNumber,
      editionType: hit.meta?.editionType || extracted.editionType,
      park: hit.meta?.park || extracted.park,
    };
    if (!hit.price && extracted.price) {
      hit.price = extracted.price;
    }

    // Grab clean og:image for Pin & Pop / PinTradingDB / Disney Pins Blog (NEVER watermarked PinPics!)
    if (!hit.imageUrl && !host.includes('pinpics.com')) {
      const ogImgMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
      const ogImg = ogImgMatch ? safeHttpsUrl(decodeHtmlEntities(ogImgMatch[1])) : null;
      if (
        ogImg &&
        !isWatermarkedPinPicsPhoto(ogImg, hit.source, hit.url) &&
        !/(logo|favicon|avatar|banner|icon|placeholder)/i.test(ogImg)
      ) {
        hit.imageUrl = ogImg;
      }
    }

    const metaParts: string[] = [];
    if (hit.meta.releaseDate) metaParts.push(`VERIFIED RELEASE DATE: ${hit.meta.releaseDate}`);
    if (hit.meta.pinNumber) metaParts.push(`DB ID: ${hit.meta.pinNumber}`);
    if (hit.meta.editionType) metaParts.push(`Edition: ${hit.meta.editionType}`);
    if (hit.meta.park) metaParts.push(`Origin: ${hit.meta.park}`);
    if (metaParts.length > 0) {
      hit.snippet = `[${metaParts.join(' | ')}] ${hit.snippet}`.slice(0, 420);
    }
  } catch {
    // Non-fatal: page may block crawlers or time out; snippet metadata still stands
  }
}

/**
 * Live Major Disney Pin Database Search via SerpApi Google Web Search:
 * Queries PinPics, Pin & Pop, PinTradingDB, The Pin Pal, Disney Pins Blog, and Disney Store
 * directly so every scan gets real catalog records and exact historical release dates.
 */
async function searchMajorPinDatabasesSerpApi(query: string): Promise<ExternalPinHit[]> {
  const apiKey = process.env.SERPAPI_API_KEY?.trim();
  const cleanQ = query.trim();
  if (!apiKey || cleanQ.length < 2) return [];

  const cacheKey = `serp_majordb::${cleanQ.toLowerCase()}`;
  const cached = externalSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.hits;
  }

  const runGoogleQuery = async (googleQ: string, num: number): Promise<ExternalPinHit[]> => {
    try {
      const endpoint = `https://serpapi.com/search.json?engine=google&q=${encodeURIComponent(
        googleQ
      )}&num=${num}&hl=en&gl=us&api_key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(endpoint, { signal: AbortSignal.timeout(4500) });
      if (!resp.ok) return [];
      const json = (await resp.json()) as {
        organic_results?: Array<{
          position?: number;
          title?: string;
          link?: string;
          snippet?: string;
          date?: string;
          thumbnail?: string;
          rich_snippet?: {
            top?: { extensions?: string[] };
            bottom?: { extensions?: string[] };
          };
        }>;
      };

      const hits: ExternalPinHit[] = [];
      for (const r of json.organic_results ?? []) {
        const pageUrl = safeHttpsUrl(r.link);
        const title = decodeHtmlEntities(stripHtmlTags(r.title || '')).trim();
        if (!pageUrl || !title) continue;
        const classified = classifyPinSourceFromUrl(pageUrl);
        if (classified.blocked) continue;
        if (isNonPinMerchTitle(title, pageUrl)) continue;

        const richExt = [
          ...(r.rich_snippet?.top?.extensions ?? []),
          ...(r.rich_snippet?.bottom?.extensions ?? []),
        ].join(' | ');
        const rawSnippet = decodeHtmlEntities(
          stripHtmlTags([r.date ? `Date: ${r.date}` : '', r.snippet || '', richExt].filter(Boolean).join(' · '))
        ).trim();

        const extracted = extractPinMetadataFromText(`${title} ${rawSnippet}`, pageUrl, r.date || '');
        const rawThumb = safeHttpsUrl(r.thumbnail) || '';
        const watermarked = isWatermarkedPinPicsPhoto(rawThumb, classified.label, pageUrl);
        const safeImage = watermarked ? undefined : rawThumb || undefined;

        const metaPrefixParts: string[] = [];
        if (extracted.releaseDate) metaPrefixParts.push(`VERIFIED RELEASE DATE: ${extracted.releaseDate}`);
        if (extracted.pinNumber) metaPrefixParts.push(`DB ID: ${extracted.pinNumber}`);
        if (extracted.editionType) metaPrefixParts.push(`Edition: ${extracted.editionType}`);
        if (extracted.park) metaPrefixParts.push(`Origin: ${extracted.park}`);

        hits.push({
          title: title
            .replace(/\s*[-|–]\s*(PinPics|Pin & Pop|PinTradingDB|Disney Pins Blog|Disney Store|The Pin Pal)\s*$/i, '')
            .trim(),
          url: pageUrl,
          source: classified.label,
          kind: classified.kind,
          price: extracted.price,
          imageUrl: safeImage,
          snippet: `${metaPrefixParts.length ? `[${metaPrefixParts.join(' | ')}] ` : ''}${rawSnippet}`.slice(0, 420),
          meta: {
            pinNumber: extracted.pinNumber,
            releaseDate: extracted.releaseDate,
            editionType: extracted.editionType,
            park: extracted.park,
          },
        });
      }
      return hits;
    } catch {
      return [];
    }
  };

  // Run 2 targeted major-database Google searches in parallel:
  // 1) PinPics + Pin & Pop + PinTradingDB + The Pin Pal (core collector databases)
  // 2) Disney Pins Blog + Disney Store (official release dates & Disney Store photos)
  const [collectorHits, officialHits] = await Promise.all([
    runGoogleQuery(
      `${cleanQ} (site:pinpics.com OR site:pinandpop.com OR site:pintradingdb.com OR site:thepinpal.com) disney pin`,
      10
    ),
    runGoogleQuery(
      `${cleanQ} (site:disneypinsblog.com OR site:disneystore.com OR site:shopdisney.com) disney pin`,
      8
    ),
  ]);

  const seen = new Set<string>();
  const combined: ExternalPinHit[] = [];
  for (const h of [...collectorHits, ...officialHits]) {
    if (!seen.has(h.url)) {
      seen.add(h.url);
      combined.push(h);
    }
  }

  // Enrich top 3 major-database records directly from their live HTML pages if releaseDate wasn't in the snippet
  const toEnrich = combined.filter((h) => !h.meta?.releaseDate || !h.meta?.pinNumber).slice(0, 3);
  if (toEnrich.length > 0) {
    await Promise.all(toEnrich.map((h) => enrichMajorDbHitFromPage(h)));
  }

  externalSearchCache.set(cacheKey, { hits: combined, expiresAt: Date.now() + 30 * 60 * 1000 });
  return combined;
}

function scoreHitAgainstKeywords(hit: ExternalPinHit, keywords: string[]): number {
  const hay = `${hit.title} ${hit.snippet}`.toLowerCase();
  const titleLower = hit.title.toLowerCase();
  let score = 0;
  let titleHits = 0;
  for (const kw of keywords) {
    if (titleLower.includes(kw)) {
      score += 3.2;
      titleHits += 1;
    } else if (hay.includes(kw)) {
      score += 1.2;
    }
  }
  if (keywords.length >= 2 && titleHits >= 2) {
    score += 2.5;
  }
  if (hit.imageUrl) score += 1.0;
  if (hit.kind === 'product' || hit.kind === 'catalog') score += 0.8;
  if (hit.meta?.releaseDate) score += 2.6;
  if (hit.meta?.pinNumber) score += 1.5;
  const domainInfo = classifyPinSourceFromUrl(hit.url);
  if (!domainInfo.blocked) {
    score += domainInfo.domainBoost * 0.65;
  }
  if (isMajorPinDatabaseSource(hit.source)) {
    score += 2.4;
  }
  return score;
}

/**
 * Live PinTradingDB Connector (57,830+ Disney pins — free, direct, zero API key):
 * Queries pintradingdb.com/ajaxPinList.php and fetches top matching pin detail pages
 * to extract exact official Release Date, Edition Size, Original Price, Origin, SKU, and clean photo.
 */
async function queryPinTradingDB(query: string): Promise<ExternalPinHit[]> {
  const cleanQ = query.trim();
  if (cleanQ.length < 2) return [];
  const cacheKey = `ptdb::${cleanQ.toLowerCase()}`;
  const cached = externalSearchCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.hits;
  }

  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  try {
    const listUrl = `https://www.pintradingdb.com/ajaxPinList.php?txtSearch=${encodeURIComponent(
      cleanQ
    )}&pinPage=0`;
    const resp = await fetch(listUrl, {
      signal: AbortSignal.timeout(3200),
      headers: {
        'User-Agent': ua,
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://www.pintradingdb.com/pinList.php',
      },
    });
    if (!resp.ok) return [];
    const html = await resp.text();
    const cards = html.match(/<div class="picIconDiv">[\s\S]*?<\/a>\s*<\/div>/gi) || [];
    const rawHits: ExternalPinHit[] = [];

    for (const card of cards.slice(0, 8)) {
      const hrefMatch = card.match(/href="(pin\/(\d+))"/i);
      if (!hrefMatch) continue;
      const pinId = hrefMatch[2];
      const pageUrl = `https://www.pintradingdb.com/${hrefMatch[1]}`;
      const rawAlt = card.match(/alt="([^"]+)"/i)?.[1] || card.match(/title="([^"]+)"/i)?.[1] || '';
      const cleanTitle = decodeHtmlEntities(rawAlt)
        .replace(new RegExp(`^${pinId}\\s*[-–—]\\s*`), '')
        .trim();
      if (!cleanTitle || isNonPinMerchTitle(cleanTitle)) continue;

      const rawImg = card.match(/src="(https?:\/\/[^"]+)"/i)?.[1] || '';
      const imageUrl = safeHttpsUrl(rawImg) || undefined;
      const extracted = extractPinMetadataFromText(cleanTitle, pageUrl);

      rawHits.push({
        title: cleanTitle,
        url: pageUrl,
        source: 'PinTradingDB',
        kind: 'catalog',
        imageUrl,
        snippet: `PinTradingDB #${pinId} · ${cleanTitle}`,
        meta: {
          pinNumber: `PTDB-${pinId}`,
          releaseDate: extracted.releaseDate,
          editionType: extracted.editionType,
          park: extracted.park,
        },
      });
    }

    // Fetch live PinTradingDB detail pages for the top 3 matches to pull EXACT Release Date, Origin, Edition & Original Price!
    const enrichPtdbDetail = async (hit: ExternalPinHit): Promise<void> => {
      try {
        const dResp = await fetch(hit.url, {
          signal: AbortSignal.timeout(2500),
          headers: { 'User-Agent': ua, Accept: 'text/html,application/xhtml+xml' },
        });
        if (!dResp.ok) return;
        const dHtml = (await dResp.text()).slice(0, 60_000);
        const plain = decodeHtmlEntities(stripHtmlTags(dHtml));
        const detailsIdx = plain.indexOf('Details');
        const detailsSection = detailsIdx >= 0 ? plain.slice(Math.max(0, detailsIdx - 120), detailsIdx + 950) : plain.slice(0, 1000);

        const relMatch = detailsSection.match(/Release Date\s+([0-9]{1,2}\/[0-9]{1,2}\/(?:19|20)\d{2}|(?:19|20)\d{2}(?:-\d{2}-\d{2})?|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:\d{1,2},?\s+)?(?:19|20)\d{2})/i);
        const edMatch = detailsSection.match(/Edition Size\s+([A-Za-z0-9 ,\-]+?)(?=\s+Release Date|\s+Retire Date|\s+Original Price)/i);
        const priceMatch = detailsSection.match(/Original Price\s+(\$\d+(?:\.\d{2})?)/i);
        const originMatch = detailsSection.match(/Origin\s+([A-Za-z0-9 \/\-&]+?)(?=\s+Keywords|\s+Gimmicks|\s+SKU|\s+Added By|\s+Description)/i);
        const descMatch = detailsSection.match(/Description\s+([\s\S]{10,260}?)(?=\s+Pins From Same Release|\s+©|$)/i);

        let parsedRelDate = relMatch?.[1]?.trim();
        if (parsedRelDate && /unknown/i.test(parsedRelDate)) parsedRelDate = undefined;
        if (parsedRelDate) {
          const mdy = parsedRelDate.match(/^(\d{1,2})\/(\d{1,2})\/((?:19|20)\d{2})$/);
          if (mdy) {
            parsedRelDate = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
          }
        }

        const rawOrigin = originMatch?.[1]?.trim();
        const normalizedOrigin = rawOrigin
          ? /^wdw$/i.test(rawOrigin)
            ? 'Walt Disney World'
            : /^dlr$/i.test(rawOrigin)
              ? 'Disneyland Resort'
              : /^dlp$/i.test(rawOrigin)
                ? 'Disneyland Paris'
                : /^dcl$/i.test(rawOrigin)
                  ? 'Disney Cruise Line'
                  : rawOrigin
          : hit.meta?.park;

        hit.meta = {
          ...(hit.meta || {}),
          releaseDate: parsedRelDate || hit.meta?.releaseDate,
          editionType: edMatch?.[1]?.trim() || hit.meta?.editionType,
          park: normalizedOrigin || hit.meta?.park,
        };
        if (priceMatch?.[1]) hit.price = priceMatch[1];

        const tags = [
          hit.meta.releaseDate ? `VERIFIED RELEASE DATE: ${hit.meta.releaseDate}` : '',
          hit.meta.pinNumber ? `DB ID: ${hit.meta.pinNumber}` : '',
          hit.meta.editionType ? `Edition: ${hit.meta.editionType}` : '',
          hit.meta.park ? `Origin: ${hit.meta.park}` : '',
        ].filter(Boolean);
        hit.snippet = `${tags.length ? `[${tags.join(' | ')}] ` : ''}${descMatch?.[1]?.trim() || hit.title}`.slice(0, 420);
      } catch {
        // non-fatal
      }
    };

    await Promise.all(rawHits.slice(0, 3).map(enrichPtdbDetail));
    externalSearchCache.set(cacheKey, { hits: rawHits, expiresAt: Date.now() + 30 * 60 * 1000 });
    return rawHits;
  } catch {
    return [];
  }
}

async function searchExternalPinDatabases(
  queries: string[],
  extraKeywords: string[] = []
): Promise<ExternalPinHit[]> {
  const cleanedRaw = queries
    .map((q) =>
      q
        .replace(/\b(disney|pin|pins|enamel|unknown|scanned|trading|official|collectible|card|on|the|and|with|in|of|a|an)\b/gi, ' ')
        .replace(/[^\w\s'-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((q) => q.length >= 3);

  // Build both specific queries AND a compact 2-3 word core query (PinTradingDB/PinPics/Pin&Pop/Shopify/WooCommerce match cleanly)
  const expanded: string[] = [];
  for (const q of cleanedRaw) {
    expanded.push(q);
    const words = q.split(' ').filter((w) => w.length >= 2);
    if (words.length >= 4) {
      expanded.push(words.slice(0, 3).join(' '));
    }
    if (words.length >= 3) {
      expanded.push(words.slice(0, 2).join(' '));
    }
  }

  const uniqueQueries = Array.from(new Set(expanded)).slice(0, 4);
  if (uniqueQueries.length === 0) return [];

  // Query ALL live major Disney pin databases & stores in parallel:
  // 1) PinTradingDB live catalog & detail pages (57,830+ pins with exact Release Date, Origin, Edition, Original Price)
  // 2) SerpApi Google Live Search (if configured) -> PinPics, Pin & Pop, PinTradingDB, Disney Pins Blog, Disney Store
  // 3) Web Pin Photo Index -> visual reference photos across Pin & Pop, PinTradingDB, Disney Store, BoxLunch, Hot Topic, eBay
  // 4) Collect Random WooCommerce Store API (thousands of WDW/DLR/WDI/DSSH/Loungefly/Hidden Mickey pins)
  // 5) 5 Shopify Disney Pin Archives (Disney Pins Blog, DisTradingPins4U, GoPinPro, PinStopShop, Artland/Pulse)
  const tasks: Array<Promise<ExternalPinHit[]>> = [];
  for (let qi = 0; qi < uniqueQueries.length; qi += 1) {
    const q = uniqueQueries[qi];
    if (qi === 0) {
      tasks.push(queryPinTradingDB(q));
      tasks.push(searchMajorPinDatabasesSerpApi(q));
      tasks.push(searchBingPinImages(q));
      tasks.push(searchBingPinImages(q, { prefix: 'pinandpop OR pintradingdb disney pin' }));
      tasks.push(queryCollectRandomStore(q));
    } else if (qi === 1) {
      tasks.push(queryPinTradingDB(q));
      tasks.push(searchMajorPinDatabasesSerpApi(q));
      tasks.push(searchBingPinImages(q));
      tasks.push(queryCollectRandomStore(q));
    } else if (qi === 2) {
      tasks.push(queryPinTradingDB(q));
      tasks.push(queryCollectRandomStore(q));
    }
    const storesToQuery = qi <= 1 ? LIVE_EXTERNAL_PIN_STORES : LIVE_EXTERNAL_PIN_STORES.slice(0, 3);
    for (const store of storesToQuery) {
      tasks.push(queryShopifyPinStore(store, q));
    }
  }

  const results = await Promise.all(tasks);
  const seenUrls = new Set<string>();
  const merged: ExternalPinHit[] = [];
  for (const list of results) {
    for (const hit of list) {
      if (!seenUrls.has(hit.url)) {
        seenUrls.add(hit.url);
        merged.push(hit);
      }
    }
  }

  const stop = new Set([
    'disney', 'pin', 'pins', 'the', 'and', 'of', 'for', 'with', 'in', 'on', 'to', 'a', 'an', 'enamel', 'parks', 'unknown', 'official',
  ]);
  const kwTokens = Array.from(
    new Set(
      [...uniqueQueries, ...extraKeywords]
        .join(' ')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter((t) => t.length >= 2 && !stop.has(t))
    )
  );

  for (const hit of merged) {
    // Also extract structured metadata from Collect Random / Shopify / Bing titles & snippets when missing
    if (!hit.meta?.releaseDate || !hit.meta?.pinNumber) {
      const parsedMeta = extractPinMetadataFromText(`${hit.title} ${hit.snippet}`, hit.url);
      if (parsedMeta.releaseDate || parsedMeta.pinNumber || parsedMeta.editionType || parsedMeta.park) {
        hit.meta = {
          ...(hit.meta || {}),
          releaseDate: hit.meta?.releaseDate || parsedMeta.releaseDate,
          pinNumber: hit.meta?.pinNumber || parsedMeta.pinNumber,
          editionType: hit.meta?.editionType || parsedMeta.editionType,
          park: hit.meta?.park || parsedMeta.park,
        };
      }
    }
    hit.relevanceScore = scoreHitAgainstKeywords(hit, kwTokens);
  }
  merged.sort((a, b) => (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0));
  return merged.slice(0, 24);
}

// Keep alias for existing call sites
async function searchDisneyPinsBlogLive(queries: string[]): Promise<ExternalPinHit[]> {
  return searchExternalPinDatabases(queries);
}

// ---------------------------------------------------------------------------
// Visual Reverse-Image Engines: Google Cloud Vision Web Detection + SerpApi Google Lens
// ---------------------------------------------------------------------------
const lensTempImages = new Map<string, { buffer: Buffer; expiresAt: number }>();

function pruneLensTempImages(): void {
  const now = Date.now();
  for (const [k, v] of lensTempImages.entries()) {
    if (v.expiresAt <= now) lensTempImages.delete(k);
  }
  if (lensTempImages.size > 40) {
    const oldest = Array.from(lensTempImages.keys()).slice(0, lensTempImages.size - 40);
    for (const k of oldest) lensTempImages.delete(k);
  }
}

function createTempLensImageToken(jpegBuffer: Buffer): string {
  pruneLensTempImages();
  const token = crypto.randomBytes(18).toString('hex');
  lensTempImages.set(token, {
    buffer: jpegBuffer,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return token;
}

app.get('/api/lens-tmp/:token', (req: Request, res: Response) => {
  const token = String(req.params.token || '').replace(/[^a-f0-9]/gi, '');
  const entry = token ? lensTempImages.get(token) : undefined;
  if (!entry || entry.expiresAt <= Date.now()) {
    if (token) lensTempImages.delete(token);
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.send(entry.buffer);
});

interface VisualEngineResult {
  provider: string;
  bestGuessLabels: string[];
  webEntities: string[];
  ocrText: string;
  hits: ExternalPinHit[];
}

/**
 * Calls Google Cloud Vision API (WEB_DETECTION + TEXT_DETECTION) directly with base64 JPEG
 * when GOOGLE_CLOUD_VISION_API_KEY is configured in server Secrets.
 */
async function runCloudVisionWebDetection(jpegBase64: string): Promise<VisualEngineResult | null> {
  const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim();
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(7000),
        body: JSON.stringify({
          requests: [
            {
              image: { content: jpegBase64 },
              features: [
                { type: 'WEB_DETECTION', maxResults: 15 },
                { type: 'TEXT_DETECTION', maxResults: 5 },
              ],
            },
          ],
        }),
      }
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      responses?: Array<{
        webDetection?: {
          bestGuessLabels?: Array<{ label?: string }>;
          webEntities?: Array<{ description?: string; score?: number }>;
          pagesWithMatchingImages?: Array<{
            url?: string;
            pageTitle?: string;
            fullMatchingImages?: Array<{ url?: string }>;
            partialMatchingImages?: Array<{ url?: string }>;
          }>;
          visuallySimilarImages?: Array<{ url?: string }>;
        };
        textAnnotations?: Array<{ description?: string }>;
      }>;
    };

    const r = json.responses?.[0];
    const wd = r?.webDetection;
    if (!wd) return null;

    const bestGuessLabels = (wd.bestGuessLabels ?? [])
      .map((l) => (l.label || '').trim())
      .filter(Boolean);
    const webEntities = (wd.webEntities ?? [])
      .filter((e) => (e.score ?? 0) >= 0.45 && typeof e.description === 'string' && e.description.trim())
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .map((e) => e.description!.trim())
      .slice(0, 8);
    const ocrText = (r?.textAnnotations?.[0]?.description || '').replace(/\s+/g, ' ').trim().slice(0, 180);

    const hits: ExternalPinHit[] = [];
    for (const page of wd.pagesWithMatchingImages ?? []) {
      const url = safeHttpsUrl(page.url);
      if (!url) continue;
      const title = stripHtmlTags(page.pageTitle || '').trim();
      if (!title) continue;
      const matchImg =
        safeHttpsUrl(page.fullMatchingImages?.[0]?.url) ||
        safeHttpsUrl(page.partialMatchingImages?.[0]?.url) ||
        undefined;
      const isFullMatch = Boolean(page.fullMatchingImages && page.fullMatchingImages.length > 0);
      hits.push({
        title,
        url,
        source: isFullMatch ? 'Google Cloud Vision (Exact Match)' : 'Google Cloud Vision Web Detection',
        kind: 'product',
        imageUrl: matchImg,
        snippet: `Cloud Vision ${isFullMatch ? 'full' : 'partial'} visual match. Entities: ${webEntities.slice(0, 4).join(', ')}`,
        relevanceScore: isFullMatch ? 22 : 16,
      });
    }

    return {
      provider: 'Google Cloud Vision Web Detection',
      bestGuessLabels,
      webEntities,
      ocrText,
      hits: hits.slice(0, 8),
    };
  } catch (err) {
    console.warn('Cloud Vision Web Detection warning:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Calls SerpApi Google Lens API when SERPAPI_API_KEY is configured and a public HTTPS URL is reachable.
 */
async function runSerpApiGoogleLens(
  jpegBuffer: Buffer,
  req: Request
): Promise<VisualEngineResult | null> {
  const apiKey = process.env.SERPAPI_API_KEY?.trim();
  if (!apiKey) return null;

  const envUrl = (process.env.APP_URL || '').trim().replace(/\/$/, '');
  const hostHeader = req.get('x-forwarded-host') || req.get('host') || '';
  const protoHeader = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const baseUrl =
    envUrl && /^https:\/\//i.test(envUrl)
      ? envUrl
      : hostHeader && !/^(localhost|127\.0\.0\.1)/i.test(hostHeader)
        ? `${protoHeader}://${hostHeader}`
        : '';
  // Skip Google Lens when running behind private AI Studio dev auth proxy (ais-dev-* returns an auth HTML page to SerpApi)
  if (!baseUrl || /ais-dev-/i.test(baseUrl)) return null;

  const token = createTempLensImageToken(jpegBuffer);
  const publicImgUrl = `${baseUrl}/api/lens-tmp/${token}`;

  try {
    const endpoint = `https://serpapi.com/search.json?engine=google_lens&api_key=${encodeURIComponent(
      apiKey
    )}&url=${encodeURIComponent(publicImgUrl)}&hl=en&country=us`;
    const resp = await fetch(endpoint, { signal: AbortSignal.timeout(9000) });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      knowledge_graph?: Array<{ title?: string; subtitle?: string }>;
      visual_matches?: Array<{
        position?: number;
        title?: string;
        link?: string;
        source?: string;
        thumbnail?: string;
        price?: { value?: string; extracted_value?: number };
      }>;
    };

    const bestGuessLabels = (json.knowledge_graph ?? [])
      .map((k) => [k.title, k.subtitle].filter(Boolean).join(' — ').trim())
      .filter(Boolean);

    const hits: ExternalPinHit[] = [];
    for (const m of (json.visual_matches ?? []).slice(0, 10)) {
      const url = safeHttpsUrl(m.link);
      const title = (m.title || '').trim();
      if (!url || !title) continue;
      const priceStr =
        m.price?.value ||
        (typeof m.price?.extracted_value === 'number' && m.price.extracted_value > 0
          ? `$${m.price.extracted_value.toFixed(2)}`
          : undefined);
      hits.push({
        title,
        url,
        source: m.source ? `Google Lens · ${m.source}` : 'Google Lens (SerpApi)',
        kind: 'product',
        price: priceStr,
        imageUrl: safeHttpsUrl(m.thumbnail) || undefined,
        snippet: `Google Lens visual match #${m.position ?? hits.length + 1}${m.source ? ` via ${m.source}` : ''}.`,
        relevanceScore: Math.max(14, 24 - (m.position ?? 1)),
      });
    }

    return {
      provider: 'Google Lens (SerpApi)',
      bestGuessLabels,
      webEntities: bestGuessLabels.slice(0, 4),
      ocrText: '',
      hits: hits.slice(0, 8),
    };
  } catch (err) {
    console.warn('SerpApi Google Lens warning:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function fetchCandidateImageBlock(
  imageUrl: string
): Promise<{ mimeType: string; data: string } | null> {
  if (!isSafePublicUrl(imageUrl)) return null;
  try {
    // Request a fast small Shopify thumbnail (~360px) when possible so side-by-side comparison is blazing fast
    let sizedUrl = imageUrl;
    if (/cdn\.shopify\.com/i.test(imageUrl) && !/[?&]width=/.test(imageUrl)) {
      sizedUrl = `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}width=360`;
    }
    const resp = await fetch(sizedUrl, {
      signal: AbortSignal.timeout(2000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'image/jpeg,image/png,image/webp,image/*',
      },
    });
    if (!resp.ok) return null;
    const rawCt = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!rawCt.startsWith('image/') || rawCt.includes('svg') || rawCt.includes('gif')) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 512 || buf.length > 3 * 1024 * 1024) return null;
    // Normalize remote reference photos to clean 320px JPEG via sharp for fast, crisp side-by-side comparison
    const clean = await normalizeImageForVision(buf, 320, 78);
    return { mimeType: clean.mimeType, data: clean.data };
  } catch {
    return null;
  }
}

interface ServerCatalogRecord {
  id: string;
  pinNumber: string;
  title: string;
  setName: string;
  releaseDate: string;
  releaseYear: number;
  editionType: string;
  park: string;
  movieOrShow: string;
  characters: string[];
  originalRetailPrice: number;
  lastSoldPrice: number;
  sourceUrl?: string;
  imageUrl?: string;
  isCommunity?: boolean;
  _haystack: string;
}

let cachedServerCatalog: ServerCatalogRecord[] | null = null;
let communityPinsStore: Array<Record<string, unknown>> = [];

function normalizeCommunityTitle(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function loadCommunityPinsFromDisk(): Array<Record<string, unknown>> {
  try {
    if (fs.existsSync(COMMUNITY_PINS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(COMMUNITY_PINS_PATH, 'utf8'));
      if (Array.isArray(parsed)) {
        return parsed.filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'));
      }
    }
  } catch {
    // ignore corrupt disk file
  }
  return [];
}

function persistCommunityPinsToDisk() {
  try {
    const dir = path.dirname(COMMUNITY_PINS_PATH);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${COMMUNITY_PINS_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(communityPinsStore, null, 2));
    fs.renameSync(tmpPath, COMMUNITY_PINS_PATH);
  } catch (err) {
    console.error('Failed to persist community-pins.json:', err);
  }
}

communityPinsStore = loadCommunityPinsFromDisk();

function toCatalogRecord(p: Record<string, unknown>, isCommunity = false): ServerCatalogRecord {
  const chars = Array.isArray(p.characters)
    ? p.characters.filter((c): c is string => typeof c === 'string')
    : [];
  const title = typeof p.title === 'string' ? p.title : '';
  const setName = typeof p.setName === 'string' ? p.setName : '';
  const movieOrShow = typeof p.movieOrShow === 'string' ? p.movieOrShow : '';
  const park = typeof p.park === 'string' ? p.park : '';
  const pinNumber = typeof p.pinNumber === 'string' ? p.pinNumber : '';
  const imageUrl =
    typeof p.imageUrl === 'string' &&
    (p.imageUrl.startsWith('https://') || p.imageUrl.startsWith('/uploads/'))
      ? p.imageUrl
      : undefined;
  return {
    id: String(p.id || ''),
    pinNumber,
    title,
    setName,
    releaseDate: String(p.releaseDate || ''),
    releaseYear: Number(p.releaseYear) || 2024,
    editionType: String(p.editionType || ''),
    park,
    movieOrShow,
    characters: chars,
    originalRetailPrice: Number(p.originalRetailPrice) || 14.99,
    lastSoldPrice: Number(p.lastSoldPrice) || 18,
    sourceUrl: typeof p.sourceUrl === 'string' ? p.sourceUrl : undefined,
    imageUrl,
    isCommunity,
    _haystack: `${title} ${pinNumber} ${setName} ${movieOrShow} ${park} ${chars.join(' ')}`.toLowerCase(),
  };
}

function getServerCatalog(): ServerCatalogRecord[] {
  if (cachedServerCatalog) return cachedServerCatalog;
  const combined: ServerCatalogRecord[] = [];
  const seenKeys = new Set<string>();

  for (const cp of communityPinsStore) {
    const rec = toCatalogRecord(cp, true);
    const key = normalizeCommunityTitle(rec.title) || rec.id;
    if (key) seenKeys.add(key);
    combined.push(rec);
  }

  try {
    const filePath = path.resolve(__dirname, 'public', 'data', 'merged-pins.json');
    if (fs.existsSync(filePath)) {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Array<Record<string, unknown>>;
      for (const p of raw) {
        const rec = toCatalogRecord(p, false);
        const key = normalizeCommunityTitle(rec.title) || rec.id;
        if (key && seenKeys.has(key)) continue;
        combined.push(rec);
      }
    }
  } catch {
    // ignore read error
  }

  cachedServerCatalog = combined;
  return cachedServerCatalog;
}

function searchServerCatalog(queries: string[], limit = 6): ExternalPinHit[] {
  const catalog = getServerCatalog();
  if (catalog.length === 0) return [];
  const stop = new Set([
    'disney', 'pin', 'pins', 'the', 'and', 'of', 'for', 'with', 'in', 'on', 'to', 'a', 'an', 'enamel', 'parks', 'park', 'unknown', 'official', 'trading',
  ]);
  const tokens = Array.from(
    new Set(
      queries
        .join(' ')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter((t) => t.length >= 2 && !stop.has(t))
    )
  );
  if (tokens.length === 0) return [];

  const scored: Array<{ rec: ServerCatalogRecord; score: number }> = [];
  for (const rec of catalog) {
    let matched = 0;
    for (const tok of tokens) {
      if (rec._haystack.includes(tok)) matched += 1;
    }
    if (matched >= 2 || (tokens.length === 1 && matched === 1)) {
      const ratio = matched / tokens.length;
      const communityBonus = rec.isCommunity && rec.imageUrl ? 0.6 : 0;
      scored.push({ rec, score: matched * 2 + ratio + communityBonus });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ rec }) => ({
    title: rec.title,
    url: rec.sourceUrl || '',
    source: rec.isCommunity ? 'PinVault Community Database' : 'PinVault Official Archive',
    kind: 'catalog',
    imageUrl: rec.imageUrl,
    price: `$${rec.originalRetailPrice.toFixed(2)} retail / $${rec.lastSoldPrice.toFixed(2)} sold`,
    snippet: `${rec.pinNumber} | Set: ${rec.setName} | Released: ${rec.releaseDate} | Edition: ${rec.editionType} | Park: ${rec.park} | Characters: ${rec.characters.join(', ')}`,
    meta: {
      pinNumber: rec.pinNumber,
      setName: rec.setName,
      park: rec.park,
      releaseDate: rec.releaseDate,
      editionType: rec.editionType,
      characters: rec.characters,
    },
  }));
}

const SCAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    verdict: {
      type: 'string',
      enum: ['authentic', 'suspicious', 'likely_fake', 'uncertain'],
    },
    confidence: { type: 'number', description: 'Confidence score from 0 to 100.' },
    summary: { type: 'string', description: 'Clear 2-3 sentence collector-grade assessment.' },
    pinName: { type: 'string', description: 'Most likely official pin title or descriptive name.' },
    pinNumber: { type: 'string', description: 'Known PP/PinPics/SKU ID if recognizable, else Unknown.' },
    pinCategory: { type: 'string', enum: ['official', 'third_party', 'unknown'] },
    manufacturer: { type: 'string', description: 'e.g. Official Disney Parks, Loungefly, Pink a la Mode, Artland, or Unknown.' },
    parkOrOrigin: { type: 'string', description: 'Origin such as Walt Disney World, Disneyland, Disney Cruise Line, D23, Loungefly Retail, etc.' },
    setName: { type: 'string', description: 'Series or collection name if identifiable.' },
    franchise: { type: 'string', description: 'Movie, show, or theme park franchise.' },
    characters: {
      type: 'array',
      items: { type: 'string' },
    },
    releaseDate: {
      type: 'string',
      description:
        'Exact release year or date ONLY if physically printed on the pin front/back (e.g. copyright year, event year, backstamp year). Otherwise return "Unknown" — NEVER guess a release year or default to the current year.',
    },
    editionSize: { type: 'string', description: 'Open Edition, LE number, LR, Chaser, etc.' },
    rarity: { type: 'string', enum: ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail', 'Unknown'] },
    estimatedRetailPrice: { type: 'string', description: 'Original retail price estimate in USD, e.g. $14.99.' },
    estimatedResellRange: { type: 'string', description: 'Current secondary market resell range in USD.' },
    estimatedLastSold: { type: 'string', description: 'Typical recent sold price estimate in USD.' },
    historyNotes: { type: 'string', description: 'Brief release history, popularity, or counterfeit risk context.' },
    redFlags: {
      type: 'array',
      items: { type: 'string' },
    },
    authenticIndicators: {
      type: 'array',
      items: { type: 'string' },
    },
    frontChecks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          status: { type: 'string', enum: ['pass', 'warn', 'fail'] },
          detail: { type: 'string' },
        },
        required: ['label', 'status', 'detail'],
      },
    },
    backChecks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          status: { type: 'string', enum: ['pass', 'warn', 'fail'] },
          detail: { type: 'string' },
        },
        required: ['label', 'status', 'detail'],
      },
    },
    nextSteps: { type: 'string', description: 'Practical advice for verifying in person (e.g. weight, backstamp, side edges).' },
    isPinVisible: { type: 'boolean', description: 'Whether an enamel pin is clearly visible in the photo.' },
    detectedText: { type: 'string', description: 'Exact text, years, logos, edition banners, FAC/SKU codes, or copyright wording read from front/back.' },
    visualClues: {
      type: 'array',
      items: { type: 'string' },
      description: '3-6 concise visual descriptors (shape, metal color, enamel colors, outfit, prop, border/frame) for stronger database lookup.',
    },
    photoQuality: { type: 'string', enum: ['good', 'fair', 'poor'] },
    photoQualityNote: { type: 'string', description: 'Short lighting/focus/framing tip if quality is fair or poor, else empty string.' },
  },
  required: [
    'verdict',
    'confidence',
    'summary',
    'pinName',
    'pinNumber',
    'pinCategory',
    'manufacturer',
    'parkOrOrigin',
    'setName',
    'franchise',
    'characters',
    'releaseDate',
    'editionSize',
    'rarity',
    'estimatedRetailPrice',
    'estimatedResellRange',
    'estimatedLastSold',
    'historyNotes',
    'redFlags',
    'authenticIndicators',
    'frontChecks',
    'backChecks',
    'nextSteps',
    'isPinVisible',
    'detectedText',
    'visualClues',
    'photoQuality',
    'photoQualityNote',
  ],
};

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/scan', async (req: Request, res: Response) => {
  try {
    const {
      imageBase64,
      mimeType,
      backImageBase64,
      backMimeType,
      mode = 'photo',
      pinTypeHint = 'auto',
    } = req.body ?? {};

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      res.status(400).json({ error: 'Missing front pin image.' });
      return;
    }

    const front = await normalizeImageForVision(imageBase64, 1024, 84);
    const contentBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [
      {
        type: 'image',
        mime_type: front.mimeType,
        data: front.data,
      },
    ];

    if (backImageBase64 && typeof backImageBase64 === 'string') {
      const back = await normalizeImageForVision(backImageBase64, 1024, 84);
      contentBlocks.push({
        type: 'image',
        mime_type: back.mimeType,
        data: back.data,
      });
    }

    const hintLine =
      pinTypeHint === 'official'
        ? 'The user suspects this is an Official Disney Approved Trading Pin.'
        : pinTypeHint === 'third_party'
          ? 'The user suspects this is a 3rd Party Licensed/Fantasy Disney Pin (e.g., Loungefly, Pink a la Mode, Artland, FigPin, BoxLunch, Hot Topic).'
          : 'Determine whether this is an Official Disney Parks pin or a 3rd Party Licensed/Fantasy pin.';

    const modeLine =
      mode === 'live'
        ? 'This frame was captured from a live camera viewfinder. If blurry, angled, or no pin is visible, set isPinVisible=false or verdict="uncertain" and give quick framing guidance.'
        : 'Perform a thorough collector-grade visual authentication inspection.';

    contentBlocks.push({
      type: 'text',
      text: `${modeLine} ${hintLine}
FOLLOW THIS STRICT PIXEL-FIRST VISUAL READING & ANTI-MISNAMING RUBRIC:
1. VERIFY EXACT CHARACTER TRAITS BEFORE NAMING (DO NOT GUESS OR SWAP CHARACTERS):
   - Carefully check anatomical & outfit cues: e.g., Chip (small black nose, 1 centered buck tooth) vs. Dale (larger red/rust nose, 2 separated buck teeth, tuft of hair); Donald Duck (blue sailor cap, no eyelashes) vs. Daisy Duck (bow, long eyelashes, purple/pink); Mickey Mouse vs. Minnie Mouse (bow/eyelashes); Stitch (blue, big notched ears) vs. Angel (pink, antennae) vs. Leroy (red); Pooh vs. Tigger vs. Piglet vs. Eeyore; Anna vs. Elsa; Belle vs. Aurora vs. Cinderella vs. Ariel vs. Rapunzel; Grogu vs. Yoda; Jack Skellington vs. Sally.
   - Check exact objects/props/food/icons held or shown, exact pin silhouette/shape, border/frame design, metal plating color, and exact enamel colors. NEVER substitute a different character or set than what is visibly depicted.
2. PHOTO QUALITY: Assess glare, blur, angle, and lighting honestly (set photoQuality good/fair/poor and write photoQualityNote if anything limits accuracy).
3. EXACT TEXT & CODE READING: Carefully transcribe EVERY visible letter, word, year, logo, edition banner, series title, park name, Hidden Mickey icon, and (if back shown) copyright box, FAC/SKU code (e.g. FAC-046730-21045), AP/PP stamp, or Loungefly crown/edition text into detectedText.
4. VISUAL FINGERPRINT: Record 4-6 concrete, search-ready visual descriptors (exact character + costume/action + prop + shape + metal finish + colors) in visualClues so reverse-image database matching finds the exact pin.
5. FRONT ENAMEL & LINEWORK: Check hard cloisonne flushness vs. soft enamel dips/domes, pinholes, brush streaks, bubbles, crispness of metal divider lines, paint bleed, character eye/skin/outfit color accuracy, and Hidden Mickey/Hidden Disney icon proportions.
6. ${
        backImageBase64
          ? 'BACKSTAMP FORENSICS (BACK IMAGE ATTACHED): Inspect Mickey waffle pattern running cleanly off the edge vs. raised border rim, double-post stabilizing nubs (length/spacing), crispness & spelling of the Disney copyright box, FAC laser-etched stamp alignment, edition box accuracy, or 3rd-party marks (Loungefly crown waffle, DSSH ice cream cone, WDI sorcerer hat).'
          : 'BACKSTAMP: Note in backChecks that the back photo was not provided, reducing maximum confidence because counterfeit tells often show on the back waffle border and nubs.'
      }
7. ZERO HALLUCINATED PIN NAMES: If you are NOT 100% certain of the exact official marketing title/series from visible text or unmistakable iconic release details, write a crystal-clear, honest descriptive name of ONLY what is visible in the photo (e.g. "Stitch Holding Surfboard — Blue Wave Enamel Pin") instead of inventing a wrong official series name or fake year. Never invent fake SKU/PinPics IDs—use "Unknown" if unsure.
8. NEVER GUESS RELEASE DATES: Only put a year or date in releaseDate if it is physically printed on the pin front/back (e.g. "2019", "2024", backstamp year, event year) or unmistakably certain from an iconic dated release. If not printed or 100% verified, ALWAYS return "Unknown" so the live PinPics / Pin & Pop / PinTradingDB database lookup fills the true official release date.`,
    });

    const ai = getGeminiClient();
    const { interaction } = await createResilientInteraction(
      ai,
      {
        model: 'gemini-helium',
        system_instruction:
          'You are a senior Disney pin trading authenticator, scrapper investigator, and visual identification specialist with encyclopedic knowledge of PinPics, Pin & Pop, Disney Pinventory, The Pin Pal, ParkBound, Hidden Disney / Hidden Mickey scrappers, Official Disney Parks pins (FAC codes, cubic zirconia/Mickey head backstamp, waffle borders, double-post nubs, AP/PP marks), and licensed 3rd party makers (Loungefly crown backstamp, Pink a la Mode, Artland, DSSH, WDI, BoxLunch, Hot Topic, FiGPiN). ALWAYS ground every detail strictly in what is visible in the submitted photo—never swap similar characters or invent titles, sets, or pin numbers that are not visible. ALWAYS respond in English by default. Return strictly structured JSON matching the requested schema.',
        input: contentBlocks,
        store: false,
        generation_config: {
          thinking_level: mode === 'live' ? 'low' : 'medium',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SCAN_RESPONSE_SCHEMA,
        },
      },
      {
        primaryTimeoutMs: 3500,
        liteThinkingLevel: 'low',
      }
    );

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Empty response from vision analyzer.' });
      return;
    }

    const parsed = JSON.parse(rawText);
    res.json({ result: parsed, analyzedAt: new Date().toISOString() });
  } catch (err) {
    console.error('Pin scan error:', err);
    const { status, message } = extractGeminiError(err);
    res.status(status).json({ error: message });
  }
});

const pinSearchCache = new Map<
  string,
  {
    payload: {
      query: string;
      summary: string;
      hits: Array<{
        title: string;
        url: string;
        source: string;
        price?: string;
        imageUrl?: string;
        snippet?: string;
      }>;
      sources: Array<{ url: string; title: string }>;
      searchedAt: string;
    };
    expiresAt: number;
  }
>();

app.post('/api/pin-search', async (req: Request, res: Response) => {
  try {
    const { query, category = 'all' } = req.body ?? {};
    if (!query || typeof query !== 'string' || !query.trim()) {
      res.status(400).json({ error: 'Please enter a pin name, movie, show, or set to search.' });
      return;
    }

    const cleanQuery = query.trim();
    const cacheKey = `${String(category)}::${cleanQuery.toLowerCase()}`;
    const cached = pinSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    const focusMap: Record<string, string> = {
      all: 'Search across PinPics, Pin & Pop, The Pin Pal, Collect Random, Disney Pins Blog, BoxLunch, Hot Topic, Loungefly, DisTradingPins4U, GoPinPro, and eBay/Mercari listings.',
      official: 'Focus on Official Disney Approved Trading Pins (Parks, Resorts, Cruise Line, Hidden Disney, LE).',
      third_party: 'Focus on 3rd party licensed Disney pins (Loungefly, Pink a la Mode, Artland, BoxLunch, Hot Topic, FiGPiN) and any known counterfeit/scrapper warnings.',
      new_releases: 'Focus specifically on the newest and upcoming 2025-2026 Disney pin releases, monthly drop calendars, and park exclusives.',
      pricing:
        'Focus on finding exact real listings where collectors can see the actual pin photo and buy it (eBay active and sold listings, Mercari, Collect Random, Disney Pins Blog release posts, PinPics, Pin & Pop), plus original retail, current listing range, and recent sold prices.',
    };

    const [externalHits, catalogHits] = await Promise.all([
      searchExternalPinDatabases([cleanQuery]),
      Promise.resolve(searchServerCatalog([cleanQuery], 5)),
    ]);

    const liveContextLines = [...externalHits.slice(0, 10), ...catalogHits.slice(0, 4)]
      .map((h) => `- [${h.source}] ${h.title}${h.price ? ` (${h.price})` : ''}: ${h.snippet}`)
      .join('\n');

    const ai = getGeminiClient();
    const { interaction, usedFallback } = await createResilientInteraction(
      ai,
      {
        model: 'gemini-helium',
        system_instruction:
          'You are a concise, factual Disney pin catalog researcher. ALWAYS respond in English by default (translate any non-English foreign park release or seller details into natural English). Synthesize the verified live external database hits provided below along with your encyclopedic Disney pin knowledge to return accurate collector details: official pin name, set/series, release date/year, edition size/rarity, park or 3rd-party maker, original retail price, typical resell/recent sold prices, active places to buy, and any scrapper/fake warnings. Keep formatting clean and concise in plain text (3-6 short lines max).',
        input: `Disney pin lookup: "${cleanQuery}". ${focusMap[category] || focusMap.all}${
          liveContextLines ? `\n\nLive external Disney pin database results found:\n${liveContextLines}` : ''
        }`,
        tools: [{ type: 'google_search' }],
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
      },
      { groundedTimeoutMs: 5000, primaryTimeoutMs: 5000, fallbackWithoutTools: true, liteThinkingLevel: 'medium' }
    );

    const sourcesMap = new Map<string, { url: string; title: string }>();
    for (const hit of externalHits) {
      if (hit.url && !sourcesMap.has(hit.url)) {
        sourcesMap.set(hit.url, { url: hit.url, title: `${hit.title} (${hit.source})` });
      }
    }
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url && !sourcesMap.has(ann.url)) {
                sourcesMap.set(ann.url, {
                  url: ann.url,
                  title: ann.title || ann.url,
                });
              }
            }
          }
        }
      }
    }
    for (const direct of buildDirectPinSources(cleanQuery)) {
      if (!sourcesMap.has(direct.url) && sourcesMap.size < 10) {
        sourcesMap.set(direct.url, direct);
      }
    }

    const structuredHits = externalHits
      .filter((h) => Boolean(h.url && h.title))
      .slice(0, 8)
      .map((h) => ({
        title: h.title,
        url: h.url,
        source: h.source,
        price: h.price,
        imageUrl: h.imageUrl,
        snippet: h.snippet.slice(0, 140),
      }));

    const payload = {
      query: cleanQuery,
      summary: interaction.output_text?.trim() || 'No details found for this query.',
      hits: structuredHits,
      sources: Array.from(sourcesMap.values()).slice(0, 10),
      searchedAt: new Date().toISOString(),
    };

    pinSearchCache.set(cacheKey, {
      payload,
      expiresAt: Date.now() + (usedFallback ? 5 * 60 * 1000 : 15 * 60 * 1000),
    });
    res.json(payload);
  } catch (err) {
    console.error('Pin web search error:', err);
    const { status, message } = extractGeminiError(err);
    res.status(status).json({ error: message });
  }
});

interface VisualBrowsePinItem {
  id: string;
  title: string;
  imageUrl: string;
  source: string;
  price?: string;
  url: string;
  snippet?: string;
}

const visualBrowseCache = new Map<
  string,
  { payload: { query: string; page: number; hasMore: boolean; items: VisualBrowsePinItem[] }; expiresAt: number }
>();

app.post('/api/pin-visual-browse', async (req: Request, res: Response) => {
  try {
    const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const page = Math.max(0, Math.min(8, Number(req.body?.page ?? 0) || 0));
    const excludeSet = new Set<string>(
      Array.isArray(req.body?.excludeUrls)
        ? req.body.excludeUrls.filter((u: unknown): u is string => typeof u === 'string')
        : []
    );

    if (!rawQuery) {
      res.status(400).json({ error: 'Please provide a pin name, character, or keyword to browse photos.' });
      return;
    }

    const pinQuery = /\bpin\b/i.test(rawQuery) ? rawQuery : `${rawQuery} disney pin`;
    const cacheKey = `${pinQuery.toLowerCase()}::p${page}`;
    const cached = visualBrowseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      const filtered = cached.payload.items.filter(
        (it) => !excludeSet.has(it.imageUrl) && !excludeSet.has(it.url)
      );
      res.json({ ...cached.payload, items: filtered });
      return;
    }

    const serpApiKey = process.env.SERPAPI_API_KEY?.trim();

    const serpImagesPromise: Promise<VisualBrowsePinItem[]> = serpApiKey
      ? (async () => {
          try {
            const url = `https://serpapi.com/search.json?engine=google_images&q=${encodeURIComponent(
              pinQuery
            )}&ijn=${page}&num=24&safe=active&api_key=${encodeURIComponent(serpApiKey)}`;
            const r = await fetch(url, { signal: AbortSignal.timeout(5500) });
            if (!r.ok) return [];
            const data = (await r.json()) as {
              images_results?: Array<{
                position?: number;
                thumbnail?: string;
                original?: string;
                title?: string;
                source?: string;
                link?: string;
                price?: { value?: string };
              }>;
            };
            const list: VisualBrowsePinItem[] = [];
            for (const row of data.images_results || []) {
              const img = row.thumbnail || row.original || '';
              if (!img || !img.startsWith('https://')) continue;
              const title = (row.title || '').replace(/\s+/g, ' ').trim();
              if (!title) continue;
              list.push({
                id: `serp-img-${page}-${row.position ?? list.length}`,
                title: title.slice(0, 120),
                imageUrl: img,
                source: row.source || 'Google Images',
                price: row.price?.value || undefined,
                url: row.link || img,
              });
            }
            return list;
          } catch {
            return [];
          }
        })()
      : Promise.resolve([]);

    // On page 0 also blend live Disney pin databases (PinPics, Pin & Pop, Collect Random, Disney Pins Blog, eBay)
    const externalDbPromise: Promise<VisualBrowsePinItem[]> =
      page === 0
        ? searchExternalPinDatabases([pinQuery, rawQuery])
            .then((hits) =>
              hits
                .filter((h) => Boolean(h.imageUrl && h.imageUrl.startsWith('https://') && h.title))
                .map((h, idx) => ({
                  id: `ext-img-${idx}-${h.source.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
                  title: h.title.slice(0, 120),
                  imageUrl: h.imageUrl as string,
                  source: h.source,
                  price: h.price,
                  url: h.url,
                  snippet: h.snippet?.slice(0, 120),
                }))
            )
            .catch(() => [])
        : Promise.resolve([]);

    // Page > 0 fallback query variations across external stores when SerpAPI is absent or returns few results
    const pageVariantTerms = ['enamel pin', 'hidden mickey pin', 'limited edition pin', 'loungefly pin', 'disney parks pin'];
    const altDbPromise: Promise<VisualBrowsePinItem[]> =
      page > 0 && !serpApiKey
        ? searchExternalPinDatabases([`${rawQuery} ${pageVariantTerms[(page - 1) % pageVariantTerms.length]}`])
            .then((hits) =>
              hits
                .filter((h) => Boolean(h.imageUrl && h.imageUrl.startsWith('https://') && h.title))
                .map((h, idx) => ({
                  id: `ext-alt-${page}-${idx}`,
                  title: h.title.slice(0, 120),
                  imageUrl: h.imageUrl as string,
                  source: h.source,
                  price: h.price,
                  url: h.url,
                  snippet: h.snippet?.slice(0, 120),
                }))
            )
            .catch(() => [])
        : Promise.resolve([]);

    const [externalItems, serpItems, altItems] = await Promise.all([
      externalDbPromise,
      serpImagesPromise,
      altDbPromise,
    ]);

    const seenImg = new Set<string>();
    const seenTitle = new Set<string>();
    const merged: VisualBrowsePinItem[] = [];

    const verifiedSourceScore = (it: VisualBrowsePinItem): number => {
      const hay = `${it.source} ${it.url} ${it.imageUrl}`.toLowerCase();
      if (hay.includes('disneystore.com') || hay.includes('shopdisney.com')) return 6;
      if (hay.includes('pinvault community')) return 6;
      if (hay.includes('pinandpop') || hay.includes('pin & pop')) return 5;
      if (hay.includes('pintradingdb')) return 5;
      if (hay.includes('disneypinsblog')) return 4;
      if (hay.includes('collectrandom') || hay.includes('gopinpro')) return 3;
      return 1;
    };

    const allCandidates = [...externalItems, ...serpItems, ...altItems].sort(
      (a, b) => verifiedSourceScore(b) - verifiedSourceScore(a)
    );

    for (const item of allCandidates) {
      if (isNonPinMerchTitle(item.title, item.snippet || '')) continue;
      if (isWatermarkedPinPicsPhoto(item.imageUrl, item.source, item.url)) continue;
      const normImg = item.imageUrl.split('?')[0].toLowerCase();
      const normTitle = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!item.imageUrl || seenImg.has(normImg)) continue;
      if (normTitle && seenTitle.has(normTitle) && merged.length > 8) continue;
      seenImg.add(normImg);
      if (normTitle) seenTitle.add(normTitle);
      merged.push(item);
      if (merged.length >= 24) break;
    }

    const payload = {
      query: rawQuery,
      page,
      hasMore: Boolean(serpApiKey ? serpItems.length >= 8 : page < pageVariantTerms.length),
      items: merged,
    };

    if (merged.length > 0) {
      visualBrowseCache.set(cacheKey, {
        payload,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
    }

    const filtered = merged.filter((it) => !excludeSet.has(it.imageUrl) && !excludeSet.has(it.url));
    res.json({ ...payload, items: filtered });
  } catch (err) {
    console.error('Visual pin browse error:', err);
    res.status(500).json({ error: 'Unable to load more pin photos right now.' });
  }
});

// ============================================================================
// Shared Community Pin Database & Collector Cutout Photo Hosting
// Saves newly scanned authentic pins & verified cutout photos so EVERY user
// who scans or searches that pin gets its accurate info and real picture.
// ============================================================================

function sanitizeCommunityId(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  return cleaned || `comm-pin-${Date.now()}`;
}

function buildPublicUploadUrl(req: Request, fileName: string): string {
  const configuredOrigin = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configuredOrigin.startsWith('https://')) {
    return `${configuredOrigin}/uploads/community-pins/${fileName}`;
  }
  const host = (req.get('x-forwarded-host') || req.get('host') || '').trim();
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  if (host && proto === 'https') {
    return `https://${host}/uploads/community-pins/${fileName}`;
  }
  return `/uploads/community-pins/${fileName}`;
}

function isGenericPinTitle(title: string): boolean {
  const clean = title.trim().toLowerCase();
  if (clean.length < 4) return true;
  return /^(unknown|disney pin|scanned disney pin|scanned pin|saved pin|pin #?\d*|no physical pin|unidentified pin)$/i.test(
    clean
  );
}

async function hasTransparentCornersBuffer(buf: Buffer): Promise<boolean> {
  try {
    const { data, info } = await sharp(buf, { failOn: 'none' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels < 4 || info.width < 12 || info.height < 12) return false;
    const pts: Array<[number, number]> = [
      [1, 1],
      [info.width - 2, 1],
      [1, info.height - 2],
      [info.width - 2, info.height - 2],
      [Math.floor(info.width / 2), 1],
      [1, Math.floor(info.height / 2)],
    ];
    let transparent = 0;
    for (const [x, y] of pts) {
      const idx = (y * info.width + x) * info.channels + 3;
      if (data[idx] < 40) transparent += 1;
    }
    return transparent >= 4;
  } catch {
    return false;
  }
}

async function cropAndCutoutPinBuffer(rawBuf: Buffer): Promise<Buffer> {
  let workingBuf = await normalizeImageForCutout(rawBuf, 640);
  const alreadyTransparent = await hasTransparentCornersBuffer(workingBuf);

  if (!alreadyTransparent) {
    await acquireCutoutSlot();
    try {
      const inputBlob = new Blob([new Uint8Array(workingBuf)], { type: 'image/png' });
      const resultBlob = await removeBackground(inputBlob, {
        model: 'small',
        output: { format: 'image/png' },
      });
      workingBuf = Buffer.from(await resultBlob.arrayBuffer());
    } catch (cutErr) {
      console.warn('Server cutout fallback to normalized PNG:', cutErr);
    } finally {
      releaseCutoutSlot();
    }
  }

  // Tightly crop transparent margins and add a neat 10px transparent frame
  try {
    const trimmed = await sharp(workingBuf, { failOn: 'none' })
      .ensureAlpha()
      .trim({ threshold: 18 })
      .resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true })
      .extend({
        top: 10,
        bottom: 10,
        left: 10,
        right: 10,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png({ compressionLevel: 9, palette: false })
      .toBuffer();
    return trimmed;
  } catch {
    return sharp(workingBuf, { failOn: 'none' })
      .resize({ width: 620, height: 620, fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .png({ compressionLevel: 9, palette: false })
      .toBuffer();
  }
}

const ADMIN_EMAIL = 'lencaro83@gmail.com';
let cachedFirebaseProjectId: string | null = null;
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (cfg.projectId) {
        cachedFirebaseProjectId = cfg.projectId;
        return cfg.projectId;
      }
    }
  } catch {
    // ignore
  }
  return '';
}

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (cachedFirebaseCerts && cachedFirebaseCerts.expiresAt > Date.now()) {
    return cachedFirebaseCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(5000) }
  );
  if (!resp.ok) throw new Error('Unable to fetch Firebase auth certificates');
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60_000, Number(maxAgeMatch[1]) * 1000) : 3600_000;
  cachedFirebaseCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) and confirms
 * the caller is the verified app Admin (lencaro83@gmail.com).
 */
async function verifyAdminRequest(req: Request): Promise<{ isAdmin: boolean; email?: string; uid?: string }> {
  const authHeader = req.get('authorization') || '';
  const match = authHeader.match(/^Bearer\s+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+)$/);
  if (!match) return { isAdmin: false };
  const token = match[1];
  const projectId = getFirebaseProjectId();
  if (!projectId) return { isAdmin: false };

  try {
    const [rawHeader, rawPayload, rawSig] = token.split('.');
    const header = JSON.parse(Buffer.from(rawHeader, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return { isAdmin: false };

    const certs = await getFirebasePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return { isAdmin: false };

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${rawHeader}.${rawPayload}`);
    verifier.end();
    const sigBuf = Buffer.from(rawSig, 'base64url');
    if (!verifier.verify(pem, sigBuf)) return { isAdmin: false };

    const payload = JSON.parse(Buffer.from(rawPayload, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      email?: string;
      email_verified?: boolean;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== projectId ||
      payload.iss !== `https://securetoken.google.com/${projectId}` ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return { isAdmin: false };
    }

    const email = typeof payload.email === 'string' ? payload.email.toLowerCase().trim() : '';
    const isAdmin = payload.email_verified === true && email === ADMIN_EMAIL;
    return { isAdmin, email, uid: payload.sub };
  } catch {
    return { isAdmin: false };
  }
}

app.get('/api/community-pins', (_req: Request, res: Response) => {
  res.json({ pins: communityPinsStore });
});

app.post('/api/community-pins', async (req: Request, res: Response) => {
  try {
    const adminCheck = await verifyAdminRequest(req);
    const body = (req.body || {}) as {
      pin?: Record<string, unknown>;
      imageDataUrl?: string;
      officialDisneyStoreImageUrl?: string;
      verifiedDatabases?: string[];
      tripleVerified?: boolean;
      isFake?: boolean;
      allowPhotoReplace?: boolean;
    };

    if (body.isFake === true) {
      res.status(400).json({ error: 'Suspected fake or scrapper pins cannot be added to the shared database.' });
      return;
    }

    const rawPin = body.pin;
    if (!rawPin || typeof rawPin !== 'object') {
      res.status(400).json({ error: 'Missing pin payload.' });
      return;
    }

    const title = typeof rawPin.title === 'string' ? rawPin.title.trim().slice(0, 180) : '';
    if (isGenericPinTitle(title) || /\(unverified\)/i.test(title)) {
      res.status(400).json({ error: 'Pin title is too generic or unverified to publish to the shared database.' });
      return;
    }
    if (isNonPinMerchTitle(title)) {
      res.status(400).json({ error: 'Only physical pins can be added to the shared pin database.' });
      return;
    }

    const distinctVerifiedDbs = Array.isArray(body.verifiedDatabases)
      ? Array.from(new Set(body.verifiedDatabases.map((d) => String(d || '').trim()).filter(Boolean)))
      : [];
    const rawRelDate = typeof rawPin.releaseDate === 'string' ? rawPin.releaseDate.trim() : '';
    const hasVerifiedDate = Boolean(rawRelDate && rawRelDate.toLowerCase() !== 'unknown' && /(19[89]\d|20[0-2]\d)/.test(rawRelDate));
    const passesTripleVerify =
      body.tripleVerified === true && distinctVerifiedDbs.length >= 3 && hasVerifiedDate;

    // Only Admin OR a Triple-Verified scan (3+ independent pin trading databases + verified date) may add a new pin
    if (!adminCheck.isAdmin && !passesTripleVerify) {
      res.status(403).json({
        error:
          'Only the app admin can manually add pins, and scanned pins must be triple-verified across at least 3 external pin trading databases with a verified release date.',
      });
      return;
    }

    const normTitle = normalizeCommunityTitle(title);
    const incomingId = sanitizeCommunityId(String(rawPin.id || `comm-${Date.now()}`));

    // Look for an existing shared community entry by id OR normalized title
    const existingIdx = communityPinsStore.findIndex((p) => {
      const pId = String(p.id || '');
      const pNorm = normalizeCommunityTitle(String(p.title || ''));
      return pId === incomingId || (normTitle.length > 0 && pNorm === normTitle);
    });

    // Non-admin callers cannot overwrite existing pin cards in the shared database
    if (existingIdx >= 0 && !adminCheck.isAdmin) {
      res.json({ pin: communityPinsStore[existingIdx], alreadyExisted: true, photoSaved: false });
      return;
    }

    const targetId =
      existingIdx >= 0 ? sanitizeCommunityId(String(communityPinsStore[existingIdx].id || incomingId)) : incomingId;

    // 1) Prefer official Disney Store image when the accurate pin is on Disney Store (and crop out its background!)
    // 2) Otherwise crop out the background of the collector's authentic scan photo
    // 3) Strictly reject PinPics watermarked photos or unverified reseller URLs
    let hostedImageUrl = '';
    let photoSaved = false;
    let photoSourceLabel: 'official_disney_store' | 'collector_cutout' | null = null;

    const officialStoreUrl =
      typeof body.officialDisneyStoreImageUrl === 'string' &&
      isOfficialDisneyStoreImageUrl(body.officialDisneyStoreImageUrl.trim())
        ? body.officialDisneyStoreImageUrl.trim()
        : typeof rawPin.imageUrl === 'string' && isOfficialDisneyStoreImageUrl(rawPin.imageUrl.trim())
          ? rawPin.imageUrl.trim()
          : '';

    const rawDataUrl =
      typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim().startsWith('data:image/')
        ? body.imageDataUrl.trim()
        : typeof rawPin.imageUrl === 'string' && rawPin.imageUrl.trim().startsWith('data:image/')
          ? rawPin.imageUrl.trim()
          : '';

    const existingImageUrl =
      existingIdx >= 0 && typeof communityPinsStore[existingIdx].imageUrl === 'string'
        ? String(communityPinsStore[existingIdx].imageUrl)
        : '';

    const shouldWritePhoto =
      (Boolean(officialStoreUrl) || Boolean(rawDataUrl)) &&
      (!existingImageUrl || body.allowPhotoReplace === true || Boolean(officialStoreUrl));

    if (shouldWritePhoto) {
      let sourceBuf: Buffer | null = null;

      if (officialStoreUrl && !isWatermarkedPinPicsPhoto(officialStoreUrl)) {
        try {
          const imgRes = await fetch(officialStoreUrl, {
            signal: AbortSignal.timeout(6500),
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*',
            },
          });
          if (imgRes.ok) {
            const arrBuf = await imgRes.arrayBuffer();
            if (arrBuf.byteLength >= 512 && arrBuf.byteLength <= 8 * 1024 * 1024) {
              sourceBuf = Buffer.from(arrBuf);
              photoSourceLabel = 'official_disney_store';
            }
          }
        } catch (fetchErr) {
          console.warn('Official Disney Store image fetch skipped:', fetchErr);
        }
      }

      if (!sourceBuf && rawDataUrl) {
        try {
          const parsedBuf = parseRawImageToBuffer(rawDataUrl);
          if (parsedBuf.length <= 6 * 1024 * 1024) {
            sourceBuf = parsedBuf;
            photoSourceLabel = 'collector_cutout';
          }
        } catch (imgErr) {
          console.warn('Community pin photo parse skipped:', imgErr);
        }
      }

      if (sourceBuf) {
        try {
          const cleanCutoutPng = await cropAndCutoutPinBuffer(sourceBuf);
          const hashSuffix = crypto.createHash('sha1').update(cleanCutoutPng).digest('hex').slice(0, 8);
          const fileName = `${targetId}-${hashSuffix}.png`;
          fs.mkdirSync(COMMUNITY_UPLOADS_DIR, { recursive: true });
          fs.writeFileSync(path.join(COMMUNITY_UPLOADS_DIR, fileName), cleanCutoutPng);
          hostedImageUrl = buildPublicUploadUrl(req, fileName);
          photoSaved = true;
        } catch (cutErr) {
          console.warn('Community pin cutout save skipped:', cutErr);
        }
      }
    } else if (
      typeof rawPin.imageUrl === 'string' &&
      !isWatermarkedPinPicsPhoto(rawPin.imageUrl) &&
      (rawPin.imageUrl.startsWith('/uploads/community-pins/') ||
        rawPin.imageUrl.includes('/uploads/community-pins/'))
    ) {
      hostedImageUrl = rawPin.imageUrl.trim();
    }

    const clampNum = (v: unknown, min: number, max: number, fb: number) => {
      const n = typeof v === 'number' && Number.isFinite(v) ? v : fb;
      return Math.max(min, Math.min(max, n));
    };
    const validRarities = new Set(['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail']);
    const rarity = validRarities.has(String(rawPin.rarity)) ? String(rawPin.rarity) : 'Uncommon';
    const releaseYear = clampNum(rawPin.releaseYear, 1920, 2100, new Date().getFullYear());
    const retail = clampNum(rawPin.originalRetailPrice, 0, 100000, 19.99);
    const sold = clampNum(rawPin.lastSoldPrice, 0, 100000, retail);
    const resellLow = clampNum(rawPin.currentResellLow, 0, 100000, Math.max(1, Math.round(sold * 0.85)));
    const resellHigh = clampNum(rawPin.currentResellHigh, 0, 100000, Math.max(2, Math.round(sold * 1.2)));
    const characters = Array.isArray(rawPin.characters)
      ? rawPin.characters.map((c) => String(c || '').trim().slice(0, 80)).filter(Boolean).slice(0, 12)
      : [];

    const nowIso = new Date().toISOString();

    if (existingIdx >= 0) {
      const existing = communityPinsStore[existingIdx];
      const merged: Record<string, unknown> = {
        ...existing,
        pinNumber:
          existing.pinNumber && !String(existing.pinNumber).startsWith('SCN-') && existing.pinNumber !== 'Unknown'
            ? existing.pinNumber
            : String(rawPin.pinNumber || existing.pinNumber || 'Unknown').slice(0, 64),
        setName:
          existing.setName && existing.setName !== 'Scanned Collection'
            ? existing.setName
            : String(rawPin.setName || existing.setName || 'Community Scanned').slice(0, 140),
        releaseDate: String(existing.releaseDate || rawPin.releaseDate || `${releaseYear}`).slice(0, 40),
        editionType: String(existing.editionType || rawPin.editionType || 'Open Edition').slice(0, 80),
        park: String(existing.park || rawPin.park || 'Walt Disney World').slice(0, 100),
        movieOrShow: String(existing.movieOrShow || rawPin.movieOrShow || 'Disney Parks').slice(0, 120),
        characters:
          Array.isArray(existing.characters) && existing.characters.length > 0 ? existing.characters : characters,
        historySummary:
          String(existing.historySummary || '').length >= 20
            ? existing.historySummary
            : String(rawPin.historySummary || existing.historySummary || '').slice(0, 600),
        imageUrl: hostedImageUrl || existingImageUrl || undefined,
        updatedAt: nowIso,
      };
      communityPinsStore[existingIdx] = merged;
      persistCommunityPinsToDisk();
      cachedServerCatalog = null;
      res.json({ pin: merged, alreadyExisted: true, photoSaved });
      return;
    }

    const newRecord: Record<string, unknown> = {
      id: targetId,
      pinNumber: String(rawPin.pinNumber || `COM-${String(Date.now()).slice(-5)}`).slice(0, 64),
      pinventoryCode: String(rawPin.pinventoryCode || `PV-COM-${String(Date.now()).slice(-4)}`).slice(0, 64),
      title,
      category: rawPin.category === 'third_party' ? 'third_party' : 'official',
      manufacturer: String(rawPin.manufacturer || 'Disney Parks Official').slice(0, 100),
      approvedForParkTrading: rawPin.category !== 'third_party',
      setName: String(rawPin.setName || 'Community Verified').slice(0, 140),
      seriesWave: String(rawPin.seriesWave || 'Community Scan').slice(0, 100),
      releaseDate: String(rawPin.releaseDate || `${releaseYear}`).slice(0, 40),
      releaseYear,
      editionType: String(rawPin.editionType || 'Open Edition').slice(0, 80),
      editionSize: typeof rawPin.editionSize === 'number' ? rawPin.editionSize : null,
      rarity,
      park: String(rawPin.park || 'Walt Disney World').slice(0, 100),
      resort: String(rawPin.resort || 'None / Park-Wide').slice(0, 100),
      cruiseLine: String(rawPin.cruiseLine || 'None').slice(0, 80),
      attraction: String(rawPin.attraction || 'None').slice(0, 100),
      characters,
      movieOrShow: String(rawPin.movieOrShow || 'Disney Parks').slice(0, 120),
      mediaType: 'Movie',
      era: releaseYear >= 2020 ? '2020s' : releaseYear >= 2010 ? '2010s' : 'Classic',
      dimensions: String(rawPin.dimensions || 'Standard Pin').slice(0, 60),
      metalFinish: String(rawPin.metalFinish || 'Enamel Finish').slice(0, 60),
      backstamp: String(rawPin.backstamp || 'Community verified pin').slice(0, 180),
      postStyle: String(rawPin.postStyle || 'Standard clutch post').slice(0, 60),
      originalRetailPrice: retail,
      currentResellLow: resellLow,
      currentResellHigh: resellHigh,
      lastSoldPrice: sold,
      lastSoldDate: nowIso.slice(0, 10),
      priceHistory: [
        { date: 'Retail', price: retail },
        { date: 'Market', price: sold },
      ],
      recentSales: [],
      scrapperRisk: 'Low',
      fakeDetectionTips: Array.isArray(rawPin.fakeDetectionTips)
        ? rawPin.fakeDetectionTips.slice(0, 5).map(String)
        : ['Verify backstamp and enamel edges in person.'],
      authenticChecklist: Array.isArray(rawPin.authenticChecklist)
        ? rawPin.authenticChecklist.slice(0, 5).map(String)
        : ['Verified and shared via PinVault scanner.'],
      historySummary: String(rawPin.historySummary || 'Shared to PinVault database from collector scan.').slice(
        0,
        600
      ),
      sourceCatalogs:
        distinctVerifiedDbs.length > 0
          ? distinctVerifiedDbs.slice(0, 6)
          : photoSourceLabel === 'official_disney_store'
            ? ['Disney Store Official', 'PinVault Community']
            : ['PinVault Community'],
      tripleVerified: passesTripleVerify,
      verifiedDbCount: distinctVerifiedDbs.length,
      imageUrl: hostedImageUrl || undefined,
      isUserSubmitted: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    communityPinsStore = [newRecord, ...communityPinsStore].slice(0, 2000);
    persistCommunityPinsToDisk();
    cachedServerCatalog = null;

    res.json({ pin: newRecord, alreadyExisted: false, photoSaved, photoSource: photoSourceLabel });
  } catch (err) {
    console.error('Community pin publish error:', err);
    res.status(500).json({ error: 'Failed to publish pin to shared database.' });
  }
});

// Admin-only PATCH to apply approved info changes to any pin for everyone
app.patch('/api/community-pins/:id', async (req, res) => {
  try {
    const adminCheck = await verifyAdminRequest(req);
    if (!adminCheck.isAdmin) {
      res.status(403).json({ error: 'Admin authorization required to update database pins.' });
      return;
    }
    const targetId = sanitizeCommunityId(String(req.params.id || ''));
    if (!targetId) {
      res.status(400).json({ error: 'Invalid pin ID.' });
      return;
    }

    const patch = (req.body || {}) as Record<string, unknown>;
    const existingIdx = communityPinsStore.findIndex((p) => String(p.id || '') === targetId);
    const baseRecord: Record<string, unknown> =
      existingIdx >= 0
        ? communityPinsStore[existingIdx]
        : {
            ...(typeof patch.basePin === 'object' && patch.basePin ? (patch.basePin as Record<string, unknown>) : {}),
            id: targetId,
          };

    const nextTitle =
      typeof patch.title === 'string' && patch.title.trim().length >= 2
        ? patch.title.trim().slice(0, 180)
        : String(baseRecord.title || '').slice(0, 180);
    if (!nextTitle) {
      res.status(400).json({ error: 'Pin title is required.' });
      return;
    }

    const parsedYear =
      typeof patch.releaseYear === 'number' && Number.isFinite(patch.releaseYear) && patch.releaseYear >= 1920 && patch.releaseYear <= 2100
        ? Math.round(patch.releaseYear)
        : typeof baseRecord.releaseYear === 'number'
          ? baseRecord.releaseYear
          : new Date().getFullYear();

    const nextCharacters = Array.isArray(patch.characters)
      ? patch.characters.map((c) => String(c || '').trim().slice(0, 80)).filter(Boolean).slice(0, 12)
      : Array.isArray(baseRecord.characters)
        ? baseRecord.characters
        : [];

    const nowIso = new Date().toISOString();
    const updated: Record<string, unknown> = {
      ...baseRecord,
      id: targetId,
      title: nextTitle,
      pinNumber:
        typeof patch.pinNumber === 'string' && patch.pinNumber.trim()
          ? patch.pinNumber.trim().slice(0, 64)
          : String(baseRecord.pinNumber || 'Unknown').slice(0, 64),
      setName:
        typeof patch.setName === 'string' && patch.setName.trim()
          ? patch.setName.trim().slice(0, 140)
          : String(baseRecord.setName || 'Disney Pin Collection').slice(0, 140),
      releaseDate:
        typeof patch.releaseDate === 'string' && patch.releaseDate.trim()
          ? patch.releaseDate.trim().slice(0, 40)
          : String(baseRecord.releaseDate || `${parsedYear}`).slice(0, 40),
      releaseYear: parsedYear,
      editionType:
        typeof patch.editionType === 'string' && patch.editionType.trim()
          ? patch.editionType.trim().slice(0, 80)
          : String(baseRecord.editionType || 'Open Edition').slice(0, 80),
      park:
        typeof patch.park === 'string' && patch.park.trim()
          ? patch.park.trim().slice(0, 100)
          : String(baseRecord.park || 'Walt Disney World').slice(0, 100),
      movieOrShow:
        typeof patch.movieOrShow === 'string' && patch.movieOrShow.trim()
          ? patch.movieOrShow.trim().slice(0, 120)
          : String(baseRecord.movieOrShow || 'Disney Parks').slice(0, 120),
      characters: nextCharacters,
      historySummary:
        typeof patch.historySummary === 'string' && patch.historySummary.trim()
          ? patch.historySummary.trim().slice(0, 600)
          : String(baseRecord.historySummary || '').slice(0, 600),
      updatedAt: nowIso,
    };

    if (existingIdx >= 0) {
      communityPinsStore[existingIdx] = updated;
    } else {
      communityPinsStore = [updated, ...communityPinsStore].slice(0, 2000);
    }
    persistCommunityPinsToDisk();
    cachedServerCatalog = null;
    res.json({ pin: updated });
  } catch (err) {
    console.error('Admin pin patch error:', err);
    res.status(500).json({ error: 'Failed to update pin.' });
  }
});

// Admin-only DELETE to remove inaccurate pins from the shared database
app.delete('/api/community-pins/:id', async (req, res) => {
  try {
    const adminCheck = await verifyAdminRequest(req);
    if (!adminCheck.isAdmin) {
      res.status(403).json({ error: 'Admin authorization required to delete database pins.' });
      return;
    }
    const targetId = sanitizeCommunityId(String(req.params.id || ''));
    const existingIdx = communityPinsStore.findIndex((p) => String(p.id || '') === targetId);
    if (existingIdx < 0) {
      res.json({ deleted: false, id: targetId });
      return;
    }

    const removed = communityPinsStore[existingIdx];
    communityPinsStore.splice(existingIdx, 1);
    persistCommunityPinsToDisk();
    cachedServerCatalog = null;

    // Safely remove local uploaded PNG if it lives strictly inside COMMUNITY_UPLOADS_DIR
    const imgUrl = typeof removed.imageUrl === 'string' ? removed.imageUrl : '';
    const matchFile = imgUrl.match(/\/uploads\/community-pins\/([a-zA-Z0-9._-]+\.png)$/);
    if (matchFile) {
      const candidatePath = path.resolve(COMMUNITY_UPLOADS_DIR, matchFile[1]);
      if (candidatePath.startsWith(path.resolve(COMMUNITY_UPLOADS_DIR) + path.sep) && fs.existsSync(candidatePath)) {
        try {
          fs.unlinkSync(candidatePath);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    res.json({ deleted: true, id: targetId });
  } catch (err) {
    console.error('Admin pin delete error:', err);
    res.status(500).json({ error: 'Failed to delete pin.' });
  }
});

interface GroundedListingItem {
  title: string;
  price: string;
  marketplace: string;
  condition?: string;
  buyingFormat?: string;
  shipping?: string;
  location?: string;
  seller?: string;
  urgency?: string;
  soldDate?: string;
  imageUrl?: string;
  url: string;
}

interface PinPhotoPage {
  title: string;
  source: string;
  url: string;
  imageUrl?: string;
}

interface PinListingsPayload {
  query: string;
  activeListings: GroundedListingItem[];
  soldListings: GroundedListingItem[];
  photoPages: PinPhotoPage[];
  sources: Array<{ url: string; title: string }>;
  note: string;
  fetchedAt: string;
}

const listingsCache = new Map<string, { payload: PinListingsPayload; expiresAt: number }>();
const ogImageCache = new Map<string, { imageUrl?: string; expiresAt: number }>();

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host === '127.0.0.1' ||
      host === '::1' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchOgImagePreview(pageUrl: string): Promise<string | undefined> {
  if (!isSafePublicUrl(pageUrl)) return undefined;
  // Skip marketplaces known to block automated preview fetches with 403/bot checks
  try {
    const host = new URL(pageUrl).hostname.toLowerCase();
    if (/ebay\.|mercari\.|poshmark\.|etsy\.|whatnot\.|depop\./.test(host)) {
      return undefined;
    }
  } catch {
    return undefined;
  }

  const cached = ogImageCache.get(pageUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.imageUrl;
  }

  try {
    const resp = await fetch(pageUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(2800),
      headers: { Accept: 'text/html' },
    });
    if (!resp.ok) {
      ogImageCache.set(pageUrl, { imageUrl: undefined, expiresAt: Date.now() + 60 * 60 * 1000 });
      return undefined;
    }
    const ct = resp.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('text/html')) {
      ogImageCache.set(pageUrl, { imageUrl: undefined, expiresAt: Date.now() + 60 * 60 * 1000 });
      return undefined;
    }
    const html = (await resp.text()).slice(0, 120_000);
    const patterns = [
      /<meta[^>]+property=["']og:image:secure_url["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image:secure_url["']/i,
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
    ];
    let found: string | undefined;
    for (const re of patterns) {
      const m = html.match(re);
      if (m?.[1]) {
        const normalized = m[1].trim().replace(/^http:\/\//i, 'https://');
        if (isSafePublicUrl(normalized)) {
          found = normalized;
          break;
        }
      }
    }
    ogImageCache.set(pageUrl, { imageUrl: found, expiresAt: Date.now() + 60 * 60 * 1000 });
    return found;
  } catch {
    ogImageCache.set(pageUrl, { imageUrl: undefined, expiresAt: Date.now() + 15 * 60 * 1000 });
    return undefined;
  }
}

function parseJsonFromModelText(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function cleanOptString(val: unknown): string | undefined {
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function normalizeListingItems(
  raw: unknown,
  allowedUrls: Set<string>,
  fallbackMarketplace: string
): GroundedListingItem[] {
  if (!Array.isArray(raw)) return [];
  const out: GroundedListingItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const url = safeHttpsUrl(obj.url);
    if (!title || !url) continue;
    // Keep only real grounded URLs when citations are present so zero fabricated links ever appear
    if (allowedUrls.size > 0 && !allowedUrls.has(url)) continue;
    out.push({
      title,
      price: cleanOptString(obj.price) || 'See listing',
      marketplace: cleanOptString(obj.marketplace) || fallbackMarketplace,
      condition: cleanOptString(obj.condition),
      buyingFormat: cleanOptString(obj.buyingFormat),
      shipping: cleanOptString(obj.shipping),
      location: cleanOptString(obj.location),
      seller: cleanOptString(obj.seller),
      urgency: cleanOptString(obj.urgency),
      soldDate: cleanOptString(obj.soldDate),
      url,
    });
  }
  return out;
}

app.post('/api/pin-listings', async (req: Request, res: Response) => {
  try {
    const { query, title, sourceUrl, forceRefresh = false } = req.body ?? {};
    const searchQuery =
      typeof query === 'string' && query.trim()
        ? query.trim()
        : typeof title === 'string'
          ? title.trim()
          : '';
    if (!searchQuery) {
      res.status(400).json({ error: 'Missing pin query.' });
      return;
    }

    const cacheKey = searchQuery.toLowerCase();
    const cached = listingsCache.get(cacheKey);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    // Always query Disney Pins Blog live store + release articles in parallel (200ms, unlimited)
    const dpbPromise = searchDisneyPinsBlogLive([searchQuery]);

    const ai = getGeminiClient();
    let interaction: InteractionResult | null = null;
    let groundedUnavailable = false;
    try {
      if (Date.now() < searchGroundingCooldownUntil) {
        groundedUnavailable = true;
      } else {
        const resObj = await createResilientInteraction(
          ai,
          {
            model: 'gemini-helium',
            system_instruction:
              'You find real, live online listings and official release pages for Disney enamel pins using Google Search. ALWAYS write every title, condition, buyingFormat, shipping, location, urgency, and note in English by default (translate non-English foreign listings into clear English while preserving official pin names), and strongly prefer US English listings on ebay.com and mercari.com. NEVER invent, estimate, or guess URLs, prices, sellers, shipping, ratings, or listings—only include exact facts and URLs returned by Google Search. Omit any optional field that was not explicitly shown in the search results. Respond ONLY with a valid JSON object (no markdown commentary) with keys: activeListings (array of {title, price, marketplace, condition, buyingFormat, shipping, location, seller, urgency, url}), soldListings (array of {title, price, marketplace, condition, shipping, seller, soldDate, url}), photoPages (array of {title, source, url}), and note (short 1-sentence summary of availability/price range). Leave arrays empty if none were returned by search.',
            input: `Find exact current active listings to buy (eBay, Mercari, Poshmark, collector shops), recently sold listings (eBay sold), and official photo/release pages (Disney Pins Blog, PinPics, Pin & Pop, ParkBound) for this Disney pin: "${searchQuery}". Include condition (e.g. Brand New), buyingFormat (e.g. Buy It Now), shipping, location, seller handle/rating, or urgency (e.g. Last one / watchers) ONLY when explicitly present in the search result. Return strictly JSON.`,
            tools: [{ type: 'google_search' }],
            store: false,
            generation_config: {
              thinking_level: 'low',
            },
          },
          { groundedTimeoutMs: 6500, fallbackWithoutTools: false }
        );
        interaction = resObj.interaction;
      }
    } catch (groundErr) {
      if (isRetryableGeminiError(groundErr)) {
        groundedUnavailable = true;
      } else {
        throw groundErr;
      }
    }

    const dpbHits = await dpbPromise;

    const sourcesMap = new Map<string, { url: string; title: string }>();
    for (const hit of dpbHits) {
      if (hit.url && !sourcesMap.has(hit.url)) {
        sourcesMap.set(hit.url, { url: hit.url, title: hit.title });
      }
    }
    for (const step of interaction?.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                const valid = safeHttpsUrl(ann.url);
                if (valid && !sourcesMap.has(valid)) {
                  sourcesMap.set(valid, {
                    url: valid,
                    title: ann.title || valid,
                  });
                }
              }
            }
          }
        }
      }
    }

    const allowedUrls = new Set(sourcesMap.keys());
    const parsed = interaction?.output_text ? parseJsonFromModelText(interaction.output_text) : null;

    let activeListings = normalizeListingItems(parsed?.activeListings, allowedUrls, 'Marketplace');
    let soldListings = normalizeListingItems(parsed?.soldListings, allowedUrls, 'eBay');
    let photoPages: PinPhotoPage[] = [];

    if (Array.isArray(parsed?.photoPages)) {
      for (const item of parsed.photoPages) {
        if (!item || typeof item !== 'object') continue;
        const obj = item as Record<string, unknown>;
        const url = safeHttpsUrl(obj.url);
        const pageTitle = typeof obj.title === 'string' ? obj.title.trim() : '';
        if (!url || !pageTitle) continue;
        if (allowedUrls.size > 0 && !allowedUrls.has(url)) continue;
        photoPages.push({
          title: pageTitle,
          source:
            typeof obj.source === 'string' && obj.source.trim()
              ? obj.source.trim()
              : new URL(url).hostname.replace(/^www\./, ''),
          url,
        });
      }
    }

    // Ensure the pin's known official release page (when provided by catalog) appears under Photo Pages
    const validSourceUrl = safeHttpsUrl(sourceUrl);
    if (validSourceUrl && !photoPages.some((p) => p.url === validSourceUrl)) {
      try {
        const host = new URL(validSourceUrl).hostname.replace(/^www\./, '');
        photoPages.unshift({
          title: `${searchQuery} — Official Release Post`,
          source: host,
          url: validSourceUrl,
        });
      } catch {
        // ignore invalid URL
      }
    }

    // If the model returned fewer structured matches than real grounded URLs, surface the remaining real citations cleanly.
    const usedUrls = new Set([
      ...activeListings.map((i) => i.url),
      ...soldListings.map((i) => i.url),
      ...photoPages.map((i) => i.url),
    ]);
    for (const src of sourcesMap.values()) {
      if (usedUrls.has(src.url)) continue;
      let host = src.url;
      try {
        host = new URL(src.url).hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }
      if (/ebay\.|mercari\.|poshmark\.|etsy\.|whatnot\.|depop\./i.test(host)) {
        activeListings.push({
          title: src.title || searchQuery,
          price: 'See price',
          marketplace: host.includes('ebay.')
            ? 'eBay'
            : host.includes('mercari.')
              ? 'Mercari'
              : host.includes('poshmark.')
                ? 'Poshmark'
                : host,
          url: src.url,
        });
      } else {
        photoPages.push({
          title: src.title || host,
          source: host,
          url: src.url,
        });
      }
    }

    // Inject real live hits across Collect Random, eBay, Mercari, BoxLunch, Hot Topic, PinPics, Pin & Pop, WorthPoint, and Shopify stores
    for (const hit of dpbHits) {
      if (hit.source === 'WorthPoint Archive') {
        if (!soldListings.some((i) => i.url === hit.url)) {
          soldListings.push({
            title: hit.title,
            price: hit.price || 'Sold archive',
            marketplace: 'WorthPoint',
            imageUrl: hit.imageUrl,
            url: hit.url,
          });
        }
      } else if (hit.kind === 'product' && !activeListings.some((i) => i.url === hit.url)) {
        activeListings.push({
          title: hit.title,
          price: hit.price || 'See price',
          marketplace: hit.source,
          buyingFormat: /ebay|mercari|poshmark/i.test(hit.source) ? 'Marketplace Listing' : 'Direct Store',
          imageUrl: hit.imageUrl,
          url: hit.url,
        });
      } else if ((hit.kind === 'article' || hit.kind === 'catalog') && !photoPages.some((p) => p.url === hit.url)) {
        photoPages.push({
          title: hit.title,
          source: hit.source,
          imageUrl: hit.imageUrl,
          url: hit.url,
        });
      }
    }

    // Always include direct verified marketplace search links so buyers can compare live prices across eBay & Mercari
    const qEncoded = encodeURIComponent(`${searchQuery} disney pin`);
    if (activeListings.length === 0) {
      activeListings.push(
        {
          title: `Live eBay Listings — ${searchQuery}`,
          price: 'Live prices',
          marketplace: 'eBay',
          buyingFormat: 'Buy It Now & Auctions',
          url: `https://www.ebay.com/sch/i.html?_nkw=${qEncoded}`,
        },
        {
          title: `Live Mercari Listings — ${searchQuery}`,
          price: 'Live prices',
          marketplace: 'Mercari',
          buyingFormat: 'Collector Listings',
          url: `https://www.mercari.com/search/?keyword=${qEncoded}`,
        }
      );
    }
    if (soldListings.length === 0) {
      soldListings.push({
        title: `eBay Completed & Sold Comps — ${searchQuery}`,
        price: 'Sold history',
        marketplace: 'eBay Sold',
        url: `https://www.ebay.com/sch/i.html?_nkw=${qEncoded}&LH_Sold=1&LH_Complete=1`,
      });
    }
    if (photoPages.length === 0) {
      photoPages.push(
        {
          title: `${searchQuery} — Google Pin Photos`,
          source: 'google.com',
          url: `https://www.google.com/search?tbm=isch&q=${qEncoded}`,
        },
        {
          title: `${searchQuery} — PinPics Catalog Search`,
          source: 'pinpics.com',
          url: `https://www.pinpics.com/pins?search=${encodeURIComponent(searchQuery)}`,
        }
      );
    }

    activeListings = activeListings.slice(0, 8);
    soldListings = soldListings.slice(0, 6);
    photoPages = photoPages.slice(0, 8);

    // Only fetch Open Graph preview images for pages that do not already have a thumbnail
    await Promise.all(
      photoPages.map(async (page) => {
        if (page.imageUrl) return;
        const og = await fetchOgImagePreview(page.url);
        if (og) page.imageUrl = og;
      })
    );
    await Promise.all(
      activeListings.slice(0, 4).map(async (item) => {
        if (item.imageUrl) return;
        const og = await fetchOgImagePreview(item.url);
        if (og) item.imageUrl = og;
      })
    );

    const liveFoundCount = dpbHits.length;
    const payload: PinListingsPayload = {
      query: searchQuery,
      activeListings,
      soldListings,
      photoPages,
      sources:
        sourcesMap.size > 0
          ? Array.from(sourcesMap.values()).slice(0, 12)
          : buildDirectPinSources(searchQuery),
      note:
        typeof parsed?.note === 'string' && parsed.note.trim()
          ? parsed.note.trim()
          : liveFoundCount > 0
            ? `Found ${liveFoundCount} live matches across Disney pin stores, catalogs, and web marketplaces.`
            : 'Direct live eBay, Mercari, and photo catalog links are ready below.',
      fetchedAt: new Date().toISOString(),
    };

    listingsCache.set(cacheKey, {
      payload,
      expiresAt: Date.now() + (groundedUnavailable ? 2 * 60 * 1000 : 30 * 60 * 1000),
    });
    res.json(payload);
  } catch (err) {
    console.error('Pin listings error:', err);
    const { status, message } = extractGeminiError(err);
    res.status(status).json({ error: message });
  }
});

const BOARD_SCAN_SCHEMA = {
  type: 'object',
  properties: {
    boardSummary: { type: 'string', description: 'Short 1-sentence summary of the pin board including whether any suspected fakes/scrappers were spotted.' },
    pins: {
      type: 'array',
      description: 'Every distinct enamel pin clearly visible on the board (up to 40).',
      items: {
        type: 'object',
        properties: {
          box_2d: {
            type: 'array',
            items: { type: 'number' },
            description: 'Tight bounding box around this single pin in [ymin, xmin, ymax, xmax] normalized from 0 to 1000.',
          },
          pinName: { type: 'string', description: 'Best descriptive or official pin title in English.' },
          setName: { type: 'string', description: 'Series or set name if recognizable, else empty string.' },
          franchise: { type: 'string', description: 'Movie, TV show, or park franchise.' },
          characters: { type: 'array', items: { type: 'string' }, description: 'Every recognizable Disney character on this pin.' },
          manufacturer: { type: 'string', description: 'Disney Parks Official, Loungefly, Pink a la Mode, etc., or Unknown.' },
          pinCategory: { type: 'string', enum: ['official', 'third_party', 'unknown'] },
          releaseDate: { type: 'string', description: 'Release date if known (e.g. 2024-03, May 2023, or 2019), else empty string.' },
          releaseYear: { type: 'number', description: 'Estimated release year or 0 if unknown.' },
          editionType: { type: 'string', description: 'Edition type/size such as Open Edition, Limited Release, LE 2500, Hidden Mickey, Chaser, Blind Box, or Unknown.' },
          park: { type: 'string', description: 'Release park/resort/cruise line/retailer (e.g. Walt Disney World, Disneyland Resort, EPCOT, Disney Cruise Line, Tokyo DisneySea, Online / Retail, or Unknown).' },
          rarity: { type: 'string', enum: ['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'] },
          verdict: { type: 'string', enum: ['authentic', 'suspicious', 'likely_fake', 'uncertain'] },
          confidence: { type: 'number', description: 'Confidence 0 to 100.' },
          fakeReasons: {
            type: 'array',
            items: { type: 'string' },
            description: 'Specific counterfeit/scrapper flaws seen on THIS pin (enamel dips, wrong colors, thick/muddy metal lines, distorted Hidden Mickey, cloudy/dull finish, known mass-faked lanyard pin with flaws). Empty array if authentic.',
          },
          estimatedRetailPrice: { type: 'string', description: 'Estimated retail price in USD, e.g. $14.99.' },
          estimatedLastSold: { type: 'string', description: 'Estimated typical sold value in USD, e.g. $22.00.' },
          quickNote: { type: 'string', description: 'One concise identification or authenticity tip.' },
          visibleText: { type: 'string', description: 'Any readable text, logo, or year printed on this pin, else empty string.' },
          metalFinish: { type: 'string', description: 'e.g. Gold, Silver, Black Nickel, Rose Gold, or Unknown.' },
          distinctiveColors: {
            type: 'array',
            items: { type: 'string' },
            description: '2-4 dominant enamel colors.',
          },
          pinShape: { type: 'string', description: 'e.g. Circle, Shield, Castle, Mickey Head, Character Cutout, Window.' },
        },
        required: [
          'box_2d',
          'pinName',
          'setName',
          'franchise',
          'characters',
          'manufacturer',
          'pinCategory',
          'releaseDate',
          'releaseYear',
          'editionType',
          'park',
          'rarity',
          'verdict',
          'confidence',
          'fakeReasons',
          'estimatedRetailPrice',
          'estimatedLastSold',
          'quickNote',
          'visibleText',
          'metalFinish',
          'distinctiveColors',
          'pinShape',
        ],
      },
    },
  },
  required: ['boardSummary', 'pins'],
};

function boxIoU(a: [number, number, number, number], b: [number, number, number, number]): number {
  const interY1 = Math.max(a[0], b[0]);
  const interX1 = Math.max(a[1], b[1]);
  const interY2 = Math.min(a[2], b[2]);
  const interX2 = Math.min(a[3], b[3]);
  const interH = Math.max(0, interY2 - interY1);
  const interW = Math.max(0, interX2 - interX1);
  const interArea = interH * interW;
  if (interArea <= 0) return 0;
  const areaA = Math.max(1, (a[2] - a[0]) * (a[3] - a[1]));
  const areaB = Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));
  return interArea / (areaA + areaB - interArea);
}

app.post('/api/scan-board', async (req: Request, res: Response) => {
  try {
    const { imageBase64, mimeType } = req.body ?? {};
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      res.status(400).json({ error: 'Missing pin board image.' });
      return;
    }

    const board = await normalizeImageForVision(imageBase64, 1600, 84);
    const ai = getGeminiClient();
    const { interaction } = await createResilientInteraction(
      ai,
      {
        model: 'gemini-helium',
        system_instruction:
          'You are an expert Disney pin trading authenticator and fast, high-precision computer-vision detector. ALWAYS write every field in English by default (translate non-English park text into English). Scan the pin board row-by-row from top-left to bottom-right so NO pin is missed (up to 40 pins). Do NOT box blank corkboard, pin backs, lanyards without pins, stickers, or coins. For each enamel pin, output a tight [ymin, xmin, ymax, xmax] box_2d (0..1000) AND populate complete collector details strictly from what is visible: pinName, setName, characters, releaseDate, releaseYear, editionType (e.g. Open Edition, LE 2500, Limited Release, Hidden Mickey, Chaser), park, rarity, visibleText, metalFinish, distinctiveColors, and pinShape. CRITICAL FAKE/SCRAPPER CHECK: Actively inspect every pin for counterfeit/scrapper warning signs—concave/dipped soft enamel, dull/brush-streaked finish, wrong/muddy character paint colors, thick or bleeding metal borders, warped/squished Hidden Mickey silver icons, rough edge flashing, or heavily counterfeited starter/Hidden Mickey board pins showing flaws. Mark clearly flawed pins as "likely_fake" and borderline/high-risk pins needing backstamp verification as "suspicious", listing the exact visual reasons in fakeReasons. Only mark "authentic" when enamel, colors, and metal linework look crisp and clean. Return strictly JSON matching the schema.',
        input: [
          {
            type: 'image',
            mime_type: board.mimeType,
            data: board.data,
          },
          {
            type: 'text',
            text: 'Detect every distinct Disney enamel pin on this board row-by-row (up to 40). For each pin give tight box_2d [ymin, xmin, ymax, xmax] (0..1000), full collector details (pinName, characters, releaseDate, releaseYear, editionType, park where released, setName, rarity), visibleText, shape/metal/colors, AND inspect carefully for fake/scrapper pins (verdict + fakeReasons). Do not duplicate any pin.',
          },
        ],
        store: false,
        generation_config: {
          thinking_level: 'medium',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: BOARD_SCAN_SCHEMA,
        },
      },
      {
        primaryTimeoutMs: 18000,
        liteThinkingLevel: 'medium',
      }
    );

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Empty response from board scanner.' });
      return;
    }

    const parsed = JSON.parse(rawText) as {
      boardSummary?: string;
      pins?: Array<Record<string, unknown>>;
    };

    const validRarities = new Set(['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail']);
    const rawSanitized = (Array.isArray(parsed.pins) ? parsed.pins : [])
      .map((p, idx) => {
        const rawBox = Array.isArray(p.box_2d) ? p.box_2d.map(Number) : [];
        if (rawBox.length !== 4 || rawBox.some((n) => !Number.isFinite(n))) return null;
        const ymin = Math.max(0, Math.min(990, rawBox[0]));
        const xmin = Math.max(0, Math.min(990, rawBox[1]));
        const ymax = Math.max(ymin + 12, Math.min(1000, rawBox[2]));
        const xmax = Math.max(xmin + 12, Math.min(1000, rawBox[3]));
        // Filter out implausibly huge full-board boxes (>85% of image area)
        if ((ymax - ymin) * (xmax - xmin) > 850_000) return null;
        const yr = Number(p.releaseYear);
        const relDate = typeof p.releaseDate === 'string' ? p.releaseDate.trim() : '';
        return {
          id: `board-det-${Date.now()}-${idx}`,
          index: idx + 1,
          box2d: [ymin, xmin, ymax, xmax] as [number, number, number, number],
          pinName: typeof p.pinName === 'string' && p.pinName.trim() ? p.pinName.trim() : `Pin #${idx + 1}`,
          setName: typeof p.setName === 'string' ? p.setName.trim() : '',
          franchise: typeof p.franchise === 'string' && p.franchise.trim() ? p.franchise.trim() : 'Disney Parks',
          characters: Array.isArray(p.characters)
            ? p.characters.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
            : [],
          manufacturer:
            typeof p.manufacturer === 'string' && p.manufacturer.trim() ? p.manufacturer.trim() : 'Unknown',
          pinCategory:
            p.pinCategory === 'official' || p.pinCategory === 'third_party' ? p.pinCategory : 'unknown',
          releaseDate: relDate,
          releaseYear: Number.isFinite(yr) && yr >= 1990 && yr <= 2030 ? Math.round(yr) : null,
          editionType: typeof p.editionType === 'string' ? p.editionType.trim() : '',
          park: typeof p.park === 'string' ? p.park.trim() : '',
          rarity: typeof p.rarity === 'string' && validRarities.has(p.rarity) ? p.rarity : 'Uncommon',
          verdict:
            p.verdict === 'authentic' || p.verdict === 'suspicious' || p.verdict === 'likely_fake'
              ? p.verdict
              : 'uncertain',
          confidence: Number.isFinite(Number(p.confidence))
            ? Math.max(0, Math.min(100, Math.round(Number(p.confidence))))
            : 50,
          fakeReasons: Array.isArray(p.fakeReasons)
            ? p.fakeReasons.filter((r): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 4)
            : [],
          estimatedRetailPrice:
            typeof p.estimatedRetailPrice === 'string' && p.estimatedRetailPrice.trim()
              ? p.estimatedRetailPrice.trim()
              : '$14.99',
          estimatedLastSold:
            typeof p.estimatedLastSold === 'string' && p.estimatedLastSold.trim()
              ? p.estimatedLastSold.trim()
              : '$18.00',
          quickNote: typeof p.quickNote === 'string' ? p.quickNote.trim() : '',
          visibleText: typeof p.visibleText === 'string' ? p.visibleText.trim() : '',
          metalFinish: typeof p.metalFinish === 'string' ? p.metalFinish.trim() : '',
          distinctiveColors: Array.isArray(p.distinctiveColors)
            ? p.distinctiveColors.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
            : [],
          pinShape: typeof p.pinShape === 'string' ? p.pinShape.trim() : '',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // Non-Maximum Suppression: remove duplicate overlapping boxes around the same pin
    const byConfidence = [...rawSanitized].sort((a, b) => b.confidence - a.confidence);
    const deduped: typeof rawSanitized = [];
    for (const candidate of byConfidence) {
      const overlapsExisting = deduped.some((kept) => boxIoU(kept.box2d, candidate.box2d) > 0.56);
      if (!overlapsExisting) deduped.push(candidate);
    }

    // Re-order naturally top-to-bottom rows, left-to-right for clean numbering
    deduped.sort((a, b) => {
      const rowA = Math.round(a.box2d[0] / 80);
      const rowB = Math.round(b.box2d[0] / 80);
      if (rowA !== rowB) return rowA - rowB;
      return a.box2d[1] - b.box2d[1];
    });

    const sanitizedPins = deduped.slice(0, 40).map((item, idx) => ({
      ...item,
      index: idx + 1,
    }));

    res.json({
      boardSummary: parsed.boardSummary || `Detected ${sanitizedPins.length} pins on this board.`,
      pins: sanitizedPins,
      analyzedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Board scan error:', err);
    const { status, message } = extractGeminiError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/pin-identify-lookup', async (req: Request, res: Response) => {
  try {
    const {
      imageBase64,
      croppedPinBase64,
      backImageBase64,
      hintName,
      hintSet,
      hintFranchise,
      hintCharacters,
      hintText,
      hintVisualClues,
      hintMetalFinish,
      hintShape,
      hintColors,
      hintPark,
      hintEdition,
      hintReleaseDate,
      hintVerdict,
      fastMode = false,
    } = req.body ?? {};
    const querySeed = [hintName, hintSet, hintFranchise, hintText]
      .filter((s) => typeof s === 'string' && s.trim())
      .join(' ');
    if (!querySeed && (!imageBase64 || typeof imageBase64 !== 'string')) {
      res.status(400).json({ error: 'Provide a pin photo or name to look up.' });
      return;
    }

    const contentBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    // Prefer tight distraction-free cutout-on-white close-up first when available so small pins fill 90% of the frame!
    let normalizedFront: Awaited<ReturnType<typeof normalizeImageForVision>> | null = null;
    if (typeof croppedPinBase64 === 'string' && croppedPinBase64.trim()) {
      try {
        normalizedFront = await normalizeImageForVision(croppedPinBase64, 1024, 84);
        contentBlocks.push({
          type: 'image',
          mime_type: normalizedFront.mimeType,
          data: normalizedFront.data,
        });
      } catch {
        normalizedFront = null;
      }
    }

    if (typeof imageBase64 === 'string' && imageBase64.trim()) {
      const normalizedOrig = await normalizeImageForVision(imageBase64, 1024, 84);
      if (!normalizedFront) {
        normalizedFront = normalizedOrig;
        contentBlocks.push({
          type: 'image',
          mime_type: normalizedOrig.mimeType,
          data: normalizedOrig.data,
        });
      } else {
        // Also attach original context photo in case cutout trimmed a tiny outer detail
        contentBlocks.push({
          type: 'image',
          mime_type: normalizedOrig.mimeType,
          data: normalizedOrig.data,
        });
      }
    }

    if (typeof backImageBase64 === 'string' && backImageBase64.trim()) {
      const normalizedBack = await normalizeImageForVision(backImageBase64, 1024, 84);
      contentBlocks.push({
        type: 'image',
        mime_type: normalizedBack.mimeType,
        data: normalizedBack.data,
      });
    }

    const extraHints: string[] = [];
    if (typeof hintName === 'string' && hintName.trim()) extraHints.push(`Initial guess: "${hintName.trim()}"`);
    if (typeof hintSet === 'string' && hintSet.trim()) extraHints.push(`Set: ${hintSet.trim()}`);
    if (typeof hintFranchise === 'string' && hintFranchise.trim()) extraHints.push(`Franchise: ${hintFranchise.trim()}`);
    if (Array.isArray(hintCharacters) && hintCharacters.length) extraHints.push(`Characters: ${hintCharacters.join(', ')}`);
    if (typeof hintReleaseDate === 'string' && hintReleaseDate.trim() && hintReleaseDate.trim().toLowerCase() !== 'unknown') {
      const hintYear = hintReleaseDate.trim().match(/(19[89]\d|20[0-2]\d)/)?.[1];
      const textHasYear = typeof hintText === 'string' && hintYear ? hintText.includes(hintYear) : false;
      if (textHasYear) {
        extraHints.push(`Year visibly printed on pin: ${hintReleaseDate.trim()}`);
      }
    }
    if (typeof hintEdition === 'string' && hintEdition.trim()) extraHints.push(`Edition clue: ${hintEdition.trim()}`);
    if (typeof hintPark === 'string' && hintPark.trim()) extraHints.push(`Park clue: ${hintPark.trim()}`);
    if (typeof hintText === 'string' && hintText.trim()) extraHints.push(`Visible text/codes: "${hintText.trim()}"`);
    if (typeof hintShape === 'string' && hintShape.trim()) extraHints.push(`Shape: ${hintShape.trim()}`);
    if (typeof hintMetalFinish === 'string' && hintMetalFinish.trim()) extraHints.push(`Metal: ${hintMetalFinish.trim()}`);
    if (Array.isArray(hintColors) && hintColors.length) extraHints.push(`Colors: ${hintColors.join(', ')}`);
    if (Array.isArray(hintVisualClues) && hintVisualClues.length) extraHints.push(`Visual clues: ${hintVisualClues.join('; ')}`);
    if (typeof hintVerdict === 'string' && hintVerdict.trim()) extraHints.push(`Initial authenticity check: ${hintVerdict.trim()}`);

    const ai = getGeminiClient();

    // STAGE 1: Run Google Cloud Vision Web Detection + SerpApi Google Lens + Gemini visual query extractor IN PARALLEL!
    const dbQueries: string[] = [];
    const extraKeywords: string[] = [];
    const searchProvidersUsed: string[] = [];

    if (typeof hintName === 'string' && hintName.trim() && !/^(unknown|disney pin|scanned disney pin|pin #|no physical pin)/i.test(hintName.trim())) {
      dbQueries.push(hintName.trim());
    }
    if (typeof hintText === 'string' && hintText.trim().length >= 3) {
      dbQueries.push(hintText.trim());
      extraKeywords.push(hintText.trim());
    }
    if (Array.isArray(hintCharacters) && hintCharacters.length > 0) {
      const charQ = [
        hintCharacters.slice(0, 2).join(' '),
        typeof hintSet === 'string' ? hintSet.trim() : '',
        typeof hintFranchise === 'string' ? hintFranchise.trim() : '',
      ]
        .filter(Boolean)
        .join(' ')
        .trim();
      if (charQ) dbQueries.push(charQ);
      extraKeywords.push(...hintCharacters.filter((c): c is string => typeof c === 'string'));
    }
    if (Array.isArray(hintVisualClues)) {
      const cleanClues = hintVisualClues.filter((c): c is string => typeof c === 'string' && c.trim().length > 0);
      extraKeywords.push(...cleanClues);
      if (Array.isArray(hintCharacters) && hintCharacters.length > 0 && cleanClues.length > 0) {
        const clueWords = cleanClues
          .slice(0, 2)
          .join(' ')
          .replace(/[^\w\s'-]+/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .slice(0, 4)
          .join(' ');
        if (clueWords) {
          dbQueries.unshift(`${String(hintCharacters[0]).trim()} ${clueWords}`.trim());
        }
      }
    }

    // SPEED OPTIMIZATION: When /api/scan already read the pin's name, characters, or visual clues,
    // skip the redundant Stage 1 Gemini call (saving 2-5 seconds!) and jump straight into live multi-database search!
    const hasRichScanHints =
      dbQueries.length > 0 &&
      ((Array.isArray(hintCharacters) && hintCharacters.length > 0) ||
        (Array.isArray(hintVisualClues) && hintVisualClues.length > 0) ||
        (typeof hintText === 'string' && hintText.trim().length >= 3));

    const stage1GeminiPromise =
      contentBlocks.length > 0 && (!hasRichScanHints && (dbQueries.length === 0 || !fastMode))
        ? createResilientInteraction(
            ai,
            {
              model: 'gemini-helium',
              system_instruction:
                'You are a Disney enamel pin visual reverse-image search specialist. Carefully verify exact character traits (e.g. Chip black nose vs Dale red nose, Donald vs Daisy, Stitch blue vs Angel pink, Mickey vs Minnie) and return ONLY compact JSON: {"primaryQuery":"best 3-5 word web image search query (exact character + distinctive prop/action/costume/frame style, e.g. Stitch surfing surfboard stained glass or Mickey Mouse Sorcerer Hat castle)","secondaryQuery":"broader 2-3 word catalog query (character + main prop/theme, e.g. Stitch surfing)","tertiaryQuery":"exact printed text, year, or series name if visibly printed on the pin else empty string","characters":["Character 1"],"visibleText":"exact text or year printed on pin","visualSummary":"1 concise sentence describing exact shape, character outfit/pose, prop, colors, border/frame, and printed text"}. Never invent fake PinPics numbers.',
              input: [
                ...contentBlocks,
                {
                  type: 'text',
                  text: `Read the exact pin pixels in this photo and produce targeted visual search queries to retrieve exact matching reference pin photos across web catalogs and marketplaces. ${extraHints.length ? `Initial scan hints: ${extraHints.join(' | ')}` : ''}`,
                },
              ],
              store: false,
              generation_config: { thinking_level: 'low' },
            },
            { primaryTimeoutMs: 3500, liteThinkingLevel: 'low' }
          ).catch(() => null)
        : Promise.resolve(null);

    const [cloudVisionRes, serpLensRes, stage1Res] = await Promise.all([
      normalizedFront ? runCloudVisionWebDetection(normalizedFront.data) : Promise.resolve(null),
      normalizedFront ? runSerpApiGoogleLens(normalizedFront.buffer, req) : Promise.resolve(null),
      stage1GeminiPromise,
    ]);

    const visualEngineHits: ExternalPinHit[] = [];
    const visualEngineNotes: string[] = [];

    if (serpLensRes) {
      searchProvidersUsed.push(serpLensRes.provider);
      visualEngineHits.push(...serpLensRes.hits);
      if (serpLensRes.bestGuessLabels.length > 0) {
        dbQueries.unshift(serpLensRes.bestGuessLabels[0]);
        extraKeywords.push(...serpLensRes.bestGuessLabels);
        visualEngineNotes.push(`Google Lens label: ${serpLensRes.bestGuessLabels.join(' | ')}`);
      }
      if (serpLensRes.hits[0]?.title) {
        dbQueries.unshift(serpLensRes.hits[0].title.slice(0, 70));
      }
    }

    if (cloudVisionRes) {
      searchProvidersUsed.push(cloudVisionRes.provider);
      visualEngineHits.push(...cloudVisionRes.hits);
      if (cloudVisionRes.bestGuessLabels.length > 0) {
        dbQueries.unshift(cloudVisionRes.bestGuessLabels[0]);
        extraKeywords.push(...cloudVisionRes.bestGuessLabels);
        visualEngineNotes.push(`Cloud Vision best guess: ${cloudVisionRes.bestGuessLabels.join(', ')}`);
      }
      if (cloudVisionRes.webEntities.length > 0) {
        extraKeywords.push(...cloudVisionRes.webEntities);
        visualEngineNotes.push(`Cloud Vision entities: ${cloudVisionRes.webEntities.slice(0, 6).join(', ')}`);
      }
      if (cloudVisionRes.ocrText) {
        extraKeywords.push(cloudVisionRes.ocrText);
        visualEngineNotes.push(`Cloud Vision OCR: "${cloudVisionRes.ocrText}"`);
      }
    }

    let visualFingerprintNote = '';
    if (stage1Res?.interaction?.output_text) {
      const vParsed = parseJsonFromModelText(stage1Res.interaction.output_text);
      if (vParsed) {
        if (typeof vParsed.primaryQuery === 'string' && vParsed.primaryQuery.trim()) {
          dbQueries.unshift(vParsed.primaryQuery.trim());
        }
        if (typeof vParsed.secondaryQuery === 'string' && vParsed.secondaryQuery.trim()) {
          dbQueries.push(vParsed.secondaryQuery.trim());
        }
        if (typeof vParsed.tertiaryQuery === 'string' && vParsed.tertiaryQuery.trim()) {
          dbQueries.push(vParsed.tertiaryQuery.trim());
        }
        if (typeof vParsed.visibleText === 'string' && vParsed.visibleText.trim()) {
          extraKeywords.push(vParsed.visibleText.trim());
        }
        if (typeof vParsed.visualSummary === 'string' && vParsed.visualSummary.trim()) {
          visualFingerprintNote = vParsed.visualSummary.trim();
          extraKeywords.push(visualFingerprintNote);
        }
      }
    }

    // STAGE 2: Query Major Pin Databases (PinPics · Pin & Pop · PinTradingDB · The Pin Pal · Disney Pins Blog · Disney Store)
    // + Web Pin Photo Index + Collect Random + 5 Shopify Pin Archives + PinVault Official/Community Archive IN PARALLEL!
    const [liveDbHits, catalogHits] = await Promise.all([
      searchExternalPinDatabases(dbQueries, extraKeywords),
      Promise.resolve(searchServerCatalog(dbQueries, 6)),
    ]);
    const majorHitsCount = liveDbHits.filter((h) => isMajorPinDatabaseSource(h.source)).length;
    if (majorHitsCount > 0 || Boolean(process.env.SERPAPI_API_KEY?.trim())) {
      searchProvidersUsed.push('PinPics · Pin & Pop · PinTradingDB · Disney Pins Blog · Disney Store');
    }
    searchProvidersUsed.push(
      'Collect Random Catalog',
      'PinVault Official & Community Archive',
      'Live Disney Pin Stores',
      'Gemini Pixel Compare'
    );

    // Merge visual engine hits (Google Lens & Cloud Vision) FIRST so they take top priority, deduped by URL
    const seenHitUrls = new Set<string>();
    const externalHits: ExternalPinHit[] = [];
    for (const h of [...visualEngineHits, ...liveDbHits]) {
      if (h.url && !seenHitUrls.has(h.url)) {
        seenHitUrls.add(h.url);
        externalHits.push(h);
      }
    }

    // STAGE 3: TRUE VISUAL REVERSE-IMAGE MATCHING — diversify up to 5 crisp candidate reference pin photos
    // across Google Lens, Cloud Vision, Web Pin Index (PinPics/Pin&Pop/BoxLunch/HotTopic/eBay/WorthPoint), Collect Random, & Shopify stores!
    const maxVisualCandidates = fastMode ? 3 : 5;
    const withPhotos = externalHits.filter((h) => Boolean(h.imageUrl));
    const visualPool: ExternalPinHit[] = [];
    const pickedUrls = new Set<string>();
    const seenSources = new Set<string>();
    // Pass 1: top hit per distinct source for broad coverage across all databases
    for (const h of withPhotos) {
      if (visualPool.length >= maxVisualCandidates) break;
      if (!seenSources.has(h.source)) {
        seenSources.add(h.source);
        pickedUrls.add(h.url);
        visualPool.push(h);
      }
    }
    // Pass 2: fill remaining slots by highest overall relevance score
    for (const h of withPhotos) {
      if (visualPool.length >= maxVisualCandidates) break;
      if (!pickedUrls.has(h.url)) {
        pickedUrls.add(h.url);
        visualPool.push(h);
      }
    }

    const fetchedCandidateImages = await Promise.all(
      visualPool.map(async (hit) => ({
        hit,
        img: hit.imageUrl ? await fetchCandidateImageBlock(hit.imageUrl) : null,
      }))
    );

    const verifiedVisualCandidates = fetchedCandidateImages.filter(
      (c): c is { hit: ExternalPinHit; img: { mimeType: string; data: string } } => c.img !== null
    );

    const stage3Blocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    // Image 0 = User's pin front (+ tight studio close-up & optional backstamp)
    if (contentBlocks.length > 0) {
      stage3Blocks.push({
        type: 'text',
        text: `USER PIN PHOTO TO IDENTIFY (Image 0${backImageBase64 ? ' = Front + Backstamp photo' : ''}):`,
      });
      stage3Blocks.push(...contentBlocks);
    }

    // Attach numbered live external reference pin photos for direct pixel-by-pixel comparison
    verifiedVisualCandidates.forEach((cand, idx) => {
      stage3Blocks.push({
        type: 'text',
        text: `CANDIDATE PHOTO #${idx + 1} [${cand.hit.source}]: "${cand.hit.title}"${
          cand.hit.price ? ` | Price: ${cand.hit.price}` : ''
        } | URL: ${cand.hit.url}${cand.hit.snippet ? ` | Details: ${cand.hit.snippet.slice(0, 220)}` : ''}`,
      });
      stage3Blocks.push({
        type: 'image',
        mime_type: cand.img.mimeType,
        data: cand.img.data,
      });
    });

    const majorDbHitsForPrompt = [
      ...externalHits.filter((h) => isMajorPinDatabaseSource(h.source)).slice(0, 8),
      ...catalogHits.slice(0, 5),
    ];
    const otherDbHitsForPrompt = externalHits
      .filter(
        (h) =>
          !isMajorPinDatabaseSource(h.source) &&
          !verifiedVisualCandidates.some((vc) => vc.hit.url === h.url)
      )
      .slice(0, 5);
    const textOnlyHits = [...majorDbHitsForPrompt, ...otherDbHitsForPrompt];

    const externalDbEvidence = textOnlyHits
      .map((h, i) => {
        const verifiedTags = [
          h.meta?.releaseDate ? `RELEASE DATE: ${h.meta.releaseDate}` : '',
          h.meta?.pinNumber ? `PIN #: ${h.meta.pinNumber}` : '',
          h.meta?.editionType ? `EDITION: ${h.meta.editionType}` : '',
          h.meta?.park ? `ORIGIN: ${h.meta.park}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        return `${i + 1}. [${h.source}] Title: "${h.title}"${verifiedTags ? ` | ${verifiedTags}` : ''}${
          h.price ? ` | Price: ${h.price}` : ''
        }${h.url ? ` | URL: ${h.url}` : ''}\n   Details: ${h.snippet}`;
      })
      .join('\n');

    stage3Blocks.push({
      type: 'text',
      text: `TRUE VISUAL REVERSE-IMAGE COMPARISON, MAJOR DATABASE MATCHING & AUTHENTICATION:
1. VISUAL SIDE-BY-SIDE CHECK: ${
        verifiedVisualCandidates.length > 0
          ? `Compare the USER PIN PHOTO directly pixel-by-pixel against CANDIDATE PHOTOS #1 through #${verifiedVisualCandidates.length} above!
   - A candidate is a TRUE VISUAL MATCH ONLY if the artwork, character pose/outfit, prop, silhouette/frame shape, colors, and printed text match the user's pin!
   - Same character alone is NOT a match (e.g., Stitch surfing does NOT match Stitch eating pineapple!).
   - If Candidate #k IS the exact same pin, set "matchedCandidateIndex": k (1-based), "visualMatchConfirmed": true, write a 1-sentence "visualMatchReason" explaining what visually matches, and adopt its exact verified title, maker/retailer, price, release info, and sourceUrl!
   - If NONE of the candidate photos visually match the user's pin, set "matchedCandidateIndex": -1, "visualMatchConfirmed": false, explain why in "visualMatchReason", and identify the user's pin strictly from the user's own photo + verified major database records below!`
          : 'No external candidate photos were available for this query; set "matchedCandidateIndex": -1, "visualMatchConfirmed": false, and identify the pin strictly from the user\'s photo and the major database records below.'
      }
2. ANTI-MISNAMING RULE: Double-check exact character traits before naming (Chip vs Dale, Donald vs Daisy, Stitch vs Angel, Mickey vs Minnie, Princesses). If NOT confirmed by a visually matched candidate photo, major database record, or visible text, NEVER invent a specific official series name or fake year—use an accurate, clear descriptive name of what is actually shown in Image 0 and set matchConfidence <= 65!
3. RELEASE DATE ACCURACY (CRITICAL — NEVER GUESS CURRENT YEAR!):
   - Cross-check the PinPics, Pin & Pop, PinTradingDB, The Pin Pal, Disney Pins Blog, Disney Store, and PinVault Official Archive records below (and use Google Search if needed to verify the exact PinPics / Pin & Pop / PinTradingDB release date for this pin!).
   - Copy the EXACT historical release date & 4-digit year (e.g. "2019", "August 2019", "2014-06-12", "2022") ONLY from a matching PinPics / Pin & Pop / PinTradingDB / Disney Pins Blog / Disney Store / PinVault Archive record OR a year physically stamped on the pin front/back!
   - NEVER guess 2025, 2026, or today's date! If no matching database record or visible stamp verifies the release date, you MUST return "releaseDate": "Unknown" and "releaseYear": null!
4. FAKE / SCRAPPER CHECK: Inspect the physical pin in the user's photo for counterfeit defects (concave enamel dips, wrong/off-hue paint colors, messy/thick metal lines, warped Hidden Mickey icon, brush streaks, rough borders, bad backstamp waffle border) and set photoVerdict + photoFakeReasons honestly.
${visualEngineNotes.length ? `Visual Search Engine Signals:\n- ${visualEngineNotes.join('\n- ')}\n` : ''}${
        visualFingerprintNote ? `Visual fingerprint: ${visualFingerprintNote}\n` : ''
      }${extraHints.length ? `Clues from initial scan:\n- ${extraHints.join('\n- ')}\n` : ''}${
        externalDbEvidence
          ? `LIVE MAJOR PIN DATABASE & ARCHIVE RECORDS (PinPics · Pin & Pop · PinTradingDB · Disney Pins Blog · Disney Store · PinVault):\n${externalDbEvidence}\n`
          : ''
      }
Respond ONLY with a valid JSON object (no markdown commentary) containing:
{
  "matchedCandidateIndex": -1 or 1..${verifiedVisualCandidates.length},
  "visualMatchConfirmed": true or false,
  "visualMatchReason": "Short 1-sentence explanation of the visual comparison result",
  "title": "Exact official pin title if verified, else accurate descriptive name strictly describing the user's pin photo",
  "pinNumber": "Real PinPics/Pin&Pop/PTDB/SKU ID if verified from evidence or certain knowledge, else 'Unknown'",
  "matchConfidence": 0 to 100 integer representing how certain you are this is the exact pin,
  "photoVerdict": "authentic" | "suspicious" | "likely_fake" | "uncertain",
  "photoFakeReasons": ["Specific counterfeit/scrapper flaw visible in this photo — empty array if authentic"],
  "detectedText": "Exact text/years/codes read from the pin front or back",
  "visualClues": ["3-5 key visual features observed directly on the user's pin"],
  "alternativeMatches": [
    { "title": "Close runner-up pin name", "pinNumber": "ID or 'Unknown'", "setName": "Series", "reason": "Why it could also match" }
  ],
  "category": "official" or "third_party",
  "manufacturer": "Disney Parks Official, Loungefly, Pink a la Mode, Artland, FiGPiN, etc.",
  "setName": "Collection / series name",
  "seriesWave": "Wave or release note",
  "releaseDate": "Exact verified YYYY-MM-DD or Month YYYY or YYYY from PinPics/Pin&Pop/PinTradingDB/DisneyPinsBlog/backstamp, OR 'Unknown' if unverified (NEVER guess current year!)",
  "releaseYear": null or exact verified 4-digit integer year (e.g. 2019), NEVER guess current year!,
  "editionType": "Open Edition, Limited Release, LE 2500, Hidden Mickey, Chaser, etc.",
  "editionSize": null or integer,
  "rarity": "Common" | "Uncommon" | "Rare" | "Very Rare" | "Grail",
  "park": "Exact release park/origin (e.g. Walt Disney World, Disneyland Resort, EPCOT, Disney Cruise Line, Tokyo DisneySea, Licensed Retail (Online / Stores))",
  "resort": "Specific Disney resort hotel or 'None / Park-Wide'",
  "cruiseLine": "Specific Disney ship/island or 'None'",
  "attraction": "Specific attraction/ride or 'None'",
  "movieOrShow": "Franchise / Movie / TV show title",
  "mediaType": "Movie" | "TV Show" | "Park Original" | "Short" | "Franchise",
  "characters": ["Every character shown on the pin"],
  "metalFinish": "Gold, Silver, Black Nickel, Rose Gold, Pewter, etc.",
  "dimensions": "Approximate size e.g. 1.75 in x 1.5 in or Standard Pin",
  "backstamp": "Expected authentic backstamp pattern & markings (e.g. Silver Mickey waffle, 2019 Pin Trading logo, FAC code)",
  "originalRetailPrice": 19.99,
  "currentResellLow": 18,
  "currentResellHigh": 35,
  "lastSoldPrice": 24.99,
  "scrapperRisk": "Low" | "Moderate" | "High" | "Extreme",
  "historySummary": "2 concise factual sentences about this pin's release date, park origin, and edition.",
  "fakeDetectionTips": ["Specific tip 1", "Specific tip 2", "Specific tip 3"],
  "authenticChecklist": ["Checklist item 1", "Checklist item 2"],
  "matchedCatalogs": ["PinPics", "Pin & Pop", "PinTradingDB", "Disney Pins Blog", "Disney Store Official", "Collect Random", "BoxLunch", "Hot Topic", "eBay", "WorthPoint" — only ones that actually matched],
  "sourceUrl": "Exact URL of the matched candidate or verified live hit, else ''"
}
NEVER force a wrong candidate match! NEVER fabricate URLs, PinPics numbers, or release dates—leave pinNumber as 'Unknown', releaseDate as 'Unknown', releaseYear as null, and sourceUrl as '' if not verified.`,
    });

    const { interaction } = await createResilientInteraction(
      ai,
      {
        model: 'gemini-helium',
        system_instruction:
          'You are a world-class Disney pin reverse-image matcher, counterfeit/scrapper authenticator, and PinPics / Pin & Pop / PinTradingDB catalog researcher. ALWAYS output every field in English. Visually verify candidate photos rigorously against Image 0—only confirm a match when the artwork, pose, silhouette, and text truly match. Never swap characters, never fabricate titles, and NEVER guess release dates or default to the current year—only report a release date/year verified by PinPics, Pin & Pop, PinTradingDB, Disney Pins Blog, Disney Store, PinVault Archive, Google Search, or text physically printed on the pin. Return strictly valid JSON only with zero invented URLs or SKU IDs.',
        input: stage3Blocks,
        tools: [{ type: 'google_search' }],
        store: false,
        generation_config: {
          thinking_level: fastMode ? 'low' : 'medium',
        },
      },
      {
        groundedTimeoutMs: fastMode ? 5500 : 7500,
        primaryTimeoutMs: fastMode ? 5000 : 6500,
        fallbackWithoutTools: true,
        liteThinkingLevel: fastMode ? 'low' : 'medium',
      }
    );

    const sourcesMap = new Map<string, { url: string; title: string }>();
    for (const hit of externalHits) {
      if (hit.url && !sourcesMap.has(hit.url)) {
        sourcesMap.set(hit.url, { url: hit.url, title: `${hit.title} (${hit.source})` });
      }
    }
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                const valid = safeHttpsUrl(ann.url);
                if (valid && !sourcesMap.has(valid)) {
                  sourcesMap.set(valid, { url: valid, title: ann.title || valid });
                }
              }
            }
          }
        }
      }
    }

    const parsed = interaction.output_text ? parseJsonFromModelText(interaction.output_text) : null;
    if (!parsed) {
      res.status(502).json({ error: 'Could not parse pin database match.' });
      return;
    }

    // Resolve visually verified candidate reference photo & URL when Gemini confirmed a side-by-side match
    const rawMatchedIdx = Number(parsed.matchedCandidateIndex);
    const matchedVisualCandidate =
      Number.isInteger(rawMatchedIdx) &&
      rawMatchedIdx >= 1 &&
      rawMatchedIdx <= verifiedVisualCandidates.length &&
      parsed.visualMatchConfirmed === true
        ? verifiedVisualCandidates[rawMatchedIdx - 1].hit
        : null;

    const allowedUrls = new Set(sourcesMap.keys());
    const rawSourceUrl = safeHttpsUrl(parsed.sourceUrl);
    const verifiedSourceUrl =
      matchedVisualCandidate?.url ||
      (rawSourceUrl && allowedUrls.size > 0 && allowedUrls.has(rawSourceUrl) ? rawSourceUrl : '');

    const resolvedTitle =
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim()
        : dbQueries[0] || querySeed || 'Disney Pin';

    // Reconcile releaseDate & releaseYear against verified major-database evidence so we never output stale/wrong years!
    const titleTokens = resolvedTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((t) => t.length >= 3 && !['disney', 'pin', 'pins', 'official', 'enamel', 'parks', 'the', 'and', 'with'].includes(t));

    const findBestVerifiedDbRecord = (): ExternalPinHit | null => {
      if (matchedVisualCandidate?.meta?.releaseDate) {
        return matchedVisualCandidate;
      }
      const candidatesWithDates = [...majorDbHitsForPrompt, ...externalHits].filter(
        (h) => isMajorPinDatabaseSource(h.source) && Boolean(h.meta?.releaseDate)
      );
      let best: { hit: ExternalPinHit; overlap: number } | null = null;
      for (const h of candidatesWithDates) {
        if (verifiedSourceUrl && h.url && h.url === verifiedSourceUrl) {
          return h;
        }
        const hay = `${h.title} ${h.snippet}`.toLowerCase();
        const overlap = titleTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        const minNeeded = titleTokens.length >= 3 ? 2 : 1;
        if (overlap >= minNeeded && (!best || overlap > best.overlap)) {
          best = { hit: h, overlap };
        }
      }
      return best ? best.hit : null;
    };

    const verifiedDbDateHit = findBestVerifiedDbRecord();
    let finalReleaseDate =
      typeof parsed.releaseDate === 'string' && parsed.releaseDate.trim()
        ? parsed.releaseDate.trim()
        : 'Unknown';
    let finalReleaseYear: number | null =
      typeof parsed.releaseYear === 'number' &&
      Number.isFinite(parsed.releaseYear) &&
      parsed.releaseYear >= 1980 &&
      parsed.releaseYear <= 2030
        ? Math.round(parsed.releaseYear)
        : null;

    if (finalReleaseDate.toLowerCase() === 'unknown' || finalReleaseDate === '') {
      finalReleaseDate = 'Unknown';
      finalReleaseYear = null;
    } else if (!finalReleaseYear) {
      const m = finalReleaseDate.match(/(19[89]\d|20[0-2]\d)/);
      if (m) finalReleaseYear = Number(m[1]);
    }

    if (verifiedDbDateHit?.meta?.releaseDate) {
      const dbDate = verifiedDbDateHit.meta.releaseDate;
      const dbYearMatch = dbDate.match(/(19[89]\d|20[0-2]\d)/);
      const dbYear = dbYearMatch ? Number(dbYearMatch[1]) : null;
      const currentYr = new Date().getFullYear();
      const modelGuessedCurrentOrUnknown =
        finalReleaseDate === 'Unknown' ||
        finalReleaseYear === null ||
        (dbYear !== null &&
          dbYear < currentYr - 1 &&
          finalReleaseYear >= currentYr - 1 &&
          !(typeof parsed.detectedText === 'string' && parsed.detectedText.includes(String(finalReleaseYear))));
      if (modelGuessedCurrentOrUnknown) {
        finalReleaseDate = dbDate;
        finalReleaseYear = dbYear;
      }
    }

    // Also inherit verified PinPics / Pin & Pop / PinTradingDB ID if Gemini left pinNumber Unknown
    let finalPinNumber =
      typeof parsed.pinNumber === 'string' && parsed.pinNumber.trim() ? parsed.pinNumber.trim() : 'Unknown';
    if (finalPinNumber.toLowerCase() === 'unknown' && verifiedDbDateHit?.meta?.pinNumber) {
      finalPinNumber = verifiedDbDateHit.meta.pinNumber;
    }

    // Always append direct external database & visual search links after real matched URLs
    for (const direct of buildDirectPinSources(resolvedTitle)) {
      if (!sourcesMap.has(direct.url) && sourcesMap.size < 10) {
        sourcesMap.set(direct.url, direct);
      }
    }

    // Put the confirmed visual match FIRST in candidateMatches, followed by top diverse hits
    const candidateOrdered: ExternalPinHit[] = [];
    if (matchedVisualCandidate) {
      candidateOrdered.push(matchedVisualCandidate);
    }
    for (const h of [...visualPool, ...externalHits]) {
      if (candidateOrdered.length >= 6) break;
      if (h.imageUrl && !candidateOrdered.some((c) => c.url === h.url)) {
        candidateOrdered.push(h);
      }
    }

    const candidateMatches = candidateOrdered.map((h) => ({
      title: h.title,
      source: h.source,
      price: h.price,
      url: h.url,
      imageUrl: h.imageUrl,
      isVisualMatch: matchedVisualCandidate?.url === h.url,
    }));

    // TRIPLE-VERIFICATION CHECK:
    // Count independent external pin trading database families that corroborate this exact pin's title/identity!
    const normalizeDbFamily = (sourceName: string, urlStr = ''): string | null => {
      const hay = `${sourceName} ${urlStr}`.toLowerCase();
      if (hay.includes('pintradingdb') || hay.includes('ptdb')) return 'PinTradingDB';
      if (hay.includes('pinpics')) return 'PinPics';
      if (hay.includes('pin & pop') || hay.includes('pinandpop')) return 'Pin & Pop';
      if (hay.includes('thepinpal') || hay.includes('the pin pal')) return 'The Pin Pal';
      if (hay.includes('disneypinsblog') || hay.includes('disney pins blog')) return 'Disney Pins Blog';
      if (hay.includes('disneystore') || hay.includes('shopdisney') || hay.includes('disney store')) return 'Disney Store Official';
      if (hay.includes('collectrandom') || hay.includes('collect random')) return 'Collect Random';
      if (hay.includes('distradingpins4u')) return 'DisTradingPins4U';
      if (hay.includes('gopinpro')) return 'GoPinPro';
      if (hay.includes('pinstopshop')) return 'PinStopShop';
      if (hay.includes('pulse.gallery') || hay.includes('artland')) return 'Artland / Pulse Gallery';
      if (hay.includes('worthpoint')) return 'WorthPoint Archive';
      if (hay.includes('boxlunch')) return 'BoxLunch';
      if (hay.includes('hottopic') || hay.includes('hot topic')) return 'Hot Topic';
      if (hay.includes('loungefly')) return 'Loungefly';
      if (hay.includes('pinkalamode') || hay.includes('pink a la mode')) return 'Pink a la Mode';
      if (hay.includes('pinvault official')) return 'PinVault Official Archive';
      return null;
    };

    const verifiedDbSet = new Set<string>();
    const minTokenOverlap = titleTokens.length >= 3 ? 2 : 1;
    for (const h of [...externalHits, ...catalogHits]) {
      const fam = normalizeDbFamily(h.source, h.url);
      if (!fam) continue;
      const hay = `${h.title} ${h.snippet}`.toLowerCase();
      const overlap = titleTokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
      if (overlap >= minTokenOverlap || matchedVisualCandidate?.url === h.url || verifiedSourceUrl === h.url) {
        verifiedDbSet.add(fam);
      }
    }
    // Also count real Google Search grounding citations returned directly by Gemini!
    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const block of step.content ?? []) {
          if (block.type === 'text') {
            for (const ann of block.annotations ?? []) {
              if (ann.type === 'url_citation' && ann.url) {
                const fam = normalizeDbFamily(ann.title || '', ann.url);
                if (fam) verifiedDbSet.add(fam);
              }
            }
          }
        }
      }
    }

    const verifiedDatabases = Array.from(verifiedDbSet);
    const parsedConfidence = typeof parsed.matchConfidence === 'number' ? parsed.matchConfidence : 0;
    const isSuspectOrFake =
      parsed.photoVerdict === 'likely_fake' || parsed.photoVerdict === 'suspicious';
    const hasCleanTitle =
      !isGenericPinTitle(resolvedTitle) &&
      !/\(unverified\)/i.test(resolvedTitle) &&
      !/^blue character|^unknown/i.test(resolvedTitle);
    const hasRealDate =
      finalReleaseDate !== 'Unknown' &&
      finalReleaseYear !== null &&
      finalReleaseYear >= 1980 &&
      finalReleaseYear <= 2030;

    const tripleVerified =
      verifiedDatabases.length >= 3 &&
      hasCleanTitle &&
      hasRealDate &&
      parsedConfidence >= 78 &&
      !isSuspectOrFake;

    res.json({
      pinData: {
        ...parsed,
        pinNumber: finalPinNumber,
        releaseDate: finalReleaseDate,
        releaseYear: finalReleaseYear,
        tripleVerified,
        verifiedDbCount: verifiedDatabases.length,
        verifiedDatabases,
        sourceUrl: verifiedSourceUrl || verifiedDbDateHit?.url || undefined,
        referenceImageUrl: matchedVisualCandidate?.imageUrl || undefined,
        visualMatchConfirmed: Boolean(matchedVisualCandidate),
      },
      candidateMatches,
      sources: Array.from(sourcesMap.values()).slice(0, 10),
      externalHitsCount: externalHits.length + catalogHits.length,
      searchProvidersUsed,
      lensConfigured: Boolean(process.env.SERPAPI_API_KEY?.trim() || process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim()),
    });
  } catch (err) {
    console.error('Pin identify lookup error:', err);
    const { status, message } = extractGeminiError(err);
    res.status(status).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// 7. POST /api/pin-cutout-contour — Tight silhouette polygon for pin cutout
// ---------------------------------------------------------------------------
const pinCutoutContourSchema = {
  type: 'object',
  properties: {
    polygon: {
      type: 'array',
      description:
        'Ordered clockwise polygon vertices [y, x] in 0..1000 normalized coordinates tightly tracing the outer metal rim of the main enamel pin, excluding hands, corkboard, backing card, lanyard, and background.',
      items: {
        type: 'array',
        items: { type: 'number' },
        minItems: 2,
        maxItems: 2,
      },
      minItems: 8,
      maxItems: 48,
    },
  },
  required: ['polygon'],
};

app.post('/api/pin-cutout-contour', async (req, res) => {
  try {
    const rawImage = typeof req.body?.image === 'string' ? req.body.image.trim() : '';
    if (!rawImage) {
      res.status(400).json({ error: 'Valid pin image data URL is required.' });
      return;
    }

    const cleanImg = await normalizeImageForVision(rawImage, 768, 84);
    const ai = getGeminiClient();
    const { interaction } = await createResilientInteraction(ai, {
      model: 'gemini-helium',
      system_instruction:
        'You are a precision image segmentation engine for collectible Disney enamel pins. Trace the exact outer perimeter of ONLY the primary central enamel pin as an ordered clockwise polygon of 20 to 40 [y, x] points in 0..1000 coordinates (0=top/left, 1000=bottom/right). Exclude fingers, hands, corkboard, backing cards, tables, shadows, and adjacent pins. Return JSON only.',
      input: [
        {
          type: 'image',
          data: cleanImg.data,
          mime_type: cleanImg.mimeType,
        },
        {
          type: 'text',
          text: 'Return the clockwise outer silhouette polygon [y, x] (0..1000) of the main enamel pin so its background can be cut out cleanly.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: pinCutoutContourSchema,
      },
      store: false,
      generation_config: {
        thinking_level: 'low',
      },
    });

    const parsed = interaction.output_text ? parseJsonFromModelText(interaction.output_text) : null;
    const rawPoly = Array.isArray(parsed?.polygon) ? parsed.polygon : [];
    const polygon = rawPoly
      .filter(
        (pt: unknown): pt is [number, number] =>
          Array.isArray(pt) &&
          pt.length === 2 &&
          typeof pt[0] === 'number' &&
          typeof pt[1] === 'number' &&
          Number.isFinite(pt[0]) &&
          Number.isFinite(pt[1])
      )
      .map(([y, x]: [number, number]): [number, number] => [
        Math.max(0, Math.min(1000, Math.round(y))),
        Math.max(0, Math.min(1000, Math.round(x))),
      ]);

    if (polygon.length < 6) {
      res.status(422).json({ error: 'Could not detect a clean pin silhouette.' });
      return;
    }

    res.json({ polygon });
  } catch (err) {
    console.error('Pin cutout contour error:', err);
    const { status, message } = extractGeminiError(err);
    res.status(status).json({ error: message });
  }
});

// ---------------------------------------------------------------------------
// 8. POST /api/pin-cutout — Real neural pixel-accurate background removal
// ---------------------------------------------------------------------------
let activeCutouts = 0;
const MAX_CONCURRENT_CUTOUTS = 2;
const cutoutWaiters: Array<() => void> = [];

function acquireCutoutSlot(): Promise<void> {
  if (activeCutouts < MAX_CONCURRENT_CUTOUTS) {
    activeCutouts += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    cutoutWaiters.push(() => {
      activeCutouts += 1;
      resolve();
    });
  });
}

function releaseCutoutSlot(): void {
  activeCutouts = Math.max(0, activeCutouts - 1);
  const next = cutoutWaiters.shift();
  if (next) next();
}

app.post('/api/pin-cutout', async (req: Request, res: Response) => {
  await acquireCutoutSlot();
  try {
    const rawImage = typeof req.body?.image === 'string' ? req.body.image.trim() : '';
    const rawImageUrl = typeof req.body?.imageUrl === 'string' ? req.body.imageUrl.trim() : '';
    // Honor fast quantized ISNet ('small', ~0.9s) for speedy live scans; FP16 ('medium') for high-precision re-cuts
    const qualityMode =
      req.body?.quality === 'fast' || req.body?.quality === 'fast_lite' ? 'small' : 'medium';
    const targetDim = qualityMode === 'small' ? 560 : 768;

    let rawInputBuffer: Buffer | null = null;

    if (rawImage) {
      rawInputBuffer = parseRawImageToBuffer(rawImage);
    } else if (rawImageUrl) {
      if (!isSafePublicUrl(rawImageUrl)) {
        res.status(400).json({ error: 'Only safe public HTTPS image URLs are allowed.' });
        return;
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const fetched = await fetch(rawImageUrl, {
          signal: controller.signal,
          headers: { 'User-Agent': 'PinVault/1.0' },
        });
        if (!fetched.ok) {
          res.status(400).json({ error: 'Could not download remote image URL.' });
          return;
        }
        const contentType = (fetched.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
        if (!contentType.startsWith('image/')) {
          res.status(400).json({ error: 'URL did not return an image.' });
          return;
        }
        const arrBuf = await fetched.arrayBuffer();
        if (arrBuf.byteLength < 32 || arrBuf.byteLength > 10 * 1024 * 1024) {
          res.status(400).json({ error: 'Remote image size is invalid.' });
          return;
        }
        rawInputBuffer = Buffer.from(arrBuf);
      } finally {
        clearTimeout(timeout);
      }
    } else {
      res.status(400).json({ error: 'image or imageUrl is required.' });
      return;
    }

    // Re-encode via sharp to a guaranteed-valid RGBA PNG so libspng NEVER fails on mislabeled/corrupt bytes
    const cleanPngBuffer = await normalizeImageForCutout(rawInputBuffer, targetDim);
    const inputBlob = new Blob([new Uint8Array(cleanPngBuffer)], { type: 'image/png' });

    const resultBlob = await removeBackground(inputBlob, {
      model: qualityMode,
      output: {
        format: 'image/png',
      },
    });

    const outBuffer = Buffer.from(await resultBlob.arrayBuffer());
    const cutoutDataUrl = `data:image/png;base64,${outBuffer.toString('base64')}`;
    res.json({ cutout: cutoutDataUrl });
  } catch (err) {
    if (err instanceof InvalidImageError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('Neural pin cutout error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Background removal failed.',
    });
  } finally {
    releaseCutoutSlot();
  }
});

// ============================================================================
// Live Official Disney Pin Releases & News Editorial Feed (/api/pin-releases)
// Parses live official Disney pin release posts (photos, retail prices, LE sizes,
// release dates & park venues) and formats them into a clean magazine feed.
// ============================================================================

interface PinReleaseItem {
  id: string;
  title: string;
  imageUrl: string;
  retailPrice: string;
  retailPriceNum: number | null;
  edition: string;
  editionShort: 'LE' | 'LR' | 'OE' | 'Set';
  location: string;
  releaseDate: string;
  notes: string;
  sourceUrl: string;
  articleId: string;
}

interface PinReleaseArticle {
  id: string;
  title: string;
  publishedAt: string;
  displayDate: string;
  category: 'Weekly Park Drop' | 'Disney Store' | 'Collection Guide' | 'Retail & Blind Box' | 'Park Release';
  parks: string[];
  coverImage: string;
  summary: string;
  paragraphs: string[];
  releasedPins: PinReleaseItem[];
  priceRange: string;
  readTime: string;
  sourceName: string;
  sourceUrl: string;
}

interface PinReleasesFeedPayload {
  updatedAt: string;
  articles: PinReleaseArticle[];
  shelves: {
    recentlyReleased: PinReleaseItem[];
    newAtDisneyStore: PinReleaseItem[];
    dated2027: PinReleaseItem[];
    retailDrops: PinReleaseItem[];
  };
}

let pinReleasesCache: { payload: PinReleasesFeedPayload; expiresAt: number } | null = null;

function decodeReleaseHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#8217;|&#x2019;/g, "'")
    .replace(/&#8216;|&#x2018;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&#8212;|&mdash;/g, '—')
    .replace(/&nbsp;/g, ' ')
    .replace(/&reg;|&#174;/g, '®')
    .replace(/&trade;|&#8482;/g, '™')
    .replace(/&amp;/g, '&');
}

function stripReleaseHtmlTags(html: string): string {
  return decodeReleaseHtmlEntities(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPriceInfo(text: string): { label: string; num: number | null } {
  const m = text.match(/\$(\d{1,4}(?:\.\d{2})?)/);
  if (!m) return { label: '', num: null };
  const num = Number(m[1]);
  return {
    label: Number.isFinite(num) ? `$${num.toFixed(2)}` : m[0],
    num: Number.isFinite(num) ? num : null,
  };
}

function extractEditionInfo(text: string): { label: string; short: 'LE' | 'LR' | 'OE' | 'Set' } {
  const leNum = text.match(/limited\s+edition\s+(?:size\s+)?(?:of\s+)?(\d{1,3}(?:,\d{3})*|\d{2,5})/i)
    || text.match(/\bLE\s*(?:of\s*)?(\d{1,3}(?:,\d{3})*|\d{2,5})\b/i);
  if (leNum) {
    return { label: `LE ${leNum[1]}`, short: 'LE' };
  }
  if (/limited\s+edition/i.test(text)) {
    return { label: 'Limited Edition', short: 'LE' };
  }
  if (/limited\s+release|\bLR\b/i.test(text)) {
    return { label: 'Limited Release', short: 'LR' };
  }
  if (/blind\s+box|mystery|pin\s+set|boxed\s+set/i.test(text)) {
    return { label: 'Mystery / Set', short: 'Set' };
  }
  if (/open\s+edition|\bOE\b/i.test(text)) {
    return { label: 'Open Edition', short: 'OE' };
  }
  return { label: 'Official Release', short: 'OE' };
}

function detectVenues(text: string): string[] {
  const lower = text.toLowerCase();
  const venues: string[] = [];
  if (lower.includes('walt disney world') || lower.includes('wdw') || lower.includes('epcot') || lower.includes('magic kingdom')) {
    venues.push('Walt Disney World');
  }
  if (lower.includes('disneyland resort') || (lower.includes('disneyland') && !lower.includes('disneyland paris'))) {
    venues.push('Disneyland Resort');
  }
  if (lower.includes('disneyland paris') || lower.includes('dlp')) {
    venues.push('Disneyland Paris');
  }
  if (lower.includes('disney store') || lower.includes('shopdisney')) {
    venues.push('Disney Store US');
  }
  if (lower.includes('boxlunch')) {
    venues.push('BoxLunch');
  }
  if (lower.includes('hot topic')) {
    venues.push('Hot Topic');
  }
  if (lower.includes('mickey\'s of glendale') || lower.includes('wdi') || lower.includes('imagineering')) {
    venues.push('WDI / MOG');
  }
  if (lower.includes('dssh') || lower.includes('studio store hollywood')) {
    venues.push('Disney Studio Store Hollywood');
  }
  if (lower.includes('cruise line')) {
    venues.push('Disney Cruise Line');
  }
  if (lower.includes('tokyo')) {
    venues.push('Tokyo Disney Resort');
  }
  return venues.length > 0 ? venues : ['Disney Parks'];
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function parseAtomPostIntoArticle(entryXml: string, idx: number): PinReleaseArticle | null {
  const rawTitle = (entryXml.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const title = stripReleaseHtmlTags(rawTitle);
  if (!title) return null;

  const publishedAt = ((entryXml.match(/<published>([\s\S]*?)<\/published>/i) || [])[1] || '').trim()
    || new Date().toISOString();
  const sourceUrl = ((entryXml.match(/<link[^>]+rel="alternate"[^>]+href="([^"]+)"/i)
    || entryXml.match(/<link[^>]+href="([^"]+)"/i)) || [])[1] || 'https://disneypinsblog.com/blogs/news';
  const rawContent = (entryXml.match(/<content[^>]*>([\s\S]*?)<\/content>/i) || [])[1] || '';
  const html = decodeReleaseHtmlEntities(rawContent);

  const idSlug = (sourceUrl.split('/').pop() || `release-${idx}`)
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .slice(0, 64);
  const articleId = `news-${idSlug}`;
  const displayDate = formatShortDate(publishedAt);

  // Extract all images in document order
  const allImages: Array<{ url: string; alt: string; pos: number }> = [];
  const imgRegex = /<img\b[^>]*>/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgRegex.exec(html)) !== null) {
    const tag = imgMatch[0];
    const src = (tag.match(/src=["']([^"']+)["']/i) || [])[1] || '';
    const alt = stripReleaseHtmlTags((tag.match(/alt=["']([^"']*)["']/i) || [])[1] || '');
    if (src && src.startsWith('https://') && !/logo|icon|avatar|badge|pixel/i.test(src)) {
      allImages.push({ url: src, alt, pos: imgMatch.index });
    }
  }

  // Extract structured tokens (headings, list items, images) in exact reading order
  const tokenRegex = /<(h[2-5]|li|p|img)\b[^>]*>([\s\S]*?)<\/\1>|<img\b[^>]*>/gi;
  let currentVenue = detectVenues(title)[0];
  const releasedPins: PinReleaseItem[] = [];
  const cleanParagraphs: string[] = [];
  const usedImgUrls = new Set<string>();
  let pendingPinIdx: number | null = null;

  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(html)) !== null) {
    const full = m[0];
    const tagName = (m[1] || 'img').toLowerCase();
    const inner = m[2] || '';

    if (tagName === 'img') {
      const src = (full.match(/src=["']([^"']+)["']/i) || [])[1] || '';
      const alt = stripReleaseHtmlTags((full.match(/alt=["']([^"']*)["']/i) || [])[1] || '');
      if (src && src.startsWith('https://') && !/logo|icon|avatar/i.test(src)) {
        if (pendingPinIdx !== null && releasedPins[pendingPinIdx] && !releasedPins[pendingPinIdx].imageUrl) {
          releasedPins[pendingPinIdx].imageUrl = src;
          usedImgUrls.add(src);
          pendingPinIdx = null;
        } else if (releasedPins.length === 0 && !usedImgUrls.has(src)) {
          // Single-pin post where image comes with paragraph
          usedImgUrls.add(src);
        } else if (alt && !usedImgUrls.has(src)) {
          // Standalone named release image
          const ed = extractEditionInfo(alt);
          const pr = extractPriceInfo(alt);
          releasedPins.push({
            id: `${articleId}-img-${releasedPins.length}`,
            title: alt.replace(/\s+Pin$/i, ' Pin').slice(0, 120),
            imageUrl: src,
            retailPrice: pr.label || 'Retail TBA',
            retailPriceNum: pr.num,
            edition: ed.label,
            editionShort: ed.short,
            location: currentVenue,
            releaseDate: displayDate,
            notes: '',
            sourceUrl,
            articleId,
          });
          usedImgUrls.add(src);
        }
      }
      continue;
    }

    const plain = stripReleaseHtmlTags(inner);
    if (!plain || plain.length < 3) continue;

    if (tagName.startsWith('h')) {
      const venues = detectVenues(plain);
      if (venues.length > 0 && /walt disney|disneyland|disney store|boxlunch|hot topic|paris|tokyo|cruise|glendale|wdi/i.test(plain)) {
        currentVenue = venues[0];
      }
      continue;
    }

    if (tagName === 'li') {
      const strongMatch = inner.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
      const pinTitleRaw = strongMatch
        ? stripReleaseHtmlTags(strongMatch[1]).replace(/[:–—-]+$/, '').trim()
        : plain.split(/[:–—]/)[0].trim();
      const pinTitle = pinTitleRaw.slice(0, 120);
      if (pinTitle.length >= 3 && !/click here|subscribe|follow us/i.test(pinTitle)) {
        const pr = extractPriceInfo(plain);
        const ed = extractEditionInfo(plain);
        const venueFromLi = /walt disney world|disneyland|disney store|boxlunch|hot topic/i.test(plain)
          ? detectVenues(plain)[0]
          : currentVenue;
        const dateMatch = plain.match(/(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}/i);
        const notes = plain
          .replace(strongMatch ? stripReleaseHtmlTags(strongMatch[1]) : '', '')
          .replace(/^[:\s–—-]+/, '')
          .trim()
          .slice(0, 260);
        // Check if img is embedded directly inside the li
        const embeddedSrc = (inner.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1] || '';
        const item: PinReleaseItem = {
          id: `${articleId}-pin-${releasedPins.length}`,
          title: pinTitle,
          imageUrl: embeddedSrc.startsWith('https://') ? embeddedSrc : '',
          retailPrice: pr.label || 'Retail TBA',
          retailPriceNum: pr.num,
          edition: ed.label,
          editionShort: ed.short,
          location: venueFromLi,
          releaseDate: dateMatch ? dateMatch[0] : displayDate,
          notes,
          sourceUrl,
          articleId,
        };
        if (item.imageUrl) usedImgUrls.add(item.imageUrl);
        releasedPins.push(item);
        pendingPinIdx = item.imageUrl ? null : releasedPins.length - 1;
        continue;
      }
    }

    if (tagName === 'p') {
      // Skip purely promotional/affiliate filler lines
      if (/as an amazon associate|affiliate links|dpb store|click here to buy|subscribe to our/i.test(plain)) {
        continue;
      }
      if (plain.length >= 24 && cleanParagraphs.length < 6) {
        cleanParagraphs.push(plain);
      }
    }
  }

  const coverImage = allImages[0]?.url || releasedPins.find((p) => p.imageUrl)?.imageUrl || '';

  // For single-release blog posts without <li> bullets, synthesize the primary released pin cleanly
  const fullPlainText = stripReleaseHtmlTags(html);
  if (releasedPins.length === 0 && coverImage) {
    const pr = extractPriceInfo(fullPlainText);
    const ed = extractEditionInfo(`${title} ${fullPlainText}`);
    const venues = detectVenues(`${title} ${fullPlainText}`);
    releasedPins.push({
      id: `${articleId}-main`,
      title: title.replace(/\s+at\s+(?:Disney Store|BoxLunch|Hot Topic|DPB Store)!?$/i, '').trim(),
      imageUrl: coverImage,
      retailPrice: pr.label || 'Retail TBA',
      retailPriceNum: pr.num,
      edition: ed.label,
      editionShort: ed.short,
      location: venues[0],
      releaseDate: displayDate,
      notes: cleanParagraphs[0] || '',
      sourceUrl,
      articleId,
    });
  } else {
    // Fill any pin missing its image with remaining unused images in order or coverImage
    const unused = allImages.map((i) => i.url).filter((u) => !usedImgUrls.has(u));
    let uIdx = 0;
    for (const pin of releasedPins) {
      if (!pin.imageUrl) {
        pin.imageUrl = unused[uIdx++] || coverImage;
      }
    }
  }

  // Categorize professionally
  const lowerTitle = title.toLowerCase();
  let category: PinReleaseArticle['category'] = 'Park Release';
  if (/week\s+\d|pin\s+drop|new disney pins/i.test(lowerTitle)) {
    category = 'Weekly Park Drop';
  } else if (/disney store|shopdisney/i.test(lowerTitle)) {
    category = 'Disney Store';
  } else if (/complete\s+.*collection|checklist|guide/i.test(lowerTitle)) {
    category = 'Collection Guide';
  } else if (/boxlunch|hot topic|blind box|loungefly|dpb store|pink a la mode/i.test(lowerTitle)) {
    category = 'Retail & Blind Box';
  }

  const parks = detectVenues(`${title} ${fullPlainText.slice(0, 1200)}`);

  const allPrices = releasedPins
    .map((p) => p.retailPriceNum)
    .filter((n): n is number => typeof n === 'number' && n > 0);
  if (allPrices.length === 0) {
    const fallbackP = extractPriceInfo(fullPlainText);
    if (fallbackP.num) allPrices.push(fallbackP.num);
  }
  let priceRange = 'Official Release';
  if (allPrices.length === 1) {
    priceRange = `$${allPrices[0].toFixed(2)} retail`;
  } else if (allPrices.length > 1) {
    const minP = Math.min(...allPrices);
    const maxP = Math.max(...allPrices);
    priceRange = minP === maxP ? `$${minP.toFixed(2)} retail` : `$${minP.toFixed(2)} – $${maxP.toFixed(2)}`;
  }

  const summary =
    cleanParagraphs[0] ||
    (releasedPins.length > 1
      ? `${releasedPins.length} officially released Disney pins announced for ${parks.slice(0, 2).join(' & ')}.`
      : `Official Disney pin release spotlight covering ${title} (${parks[0]}).`);

  const wordCount = fullPlainText.split(/\s+/).filter(Boolean).length;
  const readMins = Math.max(1, Math.min(6, Math.round(wordCount / 180)));

  return {
    id: articleId,
    title,
    publishedAt,
    displayDate,
    category,
    parks,
    coverImage,
    summary: summary.slice(0, 240),
    paragraphs: cleanParagraphs,
    releasedPins,
    priceRange,
    readTime: `${readMins} min read`,
    sourceName: 'Disney Pins Blog',
    sourceUrl,
  };
}

async function fetchLivePinReleasesFeed(): Promise<PinReleasesFeedPayload> {
  const [atomRes, shopRes] = await Promise.allSettled([
    fetch('https://disneypinsblog.com/blogs/news.atom', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PinVault/1.0)' },
      signal: AbortSignal.timeout(6500),
    }),
    fetch('https://disneypinsblog.com/products.json?limit=24', {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PinVault/1.0)' },
      signal: AbortSignal.timeout(5500),
    }),
  ]);

  const articles: PinReleaseArticle[] = [];
  if (atomRes.status === 'fulfilled' && atomRes.value.ok) {
    const xml = await atomRes.value.text();
    const entries = xml.split('<entry>').slice(1, 25);
    entries.forEach((entryXml, idx) => {
      const parsed = parseAtomPostIntoArticle(entryXml, idx);
      if (parsed && parsed.coverImage) {
        articles.push(parsed);
      }
    });
  }

  // Build curated discovery shelves from official release pins + fresh Shopify arrivals
  const allReleasePins = articles.flatMap((a) => a.releasedPins).filter((p) => Boolean(p.imageUrl));

  const shopArrivals: PinReleaseItem[] = [];
  if (shopRes.status === 'fulfilled' && shopRes.value.ok) {
    try {
      const data = (await shopRes.value.json()) as {
        products?: Array<{
          id: number;
          title: string;
          handle: string;
          published_at?: string;
          images?: Array<{ src?: string }>;
          variants?: Array<{ price?: string }>;
        }>;
      };
      for (const prod of data.products || []) {
        const img = prod.images?.[0]?.src || '';
        const priceNum = Number(prod.variants?.[0]?.price || 0);
        if (!prod.title || !img) continue;
        const ed = extractEditionInfo(prod.title);
        shopArrivals.push({
          id: `dpb-shop-${prod.id}`,
          title: prod.title,
          imageUrl: img,
          retailPrice: priceNum > 0 ? `$${priceNum.toFixed(2)}` : 'Retail TBA',
          retailPriceNum: priceNum > 0 ? priceNum : null,
          edition: ed.label,
          editionShort: ed.short,
          location: 'Disney Parks / Online',
          releaseDate: prod.published_at ? formatShortDate(prod.published_at) : 'New Release',
          notes: '',
          sourceUrl: `https://disneypinsblog.com/products/${prod.handle}`,
          articleId: '',
        });
      }
    } catch {
      // ignore malformed shop json
    }
  }

  const dedupePins = (items: PinReleaseItem[], max = 14): PinReleaseItem[] => {
    const seen = new Set<string>();
    const out: PinReleaseItem[] = [];
    for (const item of items) {
      const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!key || seen.has(key) || !item.imageUrl) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= max) break;
    }
    return out;
  };

  const weeklyParkPins = articles
    .filter((a) => a.category === 'Weekly Park Drop' || a.category === 'Park Release')
    .flatMap((a) => a.releasedPins);

  const disneyStorePins = articles
    .filter((a) => a.category === 'Disney Store' || a.parks.includes('Disney Store US'))
    .flatMap((a) => a.releasedPins);

  const dated2027Pins = [...allReleasePins, ...shopArrivals].filter((p) =>
    /2027|new year|holiday|christmas/i.test(`${p.title} ${p.notes}`)
  );

  const retailPins = [
    ...articles
      .filter((a) => a.category === 'Retail & Blind Box')
      .flatMap((a) => a.releasedPins),
    ...shopArrivals,
  ];

  return {
    updatedAt: new Date().toISOString(),
    articles,
    shelves: {
      recentlyReleased: dedupePins([...weeklyParkPins, ...shopArrivals], 12),
      newAtDisneyStore: dedupePins([...disneyStorePins, ...shopArrivals.slice(4)], 10),
      dated2027: dedupePins(dated2027Pins, 10),
      retailDrops: dedupePins(retailPins, 12),
    },
  };
}

app.get('/api/pin-releases', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1';
    if (!forceRefresh && pinReleasesCache && pinReleasesCache.expiresAt > Date.now()) {
      res.json(pinReleasesCache.payload);
      return;
    }
    const payload = await fetchLivePinReleasesFeed();
    if (payload.articles.length > 0 || payload.shelves.recentlyReleased.length > 0) {
      pinReleasesCache = {
        payload,
        expiresAt: Date.now() + 15 * 60 * 1000,
      };
    }
    res.json(payload);
  } catch (err) {
    console.error('Pin releases feed error:', err);
    res.status(500).json({ error: 'Unable to load latest Disney pin releases right now.' });
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    // HMR/WS are intentionally disabled in middlewareMode; serve /@vite/client with a connected
    // no-op transport so CSS/PWA helpers work cleanly without opening a port-24678 WebSocket
    // or throwing SendBeforeConnectError.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          /const transport = normalizeModuleRunnerTransport\([\s\S]*?\)\(\)\);/,
          'const transport = normalizeModuleRunnerTransport({ connect() {}, disconnect() {}, send() {} });'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PinVault server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
