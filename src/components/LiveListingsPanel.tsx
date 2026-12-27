import React, { useCallback, useState } from 'react';
import { ExternalLink, Image as ImageIcon, Loader2, RefreshCw, Search, ShoppingBag, Tag } from 'lucide-react';
import type { DisneyPin } from '../types/pin';
import { buildPinSearchQuery } from '../utils/pinSearch';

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

interface PinListingsResponse {
  query: string;
  activeListings: GroundedListingItem[];
  soldListings: GroundedListingItem[];
  photoPages: PinPhotoPage[];
  sources: Array<{ url: string; title: string }>;
  note: string;
  fetchedAt: string;
}

const clientListingsCache = new Map<string, PinListingsResponse>();

function marketplaceBadgeClass(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes('ebay')) return 'border-[#4E8FB8]/45 bg-[#4E8FB8]/15 text-[#9BD0F2]';
  if (lower.includes('mercari')) return 'border-[#9B7BC2]/45 bg-[#9B7BC2]/15 text-[#D8C5F2]';
  if (lower.includes('poshmark') || lower.includes('etsy')) return 'border-[#E09F3E]/40 bg-[#E09F3E]/12 text-[#F5CB81]';
  return 'border-[#2EAD7A]/40 bg-[#2EAD7A]/12 text-[#8BE2BC]';
}

