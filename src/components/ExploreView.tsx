import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bookmark,
  Calendar,
  Camera,
  Check,
  ChevronRight,
  ExternalLink,
  Globe,
  HelpCircle,
  Loader2,
  Newspaper,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ATTRACTIONS_LIST,
  CHARACTERS_LIST,
  CRUISE_LINE_LIST,
  DISNEY_MOVIES_AND_SHOWS,
  DISNEY_OWNED_ENTITIES,
  EXTRA_CHARACTERS_WITH_PINS,
  PARKS_LIST,
  RESORTS_LIST,
} from '../data/taxonomy';
import type {
  CollectionStatus,
  DisneyPin,
  PinBoard,
  PinBoardTheme,
  PinFilterState,
  PinReleaseItem,
  PinReleasesFeed,
  RarityTier,
} from '../types/pin';
import { PinVisual } from './PinVisual';
import { ReverseImageSearchModal } from './ReverseImageSearchModal';

interface ExploreViewProps {
  pins: DisneyPin[];
  archiveLoading?: boolean;
  filters: PinFilterState;
  onChangeFilters: (next: PinFilterState) => void;
  onResetFilters: () => void;
  onSelectPin: (pin: DisneyPin) => void;
  collectionMap: Record<string, CollectionStatus[]>;
  onToggleStatus: (pinId: string, status: CollectionStatus) => void;
  onSetPinPhoto: (pinId: string, photoUrl: string | null) => void;
  onCreatePinCard: (pin: DisneyPin) => void;
  onMarkOwned: (pinId: string) => void;
  pinboards: PinBoard[];
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onTogglePinInBoard: (boardId: string, pinId: string) => void;
  liveSearchTrigger?: string | null;
  onClearLiveSearchTrigger?: () => void;
  releasesFeed?: PinReleasesFeed | null;
  savedReleaseIds?: Set<string>;
  onSaveReleasePin?: (item: PinReleaseItem, status: CollectionStatus) => void;
  onOpenNews?: (articleId?: string) => void;
  onOpenEvents?: () => void;
  onOpenTrivia?: () => void;
  onOpenScanner?: () => void;
}

const PAGE_SIZE = 48;

const RARITY_RANK: Record<RarityTier, number> = {
  Common: 1,
  Uncommon: 2,
  Rare: 3,
  'Very Rare': 4,
  Grail: 5,
};

function inferEntity(pin: DisneyPin): string {
  if (pin.ownedEntity) return pin.ownedEntity;
  const text = `${pin.manufacturer} ${pin.movieOrShow} ${pin.park} ${pin.setName}`.toLowerCase();
  if (text.includes('loungefly')) return 'Loungefly (3rd Party Licensed)';
  if (text.includes('pink a la mode')) return 'Pink a la Mode (3rd Party Licensed)';
  if (text.includes('artland')) return 'Artland Fine Art (3rd Party Licensed)';
  if (text.includes('figpin')) return 'FiGPiN (3rd Party Licensed)';
  if (text.includes('hot topic') || text.includes('bioworld') || text.includes('boxlunch'))
    return 'Hot Topic / BoxLunch / Bioworld';
  if (text.includes('cruise line') || pin.cruiseLine !== 'None') return 'Disney Cruise Line';
  if (text.includes('studio store hollywood') || text.includes('dssh'))
    return 'Disney Studio Store Hollywood (DSSH)';
  if (text.includes('d23')) return 'D23 Official Fan Club';
  if (text.includes('tokyo')) return 'Tokyo Disney Resort (OLC)';
  if (text.includes('paris')) return 'Disneyland Paris (Euro Disney)';
  if (text.includes('shanghai') || text.includes('hong kong'))
    return 'Hong Kong & Shanghai Disney Resort';
  if (text.includes('star wars') || text.includes('mandalorian')) return 'Star Wars / Lucasfilm';
  if (text.includes('loki') || text.includes('marvel') || text.includes('agatha'))
    return 'Marvel Studios & Comics';
  if (text.includes('inside out') || text.includes('cars') || text.includes('toy story') || text.includes('pixar'))
    return 'Pixar Animation Studios';
  if (text.includes('bluey')) return 'Disney Jr. & Bluey (Ludo Co-Brand)';
  if (text.includes('gravity falls') || text.includes('phineas') || text.includes('owl house'))
    return 'Disney Channel & Disney Television';
  if (text.includes('avatar') || text.includes('anastasia') || text.includes('home alone'))
    return '20th Century Studios (Avatar, Home Alone, Anastasia)';
  if (text.includes('muppet')) return 'The Muppets Studio';
  if (pin.mediaType === 'Park Original') return 'Disney Parks Official';
  return 'Walt Disney Animation Studios';
}

interface LivePinHit {
  title: string;
  url: string;
  source: string;
  price?: string;
  imageUrl?: string;
  snippet?: string;
}

interface LiveResult {
  query: string;
  summary: string;
  hits: LivePinHit[];
  sources: Array<{ title: string; url: string }>;
}

