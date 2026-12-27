import React, { useMemo, useState } from 'react';
import { APIProvider, useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  Calendar,
  Check,
  Clock,
  ExternalLink,
  Globe,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  Navigation,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { usePlaceAutocomplete } from '../hooks/usePlaceAutocomplete';
import type { PinEvent } from '../types/pin';
import {
  EventsMap,
  isPhysicalEvent,
  seedResolvedEventPlace,
  type ResolvedEventPlace,
} from './EventsMap';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

interface EventsViewProps {
  events: PinEvent[];
  rsvpMap: Record<string, 'going' | 'interested'>;
  onToggleRsvp: (eventId: string, status: 'going' | 'interested') => void;
  onAddEvent: (event: PinEvent) => void;
}

interface PlaceLocationInputProps {
  value: string;
  onChange: (value: string) => void;
  onSelectPlace: (address: string, placeId?: string, lat?: number, lng?: number) => void;
}

const PlaceLocationInput: React.FC<PlaceLocationInputProps> = ({
  value,
  onChange,
  onSelectPlace,
}) => {
  const placesLib = useMapsLibrary('places');
  const [open, setOpen] = useState(false);
  const { suggestions, isLoading, error, retry, resetSession } = usePlaceAutocomplete(value);

  const handleSelect = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    const pred = suggestion.placePrediction;
    if (!placesLib || !pred) return;

    const fallbackText = pred.text.text;
    try {
      const place = pred.toPlace();
      await place.fetchFields({
        fields: ['id', 'displayName', 'formattedAddress', 'location'],
      });
      const resolvedAddr = place.formattedAddress || place.displayName || fallbackText;
      const lat = place.location?.lat();
      const lng = place.location?.lng();
      onSelectPlace(resolvedAddr, place.id, lat, lng);
    } catch (err: unknown) {
      console.error('Place detail fetch failed:', err);
      onSelectPlace(fallbackText, pred.placeId);
    } finally {
      setOpen(false);
      resetSession();
    }
  };

  return (
    <div className="relative">
      <div className="relative">
        <MapPin
          size={14}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#839AC4]"
        />
        <input
          required
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
          placeholder="Search venue, city, or enter Online"
          className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] pl-8 pr-8 text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
        />
        {isLoading && (
          <Loader2
            size={14}
            className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-[#E6BC5C]"
          />
        )}
      </div>

      {error && (
        <div className="mt-1 flex items-center justify-between text-[11px] text-[#F5CB81]">
          <span>Location suggestions unavailable.</span>
          <button type="button" onClick={retry} className="underline hover:text-white">
            Retry
          </button>
        </div>
      )}

      {open && suggestions.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-xl border border-white/15 bg-[#142449] py-1 shadow-2xl">
          {suggestions.map((s) => {
            const pred = s.placePrediction;
            if (!pred) return null;
            return (
              <li key={pred.placeId || pred.text.text}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    void handleSelect(s);
                  }}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs text-[#FAF6EC] hover:bg-white/[0.06]"
                >
                  <MapPin size={12} className="mt-0.5 shrink-0 text-[#E6BC5C]" />
                  <span className="line-clamp-2">{pred.text.text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export const EventsView: React.FC<EventsViewProps> = ({
  events,
  rsvpMap,
  onToggleRsvp,
  onAddEvent,
}) => {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'all' | 'going' | 'interested'>('all');
  const [countryFilter, setCountryFilter] = useState<'ALL' | 'US' | 'INTL'>('ALL');
  const [viewMode, setViewMode] = useState<'map' | 'list'>('map');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [resolvedPlaces, setResolvedPlaces] = useState<Record<string, ResolvedEventPlace>>({});
  const [showAdd, setShowAdd] = useState(false);

  const [title, setTitle] = useState('');
  const [host, setHost] = useState('');
  const [dateISO, setDateISO] = useState('2027-02-20');
  const [time, setTime] = useState('10:00 AM EST');
  const [location, setLocation] = useState('');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | undefined>(undefined);
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [country, setCountry] = useState<'US' | 'INTL'>('US');
  const [eventType, setEventType] = useState<PinEvent['eventType']>('Trading Meet');
  const [description, setDescription] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events
      .filter((ev) => {
        if (countryFilter !== 'ALL' && ev.country !== countryFilter) return false;
        if (tab === 'going' && rsvpMap[ev.id] !== 'going') return false;
        if (tab === 'interested' && rsvpMap[ev.id] !== 'interested') return false;
        if (q) {
          const hay = `${ev.title} ${ev.host} ${ev.location} ${ev.eventType}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.dateISO.localeCompare(b.dateISO));
  }, [events, search, tab, countryFilter, rsvpMap]);

  const grouped = useMemo(() => {
    const groups: Record<string, { displayDate: string; dayOfWeek: string; items: PinEvent[] }> = {};
    const orderedKeys: string[] = [];
    for (const ev of filtered) {
      if (!groups[ev.dateISO]) {
        groups[ev.dateISO] = { displayDate: ev.displayDate, dayOfWeek: ev.dayOfWeek, items: [] };
        orderedKeys.push(ev.dateISO);
      }
      groups[ev.dateISO].items.push(ev);
    }
    return orderedKeys.map((k) => [k, groups[k]] as const);
  }, [filtered]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !location.trim()) return;
    const d = new Date(`${dateISO}T12:00:00`);
    const displayDate = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
    const dayOfWeek = d.toLocaleDateString('en-US', { weekday: 'long' });
    const newEvtId = `evt-${Date.now()}`;
    const trimmedLoc = location.trim();

    if (selectedCoords) {
      seedResolvedEventPlace(selectedPlaceId || trimmedLoc, {
        lat: selectedCoords.lat,
        lng: selectedCoords.lng,
        formattedAddress: trimmedLoc,
        placeId: selectedPlaceId,
      });
    }

    const newEvt: PinEvent = {
      id: newEvtId,
      title: title.trim(),
      host: host.trim() || 'Community Host',
      dateISO,
      displayDate,
      dayOfWeek,
      time: time.trim() || '10:00 AM',
      location: trimmedLoc,
      country,
      eventType,
      description: description.trim() || 'Community Disney pin trading event.',
      accentColor: '#E6BC5C',
      initials: title.trim().slice(0, 2).toUpperCase(),
      placeId: selectedPlaceId,
    };
    onAddEvent(newEvt);
    setSelectedEventId(newEvtId);
    setShowAdd(false);
    setTitle('');
    setHost('');
    setLocation('');
    setSelectedPlaceId(undefined);
    setSelectedCoords(null);
    setDescription('');
  };

  const handleShowOnMap = (eventId: string) => {
    setSelectedEventId(eventId);
    if (viewMode !== 'map') {
      setViewMode('map');
    }
    document.getElementById('pin-events-map')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const getDirectionsHref = (ev: PinEvent) => {
    const resolved = resolvedPlaces[ev.id];
    const params = new URLSearchParams({
      api: '1',
      destination: resolved?.formattedAddress || ev.location,
    });
    if (resolved?.placeId || ev.placeId) {
      params.set('destination_place_id', (resolved?.placeId || ev.placeId)!);
    }
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  };

  const renderEventsContent = () => (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white md:text-3xl">Pin Events</h1>
          <p className="mt-1 text-sm text-[#B4C4E4]">
            Explore trading meets, conventions, and official release drops on an interactive Google Map.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-1">
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                viewMode === 'map'
                  ? 'bg-[#E6BC5C] text-[#081228]'
                  : 'text-[#B4C4E4] hover:text-white'
              }`}
            >
              <MapIcon size={14} />
              <span>Map</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#E6BC5C] text-[#081228]'
                  : 'text-[#B4C4E4] hover:text-white'
              }`}
            >
              <List size={14} />
              <span>List</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#E6BC5C] px-4 text-sm font-semibold text-[#081228] transition-colors hover:bg-[#F2CE78]"
          >
            <Plus size={16} />
            <span>Add Event</span>
          </button>
        </div>
      </div>

      {/* Search + Region */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#839AC4]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pin events, cities, or hosts…"
            className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#0F1D3D] pl-10 pr-4 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setCountryFilter((c) => (c === 'ALL' ? 'US' : c === 'US' ? 'INTL' : 'ALL'))}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/10 bg-[#0F1D3D] px-4 text-xs font-semibold text-white hover:border-white/25"
        >
          <Globe size={15} className="text-[#E6BC5C]" />
          <span>{countryFilter === 'ALL' ? 'All Regions' : countryFilter === 'US' ? 'United States' : 'Global & Online'}</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            { key: 'all', label: 'All Events', Icon: Calendar },
            { key: 'going', label: 'Going', Icon: Check },
            { key: 'interested', label: 'Interested', Icon: Star },
          ] as const
        ).map(({ key, label, Icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-4 text-xs font-semibold transition-colors ${
                active
                  ? 'border-white bg-white text-[#081228]'
                  : 'border-white/10 bg-[#0F1D3D] text-[#DCE5F7] hover:border-white/25 hover:text-white'
              }`}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Map + List Layout */}
      <div className={viewMode === 'map' ? 'grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start' : ''}>
        {viewMode === 'map' && (
          <div id="pin-events-map" className="lg:sticky lg:top-20 lg:col-span-7">
            {MAPS_API_KEY ? (
              <EventsMap
                events={filtered}
                selectedEventId={selectedEventId}
                onSelectEvent={setSelectedEventId}
                rsvpMap={rsvpMap}
                onToggleRsvp={onToggleRsvp}
                onResolvedChange={setResolvedPlaces}
              />
            ) : (
              <div className="rounded-2xl border border-[#E6BC5C]/20 bg-[#0F1D3D] p-5">
                <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                  <div className="flex items-center gap-2">
                    <MapPin size={16} className="text-[#E6BC5C]" />
                    <h2 className="font-display text-sm font-bold text-[#FAF6EC]">
                      Disney Pin Trading Hubs
                    </h2>
                  </div>
                  <span className="font-mono-data text-[11px] text-[#9EB2D8]">
                    {filtered.length} event{filtered.length === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="mt-2.5 text-xs text-[#B4C4E4]">
                  Filter meets by resort hub below or tap any event to open live Google Maps directions.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    { label: 'Walt Disney World & Orlando', query: 'Orlando', mapsQ: 'Walt Disney World Resort Orlando FL' },
                    { label: 'Disneyland & Anaheim', query: 'Anaheim', mapsQ: 'Disneyland Resort Anaheim CA' },
                    { label: 'Disney Cruise & International', query: 'Paris', mapsQ: 'Disneyland Paris' },
                    { label: 'Online & Live Drops', query: 'Online', mapsQ: '' },
                  ].map((hub) => (
                    <div
                      key={hub.label}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0B1630] p-3"
                    >
                      <button
                        type="button"
                        onClick={() => setSearch(search === hub.query ? '' : hub.query)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-semibold text-[#FAF6EC] hover:text-[#E6BC5C]">
                          {hub.label}
                        </p>
                        <p className="text-[10px] text-[#9EB2D8]">
                          {search === hub.query ? 'Showing hub · tap to clear' : 'Tap to filter events'}
                        </p>
                      </button>
                      {hub.mapsQ && (
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(hub.mapsQ)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#142449] text-[#E6BC5C] hover:border-[#E6BC5C]/55"
                          aria-label={`Open ${hub.label} in Google Maps`}
                        >
                          <Navigation size={13} />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Date-grouped Event List */}
        <div className={viewMode === 'map' ? 'lg:col-span-5' : ''}>
          {grouped.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-10 text-center text-sm text-[#B4C4E4]">
              No events match your filters yet.
            </div>
          ) : (
            <div className="space-y-6">
              {grouped.map(([iso, group]) => (
                <div key={iso}>
                  <h2 className="mb-3 font-display text-lg font-bold text-white">
                    {group.displayDate}{' '}
                    <span className="font-normal text-[#9EB2D8]">/ {group.dayOfWeek}</span>
                  </h2>
                  <div className="space-y-3">
                    {group.items.map((ev) => {
                      const status = rsvpMap[ev.id];
                      const physical = isPhysicalEvent(ev);
                      const isSelected = selectedEventId === ev.id;
                      return (
                        <article
                          key={ev.id}
                          className={`flex flex-col gap-3 rounded-2xl border bg-[#0F1D3D] p-4 transition-colors ${
                            isSelected ? 'border-[#E6BC5C]/70 bg-[#142449]' : 'border-white/[0.08]'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <div
                              className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl border border-white/10 font-display text-base font-bold text-white"
                              style={{
                                background: `linear-gradient(135deg, ${ev.accentColor}40 0%, #0B1630 100%)`,
                              }}
                            >
                              {ev.initials}
                            </div>

                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[11px] text-[#9EB2D8]">
                                {ev.host} · {ev.eventType}
                              </p>
                              <h3 className="mt-0.5 font-display text-sm font-bold leading-snug text-white md:text-base">
                                {ev.title}
                              </h3>
                              <p className="mt-1 line-clamp-2 text-xs text-[#B4C4E4]">{ev.description}</p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#B4C4E4]">
                            <span className="inline-flex items-center gap-1 font-mono-data">
                              <Clock size={12} />
                              {ev.time}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MapPin size={12} className="text-[#E6BC5C]" />
                              {ev.location}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
                            <button
                              type="button"
                              onClick={() => onToggleRsvp(ev.id, 'going')}
                              className={`inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                                status === 'going'
                                  ? 'border-[#2EAD7A] bg-[#2EAD7A]/15 text-[#7AE0B8]'
                                  : 'border-white/10 bg-[#192B54] text-[#DCE5F7] hover:text-white'
                              }`}
                            >
                              <Check size={12} />
                              <span>Going</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleRsvp(ev.id, 'interested')}
                              className={`inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                                status === 'interested'
                                  ? 'border-[#E6BC5C] bg-[#E6BC5C]/15 text-[#F6DFA2]'
                                  : 'border-white/10 bg-[#192B54] text-[#DCE5F7] hover:text-white'
                              }`}
                            >
                              <Star size={12} />
                              <span>Interested</span>
                            </button>
                            {physical && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleShowOnMap(ev.id)}
                                  className="inline-flex min-h-[36px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-[#192B54] px-2.5 text-xs font-medium text-[#E6BC5C] hover:border-[#E6BC5C]/50"
                                >
                                  <MapPin size={12} />
                                  <span>Map</span>
                                </button>
                                <a
                                  href={getDirectionsHref(ev)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Directions to ${ev.title}`}
                                  className="inline-flex min-h-[36px] items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-white/10 bg-[#192B54] px-2.5 text-xs font-medium text-[#DCE5F7] hover:text-white"
                                >
                                  <Navigation size={12} />
                                  <ExternalLink size={10} />
                                </a>
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Add Event Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040917]/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0F1D3D] p-6"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">Add Pin Event</h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#B4C4E4] hover:bg-white/5 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Event title"
                className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
              />
              <input
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="Host or organizer"
                className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="date"
                  value={dateISO}
                  onChange={(e) => setDateISO(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white focus:border-[#E6BC5C] focus:outline-none"
                />
                <input
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  placeholder="Time (e.g. 11:00 AM EST)"
                  className="min-h-[42px] rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  {MAPS_API_KEY ? (
                    <PlaceLocationInput
                      value={location}
                      onChange={(val) => {
                        setLocation(val);
                        setSelectedPlaceId(undefined);
                        setSelectedCoords(null);
                      }}
                      onSelectPlace={(addr, placeId, lat, lng) => {
                        setLocation(addr);
                        setSelectedPlaceId(placeId);
                        if (typeof lat === 'number' && typeof lng === 'number') {
                          setSelectedCoords({ lat, lng });
                        }
                      }}
                    />
                  ) : (
                    <input
                      required
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="City, State or Online"
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                    />
                  )}
                </div>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value as 'US' | 'INTL')}
                  className="min-h-[42px] rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white focus:border-[#E6BC5C] focus:outline-none"
                >
                  <option value="US">United States</option>
                  <option value="INTL">International</option>
                </select>
              </div>
              <select
                value={eventType}
                onChange={(e) => setEventType(e.target.value as PinEvent['eventType'])}
                className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#0B1630] px-3 text-white focus:border-[#E6BC5C] focus:outline-none"
              >
                <option value="Trading Meet">Trading Meet</option>
                <option value="Convention">Convention</option>
                <option value="Park Release">Park Release</option>
                <option value="Online Swap">Online Swap</option>
              </select>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Event details, rules, or featured sets"
                className="w-full rounded-xl border border-white/10 bg-[#0B1630] p-3 text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="mt-5 min-h-[44px] w-full rounded-xl bg-[#E6BC5C] text-sm font-semibold text-[#081228] hover:bg-[#F2CE78]"
            >
              Publish Event
            </button>
          </form>
        </div>
      )}
    </div>
  );

  if (!MAPS_API_KEY) {
    return renderEventsContent();
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['places', 'marker', 'core']}
      language="en"
      region="US"
    >
      {renderEventsContent()}
    </APIProvider>
  );
};