const ListingThumb: React.FC<{
  imageUrl?: string;
  alt: string;
  marketplace: string;
  isPhotoPage?: boolean;
}> = ({ imageUrl, alt, marketplace, isPhotoPage = false }) => {
  const [failed, setFailed] = useState(false);

  if (imageUrl && !failed) {
    return (
      <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-white/[0.08] bg-[#071024] sm:h-28 sm:w-28">
        <img
          src={imageUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
        />
      </div>
    );
  }

  return (
    <div className="flex h-24 w-24 shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-2 text-center sm:h-28 sm:w-28">
      {isPhotoPage ? (
        <ImageIcon size={20} className="text-[#E6BC5C]" />
      ) : (
        <ShoppingBag size={20} className="text-[#9EB2D8]" />
      )}
      <span className="line-clamp-2 text-[10px] font-medium leading-tight text-[#B4C4E4]">
        {isPhotoPage ? 'View photo' : `Tap for ${marketplace} photo`}
      </span>
    </div>
  );
};

interface LiveListingsPanelProps {
  pin: DisneyPin;
}

export const LiveListingsPanel: React.FC<LiveListingsPanelProps> = ({ pin }) => {
  const query = buildPinSearchQuery(pin, { includeYear: true });
  const cached = clientListingsCache.get(pin.id);

  const [data, setData] = useState<PinListingsResponse | null>(cached ?? null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'active' | 'sold' | 'photos'>('active');

  const fetchListings = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const resp = await fetch('/api/pin-listings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query,
            title: pin.title,
            sourceUrl: pin.sourceUrl,
            forceRefresh,
          }),
        });
        const payload = await resp.json();
        if (!resp.ok) {
          throw new Error(payload.error || 'Could not load live listings.');
        }
        const typed = payload as PinListingsResponse;
        clientListingsCache.set(pin.id, typed);
        setData(typed);

        if (typed.activeListings.length > 0) {
          setTab('active');
        } else if (typed.soldListings.length > 0) {
          setTab('sold');
        } else if (typed.photoPages.length > 0) {
          setTab('photos');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load live listings right now.');
      } finally {
        setLoading(false);
      }
    },
    [pin.id, pin.sourceUrl, pin.title, query]
  );

  const activeCount = data?.activeListings.length ?? 0;
  const soldCount = data?.soldListings.length ?? 0;
  const photoCount = data?.photoPages.length ?? 0;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#142449] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-white">Live Listings &amp; Real Pin Pages</h3>
          <p className="mt-0.5 text-[11px] text-[#9EB2D8]">
            {loading
              ? 'Searching English eBay, Mercari & release pages…'
              : data?.note || 'Search live listings & release pages on demand (English by default).'}
          </p>
        </div>
        {data && (
          <button
            type="button"
            onClick={() => void fetchListings(true)}
            disabled={loading}
            className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-[#0B1630] px-2.5 text-[11px] font-medium text-[#B4C4E4] transition-colors hover:border-white/25 hover:text-white disabled:opacity-50"
            aria-label="Refresh live listings"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {!data && !loading && !error && (
        <div className="mt-3 flex flex-col items-start gap-2.5 rounded-xl border border-white/[0.06] bg-[#0B1630] p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-[#B4C4E4]">
            Fetch current for-sale listings, sold history, and official photo pages for this pin.
          </p>
          <button
            type="button"
            onClick={() => void fetchListings(false)}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]"
          >
            <Search size={13} />
            <span>Load Live Listings</span>
          </button>
        </div>
      )}

      {/* Category tabs */}
      {data && (
        <div className="mt-3 flex gap-1.5 border-b border-white/[0.06] pb-3">
          {(
            [
              { key: 'active', label: `For Sale (${activeCount})` },
              { key: 'sold', label: `Sold (${soldCount})` },
              { key: 'photos', label: `Photo Pages (${photoCount})` },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                tab === item.key
                  ? 'border border-[#E6BC5C]/45 bg-[#E6BC5C]/18 text-[#F6DFA2]'
                  : 'border border-white/[0.06] bg-[#0B1630] text-[#9EB2D8] hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Content */}
      <div className="mt-3 space-y-2.5">
        {loading && !data && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-white/[0.05] bg-[#0B1630] py-8 text-center">
            <Loader2 size={20} className="animate-spin text-[#E6BC5C]" />
            <p className="text-xs text-[#B4C4E4]">Loading live listings for “{pin.title}”…</p>
          </div>
        )}

        {error && !loading && (
          <div className="flex flex-col gap-2 rounded-xl border border-[#DC5353]/30 bg-[#DC5353]/10 p-3 text-xs text-[#F4B4B4]">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => void fetchListings(true)}
              className="inline-flex min-h-[32px] w-fit items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B1630] px-3 text-[11px] font-semibold text-white hover:border-[#E6BC5C]/50"
            >
              <RefreshCw size={11} />
              <span>Retry</span>
            </button>
          </div>
        )}

        {!loading && data && tab === 'active' && (
          activeCount > 0 ? (
            data.activeListings.map((item) => (
              <a
                key={item.url}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex gap-3.5 rounded-2xl border border-white/[0.08] bg-[#0B1630] p-3 transition-colors hover:border-[#E6BC5C]/55 hover:bg-[#0F1D3D]"
              >
                <ListingThumb imageUrl={item.imageUrl} alt={item.title} marketplace={item.marketplace} />

                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${marketplaceBadgeClass(item.marketplace)}`}
                      >
                        <ShoppingBag size={10} />
                        {item.marketplace}
                      </span>
                      {item.condition && (
                        <span className="text-[11px] text-[#B4C4E4]">{item.condition}</span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#F6DFA2]">
                      {item.title}
                    </p>
                  </div>

                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="font-mono-data text-lg font-bold leading-none text-white">
                      {item.price}
                    </span>
                    {item.seller && (
                      <span className="truncate text-[11px] text-[#B4C4E4]">{item.seller}</span>
                    )}
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-end justify-between gap-2">
                    <div className="space-y-0.5 text-[11px] leading-tight text-[#9EB2D8]">
                      {item.buyingFormat && <p>{item.buyingFormat}</p>}
                      {item.shipping && <p>{item.shipping}</p>}
                      {item.location && <p>{item.location}</p>}
                      {item.urgency && (
                        <p className="font-semibold text-[#F07878]">{item.urgency}</p>
                      )}
                    </div>
                    <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#8BE2BC]">
                      <span>View &amp; Buy</span>
                      <ExternalLink size={11} />
                    </span>
                  </div>
                </div>
              </a>
            ))
          ) : (
            <p className="rounded-xl border border-white/[0.05] bg-[#0B1630] p-4 text-center text-xs text-[#9EB2D8]">
              No active individual listings surfaced automatically. Use “Buy on eBay” or “Buy on Mercari” on the left for full live results.
            </p>
          )
        )}

        {!loading && data && tab === 'sold' && (
          soldCount > 0 ? (
            data.soldListings.map((item) => (
              <a
                key={item.url}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex gap-3.5 rounded-2xl border border-white/[0.08] bg-[#0B1630] p-3 transition-colors hover:border-[#E6BC5C]/55 hover:bg-[#0F1D3D]"
              >
                <ListingThumb imageUrl={item.imageUrl} alt={item.title} marketplace={item.marketplace} />

                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${marketplaceBadgeClass(item.marketplace)}`}
                      >
                        <Tag size={10} />
                        {item.marketplace} Sold
                      </span>
                      {item.soldDate && <span className="text-[11px] text-[#B4C4E4]">{item.soldDate}</span>}
                      {item.condition && <span className="text-[11px] text-[#839AC4]">· {item.condition}</span>}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#F6DFA2]">
                      {item.title}
                    </p>
                  </div>

                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="font-mono-data text-lg font-bold leading-none text-[#E6BC5C]">
                      {item.price}
                    </span>
                    {item.seller && (
                      <span className="truncate text-[11px] text-[#B4C4E4]">{item.seller}</span>
                    )}
                  </div>

                  <div className="mt-1.5 flex items-end justify-between gap-2">
                    <span className="text-[11px] text-[#9EB2D8]">{item.shipping || 'Completed sale'}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#E6BC5C]">
                      <span>See Sold</span>
                      <ExternalLink size={11} />
                    </span>
                  </div>
                </div>
              </a>
            ))
          ) : (
            <p className="rounded-xl border border-white/[0.05] bg-[#0B1630] p-4 text-center text-xs text-[#9EB2D8]">
              No individual sold listings surfaced automatically. Tap “eBay Sold” on the left to view completed sales.
            </p>
          )
        )}

        {!loading && data && tab === 'photos' && (
          photoCount > 0 ? (
            data.photoPages.map((page) => (
              <a
                key={page.url}
                href={page.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex gap-3.5 rounded-2xl border border-white/[0.08] bg-[#0B1630] p-3 transition-colors hover:border-[#E6BC5C]/55 hover:bg-[#0F1D3D]"
              >
                <ListingThumb
                  imageUrl={page.imageUrl}
                  alt={page.title}
                  marketplace={page.source}
                  isPhotoPage
                />

                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#E6BC5C]">
                      {page.source}
                    </p>
                    <p className="mt-1 line-clamp-2 text-sm font-semibold leading-snug text-white group-hover:text-[#F6DFA2]">
                      {page.title}
                    </p>
                  </div>
                  <div className="mt-2 flex items-center justify-end">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E6BC5C]">
                      <span>Open Photo Page</span>
                      <ExternalLink size={11} />
                    </span>
                  </div>
                </div>
              </a>
            ))
          ) : (
            <p className="rounded-xl border border-white/[0.05] bg-[#0B1630] p-4 text-center text-xs text-[#9EB2D8]">
              No catalog or release pages surfaced automatically. Use Google Photos on the left to browse more reference photos.
            </p>
          )
        )}

        {!loading && data && (
          <p className="pt-1 text-[10px] leading-relaxed text-[#839AC4]">
            Official release pages display live previews when allowed. Marketplaces like eBay and Mercari block apps from pulling listing photos or embedding checkout—tap any card to see the seller’s photo and buy directly.
          </p>
        )}
      </div>
    </div>
  );
};
