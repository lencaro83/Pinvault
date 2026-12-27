import React, { useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronRight,
  ExternalLink,
  Loader2,
  Newspaper,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PIN_GUIDES } from '../data/community';
import type {
  CollectionStatus,
  PinGuide,
  PinReleaseArticle,
  PinReleaseItem,
  PinReleasesFeed,
} from '../types/pin';

interface NewsViewProps {
  feed: PinReleasesFeed | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSaveReleasePin: (item: PinReleaseItem, status: CollectionStatus) => void;
  savedReleaseIds: Set<string>;
  initialArticleId?: string | null;
  onClearInitialArticle?: () => void;
}

type NewsFilterCategory =
  | 'all'
  | 'Weekly Park Drop'
  | 'Disney Store'
  | 'Collection Guide'
  | 'Retail & Blind Box';

const FILTER_TABS: Array<{ key: NewsFilterCategory; label: string }> = [
  { key: 'all', label: 'All Releases' },
  { key: 'Weekly Park Drop', label: 'Park Drops' },
  { key: 'Disney Store', label: 'Disney Store' },
  { key: 'Collection Guide', label: 'Collections' },
  { key: 'Retail & Blind Box', label: 'Retail & Blind Box' },
];

export const NewsView: React.FC<NewsViewProps> = ({
  feed,
  loading,
  error,
  onRefresh,
  onSaveReleasePin,
  savedReleaseIds,
  initialArticleId,
  onClearInitialArticle,
}) => {
  const [category, setCategory] = useState<NewsFilterCategory>('all');
  const [search, setSearch] = useState('');
  const [selectedArticle, setSelectedArticle] = useState<PinReleaseArticle | null>(null);
  const [activeGuide, setActiveGuide] = useState<PinGuide | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const articles = feed?.articles || [];

  // Open deep-linked article from Home or Explore
  React.useEffect(() => {
    if (!initialArticleId || articles.length === 0) return;
    const match = articles.find((a) => a.id === initialArticleId);
    if (match) {
      setSelectedArticle(match);
      onClearInitialArticle?.();
    }
  }, [articles, initialArticleId, onClearInitialArticle]);

  const filteredArticles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return articles.filter((a) => {
      if (category !== 'all') {
        if (category === 'Weekly Park Drop') {
          if (a.category !== 'Weekly Park Drop' && a.category !== 'Park Release') return false;
        } else if (a.category !== category) {
          return false;
        }
      }
      if (!q) return true;
      const hay = [
        a.title,
        a.summary,
        ...a.parks,
        ...a.releasedPins.map((p) => `${p.title} ${p.location} ${p.edition}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [articles, category, search]);

  const leadArticle = filteredArticles[0] || null;
  const secondaryArticles = filteredArticles.slice(1, 7);
  const archiveArticles = filteredArticles.slice(7);

  const markBroken = (url: string) => {
    setBrokenImages((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };

  return (
    <div className="space-y-10">
      {/* Editorial Masthead */}
      <header className="border-b border-[#E6BC5C]/20 pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-wide text-[#E6BC5C]">
              PinVault Journal · Official Disney Pin Drops &amp; Retail Pricing
            </p>
            <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#FAF6EC] [text-wrap:balance] md:text-4xl">
              Pin Releases &amp; Collector News
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#B4C4E4]">
              Live coverage of weekly Walt Disney World, Disneyland Resort, Disney Store, and licensed retail pin drops—formatted with official Disney release photography, edition sizes, and retail prices.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-[#0F1D3D] px-4 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/60 disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin text-[#E6BC5C]' : 'text-[#E6BC5C]'} />
            <span>{loading ? 'Updating…' : 'Refresh Releases'}</span>
          </button>
        </div>

        {/* Filter & Search Bar */}
        <div className="mt-6 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-[#08132B] p-1">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setCategory(tab.key)}
                className={`min-h-[36px] whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors ${
                  category === tab.key
                    ? 'bg-[#E6BC5C] text-[#081228]'
                    : 'text-[#B4C4E4] hover:text-[#FAF6EC]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:max-w-xs">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8EA3C9]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search releases, parks, or characters…"
              className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#0B1630] pl-9 pr-8 text-xs text-[#FAF6EC] placeholder-[#7F94BE] focus:border-[#E6BC5C]/65 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8EA3C9] hover:text-white"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Loading / Error States */}
      {loading && articles.length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#0F1D3D] py-16 text-center">
          <Loader2 size={28} className="animate-spin text-[#E6BC5C]" />
          <p className="mt-3 text-sm font-medium text-[#FAF6EC]">Loading latest official Disney pin releases…</p>
          <p className="mt-1 text-xs text-[#9EB2D8]">Formatting release photos, edition sizes, and retail prices</p>
        </div>
      )}

      {!loading && error && articles.length === 0 && (
        <div className="rounded-2xl border border-[#E09F3E]/35 bg-[#0F1D3D] p-8 text-center">
          <p className="font-display text-base font-bold text-[#FAF6EC]">Could not reach the release feed</p>
          <p className="mt-1 text-xs text-[#B4C4E4]">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-4 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
          >
            <RefreshCw size={14} />
            <span>Try Again</span>
          </button>
        </div>
      )}

      {/* Tier 1: Lead Editorial Story */}
      {leadArticle && (
        <section>
          <article
            onClick={() => setSelectedArticle(leadArticle)}
            className="group grid cursor-pointer grid-cols-1 items-stretch overflow-hidden rounded-3xl border border-[#E6BC5C]/25 bg-[#0F1D3D] transition-colors hover:border-[#E6BC5C]/60 lg:grid-cols-12"
          >
            <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#08132B] lg:col-span-7 lg:aspect-auto lg:min-h-[340px]">
              {leadArticle.coverImage && !brokenImages[leadArticle.coverImage] ? (
                <img
                  src={leadArticle.coverImage}
                  alt={leadArticle.title}
                  referrerPolicy="no-referrer"
                  onError={() => markBroken(leadArticle.coverImage)}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#13254D] to-[#081228]">
                  <Newspaper size={40} className="text-[#E6BC5C]/60" />
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#081228]/75 via-transparent to-transparent" />
            </div>

            <div className="flex flex-col justify-between p-6 md:p-8 lg:col-span-5">
              <div>
                <p className="text-xs font-medium text-[#E6BC5C]">
                  {leadArticle.category}
                  <span aria-hidden="true"> · </span>
                  <span className="text-[#B4C4E4]">{leadArticle.displayDate}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono-data text-[#FAF6EC]">{leadArticle.priceRange}</span>
                </p>
                <h2 className="mt-3 font-display text-2xl font-bold leading-snug text-[#FAF6EC] [text-wrap:balance] group-hover:text-[#F5D688]">
                  {leadArticle.title}
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#C7D4EE]">{leadArticle.summary}</p>
                <p className="mt-4 text-xs text-[#9EB2D8]">
                  Venues: <span className="text-[#FAF6EC]">{leadArticle.parks.join(' · ')}</span>
                </p>
                {leadArticle.releasedPins.length > 0 && (
                  <p className="mt-1 font-mono-data text-xs text-[#9EB2D8]">
                    {leadArticle.releasedPins.length}{' '}
                    {leadArticle.releasedPins.length === 1 ? 'official pin photo' : 'official pin releases'} included
                  </p>
                )}
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-white/[0.08] pt-4">
                <span className="text-xs text-[#8EA3C9]">{leadArticle.readTime}</span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#E6BC5C]">
                  <span>Read release breakdown</span>
                  <ChevronRight size={14} />
                </span>
              </div>
            </div>
          </article>
        </section>
      )}

      {/* Tier 2: Secondary Editorial Grid */}
      {secondaryArticles.length > 0 && (
        <section>
          <div className="mb-4 flex items-center gap-3">
            <h2 className="font-display text-xl font-bold text-[#FAF6EC]">Latest Pin Drops &amp; Spotlights</h2>
            <div className="storybook-gold-rule h-px flex-1 opacity-40" />
          </div>
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {secondaryArticles.map((article) => (
              <article
                key={article.id}
                onClick={() => setSelectedArticle(article)}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-[#B8D0FF]/14 bg-[#0F1D3D] transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/50"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#08132B]">
                  {article.coverImage && !brokenImages[article.coverImage] ? (
                    <img
                      src={article.coverImage}
                      alt={article.title}
                      referrerPolicy="no-referrer"
                      onError={() => markBroken(article.coverImage)}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-[#102044]">
                      <Newspaper size={28} className="text-[#E6BC5C]/60" />
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <p className="text-xs text-[#9EB2D8]">
                      <span className="font-medium text-[#E6BC5C]">{article.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{article.displayDate}</span>
                    </p>
                    <h3 className="mt-2 line-clamp-2 font-display text-base font-bold leading-snug text-[#FAF6EC] group-hover:text-[#F5D688]">
                      {article.title}
                    </h3>
                    <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#B4C4E4]">{article.summary}</p>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-white/[0.07] pt-3 text-xs">
                    <span className="font-mono-data text-[#F0CE7D]">{article.priceRange}</span>
                    <span className="text-[#9EB2D8]">
                      {article.releasedPins.length} {article.releasedPins.length === 1 ? 'pin' : 'pins'}
                    </span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Tier 3: Compact Release Archive Wire */}
      {archiveArticles.length > 0 && (
        <section>
          <div className="mb-4 flex items-center gap-3">
            <h2 className="font-display text-xl font-bold text-[#FAF6EC]">More Recent Release Posts</h2>
            <div className="storybook-gold-rule h-px flex-1 opacity-40" />
          </div>
          <div className="divide-y divide-white/[0.08] rounded-2xl border border-white/[0.08] bg-[#0F1D3D]">
            {archiveArticles.map((article) => (
              <button
                key={article.id}
                type="button"
                onClick={() => setSelectedArticle(article)}
                className="flex w-full items-center gap-4 p-4 text-left transition-colors hover:bg-white/[0.03]"
              >
                <div className="h-16 w-24 shrink-0 overflow-hidden rounded-xl bg-[#08132B]">
                  {article.coverImage && !brokenImages[article.coverImage] ? (
                    <img
                      src={article.coverImage}
                      alt={article.title}
                      referrerPolicy="no-referrer"
                      onError={() => markBroken(article.coverImage)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Newspaper size={18} className="text-[#E6BC5C]/50" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-[#9EB2D8]">
                    <span className="font-medium text-[#E6BC5C]">{article.category}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{article.displayDate}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono-data">{article.priceRange}</span>
                  </p>
                  <p className="mt-1 truncate font-display text-sm font-semibold text-[#FAF6EC]">{article.title}</p>
                  <p className="mt-0.5 truncate text-xs text-[#9EB2D8]">{article.parks.join(' · ')}</p>
                </div>
                <ChevronRight size={16} className="shrink-0 text-[#8EA3C9]" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Collector Field Guides */}
      <section>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-display text-xl font-bold text-[#FAF6EC]">Collector Authentication &amp; Trading Guides</h2>
          <div className="storybook-gold-rule h-px flex-1 opacity-40" />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {PIN_GUIDES.map((guide) => (
            <button
              key={guide.id}
              type="button"
              onClick={() => setActiveGuide(guide)}
              className="flex flex-col rounded-2xl border border-[#B8D0FF]/14 bg-[#0F1D3D] p-5 text-left transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/45"
            >
              <p className="text-xs text-[#9EB2D8]">
                {guide.category} · {guide.readTime}
              </p>
              <h3 className="mt-2 font-display text-base font-semibold leading-snug text-[#FAF6EC]">
                {guide.title}
              </h3>
              <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#B4C4E4]">{guide.summary}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[#E6BC5C]">
                <span>Read guide</span>
                <ChevronRight size={13} />
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Formatted Release Article Reader Modal */}
      {selectedArticle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040915]/85 p-3 backdrop-blur-sm md:p-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedArticle(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[#E6BC5C]/25 bg-[#0B1630] shadow-2xl"
          >
            {/* Modal Top Bar */}
            <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] bg-[#081228] px-5 py-4 md:px-7">
              <p className="truncate text-xs text-[#9EB2D8]">
                <span className="font-semibold text-[#E6BC5C]">{selectedArticle.category}</span>
                <span aria-hidden="true"> · </span>
                <span>{selectedArticle.displayDate}</span>
                <span aria-hidden="true"> · </span>
                <span className="font-mono-data text-[#FAF6EC]">{selectedArticle.priceRange}</span>
              </p>
              <button
                type="button"
                onClick={() => setSelectedArticle(null)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#B4C4E4] hover:bg-white/[0.06] hover:text-white"
                aria-label="Close release article"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable Magazine Body */}
            <div className="overflow-y-auto px-5 py-6 md:px-8 md:py-7">
              <h2 className="max-w-3xl font-display text-2xl font-bold leading-tight text-[#FAF6EC] [text-wrap:balance] md:text-3xl">
                {selectedArticle.title}
              </h2>
              <p className="mt-2 text-xs text-[#9EB2D8]">
                Release Locations: <span className="text-[#FAF6EC]">{selectedArticle.parks.join(' · ')}</span>
                <span aria-hidden="true"> · </span>
                <span>Official Disney Release Photos via {selectedArticle.sourceName}</span>
              </p>

              {/* Editorial Summary Deck */}
              {selectedArticle.paragraphs.length > 0 && (
                <div className="mt-5 max-w-2xl space-y-3 text-sm leading-relaxed text-[#D2DDF2]">
                  {selectedArticle.paragraphs.slice(0, 3).map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
                </div>
              )}

              {/* Individual Released Pins Breakdown with Official Photos & Prices */}
              {selectedArticle.releasedPins.length > 0 && (
                <div className="mt-7">
                  <div className="mb-4 flex items-center justify-between gap-3 border-b border-white/[0.08] pb-2">
                    <h3 className="font-display text-lg font-bold text-[#FAF6EC]">
                      What&apos;s Releasing ({selectedArticle.releasedPins.length})
                    </h3>
                    <span className="text-xs text-[#9EB2D8]">Official retail pricing &amp; edition sizes</span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {selectedArticle.releasedPins.map((pin) => {
                      const isSaved = savedReleaseIds.has(pin.id);
                      return (
                        <div
                          key={pin.id}
                          className="flex flex-col overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0F1D3D]"
                        >
                          <div className="relative flex aspect-[4/3] items-center justify-center bg-[#08132B] p-4">
                            {pin.imageUrl && !brokenImages[pin.imageUrl] ? (
                              <img
                                src={pin.imageUrl}
                                alt={pin.title}
                                referrerPolicy="no-referrer"
                                onError={() => markBroken(pin.imageUrl)}
                                className="max-h-full max-w-full rounded-lg object-contain"
                              />
                            ) : (
                              <Newspaper size={28} className="text-[#E6BC5C]/50" />
                            )}
                          </div>
                          <div className="flex flex-1 flex-col justify-between p-4">
                            <div>
                              <p className="text-[11px] text-[#9EB2D8]">
                                <span className="font-medium text-[#E6BC5C]">{pin.edition}</span>
                                <span aria-hidden="true"> · </span>
                                <span>{pin.location}</span>
                              </p>
                              <h4 className="mt-1 font-display text-sm font-bold text-[#FAF6EC]">{pin.title}</h4>
                              {pin.notes && (
                                <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[#B4C4E4]">{pin.notes}</p>
                              )}
                            </div>

                            <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                              <div>
                                <p className="font-mono-data text-sm font-bold text-[#F0CE7D]">{pin.retailPrice}</p>
                                <p className="text-[10px] text-[#8EA3C9]">{pin.releaseDate}</p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onSaveReleasePin(pin, 'iso')}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-white/15 bg-[#0B1630] px-2.5 text-[11px] font-semibold text-[#FAF6EC] hover:border-[#E6BC5C]/60"
                                >
                                  <Bookmark size={12} className="text-[#E6BC5C]" />
                                  <span>ISO</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onSaveReleasePin(pin, 'owned')}
                                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                                    isSaved
                                      ? 'bg-[#2EAD7A] text-[#061410]'
                                      : 'bg-[#E6BC5C] text-[#081228] hover:bg-[#F2CE78]'
                                  }`}
                                >
                                  {isSaved ? <Check size={12} /> : <Plus size={12} />}
                                  <span>{isSaved ? 'Saved' : 'Add Pin'}</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Footer Source Attribution */}
              <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4 text-xs text-[#8EA3C9]">
                <span>Images are official Disney release previews indexed from {selectedArticle.sourceName}.</span>
                <a
                  href={selectedArticle.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#E6BC5C] hover:underline"
                >
                  <span>View original release post</span>
                  <ExternalLink size={12} />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Collector Guide Modal */}
      {activeGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040915]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setActiveGuide(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[#E6BC5C]/25 bg-[#0F1D3D] p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[#E6BC5C]">
                  {activeGuide.category} · {activeGuide.readTime}
                </p>
                <h3 className="mt-1 font-display text-lg font-bold text-[#FAF6EC]">{activeGuide.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveGuide(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#B4C4E4] hover:bg-white/5 hover:text-[#FAF6EC]"
              >
                <X size={18} />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[#B4C4E4]">{activeGuide.summary}</p>
            <ul className="mt-4 space-y-2.5 text-sm text-[#EDF2FC]">
              {activeGuide.keyPoints.map((pt, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
                  <span>{pt}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => setActiveGuide(null)}
              className="mt-6 min-h-[44px] w-full rounded-xl bg-[#E6BC5C] text-sm font-semibold text-[#081228] hover:bg-[#F2CE78]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
