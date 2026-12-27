import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Check,
  Clock,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Maximize2,
  Navigation,
  Star,
} from 'lucide-react';
import type { PinEvent } from '../types/pin';

export interface ResolvedEventPlace {
  lat: number;
  lng: number;
  formattedAddress: string;
  placeId?: string;
  displayName?: string;
}

// Session-memory cache keyed by normalized query or placeId so tab switches do not re-bill Places API.
// Not persisted to localStorage (complies with Google Maps Platform caching guidelines).
const sessionPlaceCache: Record<string, ResolvedEventPlace> = {};

export function seedResolvedEventPlace(key: string, value: ResolvedEventPlace): void {
  sessionPlaceCache[key.toLowerCase().trim()] = value;
}

export function isPhysicalEvent(ev: PinEvent): boolean {
  const loc = ev.location.trim().toLowerCase();
  return Boolean(loc) && !loc.includes('online worldwide') && loc !== 'online';
}

function isQuotaError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err);
  return (
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('QuotaExceededError') ||
    text.includes('429')
  );
}

function getDirectionsUrl(ev: PinEvent, resolved?: ResolvedEventPlace): string {
  const destination = resolved?.formattedAddress || ev.location;
  const params = new URLSearchParams({
    api: '1',
    destination,
  });
  if (resolved?.placeId) {
    params.set('destination_place_id', resolved.placeId);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

interface EventMarkerItemProps {
  event: PinEvent;
  resolved: ResolvedEventPlace;
  isSelected: boolean;
  rsvpStatus?: 'going' | 'interested';
  onSelect: () => void;
  onClose: () => void;
  onToggleRsvp: (eventId: string, status: 'going' | 'interested') => void;
}

const EventMarkerItem: React.FC<EventMarkerItemProps> = ({
  event,
  resolved,
  isSelected,
  rsvpStatus,
  onSelect,
  onClose,
  onToggleRsvp,
}) => {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const pinBg =
    rsvpStatus === 'going'
      ? '#2EAD7A'
      : rsvpStatus === 'interested' || isSelected
        ? '#E6BC5C'
        : event.accentColor || '#E6BC5C';

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={{ lat: resolved.lat, lng: resolved.lng }}
        title={`${event.title} — ${event.location}`}
        zIndex={isSelected ? 50 : rsvpStatus ? 30 : 10}
        onClick={onSelect}
      >
        <Pin
          background={pinBg}
          borderColor="#071024"
          glyphColor="#071024"
          scale={isSelected ? 1.25 : 1.0}
        >
          <span className="text-[9px] font-bold tracking-tight">{event.initials}</span>
        </Pin>
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={280}
          onCloseClick={onClose}
        >
          <div className="p-1 text-[#111214]">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#85621D]">
              {event.displayDate} · {event.eventType}
            </p>
            <h3 className="mt-0.5 text-sm font-bold leading-snug text-[#111214]">
              {event.title}
            </h3>
            <p className="mt-0.5 text-xs text-[#4B5563]">{event.host}</p>

            <div className="mt-2 space-y-1 text-xs text-[#374151]">
              <p className="flex items-center gap-1.5">
                <Clock size={12} className="shrink-0 text-[#6B7280]" />
                <span>{event.time}</span>
              </p>
              <p className="flex items-start gap-1.5">
                <MapPin size={12} className="mt-0.5 shrink-0 text-[#6B7280]" />
                <span>{resolved.formattedAddress || event.location}</span>
              </p>
            </div>

            <div className="mt-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onToggleRsvp(event.id, 'going')}
                className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                  rsvpStatus === 'going'
                    ? 'border-[#2EAD7A] bg-[#2EAD7A] text-white'
                    : 'border-[#D1D5DB] bg-white text-[#1F2937] hover:bg-[#F3F4F6]'
                }`}
              >
                <Check size={11} />
                <span>Going</span>
              </button>
              <button
                type="button"
                onClick={() => onToggleRsvp(event.id, 'interested')}
                className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                  rsvpStatus === 'interested'
                    ? 'border-[#B88C33] bg-[#D4A853] text-[#111214]'
                    : 'border-[#D1D5DB] bg-white text-[#1F2937] hover:bg-[#F3F4F6]'
                }`}
              >
                <Star size={11} />
                <span>Interested</span>
              </button>
            </div>

            <a
              href={getDirectionsUrl(event, resolved)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#111214] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#272B33]"
            >
              <Navigation size={11} />
              <span>Directions in Google Maps</span>
              <ExternalLink size={10} />
            </a>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

interface EventsMapProps {
  events: PinEvent[];
  selectedEventId: string | null;
  onSelectEvent: (eventId: string | null) => void;
  rsvpMap: Record<string, 'going' | 'interested'>;
  onToggleRsvp: (eventId: string, status: 'going' | 'interested') => void;
  onResolvedChange?: (map: Record<string, ResolvedEventPlace>) => void;
}

export const EventsMap: React.FC<EventsMapProps> = ({
  events,
  selectedEventId,
  onSelectEvent,
  rsvpMap,
  onToggleRsvp,
  onResolvedChange,
}) => {
  const map = useMap();
  const placesLib = useMapsLibrary('places');
  const coreLib = useMapsLibrary('core');

  const [resolvedMap, setResolvedMap] = useState<Record<string, ResolvedEventPlace>>({});
  const [resolving, setResolving] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [userLoc, setUserLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);

  const inFlightKeysRef = useRef<Record<string, boolean>>({});
  const failedKeysRef = useRef<Record<string, boolean>>({});
  const hasFitInitialRef = useRef(false);
  const onResolvedChangeRef = useRef(onResolvedChange);

  useEffect(() => {
    onResolvedChangeRef.current = onResolvedChange;
  });

  const physicalEvents = useMemo(() => events.filter(isPhysicalEvent), [events]);
  const physicalSignature = useMemo(
    () => physicalEvents.map((e) => `${e.id}:${e.placeId || ''}:${e.location}`).join('|'),
    [physicalEvents]
  );

  // Resolve real coordinates via Places API (New) — zero hardcoded coordinates.
  useEffect(() => {
    if (!placesLib) return;
    let cancelled = false;

    const toFetch: PinEvent[] = [];
    const fromCache: Record<string, ResolvedEventPlace> = {};

    for (const ev of physicalEvents) {
      const cacheKey = (ev.placeId || ev.location).toLowerCase().trim();
      if (sessionPlaceCache[cacheKey]) {
        fromCache[ev.id] = sessionPlaceCache[cacheKey];
      } else if (!inFlightKeysRef.current[cacheKey] && !failedKeysRef.current[cacheKey]) {
        toFetch.push(ev);
      }
    }

    if (Object.keys(fromCache).length > 0) {
      setResolvedMap((prev) => {
        const next = { ...prev, ...fromCache };
        onResolvedChangeRef.current?.(next);
        return next;
      });
    }

    if (toFetch.length === 0) return;

    setResolving(true);
    setMapError(null);

    const resolveOne = async (ev: PinEvent): Promise<[string, ResolvedEventPlace] | null> => {
      const cacheKey = (ev.placeId || ev.location).toLowerCase().trim();
      inFlightKeysRef.current[cacheKey] = true;
      try {
        if (ev.placeId) {
          const place = new placesLib.Place({ id: ev.placeId });
          await place.fetchFields({
            fields: ['id', 'displayName', 'formattedAddress', 'location'],
          });
          if (place.location) {
            const val: ResolvedEventPlace = {
              lat: place.location.lat(),
              lng: place.location.lng(),
              formattedAddress: place.formattedAddress || ev.location,
              placeId: place.id,
              displayName: place.displayName || undefined,
            };
            sessionPlaceCache[cacheKey] = val;
            return [ev.id, val];
          }
        }

        const { places } = await placesLib.Place.searchByText({
          textQuery: ev.location,
          fields: ['id', 'displayName', 'formattedAddress', 'location'],
          maxResultCount: 1,
          language: 'en-US',
        });

        const first = places?.[0];
        if (first?.location) {
          const val: ResolvedEventPlace = {
            lat: first.location.lat(),
            lng: first.location.lng(),
            formattedAddress: first.formattedAddress || ev.location,
            placeId: first.id,
            displayName: first.displayName || undefined,
          };
          sessionPlaceCache[cacheKey] = val;
          return [ev.id, val];
        }
        failedKeysRef.current[cacheKey] = true;
        return null;
      } catch (err: unknown) {
        failedKeysRef.current[cacheKey] = true;
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          setMapError('Unable to load all event locations right now due to API quota limits.');
        } else {
          console.error('Event place lookup failed:', ev.location, err);
          setMapError('Some event locations could not be located on the map.');
        }
        return null;
      } finally {
        delete inFlightKeysRef.current[cacheKey];
      }
    };

    Promise.all(toFetch.map(resolveOne))
      .then((results) => {
        if (cancelled) return;
        const updates: Record<string, ResolvedEventPlace> = {};
        for (const item of results) {
          if (item) updates[item[0]] = item[1];
        }
        if (Object.keys(updates).length > 0) {
          setResolvedMap((prev) => {
            const next = { ...prev, ...updates };
            onResolvedChangeRef.current?.(next);
            return next;
          });
        }
      })
      .finally(() => {
        if (!cancelled) setResolving(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placesLib, physicalSignature]);

  const fitAllEvents = useCallback(() => {
    if (!map || !coreLib) return;
    const coords = physicalEvents
      .map((ev) => resolvedMap[ev.id])
      .filter((r): r is ResolvedEventPlace => Boolean(r));
    if (coords.length === 0) return;

    if (coords.length === 1) {
      map.panTo({ lat: coords[0].lat, lng: coords[0].lng });
      map.setZoom(11);
      return;
    }

    const bounds = new coreLib.LatLngBounds();
    for (const c of coords) {
      bounds.extend({ lat: c.lat, lng: c.lng });
    }
    map.fitBounds(bounds, { top: 48, right: 48, bottom: 48, left: 48 });
  }, [map, coreLib, physicalEvents, resolvedMap]);

  // Fit bounds once initial locations resolve
  useEffect(() => {
    if (!hasFitInitialRef.current && Object.keys(resolvedMap).length > 0 && map && coreLib) {
      hasFitInitialRef.current = true;
      fitAllEvents();
    }
  }, [resolvedMap, map, coreLib, fitAllEvents]);

  // Pan smoothly to selected event when chosen from list or marker
  useEffect(() => {
    if (!selectedEventId || !map) return;
    const resolved = resolvedMap[selectedEventId];
    if (!resolved) return;
    map.panTo({ lat: resolved.lat, lng: resolved.lng });
    const currentZoom = map.getZoom() ?? 4;
    if (currentZoom < 9) {
      map.setZoom(10);
    }
  }, [selectedEventId, map, resolvedMap]);

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setMapError('Location access is not supported by this browser.');
      return;
    }
    setLocating(true);
    setMapError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLoc(coords);
        setLocating(false);
        if (map) {
          map.panTo(coords);
          map.setZoom(9);
        }
      },
      () => {
        setLocating(false);
        setMapError('Location permission denied. Enable location access to center on nearby pin events.');
      },
      { enableHighAccuracy: false, timeout: 8000 }
    );
  };

  const onlineCount = events.length - physicalEvents.length;
  const pinnedCount = physicalEvents.filter((e) => Boolean(resolvedMap[e.id])).length;

  return (
    <div className="overflow-hidden rounded-2xl border border-[#E6BC5C]/20 bg-[#0F1D3D]">
      {/* Map top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-[#B4C4E4]">
          <MapPin size={14} className="text-[#E6BC5C]" />
          <span>
            <strong className="font-mono-data text-white">{pinnedCount}</strong> event
            {pinnedCount === 1 ? '' : 's'} mapped
            {onlineCount > 0 ? ` · ${onlineCount} online` : ''}
          </span>
          {resolving && (
            <span className="inline-flex items-center gap-1 text-[#E6BC5C]">
              <Loader2 size={12} className="animate-spin" />
              Locating…
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fitAllEvents}
            disabled={pinnedCount === 0}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs font-medium text-[#E2E9FA] transition-colors hover:border-white/25 hover:text-white disabled:opacity-40"
          >
            <Maximize2 size={12} />
            <span>Fit All</span>
          </button>
          <button
            type="button"
            onClick={handleLocateMe}
            disabled={locating}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#142449] px-2.5 text-xs font-medium text-[#E2E9FA] transition-colors hover:border-[#E6BC5C]/55 hover:text-[#F6DFA2] disabled:opacity-50"
          >
            {locating ? <Loader2 size={12} className="animate-spin" /> : <Crosshair size={12} />}
            <span>Near Me</span>
          </button>
        </div>
      </div>

      {mapError && (
        <div className="border-b border-[#E09F3E]/25 bg-[#2A2011] px-4 py-2 text-xs text-[#F5CB81]">
          {mapError}
        </div>
      )}

      {/* Explicit sized container (CF2) */}
      <div className="relative h-[380px] w-full md:h-[460px]">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={{ lat: 31.5, lng: -95.0 }}
          defaultZoom={4}
          gestureHandling="greedy"
          mapTypeControl={false}
          streetViewControl={false}
          fullscreenControl={true}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          style={{ width: '100%', height: '100%' }}
          onClick={() => onSelectEvent(null)}
        >
          {physicalEvents.map((ev) => {
            const resolved = resolvedMap[ev.id];
            if (!resolved) return null;
            return (
              <EventMarkerItem
                key={ev.id}
                event={ev}
                resolved={resolved}
                isSelected={selectedEventId === ev.id}
                rsvpStatus={rsvpMap[ev.id]}
                onSelect={() => onSelectEvent(ev.id)}
                onClose={() => onSelectEvent(null)}
                onToggleRsvp={onToggleRsvp}
              />
            );
          })}

          {userLoc && (
            <AdvancedMarker position={userLoc} title="Your Location" zIndex={60}>
              <div className="h-4 w-4 rounded-full border-2 border-white bg-[#3B82F6] shadow-[0_0_0_6px_rgba(59,130,246,0.28)]" />
            </AdvancedMarker>
          )}
        </GoogleMap>
      </div>

      {/* Subtle legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/[0.08] px-4 py-2 text-[11px] text-[#9EB2D8]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2EAD7A]" />
          Going
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#E6BC5C]" />
          Interested / Selected
        </span>
        <span className="ml-auto text-[#839AC4]">
          Tap any marker for details, RSVP &amp; directions
        </span>
      </div>
    </div>
  );
};
