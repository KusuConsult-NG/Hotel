import { useEffect, useState } from 'react';
import { ExternalLink, KeyRound, Tv, X } from 'lucide-react';
import { fetchPreviewToken, triggerKeycardWake, type AdminRoom } from '../../lib/api';

interface TvPreviewModalProps {
  room: AdminRoom;
  onClose: () => void;
}

export function TvPreviewModal({ room, onClose }: TvPreviewModalProps) {
  // The TV endpoints require a device token. Admin previews use a short-lived (15 min),
  // room-scoped, read-only preview token instead of the admin session token.
  const [tvUrl, setTvUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchPreviewToken(room.id)
      .then(({ token }) => {
        if (active) setTvUrl(`/tv/${encodeURIComponent(room.id)}?wake=1&preview=${encodeURIComponent(token)}`);
      })
      .catch((err) => {
        if (active) setPreviewError(err instanceof Error ? err.message : 'Preview unavailable');
      });
    return () => {
      active = false;
    };
  }, [room.id]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl rounded-3xl border border-white/15 bg-neutral-950 p-5 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Tv className="h-5 w-5 text-amber-300" />
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Exact 16:9 Live TV Preview
              </p>
              <h2 className="text-base font-bold">
                {room.name} (Room {room.roomNumber})
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => triggerKeycardWake(room.id)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-white/20"
            >
              <KeyRound className="h-3.5 w-3.5 text-amber-300" />
              Simulate Key-Card Wake
            </button>
            <a
              href={tvUrl ?? undefined}
              aria-disabled={!tvUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-amber-300"
            >
              <span>Open Fullscreen</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              onClick={onClose}
              className="rounded-xl p-1.5 text-white/60 hover:bg-white/10 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* 16:9 TV Bezel Frame */}
        <div className="relative aspect-video w-full overflow-hidden rounded-2xl border-4 border-neutral-800 bg-black shadow-2xl">
          {tvUrl ? (
            <iframe
              title={`Live TV Preview — ${room.name}`}
              src={tvUrl}
              className="h-full w-full border-0"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-sm text-white/60">
              {previewError || 'Starting secure preview…'}
            </div>
          )}
        </div>
        <p className="mt-2.5 text-center text-[11px] text-white/50">
          Click inside the TV frame and press ▼ to test the Interactive Guest Guide or K to test
          key-card wake.
        </p>
      </div>
    </div>
  );
}
