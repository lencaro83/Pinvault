import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Bookmark,
  Check,
  Download,
  FolderPlus,
  LayoutGrid,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { CollectionStatus, DisneyPin, PinBoard, PinBoardTheme } from '../types/pin';
import { BOARD_THEMES, getBoardThemeMeta } from './PinboardPicker';
import { PinVisual } from './PinVisual';

interface CollectionViewProps {
  pins: DisneyPin[];
  collectionMap: Record<string, CollectionStatus[]>;
  pinboards: PinBoard[];
  onToggleStatus: (pinId: string, status: CollectionStatus) => void;
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onUpdatePinboard: (
    boardId: string,
    patch: Partial<Pick<PinBoard, 'name' | 'description' | 'theme'>>
  ) => void;
  onDeletePinboard: (boardId: string) => void;
  onTogglePinInBoard: (boardId: string, pinId: string) => void;
  onSelectPin: (pin: DisneyPin) => void;
  onExplore: () => void;
}

type CollectionTab = CollectionStatus | 'boards';

const QUICK_BOARD_NAMES = ['Main Pinboard', 'Park Traders', 'Grails', 'Haunted Mansion', 'Stitch', 'Holiday Pins'];

export const CollectionView: React.FC<CollectionViewProps> = ({
  pins,
  collectionMap,
  pinboards,
  onToggleStatus,
  onCreatePinboard,
  onUpdatePinboard,
  onDeletePinboard,
  onTogglePinInBoard,
  onSelectPin,
  onExplore,
}) => {
  const [tab, setTab] = useState<CollectionTab>('boards');
  const [activeBoardId, setActiveBoardId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTheme, setNewTheme] = useState<PinBoardTheme>('cork');
  const [addSearch, setAddSearch] = useState('');
  const [showAddPins, setShowAddPins] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const pinById = useMemo(() => {
    const map = new Map<string, DisneyPin>();
    for (const p of pins) map.set(p.id, p);
    return map;
  }, [pins]);

  const activeBoard = useMemo(
    () => (activeBoardId ? pinboards.find((b) => b.id === activeBoardId) || null : null),
    [activeBoardId, pinboards]
  );

  const items = useMemo(() => {
    if (tab === 'boards') return [];
    return pins.filter((p) => (collectionMap[p.id] || []).includes(tab));
  }, [pins, collectionMap, tab]);

  const stats = useMemo(() => {
    const owned = pins.filter((p) => (collectionMap[p.id] || []).includes('owned'));
    const retailTotal = owned.reduce((acc, p) => acc + p.originalRetailPrice, 0);
    const marketTotal = owned.reduce((acc, p) => acc + p.lastSoldPrice, 0);
    const traders = pins.filter((p) => (collectionMap[p.id] || []).includes('trader')).length;
    const iso = pins.filter((p) => (collectionMap[p.id] || []).includes('iso')).length;
    return { ownedCount: owned.length, retailTotal, marketTotal, traders, iso, boardCount: pinboards.length };
  }, [pins, collectionMap, pinboards]);

  const addPinResults = useMemo(() => {
    if (!showAddPins || !activeBoard) return [];
    const q = addSearch.trim().toLowerCase();
    const ownedFirst = [...pins].sort((a, b) => {
      const aOwned = (collectionMap[a.id] || []).includes('owned') ? 1 : 0;
      const bOwned = (collectionMap[b.id] || []).includes('owned') ? 1 : 0;
      return bOwned - aOwned;
    });
    const filtered = q
      ? ownedFirst.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.setName.toLowerCase().includes(q) ||
            p.pinNumber.toLowerCase().includes(q) ||
            p.characters.some((c) => c.toLowerCase().includes(q))
        )
      : ownedFirst;
    return filtered.slice(0, 18);
  }, [showAddPins, activeBoard, addSearch, pins, collectionMap]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created = onCreatePinboard(trimmed, newDesc.trim(), newTheme);
    setNewName('');
    setNewDesc('');
    setNewTheme('cork');
    setShowCreateForm(false);
    setTab('boards');
    setActiveBoardId(created.id);
  };

  const exportCsv = () => {
    const header = ['Pin Number', 'Title', 'Category', 'Set', 'Park', 'Movie/Show', 'Rarity', 'Retail', 'Last Sold', 'List', 'Pinboards'];
    const rows = pins.flatMap((p) => {
      const boardNames = pinboards
        .filter((b) => b.pinIds.includes(p.id))
        .map((b) => b.name)
        .join(' | ');
      return (collectionMap[p.id] || []).map((st) => [
        p.pinNumber,
        `"${p.title.replace(/"/g, '""')}"`,
        p.category,
        `"${p.setName.replace(/"/g, '""')}"`,
        `"${p.park.replace(/"/g, '""')}"`,
        `"${p.movieOrShow.replace(/"/g, '""')}"`,
        p.rarity,
        p.originalRetailPrice.toFixed(2),
        p.lastSoldPrice.toFixed(2),
        st,
        `"${boardNames.replace(/"/g, '""')}"`,
      ]);
    });
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pinvault-collection.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white md:text-3xl">My Collection</h1>
          <p className="mt-1 text-sm text-[#B4C4E4]">
            Organize your pins onto custom pinboards and track owned pins, traders, and ISO wants.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setTab('boards');
              setActiveBoardId(null);
              setShowCreateForm(true);
            }}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#E6BC5C] px-4 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
          >
            <FolderPlus size={14} />
            <span>New Pinboard</span>
          </button>

          {(stats.ownedCount > 0 || stats.traders > 0 || stats.iso > 0 || stats.boardCount > 0) && (
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#0F1D3D] px-4 text-xs font-semibold text-white hover:border-[#E6BC5C]/50"
            >
              <Download size={14} />
              <span>Export CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Portfolio summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
          <p className="text-xs text-[#9EB2D8]">Pinboards</p>
          <p className="mt-1 font-mono-data text-2xl font-bold text-white">{stats.boardCount}</p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
          <p className="text-xs text-[#9EB2D8]">Owned Pins</p>
          <p className="mt-1 font-mono-data text-2xl font-bold text-white">{stats.ownedCount}</p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
          <p className="text-xs text-[#9EB2D8]">Market Value (Est.)</p>
          <p className="mt-1 font-mono-data text-2xl font-bold text-[#E6BC5C]">${stats.marketTotal.toFixed(0)}</p>
          <p className="font-mono-data text-[11px] text-[#839AC4]">Retail ${stats.retailTotal.toFixed(0)}</p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
          <p className="text-xs text-[#9EB2D8]">Traders / ISO</p>
          <p className="mt-1 font-mono-data text-2xl font-bold text-white">
            {stats.traders} <span className="text-sm font-normal text-[#839AC4]">/ {stats.iso}</span>
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-white/[0.08] bg-[#0F1D3D] p-1">
        {(
          [
            { key: 'boards', label: `Pinboards (${stats.boardCount})`, Icon: LayoutGrid },
            { key: 'owned', label: `Owned (${stats.ownedCount})`, Icon: Bookmark },
            { key: 'trader', label: `Traders (${stats.traders})`, Icon: ArrowLeftRight },
            { key: 'iso', label: `ISO (${stats.iso})`, Icon: Star },
          ] as const
        ).map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              if (key !== 'boards') setActiveBoardId(null);
            }}
            className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg px-4 text-xs font-semibold transition-colors ${
              tab === key ? 'bg-[#E6BC5C] text-[#081228]' : 'text-[#B4C4E4] hover:text-white'
            }`}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* Pinboards tab */}
      {tab === 'boards' && (
        <div className="space-y-5">
          {showCreateForm && (
            <form
              onSubmit={handleCreateSubmit}
              className="space-y-4 rounded-2xl border border-[#E6BC5C]/35 bg-[#0F1D3D] p-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-bold text-white">Create a Pinboard</h2>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="rounded-lg p-1 text-[#9EB2D8] hover:text-white"
                  aria-label="Cancel creating pinboard"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#B4C4E4]">Board Name</label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Main Corkboard, Park Traders"
                    className="min-h-[42px] w-full rounded-xl border border-white/15 bg-[#0B1630] px-3 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                    autoFocus
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#B4C4E4]">Description (optional)</label>
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="e.g. Wall frame by desk, park lanyard"
                    className="min-h-[42px] w-full rounded-xl border border-white/15 bg-[#0B1630] px-3 text-sm text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#9EB2D8]">Quick names:</span>
                {QUICK_BOARD_NAMES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNewName(preset)}
                    className="rounded-lg border border-white/10 bg-[#0B1630] px-2.5 py-1 text-[11px] text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[#B4C4E4]">Board backing:</span>
                  {BOARD_THEMES.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setNewTheme(t.key)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
                        newTheme === t.key
                          ? 'border-[#E6BC5C] bg-[#E6BC5C]/15 text-white'
                          : 'border-white/10 bg-[#0B1630] text-[#B4C4E4] hover:text-white'
                      }`}
                    >
                      <span className={`h-3 w-3 rounded-full border border-white/25 ${t.swatchClass}`} />
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="submit"
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
                >
                  <Plus size={14} />
                  <span>Create Pinboard</span>
                </button>
              </div>
            </form>
          )}

          {/* Opened Pinboard Detail View */}
          {activeBoard ? (
            (() => {
              const theme = getBoardThemeMeta(activeBoard.theme);
              const boardPins = activeBoard.pinIds
                .map((id) => pinById.get(id))
                .filter((p): p is DisneyPin => Boolean(p));
              const boardValue = boardPins.reduce((acc, p) => acc + p.lastSoldPrice, 0);

              return (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBoardId(null);
                          setShowAddPins(false);
                          setConfirmDeleteId(null);
                        }}
                        className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#0B1630] text-[#DCE5F7] hover:text-white"
                        aria-label="Back to all pinboards"
                      >
                        <ArrowLeft size={16} />
                      </button>
                      <div className="min-w-0">
                        <h2 className="truncate font-display text-lg font-bold text-white">{activeBoard.name}</h2>
                        <p className="text-xs text-[#9EB2D8]">
                          {boardPins.length} pin{boardPins.length === 1 ? '' : 's'} · Est. ${boardValue.toFixed(0)}
                          {activeBoard.description ? ` · ${activeBoard.description}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#0B1630] p-1">
                        {BOARD_THEMES.map((t) => (
                          <button
                            key={t.key}
                            type="button"
                            onClick={() => onUpdatePinboard(activeBoard.id, { theme: t.key })}
                            className={`flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
                              activeBoard.theme === t.key ? 'border-[#E6BC5C]' : 'border-transparent hover:border-white/25'
                            }`}
                            title={`Switch backing to ${t.label}`}
                            aria-label={`Switch backing to ${t.label}`}
                          >
                            <span className={`h-4 w-4 rounded-full border border-white/20 ${t.swatchClass}`} />
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowAddPins((v) => !v)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
                      >
                        <Plus size={14} />
                        <span>{showAddPins ? 'Done Adding' : 'Add Pins'}</span>
                      </button>

                      {confirmDeleteId === activeBoard.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onDeletePinboard(activeBoard.id);
                              setActiveBoardId(null);
                              setConfirmDeleteId(null);
                            }}
                            className="min-h-[40px] rounded-xl bg-[#DC5353] px-3 text-xs font-semibold text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[40px] rounded-xl border border-white/10 px-2.5 text-xs text-[#B4C4E4]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(activeBoard.id)}
                          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-white/10 text-[#9EB2D8] hover:border-[#DC5353]/50 hover:text-[#DC5353]"
                          aria-label={`Delete pinboard ${activeBoard.name}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>

                  {showAddPins && (
                    <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0F1D3D] p-4">
                      <div className="relative">
                        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#839AC4]" />
                        <input
                          type="text"
                          value={addSearch}
                          onChange={(e) => setAddSearch(e.target.value)}
                          placeholder="Search owned pins or full catalog to add to this board…"
                          className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#0B1630] pl-9 pr-3 text-xs text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                        />
                      </div>
                      <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
                        {addPinResults.map((p) => {
                          const onBoard = activeBoard.pinIds.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => onTogglePinInBoard(activeBoard.id, p.id)}
                              className={`flex items-center gap-2.5 rounded-xl border p-2 text-left transition-colors ${
                                onBoard
                                  ? 'border-[#E6BC5C]/55 bg-[#E6BC5C]/12'
                                  : 'border-white/[0.06] bg-[#0B1630] hover:border-white/20'
                              }`}
                            >
                              <PinVisual pin={p} size="sm" className="h-11 w-11 shrink-0 rounded-lg" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-medium text-white">{p.title}</p>
                                <p className="truncate text-[10px] text-[#9EB2D8]">{p.pinNumber}</p>
                              </div>
                              <span
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
                                  onBoard
                                    ? 'border-[#E6BC5C] bg-[#E6BC5C] text-[#081228]'
                                    : 'border-white/15 text-[#9EB2D8]'
                                }`}
                              >
                                {onBoard ? <Check size={12} /> : <Plus size={12} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Board Display Surface */}
                  <div className={`rounded-3xl border p-4 shadow-inner md:p-6 ${theme.surfaceClass}`}>
                    {boardPins.length === 0 ? (
                      <div className="py-12 text-center">
                        <p className="font-display text-base font-semibold text-white">This pinboard is empty</p>
                        <p className="mt-1 text-xs text-[#CFC4B8]">
                          Click Add Pins above, or scan a pin and choose “{activeBoard.name}” to mount it here.
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowAddPins(true)}
                          className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-4 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
                        >
                          <Plus size={14} />
                          <span>Add Pins to Board</span>
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                        {boardPins.map((pin) => (
                          <div
                            key={pin.id}
                            className="group relative flex flex-col items-center p-1.5 transition-transform hover:-translate-y-1"
                          >
                            <button
                              type="button"
                              onClick={() => onSelectPin(pin)}
                              className="flex w-full flex-col items-center text-center"
                            >
                              <PinVisual pin={pin} size="md" className="aspect-square w-full max-w-[152px]" />
                              <div className="mt-1.5 w-full rounded-lg bg-[#040917]/55 px-2 py-1 backdrop-blur-[2px]">
                                <p className="line-clamp-1 text-[11px] font-semibold leading-snug text-[#FAF6EC]">
                                  {pin.title}
                                </p>
                                <p className="font-mono-data text-[10px] text-[#E6BC5C]">
                                  ${pin.lastSoldPrice.toFixed(0)}
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => onTogglePinInBoard(activeBoard.id, pin.id)}
                              className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-[#040917]/75 text-[#DCE5F7] opacity-80 transition-opacity hover:opacity-100 hover:text-[#DC5353]"
                              aria-label={`Remove ${pin.title} from ${activeBoard.name}`}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()
          ) : pinboards.length === 0 && !showCreateForm ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] px-6 py-12 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E6BC5C]/35 bg-[#142449] text-[#E6BC5C]">
                <LayoutGrid size={26} />
              </div>
              <p className="mt-4 font-display text-base font-semibold text-white">Create your first pinboard</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-[#B4C4E4]">
                Group pins just like your real corkboards, lanyards, or display frames—then file scanned pins directly onto any board you choose.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E6BC5C] px-5 text-sm font-semibold text-[#081228] hover:bg-[#F2CE78]"
              >
                <FolderPlus size={16} />
                <span>Create Pinboard</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {pinboards.map((board) => {
                const theme = getBoardThemeMeta(board.theme);
                const boardPins = board.pinIds
                  .map((id) => pinById.get(id))
                  .filter((p): p is DisneyPin => Boolean(p));
                const value = boardPins.reduce((acc, p) => acc + p.lastSoldPrice, 0);
                return (
                  <button
                    key={board.id}
                    type="button"
                    onClick={() => {
                      setActiveBoardId(board.id);
                      setShowAddPins(false);
                    }}
                    className={`flex flex-col overflow-hidden rounded-2xl border text-left transition-transform hover:-translate-y-0.5 hover:border-[#E6BC5C]/60 ${theme.surfaceClass}`}
                  >
                    <div className="grid grid-cols-3 gap-2 p-3">
                      {boardPins.slice(0, 6).map((p) => (
                        <PinVisual
                          key={p.id}
                          pin={p}
                          size="sm"
                          className="aspect-square w-full"
                        />
                      ))}
                      {boardPins.length === 0 && (
                        <div className="col-span-3 flex h-24 items-center justify-center rounded-xl border border-dashed border-white/15 text-xs text-[#CFC4B8]">
                          Empty board — tap to add pins
                        </div>
                      )}
                    </div>
                    <div className="mt-auto border-t border-white/[0.08] bg-[#0B1630]/85 px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="truncate font-display text-sm font-bold text-white">{board.name}</h3>
                        <span className="shrink-0 font-mono-data text-xs text-[#E6BC5C]">
                          ${value.toFixed(0)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-[#9EB2D8]">
                        {boardPins.length} pin{boardPins.length === 1 ? '' : 's'}
                        {board.description ? ` · ${board.description}` : ` · ${theme.label} backing`}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* List tabs (Owned / Traders / ISO) */}
      {tab !== 'boards' && (
        items.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] px-6 py-12 text-center">
            <p className="font-display text-base font-semibold text-white">No pins in this list yet</p>
            <p className="mt-1 text-sm text-[#B4C4E4]">Browse the database or scan a pin to start building your board.</p>
            <button
              type="button"
              onClick={onExplore}
              className="mt-5 min-h-[44px] rounded-xl bg-[#E6BC5C] px-5 text-sm font-semibold text-[#081228] hover:bg-[#F2CE78]"
            >
              Browse Pins
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {items.map((pin) => {
              const memberBoards = pinboards.filter((b) => b.pinIds.includes(pin.id));
              return (
                <div
                  key={pin.id}
                  className="flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-3"
                >
                  <button
                    type="button"
                    onClick={() => onSelectPin(pin)}
                    className="flex min-w-0 flex-1 items-center gap-4 text-left"
                  >
                    <PinVisual pin={pin} size="sm" className="h-16 w-16 shrink-0 rounded-xl" />
                    <div className="min-w-0">
                      <p className="truncate font-display text-sm font-semibold text-white">{pin.title}</p>
                      <p className="truncate text-xs text-[#9EB2D8]">
                        {pin.pinNumber} · {pin.setName} · {pin.rarity}
                      </p>
                      <p className="mt-1 font-mono-data text-xs text-[#E6BC5C]">
                        Last sold ${pin.lastSoldPrice.toFixed(2)}{' '}
                        <span className="text-[#839AC4]">· Retail ${pin.originalRetailPrice.toFixed(2)}</span>
                      </p>
                      {memberBoards.length > 0 && (
                        <p className="mt-0.5 truncate text-[10px] text-[#9BD0F2]">
                          Boards: {memberBoards.map((b) => b.name).join(', ')}
                        </p>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleStatus(pin.id, tab)}
                    className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#9EB2D8] hover:bg-white/5 hover:text-[#DC5353]"
                    aria-label={`Remove ${pin.title} from ${tab}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
          </div>
        )
      )}
    </div>
  );
};
