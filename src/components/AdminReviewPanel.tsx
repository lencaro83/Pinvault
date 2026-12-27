import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { DisneyPin, PinEditRequest } from '../types/pin';
import { PinVisual } from './PinVisual';

interface AdminReviewPanelProps {
  requests: PinEditRequest[];
  allPins: DisneyPin[];
  communityPins: DisneyPin[];
  onApproveRequest: (req: PinEditRequest, adminNote: string) => Promise<void>;
  onRejectRequest: (req: PinEditRequest, adminNote: string) => Promise<void>;
  onDeleteCommunityPin: (pinId: string) => Promise<void>;
  onSelectPin: (pin: DisneyPin) => void;
}

export const AdminReviewPanel: React.FC<AdminReviewPanelProps> = ({
  requests,
  allPins,
  communityPins,
  onApproveRequest,
  onRejectRequest,
  onDeleteCommunityPin,
  onSelectPin,
}) => {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [notesByReqId, setNotesByReqId] = useState<Record<string, string>>({});
  const [busyReqId, setBusyReqId] = useState<string | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);

  const pinById = useMemo(() => {
    const map = new Map<string, DisneyPin>();
    for (const p of allPins) map.set(p.id, p);
    return map;
  }, [allPins]);

  const pendingCount = useMemo(() => requests.filter((r) => r.status === 'pending').length, [requests]);
  const filteredRequests = useMemo(() => {
    if (statusFilter === 'all') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const handleAction = async (req: PinEditRequest, action: 'approve' | 'reject') => {
    if (busyReqId) return;
    setBusyReqId(req.id);
    try {
      const note = (notesByReqId[req.id] || '').trim();
      if (action === 'approve') {
        await onApproveRequest(req, note);
      } else {
        await onRejectRequest(req, note);
      }
    } finally {
      setBusyReqId(null);
    }
  };

  const handleDeletePin = async (pinId: string) => {
    if (busyDeleteId) return;
    setBusyDeleteId(pinId);
    try {
      await onDeleteCommunityPin(pinId);
    } finally {
      setBusyDeleteId(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Info Change Requests Queue */}
      <section className="rounded-2xl border border-[#E6BC5C]/25 bg-[#0F1D3D] p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E6BC5C]">
              <ShieldCheck size={14} />
              <span>Admin Approval Queue</span>
            </div>
            <h2 className="mt-1 font-display text-xl font-bold text-[#FAF6EC]">
              Collector Info Change Requests
            </h2>
            <p className="mt-1 text-xs text-[#9EB2D8]">
              Review collector corrections below. Approving updates the pin immediately for everyone in the shared database.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { key: 'pending', label: `Pending (${pendingCount})` },
                { key: 'approved', label: 'Approved' },
                { key: 'rejected', label: 'Rejected' },
                { key: 'all', label: 'All' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
                className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                  statusFilter === tab.key
                    ? 'bg-[#E6BC5C] text-[#081228]'
                    : 'border border-white/10 bg-[#142449] text-[#B4C4E4] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="py-10 text-center">
            <Clock size={26} className="mx-auto text-[#5E76A8]" />
            <p className="mt-2.5 text-sm font-medium text-[#DCE5F7]">
              No {statusFilter === 'all' ? '' : statusFilter} info change requests right now.
            </p>
            <p className="mt-1 text-xs text-[#839AC4]">
              When collectors submit pin accuracy updates, they will appear here for your approval.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {filteredRequests.map((req) => {
              const currentPin = pinById.get(req.pinId);
              const diffs: Array<{ label: string; current: string; proposed: string }> = [];
              const pushDiff = (label: string, curr: string, prop: string) => {
                const p = prop.trim();
                const c = curr.trim();
                if (p && p !== c) {
                  diffs.push({ label, current: c || '—', proposed: p });
                }
              };
              pushDiff('Title', currentPin?.title || req.pinTitle, req.proposedTitle);
              pushDiff('Pin Number', currentPin?.pinNumber || '', req.proposedPinNumber);
              pushDiff('Release Date', currentPin?.releaseDate || '', req.proposedReleaseDate);
              pushDiff(
                'Release Year',
                currentPin?.releaseYear ? String(currentPin.releaseYear) : '',
                req.proposedReleaseYear > 0 ? String(req.proposedReleaseYear) : ''
              );
              pushDiff('Set / Series', currentPin?.setName || '', req.proposedSetName);
              pushDiff('Edition', currentPin?.editionType || '', req.proposedEditionType);
              pushDiff('Park / Origin', currentPin?.park || '', req.proposedPark);
              pushDiff(
                'Characters',
                currentPin?.characters?.join(', ') || '',
                req.proposedCharacters.join(', ')
              );
              pushDiff('History / Summary', currentPin?.historySummary || '', req.proposedHistorySummary);

              const isBusy = busyReqId === req.id;
              return (
                <div
                  key={req.id}
                  className="rounded-xl border border-white/[0.1] bg-[#0B1630] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                            req.status === 'pending'
                              ? 'bg-[#E6BC5C]/18 text-[#F6DFA2]'
                              : req.status === 'approved'
                                ? 'bg-[#2EAD7A]/18 text-[#8BE2BC]'
                                : 'bg-[#DC5353]/18 text-[#F4B4B4]'
                          }`}
                        >
                          {req.status}
                        </span>
                        <span className="text-xs text-[#9EB2D8]">
                          Submitted by <strong className="text-white">{req.requesterName}</strong> ·{' '}
                          {new Date(req.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="mt-1.5 font-display text-base font-bold text-[#FAF6EC]">
                        {currentPin?.title || req.pinTitle}
                      </h3>
                      <p className="mt-1 text-xs text-[#DCE5F7]">
                        <span className="text-[#839AC4]">Reason: </span>
                        {req.reason}
                      </p>
                      {req.sourceProofUrl && (
                        <a
                          href={req.sourceProofUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-[#E6BC5C] hover:underline"
                        >
                          <ExternalLink size={12} />
                          <span>Verify Source Proof Link</span>
                        </a>
                      )}
                    </div>
                    {currentPin && (
                      <button
                        type="button"
                        onClick={() => onSelectPin(currentPin)}
                        className="shrink-0 rounded-lg border border-white/12 bg-[#142449] px-3 py-1.5 text-xs font-medium text-[#DCE5F7] hover:border-[#E6BC5C]/50 hover:text-white"
                      >
                        Inspect Pin
                      </button>
                    )}
                  </div>

                  {/* Proposed field diffs */}
                  {diffs.length > 0 ? (
                    <div className="mt-3 overflow-hidden rounded-lg border border-white/[0.08]">
                      <div className="grid grid-cols-12 bg-[#142449] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#9EB2D8]">
                        <div className="col-span-3">Field</div>
                        <div className="col-span-4">Current</div>
                        <div className="col-span-5">Proposed Update</div>
                      </div>
                      {diffs.map((d) => (
                        <div
                          key={d.label}
                          className="grid grid-cols-12 gap-2 border-t border-white/[0.06] px-3 py-2 text-xs"
                        >
                          <div className="col-span-3 font-medium text-[#9EB2D8]">{d.label}</div>
                          <div className="col-span-4 break-words text-[#839AC4] line-through">{d.current}</div>
                          <div className="col-span-5 break-words font-semibold text-[#8BE2BC]">{d.proposed}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-3 text-xs italic text-[#839AC4]">
                      No changed field values detected beyond the submitted note.
                    </p>
                  )}

                  {req.status === 'pending' ? (
                    <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        value={notesByReqId[req.id] || ''}
                        onChange={(e) =>
                          setNotesByReqId((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="Optional admin note (shown to requester)…"
                        className="min-h-[38px] flex-1 rounded-lg border border-white/12 bg-[#142449] px-3 text-xs text-white placeholder-[#839AC4] focus:border-[#E6BC5C] focus:outline-none"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAction(req, 'approve')}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#2EAD7A] px-3.5 text-xs font-semibold text-[#061812] hover:bg-[#38C48B] disabled:opacity-50"
                        >
                          {isBusy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={14} />}
                          <span>Approve &amp; Update for Everyone</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAction(req, 'reject')}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#DC5353]/45 bg-[#DC5353]/12 px-3 text-xs font-semibold text-[#F4B4B4] hover:bg-[#DC5353]/22 disabled:opacity-50"
                        >
                          <XCircle size={14} />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  ) : req.adminNote ? (
                    <p className="mt-2.5 text-xs text-[#9EB2D8]">
                      <span className="text-[#839AC4]">Admin note: </span>
                      {req.adminNote}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Shared Database Pins Management */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0F1D3D] p-5 md:p-6">
        <div className="border-b border-white/[0.08] pb-3">
          <h2 className="font-display text-lg font-bold text-[#FAF6EC]">
            Shared Database Pins ({communityPins.length})
          </h2>
          <p className="mt-0.5 text-xs text-[#9EB2D8]">
            Verified official &amp; triple-verified pins stored in the shared database. You can remove any inaccurate entry here.
          </p>
        </div>

        {communityPins.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#839AC4]">No shared community pins stored yet.</p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {communityPins.map((pin) => (
              <div
                key={pin.id}
                className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0B1630] p-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectPin(pin)}
                  className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#142449]"
                >
                  <PinVisual pin={pin} size="sm" className="h-full w-full" />
                </button>
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onSelectPin(pin)}
                    className="block truncate text-left text-xs font-semibold text-[#FAF6EC] hover:text-[#E6BC5C]"
                  >
                    {pin.title}
                  </button>
                  <p className="truncate font-mono-data text-[10px] text-[#839AC4]">
                    {pin.pinNumber} · {pin.releaseDate || pin.releaseYear}
                  </p>
                  {pin.tripleVerified && (
                    <p className="mt-0.5 text-[10px] font-medium text-[#8BE2BC]">
                      Triple-Verified ({pin.verifiedDbCount || 3}+ DBs)
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={busyDeleteId === pin.id}
                  onClick={() => void handleDeletePin(pin.id)}
                  className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#142449] text-[#B4C4E4] hover:border-[#DC5353]/50 hover:text-[#DC5353] disabled:opacity-50"
                  title="Delete from shared database"
                  aria-label={`Delete ${pin.title}`}
                >
                  {busyDeleteId === pin.id ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