const BROWSE_COLLECTIONS = [
  { label: 'Hidden Disney', query: 'Hidden Disney', subtitle: 'Cast Member & Chasers', accent: 'from-[#1B3A70] to-[#0E2046]' },
  { label: 'Enchanted Doors', query: 'Enchanted', subtitle: 'Monthly Limited Series', accent: 'from-[#3E245E] to-[#1A133B]' },
  { label: 'Haunted Mansion', query: 'Haunted Mansion', subtitle: '999 Happy Haunts', accent: 'from-[#163D3B] to-[#0B2028]' },
  { label: 'Star Wars', query: 'Star Wars', subtitle: 'Galaxy’s Edge & Sagas', accent: 'from-[#2A2D48] to-[#11172B]' },
  { label: 'Disney Dogs & Cats', query: 'Stitch', subtitle: 'Stitch, Marie & Pets', accent: 'from-[#4A2738] to-[#1E1328]' },
  { label: 'Holiday & 2027', query: 'Holiday', subtitle: 'Dated & Seasonal Drops', accent: 'from-[#4A3216] to-[#1F1711]' },
  { label: 'Loungefly & 3rd Party', query: 'Loungefly', subtitle: 'BoxLunch & Hot Topic', accent: 'from-[#183854] to-[#0D1E35]' },
  { label: 'Pixar Classics', query: 'Pixar', subtitle: 'Toy Story, Up & Inside Out', accent: 'from-[#1B4258] to-[#0F2134]' },
] as const;

const BROWSE_PARKS = [
  { label: 'Walt Disney World', filterValue: 'Walt Disney World', abbr: 'WDW', ring: 'border-[#E6BC5C]/50 bg-[#1B315E]' },
  { label: 'Disneyland Resort', filterValue: 'Disneyland Resort', abbr: 'DLR', ring: 'border-[#F2A6B3]/50 bg-[#3B1F3A]' },
  { label: 'Disneyland Paris', filterValue: 'Disneyland Paris', abbr: 'DLP', ring: 'border-[#9CC3FF]/50 bg-[#1C2F57]' },
  { label: 'Tokyo DisneySea', filterValue: 'Tokyo Disney Resort', abbr: 'TDR', ring: 'border-[#7FD8C2]/50 bg-[#14373D]' },
  { label: 'Disney Cruise Line', filterValue: 'Disney Cruise Line', abbr: 'DCL', ring: 'border-[#89B4FA]/50 bg-[#13294B]' },
  { label: 'Disney Store / Online', filterValue: 'Online / Retail', abbr: 'SHOP', ring: 'border-[#F0C975]/50 bg-[#2E2514]' },
] as const;

