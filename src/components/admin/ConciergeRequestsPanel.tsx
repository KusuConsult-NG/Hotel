import { BellRing, CheckCircle2, Clock, Play, Smartphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ServiceRequest, ServiceRequestStatus } from '../../../server/types';
import { updateServiceRequestStatusApi, type AdminRoom } from '../../lib/api';

interface ConciergeRequestsPanelProps {
  requests: ServiceRequest[];
  rooms: AdminRoom[];
  onUpdated: (msg: string) => void;
}

export function ConciergeRequestsPanel({
  requests,
  rooms,
  onUpdated,
}: ConciergeRequestsPanelProps) {
  async function setStatus(req: ServiceRequest, status: ServiceRequestStatus) {
    await updateServiceRequestStatusApi(req.id, status);
    onUpdated(`Room ${req.roomNumber}: "${req.title}" marked ${status.replace('_', ' ')}`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold">In-Room Guest Requests</h2>
          <p className="text-xs text-white/60">
            Live queue from guests scanning the Mobile Concierge QR code on their room TV
          </p>
        </div>

        {(() => {
          const occupied = rooms.find((r) => r.stay?.guestToken);
          return occupied ? (
            <Link
              to={`/guest/${occupied.id}?t=${encodeURIComponent(occupied.stay!.guestToken!)}`}
              target="_blank"
              className="inline-flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/15 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
            >
              <Smartphone className="h-3.5 w-3.5" />
              Test Mobile Guest Portal ({occupied.name})
            </Link>
          ) : null;
        })()}
      </div>

      {requests.length === 0 ? (
        <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-10 text-center">
          <BellRing className="mx-auto h-8 w-8 text-white/30" />
          <p className="mt-3 text-sm font-semibold text-white/80">No guest requests yet</p>
          <p className="mt-1 text-xs text-white/50">
            When a guest scans the Mobile Concierge QR inside their TV Guest Guide, requests appear
            here instantly.
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {requests.map((req) => (
            <div
              key={req.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/12 bg-white/[0.03] p-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-white/10 px-2 py-0.5 text-xs font-bold text-white">
                    Room {req.roomNumber}
                  </span>
                  <span className="text-xs font-medium text-amber-200">{req.guestName}</span>
                  <span className="text-[11px] text-white/45">
                    · {new Date(req.createdAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-base font-semibold text-white">{req.title}</p>
                {req.notes && <p className="text-xs text-white/70">{req.notes}</p>}
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-wider ${
                    req.status === 'completed'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : req.status === 'in_progress'
                        ? 'bg-sky-500/20 text-sky-200'
                        : 'bg-amber-500/20 text-amber-200'
                  }`}
                >
                  {req.status.replace('_', ' ')}
                </span>

                {req.status === 'pending' && (
                  <button
                    onClick={() => setStatus(req, 'in_progress')}
                    className="inline-flex items-center gap-1 rounded-xl bg-sky-400 px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-sky-300"
                  >
                    <Play className="h-3 w-3" /> Start
                  </button>
                )}
                {req.status !== 'completed' && (
                  <button
                    onClick={() => setStatus(req, 'completed')}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-emerald-300"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Complete
                  </button>
                )}
                {req.status === 'completed' && (
                  <span className="inline-flex items-center gap-1 text-xs text-white/40">
                    <Clock className="h-3 w-3" /> Done
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
