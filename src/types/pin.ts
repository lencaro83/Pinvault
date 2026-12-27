export type PinCategory = 'official' | 'third_party';

export type RarityTier = 'Common' | 'Uncommon' | 'Rare' | 'Very Rare' | 'Grail';

export type ScrapperRisk = 'Low' | 'Moderate' | 'High' | 'Extreme';

export type CollectionStatus = 'owned' | 'trader' | 'iso';

export type PinBoardTheme = 'cork' | 'obsidian' | 'velvet' | 'slate';

export interface PinBoard {
  id: string;
  name: string;
  description: string;
  theme: PinBoardTheme;
  pinIds: string[];
  createdAt: string;
}

export interface PricePoint {
  date: string; // e.g. "2024 Q4"
  price: number;
}

export interface RecentSale {
  date: string;
  price: number;
  marketplace: 'eBay' | 'Mercari' | 'Pin Trade Market' | 'Whatnot' | 'Collectible Auction';
  condition: 'New on Card' | 'Loose Mint' | 'Loose Traded';
}

export interface PinEmblemSpec {
  shape: 'shield' | 'circle' | 'hex' | 'ticket' | 'stamp' | 'diamond' | 'arch' | 'castle' | 'badge';
  metal: 'gold' | 'silver' | 'bronze' | 'rosegold' | 'blacknickel';
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  monogram: string;
  sublabel: string;
  motif: 'star' | 'crown' | 'compass' | 'anchor' | 'lantern' | 'spark' | 'wave' | 'mountain' | 'flame' | 'leaf' | 'music' | 'bolt' | 'mask' | 'key' | 'heart' | 'castle';
}

export interface DisneyPin {
  id: string;
  pinNumber: string; // PinPics / Pin & Pop / SKU reference
  pinventoryCode: string;
  title: string;
  category: PinCategory;
  manufacturer: string; // e.g. "Disney Parks Official", "Loungefly", "Pink a la Mode", "Artland", "FiGPiN"
  approvedForParkTrading: boolean;
  setName: string;
  seriesWave: string;
  releaseDate: string; // ISO date YYYY-MM-DD or YYYY-MM
  releaseYear: number;
  editionType: string; // e.g. "Open Edition", "LE 1000", "LR", "Chaser", "Super Chaser", "DSSH LE 300"
  editionSize: number | null;
  rarity: RarityTier;
  park: string; // e.g. "Walt Disney World", "Disneyland Resort", "EPCOT", "Disney Cruise Line", "Tokyo DisneySea", "Online / Retail"
  resort: string; // e.g. "Disney's Polynesian Village", "Grand Floridian", "None / Park-Wide"
  cruiseLine: string; // e.g. "Disney Wish", "Disney Treasure", "Disney Fantasy", "Castaway Cay", "None"
  attraction: string; // e.g. "Haunted Mansion", "Journey into Imagination", "Space Mountain", "None"
  characters: string[];
  movieOrShow: string; // exact franchise / movie / show title
  ownedEntity?: string; // Disney-owned entity / studio / division
  mediaType: 'Movie' | 'TV Show' | 'Park Original' | 'Short' | 'Franchise';
  era: string; // e.g. "Classic", "Renaissance", "Modern", "2020s"
  dimensions: string;
  metalFinish: string;
  backstamp: string;
  postStyle: string;
  originalRetailPrice: number;
  currentResellLow: number;
  currentResellHigh: number;
  lastSoldPrice: number;
  lastSoldDate: string;
  priceHistory: PricePoint[];
  recentSales: RecentSale[];
  scrapperRisk: ScrapperRisk;
  fakeDetectionTips: string[];
  authenticChecklist: string[];
  historySummary: string;
  sourceCatalogs: (
    | 'Pin & Pop'
    | 'Disney Pinventory'
    | 'PinPics'
    | 'PinTradingDB'
    | 'Disney Store Official'
    | 'Disney Pins Blog'
    | 'PinVault Community'
    | 'Retail Archive'
  )[];
  sourceUrl?: string; // Original release page URL containing official pin photos
  imageUrl?: string; // User-attached actual pin photo or direct image URL
  emblem?: PinEmblemSpec; // Crafted enamel SVG medallion fallback when no direct photo URL is embedded
  isUserSubmitted?: boolean;
  tripleVerified?: boolean;
  verifiedDbCount?: number;
}