export const ExploreView: React.FC<ExploreViewProps> = ({
  pins,
  archiveLoading = false,
  filters,
  onChangeFilters,
  onResetFilters,
  onSelectPin,
  collectionMap,
  onToggleStatus,
  liveSearchTrigger,
  onClearLiveSearchTrigger,
  onSetPinPhoto,
  onCreatePinCard,
  onMarkOwned,
  pinboards,
  onCreatePinboard,
  onTogglePinInBoard,
  releasesFeed,
  savedReleaseIds,
  onSaveReleasePin,
  onOpenNews,
  onOpenEvents,
  onOpenTrivia,
  onOpenScanner,
}) => {
  const [showFilters, setShowFilters] = useState(false);
  const [showReverseSearch, setShowReverseSearch] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [trendingWindow, setTrendingWindow] = useState<'today' | 'week'>('today');
  const [brokenReleaseImgs, setBrokenReleaseImgs] = useState<Record<string, boolean>>({});
  const [liveQuery, setLiveQuery] = useState('');
  const [liveCategory, setLiveCategory] = useState<'all' | 'official' | 'third_party' | 'new_releases' | 'pricing'>('all');
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveResult, setLiveResult] = useState<LiveResult | null>(null);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filters]);

  const runLiveSearch = async (queryText: string, cat = liveCategory) => {
    const q = queryText.trim();
    if (!q) return;
    setLiveQuery(q);
    setLiveLoading(true);
    setLiveError(null);
    try {
      const resp = await fetch('/api/pin-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, category: cat }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Live lookup failed.');
      setLiveResult({
        query: data.query,
        summary: data.summary,
        hits: Array.isArray(data.hits) ? data.hits : [],
        sources: data.sources || [],
      });
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Unable to reach live pin search.');
    } finally {
      setLiveLoading(false);
    }
  };

  useEffect(() => {
    if (liveSearchTrigger) {
      void runLiveSearch(liveSearchTrigger, 'pricing');
      onClearLiveSearchTrigger?.();
      const el = document.getElementById('live-web-lookup');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSearchTrigger]);

  const entityOptions = useMemo(() => {
    const merged = new Set<string>(DISNEY_OWNED_ENTITIES);
    for (const p of pins) {
      merged.add(inferEntity(p));
    }
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [pins]);

  const parkOptions = useMemo(() => {
    const merged = new Set<string>(PARKS_LIST);
    for (const p of pins) {
      if (p.park) merged.add(p.park);
    }
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [pins]);

  const resortOptions = useMemo(() => {
    const merged = new Set<string>(RESORTS_LIST);
    for (const p of pins) {
      if (p.resort) merged.add(p.resort);
    }
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [pins]);

  const cruiseOptions = useMemo(() => {
    const merged = new Set<string>(CRUISE_LINE_LIST);
    for (const p of pins) {
      if (p.cruiseLine) merged.add(p.cruiseLine);
    }
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [pins]);

  const attractionOptions = useMemo(() => {
    const merged = new Set<string>(ATTRACTIONS_LIST);
    for (const p of pins) {
      if (p.attraction) merged.add(p.attraction);
    }
    return Array.from(merged).sort((a, b) => a.localeCompare(b));
  }, [pins]);

  const setOptions = useMemo(
    () => Array.from(new Set(pins.map((p) => p.setName).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [pins]
  );

  const allCharacters = useMemo(() => {
    const merged = new Set<string>([
      ...CHARACTERS_LIST,
      ...EXTRA_CHARACTERS_WITH_PINS,
      ...pins.flatMap((p) => p.characters),
    ]);
    return Array.from(merged).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [pins]);

  const allMoviesAndShows = useMemo(() => {
    const merged = new Map<string, string>();
    for (const m of DISNEY_MOVIES_AND_SHOWS) {
      merged.set(m.title, `${m.title} (${m.year} · ${m.studio})`);
    }
    for (const p of pins) {
      if (p.movieOrShow && !merged.has(p.movieOrShow)) merged.set(p.movieOrShow, p.movieOrShow);
    }
    return Array.from(merged.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [pins]);

  const filteredPins = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const list = pins.filter((pin) => {
      if (filters.category !== 'all' && pin.category !== filters.category) return false;
      if (filters.entity && inferEntity(pin) !== filters.entity) return false;
      if (filters.park && pin.park !== filters.park) return false;
      if (filters.resort && pin.resort !== filters.resort) return false;
      if (filters.cruiseLine && pin.cruiseLine !== filters.cruiseLine) return false;
      if (filters.attraction && pin.attraction !== filters.attraction) return false;
      if (filters.character && !pin.characters.some((c) => c.toLowerCase() === filters.character.toLowerCase()))
        return false;
      if (filters.setName && pin.setName !== filters.setName) return false;
      if (filters.movieOrShow && pin.movieOrShow !== filters.movieOrShow) return false;
      if (filters.rarity && pin.rarity !== filters.rarity) return false;
      if (filters.mediaType && pin.mediaType !== filters.mediaType) return false;
      if (filters.scrapperRisk && pin.scrapperRisk !== filters.scrapperRisk) return false;

      if (q) {
        const hay = [
          pin.title,
          pin.pinNumber,
          pin.pinventoryCode,
          pin.setName,
          pin.seriesWave,
          pin.manufacturer,
          pin.park,
          pin.resort,
          pin.cruiseLine,
          pin.attraction,
          pin.movieOrShow,
          inferEntity(pin),
          pin.characters.join(' '),
          pin.editionType,
          pin.rarity,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return list.sort((a, b) => {
      switch (filters.sortBy) {
        case 'last_sold_desc':
          return b.lastSoldPrice - a.lastSoldPrice;
        case 'resell_desc':
          return b.currentResellHigh - a.currentResellHigh;
        case 'retail_asc':
          return a.originalRetailPrice - b.originalRetailPrice;
        case 'rarity_desc':
          return RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity];
        case 'name_asc':
          return a.title.localeCompare(b.title);
        case 'newest':
        default:
          return b.releaseDate.localeCompare(a.releaseDate);
      }
    });
  }, [pins, filters]);

  const visiblePins = useMemo(() => filteredPins.slice(0, visibleCount), [filteredPins, visibleCount]);
  const remainingCount = Math.max(0, filteredPins.length - visiblePins.length);

  const activeFilterCount = [
    filters.entity,
    filters.park,
    filters.resort,
    filters.cruiseLine,
    filters.attraction,
    filters.character,
    filters.setName,
    filters.movieOrShow,
    filters.rarity,
    filters.mediaType,
    filters.scrapperRisk,
  ].filter(Boolean).length;

  const updateFilter = <K extends keyof PinFilterState>(key: K, value: PinFilterState[K]) => {
    onChangeFilters({ ...filters, [key]: value });
  };

  const selectClass =
    'min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] px-3 text-xs text-[#FAF6EC] focus:border-[#E6BC5C] focus:outline-none';

  const trendingTopFive = useMemo(() => {
    const scored = [...pins].sort((a, b) => {
      if (trendingWindow === 'today') {
        const scoreA = (RARITY_RANK[a.rarity] || 1) * 25 + (a.lastSoldPrice || 0) + (a.releaseYear >= 2025 ? 40 : 0);
        const scoreB = (RARITY_RANK[b.rarity] || 1) * 25 + (b.lastSoldPrice || 0) + (b.releaseYear >= 2025 ? 40 : 0);
        return scoreB - scoreA;
      }
      return (b.currentResellHigh || b.lastSoldPrice || 0) - (a.currentResellHigh || a.lastSoldPrice || 0);
    });
    return scored.slice(0, 5);
  }, [pins, trendingWindow]);

  const hasActiveSearchOrFilter = Boolean(filters.search.trim()) || activeFilterCount > 0 || filters.category !== 'all';

  const scrollToCatalog = () => {
    window.setTimeout(() => {
      document.getElementById('explore-catalog-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const renderReleaseRail = (
    title: string,
    subtitle: string,
    items: PinReleaseItem[]
  ) => {
    if (!items || items.length === 0) return null;
    return (
      <section className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-white md:text-xl">{title}</h2>
            <p className="text-xs text-[#9EB2D8]">{subtitle}</p>
          </div>
          {onOpenNews && (
            <button
              type="button"
              onClick={() => onOpenNews()}
              className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#E6BC5C] hover:underline"
            >
              <span>See all</span>
              <ChevronRight size={14} />
            </button>
          )}
        </div>

        <div className="flex gap-3.5 overflow-x-auto pb-2 [scrollbar-width:thin]">
          {items.map((item) => {
            const isSaved = savedReleaseIds?.has(item.id) ?? false;
            const imgBroken = brokenReleaseImgs[item.id];
            return (
              <article
                key={item.id}
                className="group relative flex w-44 shrink-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0F1D3D] transition-colors hover:border-[#E6BC5C]/45 sm:w-48"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (item.articleId && onOpenNews) {
                      onOpenNews(item.articleId);
                    } else if (onOpenNews) {
                      onOpenNews();
                    }
                  }}
                  className="flex flex-1 flex-col text-left"
                >
                  <div className="relative aspect-square w-full overflow-hidden bg-[#081228] p-2.5">
                    {!imgBroken && item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        onError={() => setBrokenReleaseImgs((prev) => ({ ...prev, [item.id]: true }))}
                        className="h-full w-full rounded-xl object-contain transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center rounded-xl bg-[#0D1A38] text-xs font-medium text-[#8EA3C9]">
                        Official Pin
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col p-3">
                    <p className="font-mono-data text-[10px] font-semibold uppercase tracking-wide text-[#E6BC5C]">
                      {item.editionShort} · {item.location}
                    </p>
                    <h3 className="mt-1 line-clamp-2 text-xs font-semibold leading-snug text-white group-hover:text-[#F6DFA2]">
                      {item.title}
                    </h3>
                    <p className="mt-auto pt-2 font-mono-data text-xs font-semibold text-[#8BE2BC]">
                      {item.retailPrice}
                    </p>
                  </div>
                </button>

                {onSaveReleasePin && (
                  <button
                    type="button"
                    onClick={() => onSaveReleasePin(item, 'owned')}
                    aria-label={`Add ${item.title} to collection`}
                    className={`absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full border shadow-md transition-colors ${
                      isSaved
                        ? 'border-[#8BE2BC]/60 bg-[#12382B] text-[#8BE2BC]'
                        : 'border-white/15 bg-[#081228]/90 text-[#FAF6EC] hover:border-[#E6BC5C] hover:bg-[#E6BC5C] hover:text-[#081228]'
                    }`}
                  >
                    {isSaved ? <Check size={14} /> : <Plus size={14} />}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-8">
      {/* Page heading + category split */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white md:text-3xl">Explore Disney Pins</h1>
          <p className="mt-1 text-sm text-[#B4C4E4]">
            Browse newly released Disney Park &amp; Disney Store pins, curated collections, park exclusives, and the full searchable pin archive.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-1">
          {(
            [
              ['all', 'All Pins'],
              ['official', 'Disney Approved'],
              ['third_party', '3rd Party'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => updateFilter('category', val)}
              className={`min-h-[40px] whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                filters.category === val ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Discovery Shortcuts (Events · Pin News & Blogs · Trivia) */}
      {(onOpenEvents || onOpenNews || onOpenTrivia) && (
        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          {onOpenEvents && (
            <button
              type="button"
              onClick={onOpenEvents}
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] px-3 py-3 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/45 hover:text-[#F6DFA2] sm:text-sm"
            >
              <Calendar size={16} className="shrink-0 text-[#E6BC5C]" />
              <span>Events</span>
            </button>
          )}
          {onOpenNews && (
            <button
              type="button"
              onClick={() => onOpenNews()}
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] px-3 py-3 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/45 hover:text-[#F6DFA2] sm:text-sm"
            >
              <Newspaper size={16} className="shrink-0 text-[#E6BC5C]" />
              <span>Pin News</span>
            </button>
          )}
          {onOpenTrivia && (
            <button
              type="button"
              onClick={onOpenTrivia}
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] px-3 py-3 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/45 hover:text-[#F6DFA2] sm:text-sm"
            >
              <HelpCircle size={16} className="shrink-0 text-[#E6BC5C]" />
              <span>Trivia</span>
            </button>
          )}
        </div>
      )}

      {/* Search & Toolbar */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#839AC4]" />
            <input
              type="search"
              value={filters.search}
              onChange={(e) => updateFilter('search', e.target.value)}
              placeholder="Search pin name, PP#, set, character, movie, show, park, or maker…"
              className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0B1630] pl-10 pr-20 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
            />
            <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
              {filters.search && (
                <button
                  type="button"
                  onClick={() => updateFilter('search', '')}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9EB2D8] hover:text-white"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => (onOpenScanner ? onOpenScanner() : setShowReverseSearch(true))}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#E6BC5C] hover:bg-white/[0.06]"
                aria-label="Scan a pin with camera"
                title="Scan a pin with camera"
              >
                <Camera size={16} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowReverseSearch(true)}
              className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border border-[#E6BC5C]/45 bg-[#E6BC5C]/12 px-3.5 text-xs font-semibold text-[#F6DFA2] transition-colors hover:bg-[#E6BC5C]/22"
            >
              <Camera size={15} />
              <span>Image Search</span>
            </button>

            <select
              aria-label="Sort pins"
              value={filters.sortBy}
              onChange={(e) => updateFilter('sortBy', e.target.value as PinFilterState['sortBy'])}
              className="min-h-[44px] rounded-xl border border-white/10 bg-[#0B1630] px-3 text-xs font-medium text-white focus:border-[#E6BC5C] focus:outline-none"
            >
              <option value="newest">Sort: Newest Release</option>
              <option value="last_sold_desc">Sort: Highest Last Sold</option>
              <option value="resell_desc">Sort: Highest Resell</option>
              <option value="retail_asc">Sort: Lowest Retail</option>
              <option value="rarity_desc">Sort: Rarest First</option>
              <option value="name_asc">Sort: Title A–Z</option>
            </select>

            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border px-4 text-xs font-semibold transition-colors ${
                showFilters || activeFilterCount > 0
                  ? 'border-[#E6BC5C]/50 bg-[#E6BC5C]/10 text-[#F6DFA2]'
                  : 'border-white/10 bg-[#0B1630] text-[#DCE5F7] hover:text-white'
              }`}
            >
              <SlidersHorizontal size={14} />
              <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            </button>
          </div>
        </div>

        {/* Detailed Multi-Facet Filter Grid */}
        {showFilters && (
          <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] pt-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Disney-Owned Entity / Studio</label>
              <select
                value={filters.entity}
                onChange={(e) => updateFilter('entity', e.target.value)}
                className={selectClass}
              >
                <option value="">All Entities &amp; Studios ({entityOptions.length})</option>
                {entityOptions.map((ent) => (
                  <option key={ent} value={ent}>
                    {ent}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Movie or TV Show</label>
              <select
                value={filters.movieOrShow}
                onChange={(e) => updateFilter('movieOrShow', e.target.value)}
                className={selectClass}
              >
                <option value="">All Movies &amp; Shows ({allMoviesAndShows.length})</option>
                {allMoviesAndShows.map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Character</label>
              <select
                value={filters.character}
                onChange={(e) => updateFilter('character', e.target.value)}
                className={selectClass}
              >
                <option value="">All Characters ({allCharacters.length})</option>
                {allCharacters.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Park / Release Origin</label>
              <select
                value={filters.park}
                onChange={(e) => updateFilter('park', e.target.value)}
                className={selectClass}
              >
                <option value="">All Parks &amp; Origins ({parkOptions.length})</option>
                {parkOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Disney Resort Hotel</label>
              <select
                value={filters.resort}
                onChange={(e) => updateFilter('resort', e.target.value)}
                className={selectClass}
              >
                <option value="">All Resorts ({resortOptions.length})</option>
                {resortOptions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Cruise Line / Island</label>
              <select
                value={filters.cruiseLine}
                onChange={(e) => updateFilter('cruiseLine', e.target.value)}
                className={selectClass}
              >
                <option value="">All Ships &amp; Islands ({cruiseOptions.length})</option>
                {cruiseOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Attraction</label>
              <select
                value={filters.attraction}
                onChange={(e) => updateFilter('attraction', e.target.value)}
                className={selectClass}
              >
                <option value="">All Attractions ({attractionOptions.length})</option>
                {attractionOptions.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Set / Series</label>
              <select
                value={filters.setName}
                onChange={(e) => updateFilter('setName', e.target.value)}
                className={selectClass}
              >
                <option value="">All Sets ({setOptions.length})</option>
                {setOptions.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Rarity Tier</label>
              <select
                value={filters.rarity}
                onChange={(e) => updateFilter('rarity', e.target.value)}
                className={selectClass}
              >
                <option value="">Any Rarity</option>
                {['Common', 'Uncommon', 'Rare', 'Very Rare', 'Grail'].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Media Type</label>
              <select
                value={filters.mediaType}
                onChange={(e) => updateFilter('mediaType', e.target.value)}
                className={selectClass}
              >
                <option value="">All Media Types</option>
                {['Movie', 'TV Show', 'Park Original', 'Short', 'Franchise'].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#9EB2D8]">Scrapper / Fake Risk</label>
              <select
                value={filters.scrapperRisk}
                onChange={(e) => updateFilter('scrapperRisk', e.target.value)}
                className={selectClass}
              >
                <option value="">Any Risk Level</option>
                {['Low', 'Moderate', 'High', 'Extreme'].map((rk) => (
                  <option key={rk} value={rk}>
                    {rk}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={onResetFilters}
                className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] text-xs font-medium text-[#DCE5F7] transition-colors hover:border-white/20 hover:text-white"
              >
                <RotateCcw size={13} />
                <span>Reset Filters</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Curated Discovery Shelves (visible when browsing Explore without narrowing filters) */}
      {!hasActiveSearchOrFilter && (
        <div className="space-y-8">
          {renderReleaseRail(
            'Recently Released at Disney Parks',
            'Official weekly park drops with Disney release photos and retail pricing',
            releasesFeed?.shelves.recentlyReleased || []
          )}

          {renderReleaseRail(
            'New at Disney Store US',
            'Fresh online official Disney Store releases and limited editions',
            releasesFeed?.shelves.newAtDisneyStore || []
          )}

          {/* Browse by Collection */}
          <section className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white md:text-xl">Browse by Collection</h2>
              <p className="text-xs text-[#9EB2D8]">Jump directly into popular Disney pin themes and collector series</p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {BROWSE_COLLECTIONS.map((col) => (
                <button
                  key={col.label}
                  type="button"
                  onClick={() => {
                    updateFilter('search', col.query);
                    scrollToCatalog();
                  }}
                  className={`group flex min-h-[92px] flex-col justify-between rounded-2xl border border-white/[0.09] bg-gradient-to-br ${col.accent} p-4 text-left transition-colors hover:border-[#E6BC5C]/55`}
                >
                  <p className="font-display text-sm font-bold text-white group-hover:text-[#F6DFA2]">
                    {col.label}
                  </p>
                  <p className="mt-1 text-[11px] text-[#C6D5F0]">{col.subtitle}</p>
                </button>
              ))}
            </div>
          </section>

          {renderReleaseRail(
            'Dated 2027 & Seasonal Releases',
            'New Year 2027, Lunar New Year, and seasonal Disney Parks pin arrivals',
            releasesFeed?.shelves.dated2027 || []
          )}

          {/* Browse by Park */}
          <section className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold text-white md:text-xl">Browse by Park</h2>
              <p className="text-xs text-[#9EB2D8]">Filter the archive by Disney Park resort, Cruise Line, or online release</p>
            </div>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
              {BROWSE_PARKS.map((pk) => (
                <button
                  key={pk.label}
                  type="button"
                  onClick={() => {
                    onChangeFilters({ ...filters, park: pk.filterValue });
                    scrollToCatalog();
                  }}
                  className="group flex flex-col items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#0F1D3D]/80 px-2.5 py-4 text-center transition-colors hover:border-[#E6BC5C]/45"
                >
                  <span
                    className={`flex h-14 w-14 items-center justify-center rounded-full border text-xs font-bold tracking-wider text-[#FAF6EC] transition-transform group-hover:scale-105 ${pk.ring}`}
                  >
                    {pk.abbr}
                  </span>
                  <span className="line-clamp-2 text-[11px] font-semibold leading-tight text-[#DCE5F7] group-hover:text-[#F6DFA2]">
                    {pk.label}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Community Top Trending Top 5 */}
          {trendingTopFive.length > 0 && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <TrendingUp size={18} className="text-[#E6BC5C]" />
                  <div>
                    <h2 className="font-display text-lg font-bold text-white">Trending Pins Top 5</h2>
                    <p className="text-xs text-[#9EB2D8]">Most-sought grails and high-demand pins in the PinVault catalog</p>
                  </div>
                </div>
                <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#0B1630] p-1">
                  {(['today', 'week'] as const).map((win) => (
                    <button
                      key={win}
                      type="button"
                      onClick={() => setTrendingWindow(win)}
                      className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                        trendingWindow === win ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#9EB2D8] hover:text-white'
                      }`}
                    >
                      {win === 'today' ? 'Today' : 'This Week'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4 divide-y divide-white/[0.06]">
                {trendingTopFive.map((pin, idx) => (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={() => onSelectPin(pin)}
                    className="group flex w-full items-center gap-3.5 py-3 text-left transition-colors hover:bg-white/[0.02]"
                  >
                    <span className="font-mono-data w-6 shrink-0 text-center text-sm font-bold text-[#E6BC5C]">
                      #{idx + 1}
                    </span>
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-[#081228]">
                      <PinVisual pin={pin} className="h-full w-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-sm font-semibold text-white group-hover:text-[#F6DFA2]">
                        {pin.title}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-[#9EB2D8]">
                        {pin.park} · {pin.rarity} · {pin.editionType}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono-data text-sm font-semibold text-[#E6BC5C]">
                        ${pin.lastSoldPrice.toFixed(0)}
                      </p>
                      <p className="text-[10px] text-[#839AC4]">Last sold</p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Results count bar */}
      <div id="explore-catalog-results" className="flex flex-wrap items-center justify-between gap-2 scroll-mt-24 text-xs text-[#B4C4E4]">
        <p className="inline-flex items-center gap-2">
          <span>
            Showing <span className="font-mono-data font-semibold text-white">{visiblePins.length.toLocaleString()}</span> of{' '}
            <span className="font-mono-data font-semibold text-white">{filteredPins.length.toLocaleString()}</span> matching pins (
            <span className="font-mono-data">{pins.length.toLocaleString()}</span> unique in catalog)
          </span>
          {archiveLoading && (
            <span className="inline-flex items-center gap-1 text-[#E6BC5C]">
              <Loader2 size={12} className="animate-spin" />
              Loading full archive…
            </span>
          )}
        </p>
        {(filters.search || filters.movieOrShow || filters.character || filters.entity) && (
          <button
            type="button"
            onClick={() => {
              const autoQuery = [
                filters.search,
                filters.movieOrShow,
                filters.character,
                filters.entity,
                filters.park,
                'Disney pin',
              ]
                .filter(Boolean)
                .join(' ');
              void runLiveSearch(autoQuery, filters.category === 'third_party' ? 'third_party' : 'all');
              document.getElementById('live-web-lookup')?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1.5 font-semibold text-[#E6BC5C] hover:underline"
          >
            <Globe size={13} />
            <span>Search The Pin Pal, ParkBound &amp; PinPics live</span>
          </button>
        )}
      </div>

      {/* Pin grid */}
      {filteredPins.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] px-6 py-12 text-center">
          <p className="font-display text-lg font-semibold text-white">No local catalog matches yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#B4C4E4]">
            Use Live Web Database Search below to look up any Disney pin ever made across Pin &amp; Pop, Disney Pinventory, PinPics, and recent releases.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                const q = [filters.movieOrShow, filters.character, filters.entity, filters.park, filters.search, 'Disney pin']
                  .filter(Boolean)
                  .join(' ');
                void runLiveSearch(q, 'all');
                document.getElementById('live-web-lookup')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-sm font-semibold text-[#081228] hover:bg-[#F2CE78]"
            >
              <Globe size={15} />
              <span>Search Live Pin Databases</span>
            </button>
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/12 px-5 text-sm font-medium text-white hover:border-white/25"
            >
              Clear Filters
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visiblePins.map((pin) => {
              const statuses = collectionMap[pin.id] || [];
              return (
                <article
                  key={pin.id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0F1D3D] transition-colors hover:border-white/20"
                >
                  <button
                    type="button"
                    onClick={() => onSelectPin(pin)}
                    className="text-left"
                  >
                    <div className="px-3 pt-3">
                      <PinVisual pin={pin} className="aspect-square w-full" />
                    </div>
                    <div className="p-4 pb-2 pt-1">
                      <p className="truncate font-mono-data text-[11px] text-[#9EB2D8]">
                        {pin.pinNumber} · {pin.category === 'official' ? 'Official' : '3rd Party'} · {pin.rarity}
                      </p>
                      <h3 className="mt-1 line-clamp-2 font-display text-sm font-semibold leading-snug text-white">
                        {pin.title}
                      </h3>
                      <p className="mt-1 truncate text-xs text-[#9EB2D8]">
                        {pin.movieOrShow} · {pin.park}
                      </p>
                    </div>
                  </button>

                  <div className="mx-4 mb-3 mt-1 flex items-end justify-between border-t border-white/[0.06] pt-3">
                    <button
                      type="button"
                      onClick={() => onSelectPin(pin)}
                      className="text-left"
                    >
                      <p className="text-[10px] text-[#839AC4]">Retail / Last Sold</p>
                      <p className="font-mono-data text-sm font-semibold text-white">
                        <span className="text-[#9EB2D8]">${pin.originalRetailPrice.toFixed(0)}</span>
                        <span className="mx-1.5 text-[#4E6696]">/</span>
                        <span className="text-[#E6BC5C]">${pin.lastSoldPrice.toFixed(2)}</span>
                      </p>
                    </button>
                    <div className="flex flex-col items-end gap-0.5">
                      {(pin.scrapperRisk === 'High' || pin.scrapperRisk === 'Extreme') && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#DC5353]">
                          <AlertTriangle size={11} />
                          Fake risk
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-auto grid grid-cols-3 border-t border-white/[0.06]">
                    {(
                      [
                        { key: 'owned', label: 'Own', Icon: Bookmark },
                        { key: 'trader', label: 'Trade', Icon: ArrowLeftRight },
                        { key: 'iso', label: 'ISO', Icon: Star },
                      ] as const
                    ).map(({ key, label, Icon }, idx) => {
                      const active = statuses.includes(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => onToggleStatus(pin.id, key)}
                          className={`flex min-h-[40px] items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                            idx > 0 ? 'border-l border-white/[0.06]' : ''
                          } ${active ? 'bg-[#E6BC5C]/12 text-[#F6DFA2]' : 'text-[#9EB2D8] hover:bg-white/[0.03] hover:text-white'}`}
                        >
                          <Icon size={12} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>

          {remainingCount > 0 && (
            <div className="flex flex-col items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                className="inline-flex min-h-[46px] items-center justify-center rounded-xl border border-white/15 bg-[#0F1D3D] px-7 text-sm font-semibold text-white transition-colors hover:border-[#E6BC5C]/60 hover:text-[#F6DFA2]"
              >
                Load {Math.min(PAGE_SIZE, remainingCount)} More Pins ({remainingCount.toLocaleString()} left)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Live Web Database Lookup */}
      <section
        id="live-web-lookup"
        className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-5 md:p-6"
      >
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Live Web Lookup — Every Pin Made &amp; New Releases</h2>
            <p className="text-xs text-[#B4C4E4]">
              Searches The Pin Pal, ParkBound Collections, Pin &amp; Pop, Disney Pinventory, PinPics, and recent sold prices live.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All Sources'],
                ['new_releases', '2025–26 Drops'],
                ['pricing', 'Sold Prices'],
                ['third_party', '3rd Party'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setLiveCategory(k)}
                className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium ${
                  liveCategory === k ? 'bg-white/12 text-white' : 'text-[#9EB2D8] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runLiveSearch(liveQuery, liveCategory);
          }}
          className="mt-4 flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            value={liveQuery}
            onChange={(e) => setLiveQuery(e.target.value)}
            placeholder="e.g. Haunted Mansion 55th LE pin, Hidden Disney 2026 chasers, or Loungefly Stitch..."
            className="min-h-[44px] flex-1 rounded-xl border border-white/10 bg-[#0B1630] px-4 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
          />
          <button
            type="submit"
            disabled={liveLoading || !liveQuery.trim()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#E6BC5C] px-5 text-sm font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-50"
          >
            {liveLoading ? <Loader2 size={16} className="animate-spin" /> : <Globe size={16} />}
            <span>{liveLoading ? 'Searching…' : 'Search Live Web'}</span>
          </button>
        </form>

        {liveError && (
          <p className="mt-3 text-xs text-[#F1A3A3]">{liveError}</p>
        )}

        {liveResult && (
          <div className="mt-4 rounded-xl border border-white/[0.06] bg-[#0B1630] p-4">
            <p className="font-mono-data text-[11px] text-[#E6BC5C]">Live results for “{liveResult.query}”</p>
            <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[#FAF6EC]">
              {liveResult.summary}
            </div>
            {liveResult.hits.length > 0 && (
              <div className="mt-4 border-t border-white/[0.06] pt-3">
                <p className="mb-2.5 text-[11px] font-medium text-[#9EB2D8]">
                  Live External Database Matches ({liveResult.hits.length})
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {liveResult.hits.map((hit) => (
                    <a
                      key={hit.url}
                      href={hit.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-2.5 transition-colors hover:border-[#E6BC5C]/55"
                    >
                      {hit.imageUrl && (
                        <img
                          src={hit.imageUrl}
                          alt={hit.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className="h-14 w-14 shrink-0 rounded-lg bg-[#071024] object-contain p-0.5"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-[#E6BC5C]">
                          {hit.source}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-xs font-semibold leading-snug text-white group-hover:text-[#F6DFA2]">
                          {hit.title}
                        </p>
                        <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                          {hit.price ? (
                            <span className="font-mono-data font-semibold text-[#8BE2BC]">{hit.price}</span>
                          ) : (
                            <span className="text-[#9EB2D8]">View match</span>
                          )}
                          <ExternalLink size={10} className="shrink-0 text-[#9EB2D8] group-hover:text-[#E6BC5C]" />
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              </div>
            )}
            {liveResult.sources.length > 0 && (
              <div className="mt-4 border-t border-white/[0.06] pt-3">
                <p className="mb-2 text-[11px] font-medium text-[#9EB2D8]">Sources &amp; Direct Catalog Links</p>
                <div className="flex flex-wrap gap-3">
                  {liveResult.sources.map((src) => (
                    <a
                      key={src.url}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-[#E6BC5C] hover:underline"
                    >
                      <span className="max-w-[240px] truncate">{src.title}</span>
                      <ExternalLink size={11} />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
      {showReverseSearch && (
        <ReverseImageSearchModal
          pins={pins}
          pinboards={pinboards}
          onCreatePinboard={onCreatePinboard}
          onTogglePinInBoard={onTogglePinInBoard}
          onSetPinPhoto={onSetPinPhoto}
          onCreatePinCard={onCreatePinCard}
          onMarkOwned={onMarkOwned}
          onSelectPin={onSelectPin}
          onClose={() => setShowReverseSearch(false)}
        />
      )}
    </div>
  );
};
