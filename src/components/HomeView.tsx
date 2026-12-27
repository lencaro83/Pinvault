import React, { useMemo, useState } from 'react';
import {
  Archive,
  Calendar,
  ChevronRight,
  HelpCircle,
  LayoutGrid,
  Newspaper,
  Plus,
  ScanLine,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PIN_GUIDES } from '../data/community';
import type {
  CollectionStatus,
  DisneyPin,
  PinGuide,
  PinReleaseArticle,
  PinReleaseItem,
  PinReleasesFeed,
} from '../types/pin';
import { PinVisual } from './PinVisual';
import { PWAInstallButton } from './PWAInstallButton';

interface HomeViewProps {
  pins: DisneyPin[];
  ownedCount: number;
  traderCount: number;
  isoCount: number;
  scanCount: number;
  userName?: string | null;
  releasesFeed: PinReleasesFeed | null;
  releasesLoading?: boolean;
  onNavigate: (tab: 'home' | 'explore' | 'scan' | 'news' | 'events' | 'collection' | 'submit') => void;
  onOpenArticle: (articleId: string) => void;
  onOpenTrivia: () => void;
  onSelectPin: (pin: DisneyPin) => void;
  onSaveReleasePin: (item: PinReleaseItem, status: CollectionStatus) => void;
  onFilterCategory: (category: 'all' | 'official' | 'third_party') => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  pins,
  ownedCount,
  traderCount,
  isoCount,
  scanCount,
  userName,
  releasesFeed,
  releasesLoading = false,
  onNavigate,
  onOpenArticle,
  onOpenTrivia,
  onSelectPin,
  onSaveReleasePin,
  onFilterCategory,
}) => {
  const [activeGuide, setActiveGuide] = useState<PinGuide | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  const officialFeatured = useMemo(() => pins.filter((p) => p.category === 'official').slice(0, 4), [pins]);
  const thirdPartyFeatured = useMemo(() => pins.filter((p) => p.category === 'third_party').slice(0, 4), [pins]);
  const latestArticles: PinReleaseArticle[] = (releasesFeed?.articles || []).slice(0, 4);
  const recentlyReleasedPins: PinReleaseItem[] = (releasesFeed?.shelves?.recentlyReleased || []).slice(0, 4);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 18) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const firstName = userName?.trim().split(' ')[0] || null;

  return (
    <div className="space-y-10">
      {/* Personal Collector Greeting Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-[#E6BC5C]">{greeting}</p>
          <h1 className="font-display text-2xl font-bold text-[#FAF6EC] md:text-3xl">
            {firstName ? `Welcome back, ${firstName}` : 'Your Disney Pin Vault'}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('news')}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/12 bg-[#0F1D3D] px-3.5 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/55"
          >
            <Newspaper size={14} className="text-[#E6BC5C]" />
            <span>Pin News</span>
          </button>
          <button
            type="button"
            onClick={onOpenTrivia}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-white/12 bg-[#0F1D3D] px-3.5 text-xs font-semibold text-[#FAF6EC] transition-colors hover:border-[#E6BC5C]/55"
          >
            <HelpCircle size={14} className="text-[#E6BC5C]" />
            <span>Trivia</span>
          </button>
        </div>
      </div>

      {/* Storybook Castle Twilight Hero Split */}
      <section className="relative overflow-hidden rounded-3xl border border-[#E6BC5C]/25 bg-gradient-to-br from-[#0B1736] via-[#0F1F47] to-[#081228] shadow-[0_20px_50px_rgba(3,8,20,0.55)]">
        <div className="pointer-events-none absolute inset-0">
          {!heroImgFailed && (
            <img
              src="/src/assets/images/storybook_castle_sky_1798298820612.jpg"
              alt="Twilight storybook castle reflected over calm starlit water"
              referrerPolicy="no-referrer"
              onError={() => setHeroImgFailed(true)}
              className="h-full w-full object-cover object-right opacity-85"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-[#071024]/95 via-[#08142E]/82 to-[#091736]/45" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#071024]/90 via-transparent to-[#071024]/30" />
        </div>

        <div className="relative grid grid-cols-1 items-stretch lg:grid-cols-12">
          <div className="flex flex-col justify-center p-6 md:p-10 lg:col-span-6">
            <p className="text-xs font-medium tracking-wide text-[#F0CE7D]">
              Scan · Collect · Trade · Track Official Releases
            </p>
            <h2 className="mt-2.5 max-w-lg font-display text-3xl font-bold leading-tight text-[#FAF6EC] [text-wrap:balance] md:text-4xl">
              Scan, authenticate, and treasure every Disney pin.
            </h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-[#C7D4EE] md:text-[15px]">
              100% free forever with{' '}
              <span className="font-mono-data font-semibold text-[#FAF6EC]">{pins.length.toLocaleString()}</span>{' '}
              cataloged Disney pins, live multi-database scanning, official release tracking, and Firebase cloud sync.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('scan')}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-sm font-semibold text-[#081228] shadow-[0_4px_20px_rgba(230,188,92,0.3)] transition-colors hover:bg-[#F2CE78]"
              >
                <ScanLine size={17} />
                <span>Start Pin Scanner</span>
              </button>
              <PWAInstallButton />
            </div>
          </div>

          {/* Right Hero Panel: Live New Disney Pin Releases (or catalog fallback) */}
          <div className="flex flex-col justify-center border-t border-[#E6BC5C]/15 bg-[#08132B]/45 p-5 backdrop-blur-[2px] lg:col-span-6 lg:border-l lg:border-t-0 lg:p-6">
            {recentlyReleasedPins.length > 0 ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  {recentlyReleasedPins.map((rel) => (
                    <div
                      key={rel.id}
                      className="group relative flex flex-col overflow-hidden rounded-2xl border border-[#E6BC5C]/22 bg-[#0C1938]/80 text-left backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/65"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          rel.articleId ? onOpenArticle(rel.articleId) : onNavigate('news')
                        }
                        className="flex flex-1 flex-col text-left"
                      >
                        <div className="flex aspect-[4/3] w-full items-center justify-center bg-[#071024]/70 p-2.5">
                          {!brokenImages[rel.imageUrl] ? (
                            <img
                              src={rel.imageUrl}
                              alt={rel.title}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setBrokenImages((prev) => ({ ...prev, [rel.imageUrl]: true }))
                              }
                              className="max-h-full max-w-full rounded-md object-contain"
                            />
                          ) : (
                            <Newspaper size={22} className="text-[#E6BC5C]/60" />
                          )}
                        </div>
                        <div className="p-2.5 pt-2">
                          <p className="truncate font-mono-data text-[10px] text-[#E6BC5C]">
                            {rel.edition} · {rel.retailPrice}
                          </p>
                          <p className="truncate text-xs font-semibold text-[#FAF6EC]">{rel.title}</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSaveReleasePin(rel, 'owned')}
                        aria-label={`Add ${rel.title} to collection`}
                        title="Add to Collection"
                        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-[#081228]/85 text-[#FAF6EC] backdrop-blur-sm hover:border-[#E6BC5C] hover:bg-[#E6BC5C] hover:text-[#081228]"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-center text-[11px] text-[#B4C4E4]">
                  Official Disney park &amp; store pin drops · Tap any pin for full release notes &amp; pricing.
                </p>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  {officialFeatured.slice(0, 4).map((pin) => (
                    <button
                      key={pin.id}
                      type="button"
                      onClick={() => onSelectPin(pin)}
                      className="group flex flex-col overflow-hidden rounded-2xl border border-[#E6BC5C]/22 bg-[#0C1938]/75 pt-2 text-left backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/65"
                    >
                      <PinVisual pin={pin} size="sm" className="aspect-[4/3] w-full" />
                      <div className="p-2.5 pt-1">
                        <p className="truncate font-mono-data text-[10px] text-[#9EB2D8]">{pin.pinNumber}</p>
                        <p className="truncate text-xs font-semibold text-[#FAF6EC]">{pin.title}</p>
                      </div>
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-center text-[11px] text-[#B4C4E4]">
                  Tap any pin for real photo links, sold history, and fake-detection tips.
                </p>
              </>
            )}
          </div>
        </div>

        {/* Full-width stats strip below hero */}
        <div className="relative grid grid-cols-2 border-t border-[#E6BC5C]/20 bg-[#08132B]/85 backdrop-blur-md sm:grid-cols-4">
          {[
            { label: 'Pins Owned', value: ownedCount },
            { label: 'Traders Ready', value: traderCount },
            { label: 'ISO Wants', value: isoCount },
            { label: 'AI Scans Saved', value: scanCount },
          ].map((stat, idx) => (
            <button
              key={stat.label}
              type="button"
              onClick={() => onNavigate(stat.label === 'AI Scans Saved' ? 'scan' : 'collection')}
              className={`p-4 text-center transition-colors hover:bg-[#14254E]/60 sm:py-5 ${
                idx > 0 ? 'border-l border-[#B8D0FF]/12' : ''
              } ${idx >= 2 ? 'border-t border-[#B8D0FF]/12 sm:border-t-0' : ''}`}
            >
              <p className="font-mono-data text-2xl font-bold text-[#FAF6EC]">{stat.value}</p>
              <p className="mt-0.5 text-xs text-[#9EB2D8]">{stat.label}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Quick Actions (2x2 on mobile, 4-col on desktop) */}
      <section>
        <div className="mb-4 flex items-center gap-3">
          <h2 className="font-display text-xl font-bold text-[#FAF6EC]">Quick Actions</h2>
          <div className="storybook-gold-rule h-px flex-1 opacity-45" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {(
            [
              {
                title: 'Scan a Pin',
                desc: 'Identify & authenticate live',
                Icon: ScanLine,
                color: '#E6BC5C',
                action: () => onNavigate('scan'),
              },
              {
                title: 'My Collection',
                desc: 'Pinboards, traders & ISO',
                Icon: LayoutGrid,
                color: '#6BB0E8',
                action: () => onNavigate('collection'),
              },
              {
                title: 'Pin Events',
                desc: 'Find nearby meets & drops',
                Icon: Calendar,
                color: '#B695EC',
                action: () => onNavigate('events'),
              },
              {
                title: 'Submit a Pin',
                desc: 'Grow the pin database',
                Icon: Archive,
                color: '#46B990',
                action: () => onNavigate('submit'),
              },
            ] as const
          ).map(({ title, desc, Icon, color, action }) => (
            <button
              key={title}
              type="button"
              onClick={action}
              className="flex flex-col items-start rounded-2xl border border-[#B8D0FF]/14 bg-[#0F1D3D]/95 p-5 text-left transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/45 hover:bg-[#14254E]"
            >
              <div
                className="flex h-11 w-11 items-center justify-center rounded-xl"
                style={{ backgroundColor: `${color}22`, color }}
              >
                <Icon size={20} />
              </div>
              <p className="mt-4 font-display text-sm font-bold text-[#FAF6EC] md:text-base">{title}</p>
              <p className="mt-0.5 text-xs text-[#9EB2D8]">{desc}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Latest Pin Releases & Blogs (Live Formatted Magazine Shelf) */}
      <section>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#FAF6EC]">Pin Release News &amp; Blogs</h2>
            <p className="text-xs text-[#9EB2D8]">
              Formatted weekly drops with official Disney release photos, edition sizes, and retail prices.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('news')}
            className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#E6BC5C] hover:text-[#F5D688] hover:underline"
          >
            <span>View more</span>
            <ChevronRight size={14} />
          </button>
        </div>

        {latestArticles.length > 0 ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {latestArticles.map((article) => (
              <button
                key={article.id}
                type="button"
                onClick={() => onOpenArticle(article.id)}
                className="group flex flex-col overflow-hidden rounded-2xl border border-[#B8D0FF]/14 bg-[#0F1D3D] text-left transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/50"
              >
                <div className="aspect-[16/10] w-full overflow-hidden bg-[#08132B]">
                  {article.coverImage && !brokenImages[article.coverImage] ? (
                    <img
                      src={article.coverImage}
                      alt={article.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenImages((prev) => ({ ...prev, [article.coverImage]: true }))
                      }
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Newspaper size={24} className="text-[#E6BC5C]/50" />
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <p className="text-[11px] text-[#9EB2D8]">
                      <span className="font-medium text-[#E6BC5C]">{article.category}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{article.displayDate}</span>
                    </p>
                    <h3 className="mt-1.5 line-clamp-2 font-display text-sm font-bold leading-snug text-[#FAF6EC] group-hover:text-[#F5D688]">
                      {article.title}
                    </h3>
                  </div>
                  <p className="mt-3 font-mono-data text-xs text-[#F0CE7D]">
                    {article.priceRange}
                    <span className="font-sans text-[#8EA3C9]"> · {article.releasedPins.length} pins</span>
                  </p>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-6 text-center text-xs text-[#9EB2D8]">
            {releasesLoading
              ? 'Loading latest official Disney pin release posts…'
              : 'Tap View more to browse the latest Disney pin release journal.'}
          </div>
        )}
      </section>

      {/* Official Disney Approved Trading Pins */}
      <section>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#FAF6EC]">Official Disney Approved Pins</h2>
            <p className="text-xs text-[#9EB2D8]">
              Eligible for Cast Member lanyard &amp; board trading inside Disney Parks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onFilterCategory('official')}
            className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#E6BC5C] hover:text-[#F5D688] hover:underline"
          >
            <span>View all</span>
            <ChevronRight size={14} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {officialFeatured.map((pin) => (
            <button
              key={pin.id}
              type="button"
              onClick={() => onSelectPin(pin)}
              className="group overflow-hidden rounded-2xl border border-[#B8D0FF]/14 bg-[#0F1D3D] text-left transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/45"
            >
              <div className="px-3 pt-3">
                <PinVisual pin={pin} className="aspect-square w-full" />
              </div>
              <div className="p-3.5 pt-1">
                <p className="truncate font-mono-data text-[10px] text-[#9EB2D8]">
                  {pin.pinNumber} · {pin.editionType}
                </p>
                <p className="mt-1 line-clamp-1 font-display text-sm font-semibold text-[#FAF6EC]">{pin.title}</p>
                <p className="mt-2 font-mono-data text-xs text-[#E6BC5C]">
                  Last sold ${pin.lastSoldPrice.toFixed(2)}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 3rd Party Licensed Disney Pins */}
      <section>
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-bold text-[#FAF6EC]">3rd Party Licensed Pins</h2>
            <p className="text-xs text-[#9EB2D8]">
              Loungefly, Pink a la Mode, Artland, FiGPiN &amp; more with fake-check guides.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onFilterCategory('third_party')}
            className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-[#E6BC5C] hover:text-[#F5D688] hover:underline"
          >
            <span>View all</span>
            <ChevronRight size={14} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {thirdPartyFeatured.map((pin) => (
            <button
              key={pin.id}
              type="button"
              onClick={() => onSelectPin(pin)}
              className="group overflow-hidden rounded-2xl border border-[#B8D0FF]/14 bg-[#0F1D3D] text-left transition-all hover:-translate-y-0.5 hover:border-[#E6BC5C]/45"
            >
              <div className="px-3 pt-3">
                <PinVisual pin={pin} className="aspect-square w-full" />
              </div>
              <div className="p-3.5 pt-1">
                <p className="truncate font-mono-data text-[10px] text-[#9EB2D8]">
                  {pin.manufacturer.split(' ')[0]} · {pin.rarity}
                </p>
                <p className="mt-1 line-clamp-1 font-display text-sm font-semibold text-[#FAF6EC]">{pin.title}</p>
                <p className="mt-2 font-mono-data text-xs text-[#E6BC5C]">
                  Last sold ${pin.lastSoldPrice.toFixed(2)}
                </p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Collector Guides & Interactive Trivia */}
      <section>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-bold text-[#FAF6EC]">Guides &amp; Pin Trivia</h2>
          <button
            type="button"
            onClick={onOpenTrivia}
            className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[#E6BC5C] hover:text-[#F5D688] hover:underline"
          >
            <HelpCircle size={14} />
            <span>Play Pin Trivia</span>
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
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

      {/* Guide Modal */}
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