export interface PinEditRequest {
  id: string;
  pinId: string;
  pinTitle: string;
  requesterId: string;
  requesterName: string;
  proposedTitle: string;
  proposedPinNumber: string;
  proposedSetName: string;
  proposedReleaseDate: string;
  proposedReleaseYear: number;
  proposedEditionType: string;
  proposedPark: string;
  proposedCharacters: string[];
  proposedHistorySummary: string;
  sourceProofUrl: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  adminNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScanCheckItem {
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface ScanResult {
  verdict: 'authentic' | 'suspicious' | 'likely_fake' | 'uncertain';
  confidence: number;
  summary: string;
  pinName: string;
  pinNumber: string;
  pinCategory: 'official' | 'third_party' | 'unknown';
  manufacturer: string;
  parkOrOrigin: string;
  setName: string;
  franchise: string;
  characters: string[];
  releaseDate: string;
  editionSize: string;
  rarity: string;
  estimatedRetailPrice: string;
  estimatedResellRange: string;
  estimatedLastSold: string;
  historyNotes: string;
  redFlags: string[];
  authenticIndicators: string[];
  frontChecks: ScanCheckItem[];
  backChecks: ScanCheckItem[];
  nextSteps: string;
  isPinVisible: boolean;
  detectedText?: string;
  visualClues?: string[];
  photoQuality?: 'good' | 'fair' | 'poor';
  photoQualityNote?: string;
}

export interface SavedScanEntry {
  id: string;
  scannedAt: string;
  frontImage: string; // small compressed thumbnail data URL
  backImage?: string;
  mode: 'live' | 'photo';
  result: ScanResult;
}

export interface BoardDetectedPin {
  id: string;
  index: number;
  box2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized 0..1000
  pinName: string;
  setName: string;
  franchise: string;
  characters: string[];
  manufacturer: string;
  pinCategory: 'official' | 'third_party' | 'unknown';
  releaseDate?: string;
  releaseYear: number | null;
  editionType?: string;
  park?: string;
  rarity?: string;
  verdict: 'authentic' | 'suspicious' | 'likely_fake' | 'uncertain';
  confidence: number;
  fakeReasons?: string[];
  estimatedRetailPrice: string;
  estimatedLastSold: string;
  quickNote: string;
  visibleText?: string;
  metalFinish?: string;
  distinctiveColors?: string[];
  pinShape?: string;
}

export interface PinEvent {
  id: string;
  title: string;
  host: string;
  dateISO: string;
  displayDate: string;
  dayOfWeek: string;
  time: string;
  location: string;
  country: 'US' | 'INTL';
  eventType: 'Trading Meet' | 'Convention' | 'Park Release' | 'Online Swap';
  description: string;
  rsvpStatus?: 'going' | 'interested';
  accentColor: string;
  initials: string;
  placeId?: string;
}

export interface PinGuide {
  id: string;
  title: string;
  category: 'Authentication' | 'Market Watch' | 'Trading Etiquette' | 'Database Guide';
  readTime: string;
  summary: string;
  keyPoints: string[];
}

export interface DirectoryWebsite {
  name: string;
  url: string;
  bestFor: string;
  highlights: string[];
  coversNewReleases: boolean;
  coversPricing: boolean;
  coversThirdParty: boolean;
}

export interface PinFilterState {
  search: string;
  category: 'all' | 'official' | 'third_party';
  entity: string;
  park: string;
  resort: string;
  cruiseLine: string;
  attraction: string;
  character: string;
  setName: string;
  movieOrShow: string;
  rarity: string;
  mediaType: string;
  scrapperRisk: string;
  sortBy: 'newest' | 'last_sold_desc' | 'resell_desc' | 'retail_asc' | 'name_asc' | 'rarity_desc';
}

export interface PinReleaseItem {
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

export interface PinReleaseArticle {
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

export interface PinReleasesFeed {
  updatedAt: string;
  articles: PinReleaseArticle[];
  shelves: {
    recentlyReleased: PinReleaseItem[];
    newAtDisneyStore: PinReleaseItem[];
    dated2027: PinReleaseItem[];
    retailDrops: PinReleaseItem[];
  };
}

