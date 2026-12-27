import React from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Layers,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { DisneyPin, PinBoard, PinBoardTheme, ScanResult } from '../types/pin';
import { isSuspectedFakeVerdict, parsePriceNumber } from '../utils/pinMatch';
import { getPinAgeInfo } from './TradeScannerPanel';
import { PinboardPicker } from './PinboardPicker';

export interface SessionScanItem {
  id: string;
  scannedAt: string;
  cutoutUrl: string;
  result: ScanResult;
  matchedPin: DisneyPin | null;
  matchScore: number;
  createdPin: DisneyPin | null;
  savedToCollection?: boolean;
}

interface SessionScannerPanelProps {
  items: SessionScanItem[];
  pinboards: PinBoard[];
  onCreatePinboard: (name: string, description?: string, theme?: PinBoardTheme) => PinBoard;
  onSaveAllReal: () => void;
  onAddAllRealToBoard: (boardId: string) => void;
  onRemoveItem: (id: string) => void;
  onClearSession: () => void;
  onSelectPin: (pin: DisneyPin) => void;
  onInspectItem: (item: SessionScanItem) => void;
}

export const SessionScannerPanel: React.FC<SessionScannerPanelProps> = ({
  items,
  pinboards,
  onCreatePinboard,
  onSaveAllReal,
  onAddAllRealToBoard,
  onRemoveItem,
  onClearSession,
  onSelectPin,
  onInspectItem,
}) => {
  const realItems = items.filter((item) => !isSuspectedFakeVerdict(item.result.verdict));
  const fakeItems = items.filter((item) => isSuspectedFakeVerdict(item.result.verdict));

  const totalValue = realItems.reduce((sum, item) => {
    const target = item.createdPin || item.matchedPin;
    const price = target
      ? target.lastSoldPrice
      : parsePriceNumber(
          item.result.estimatedLastSold,
          parsePriceNumber(item.result.estimatedRetailPrice, 15)
        );
    return sum + price;
  }, 0);

  const unsavedRealCount = realItems.filter((i) => !i.savedToCollection).length;

  return (
    <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-white">Continuous Scan Session</h2>
          <p className="text-xs text-[#9EB2D8]">
            Scan pin after pin to build a running stack with instant authenticity checks, cutouts, and total worth.
          </p>
        </div>
        <div className="text-right">
          <p className="font-mono-data text-lg font-bold text-[#E6BC5C]">${totalValue.toFixed(2)}</p>
          <p className="text-[11px] text-[#9EB2D8]">
            {realItems.length} real{fakeItems.length > 0 ? ` · ${fakeItems.length} fake flagged` : ''}
          </p>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-[#0B1630] px-5 py-8 text-center">
          <Layers size={26} className="mx-auto text-[#E6BC5C]" />
          <p className="mt-3 text-sm font-semibold text-white">Ready for rapid pin-by-pin scanning</p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[#9EB2D8]">
            Tap the shutter button, turn on Auto-Scan, or upload photos one after another. Every pin is cut out, checked for fakes, matched to the database, and tallied here automatically.
          </p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {unsavedRealCount > 0 && (
              <button
                type="button"
                onClick={onSaveAllReal}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#E6BC5C] px-3.5 text-xs font-semibold text-[#081228] hover:bg-[#F2CE78]"
              >
                <Plus size={14} />
                <span>Save {unsavedRealCount} Real Pin{unsavedRealCount === 1 ? '' : 's'} to Collection</span>
              </button>
            )}
            {realItems.length > 0 && (
              <PinboardPicker
                pinboards={pinboards}
                onToggleBoard={onAddAllRealToBoard}
                onCreateBoard={onCreatePinboard}
                label={`Add ${realItems.length} Real to Pinboard`}
                compact
              />
            )}
            <button
              type="button"
              onClick={onClearSession}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/10 px-3 text-xs font-medium text-[#B4C4E4] hover:text-white"
            >
              <RefreshCw size={13} />
              <span>Clear Session</span>
            </button>
          </div>

          <div className="max-h-[55vh] space-y-2.5 overflow-y-auto pr-1">
            {items.map((item, idx) => {
              const target = item.createdPin || item.matchedPin;
              const isFake = item.result.verdict === 'likely_fake';
              const isSuspicious = item.result.verdict === 'suspicious';
              const price = target
                ? target.lastSoldPrice
                : parsePriceNumber(
                    item.result.estimatedLastSold,
                    parsePriceNumber(item.result.estimatedRetailPrice, 15)
                  );
              const age = getPinAgeInfo(
                target?.releaseDate || item.result.releaseDate,
                target?.releaseYear
              );

              return (
                <div
                  key={item.id}
                  onClick={() => onInspectItem(item)}
                  className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                    isFake
                      ? 'border-[#DC5353]/50 bg-[#251123]'
                      : isSuspicious
                        ? 'border-[#E09F3E]/45 bg-[#221A0E]'
                        : 'border-white/[0.08] bg-[#0B1630] hover:border-[#E6BC5C]/45'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="relative h-14 w-14 shrink-0">
                      <img
                        src={item.cutoutUrl}
                        alt={target?.title || item.result.pinName}
                        className="h-14 w-14 bg-transparent object-contain drop-shadow-[0_6px_10px_rgba(2,7,18,0.72)]"
                      />
                      <span className="absolute -left-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#071024] px-1 font-mono-data text-[10px] font-bold text-[#F6DFA2]">
                        #{items.length - idx}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-white">
                          {target ? target.title : item.result.pinName}
                        </p>
                        <span className="shrink-0 font-mono-data text-xs font-bold text-[#E6BC5C]">
                          {isFake ? 'Fake' : `$${price.toFixed(2)}`}
                        </span>
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px]">
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            isFake
                              ? 'text-[#F48A8A]'
                              : isSuspicious
                                ? 'text-[#F2C36B]'
                                : 'text-[#6FE2B3]'
                          }`}
                        >
                          {isFake ? (
                            <ShieldAlert size={11} />
                          ) : isSuspicious ? (
                            <AlertTriangle size={11} />
                          ) : (
                            <ShieldCheck size={11} />
                          )}
                          <span>
                            {isFake ? 'Likely Fake' : isSuspicious ? 'Check Closer' : 'Likely Real'}
                          </span>
                        </span>
                        <span className="text-[#566C96]" aria-hidden="true">·</span>
                        <span className="text-[#B4C4E4]">
                          {target ? `In Database (${target.pinNumber})` : item.result.setName}
                        </span>
                        <span className="text-[#566C96]" aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-[#9EB2D8]">
                          <Calendar size={10} />
                          <span>{age.tierLabel}</span>
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {item.savedToCollection && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#6FE2B3]">
                            <CheckCircle2 size={11} />
                            <span>Saved</span>
                          </span>
                        )}
                        {target && (
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              onSelectPin(target);
                            }}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-white/12 px-2 text-[10px] font-medium text-white hover:border-[#E6BC5C]/50"
                          >
                            <span>Full Pin Info</span>
                            <ExternalLink size={10} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onRemoveItem(item.id);
                          }}
                          className="ml-auto inline-flex min-h-[28px] items-center px-1.5 text-[#839AC4] hover:text-[#DC5353]"
                          aria-label="Remove from session"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
