import React, { useState } from 'react';
import { Check, FolderPlus, LayoutGrid, Plus, X } from 'lucide-react';
import type { PinBoard, PinBoardTheme } from '../types/pin';

interface PinboardPickerProps {
  pinboards: PinBoard[];
  selectedPinId?: string | null;
  onToggleBoard: (boardId: string) => void;
  onCreateBoard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  label?: string;
  compact?: boolean;
  align?: 'left' | 'right';
}

export const BOARD_THEMES: Array<{
  key: PinBoardTheme;
  label: string;
  swatchClass: string;
  surfaceClass: string;
}> = [
  {
    key: 'cork',
    label: 'Cork',
    swatchClass: 'bg-[#9B7653]',
    surfaceClass: 'bg-[#2C2117] border-[#9B7653]/35',
  },
  {
    key: 'obsidian',
    label: 'Midnight',
    swatchClass: 'bg-[#192B54]',
    surfaceClass: 'bg-[#0B1630] border-[#E6BC5C]/25',
  },
  {
    key: 'velvet',
    label: 'Velvet',
    swatchClass: 'bg-[#63334F]',
    surfaceClass: 'bg-[#23151E] border-[#9E5B7D]/30',
  },
  {
    key: 'slate',
    label: 'Slate',
    swatchClass: 'bg-[#3D556A]',
    surfaceClass: 'bg-[#161D24] border-[#6A8BA6]/30',
  },
];

export function getBoardThemeMeta(theme: PinBoardTheme) {
  return BOARD_THEMES.find((t) => t.key === theme) || BOARD_THEMES[0];
}

export const PinboardPicker: React.FC<PinboardPickerProps> = ({
  pinboards,
  selectedPinId,
  onToggleBoard,
  onCreateBoard,
  label = 'Add to Pinboard',
  compact = false,
  align = 'left',
}) => {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);

  const memberCount = selectedPinId
    ? pinboards.filter((b) => b.pinIds.includes(selectedPinId)).length
    : 0;

  const handleCreateAndAssign = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const created = onCreateBoard(trimmed, '', 'cork');
    onToggleBoard(created.id);
    setNewName('');
    setCreating(false);
  };

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center gap-1.5 rounded-xl border font-semibold transition-colors ${
          compact ? 'min-h-[34px] px-2.5 text-[11px]' : 'min-h-[42px] px-3.5 text-xs'
        } ${
          memberCount > 0
            ? 'border-[#E6BC5C]/55 bg-[#E6BC5C]/15 text-[#F6DFA2] hover:bg-[#E6BC5C]/22'
            : 'border-white/15 bg-[#142449] text-white hover:border-[#E6BC5C]/55'
        }`}
      >
        <LayoutGrid size={compact ? 12 : 14} />
        <span>{memberCount > 0 ? `${label} (${memberCount})` : label}</span>
      </button>

      {open && (
        <div
          onClick={(ev) => ev.stopPropagation()}
          className={`absolute z-40 mt-2 w-64 rounded-2xl border border-[#E6BC5C]/25 bg-[#0F1D3D] p-3 shadow-2xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-[#FAF6EC]">Choose Pinboard</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1 text-[#9EB2D8] hover:text-white"
              aria-label="Close pinboard picker"
            >
              <X size={13} />
            </button>
          </div>

          {pinboards.length === 0 ? (
            <p className="mb-2.5 text-[11px] leading-relaxed text-[#9EB2D8]">
              No pinboards yet. Create one below to organize this pin.
            </p>
          ) : (
            <div className="mb-2.5 max-h-44 space-y-1 overflow-y-auto pr-0.5">
              {pinboards.map((board) => {
                const active = selectedPinId ? board.pinIds.includes(selectedPinId) : false;
                const theme = getBoardThemeMeta(board.theme);
                return (
                  <button
                    key={board.id}
                    type="button"
                    onClick={() => onToggleBoard(board.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors ${
                      active
                        ? 'border-[#E6BC5C]/55 bg-[#E6BC5C]/15 text-white'
                        : 'border-white/[0.08] bg-[#0B1630] text-[#D8E2F6] hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-3 w-3 shrink-0 rounded-full border border-white/20 ${theme.swatchClass}`}
                      />
                      <span className="truncate font-medium">{board.name}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="font-mono-data text-[10px] text-[#9EB2D8]">
                        {board.pinIds.length}
                      </span>
                      {active && <Check size={13} className="text-[#E6BC5C]" />}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {creating || pinboards.length === 0 ? (
            <form onSubmit={handleCreateAndAssign} className="flex gap-1.5 border-t border-white/[0.1] pt-2.5">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New pinboard name…"
                className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-white/15 bg-[#0B1630] px-2.5 text-xs text-white placeholder-[#7C91B8] focus:border-[#E6BC5C] focus:outline-none"
                autoFocus
              />
              <button
                type="submit"
                disabled={!newName.trim()}
                className="inline-flex min-h-[34px] shrink-0 items-center justify-center rounded-lg bg-[#E6BC5C] px-2.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78] disabled:opacity-50"
              >
                <Plus size={14} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#E6BC5C]/30 text-[11px] font-medium text-[#E6BC5C] hover:border-[#E6BC5C]/60"
            >
              <FolderPlus size={13} />
              <span>Create New Pinboard</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
