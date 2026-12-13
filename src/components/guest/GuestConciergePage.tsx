import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  BedDouble,
  Cake,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MessageSquare,
  Moon,
  Send,
  Sparkles,
  Utensils,
  Wifi,
  Wrench,
} from 'lucide-react';
import type { ServiceRequest, ServiceRequestType } from '../../../server/types';

interface GuestPortalData {
  property: {
    id: string;
    name: string;
    subtitle: string;
    locationLabel: string;
    logoText: string;
    accentColor: string;
    whatsappContact: string;
    wifiSsid: string;
    wifiPassword: string;
  };
  room: {
    id: string;
    name: string;
    roomNumber: string;
    guestName: string;
    checkOut: string | null;
    checkoutTime: string;
  };
  requests: ServiceRequest[];
}

const QUICK_ACTIONS: Array<{
  type: ServiceRequestType;
  title: string;
  subtitle: string;
  icon: typeof BedDouble;
}> = [
  { type: 'towels', title: 'Extra Towels & Toiletries', subtitle: 'Fresh bath & hand towels', icon: Sparkles },
  { type: 'housekeeping', title: 'Room Housekeeping', subtitle: 'Refresh & tidy room', icon: BedDouble },
  { type: 'dining', title: 'Room Service / Breakfast', subtitle: 'Order food or drinks', icon: Utensils },
  { type: 'late_checkout', title: 'Request Late Checkout', subtitle: 'Extend departure time', icon: Clock },
  { type: 'dnd', title: 'Do Not Disturb', subtitle: 'Pause housekeeping visits', icon: Moon },
  { type: 'maintenance', title: 'Technical / AC Support', subtitle: 'TV, Wi-Fi, or AC help', icon: Wrench },
  { type: 'celebration', title: 'Birthday / Surprise Setup', subtitle: 'Custom TV & room decor', icon: Cake },
];

export function GuestConciergePage() {
  // No fixture fallback (AUD-040): the route always carries the room id.
  const { roomId = '' } = useParams();
  const [searchParams] = useSearchParams();
  // The QR link carries the stay token once; it is kept in sessionStorage, removed from the
  // address bar (history, Referer) and sent to the API as a header (AUD-033).
  const [guestToken] = useState(() => {
    const key = `guest_stay_token_${roomId}`;
    const fromUrl = searchParams.get('t') || '';
    try {
      if (fromUrl) sessionStorage.setItem(key, fromUrl);
      return fromUrl || sessionStorage.getItem(key) || '';
    } catch {
      return fromUrl;
    }
  });
  useEffect(() => {
    if (!searchParams.has('t')) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('t');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, [searchParams]);
  const guestHeaders = useMemo<Record<string, string>>(
    () => {
      const headers: Record<string, string> = {};
      if (guestToken) headers['X-Guest-Token'] = guestToken;
      return headers;
    },
    [guestToken]
  );

  const [data, setData] = useState<GuestPortalData | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [selectedAction, setSelectedAction] = useState<(typeof QUICK_ACTIONS)[number] | null>(null);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedWifi, setCopiedWifi] = useState(false);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const load = useCallback(
    async (track = false) => {
      const qs = track ? '?track=1' : '';
      const res = await fetch(`/api/guest/${encodeURIComponent(roomId)}${qs}`, { headers: guestHeaders });
      if (res.ok) {
        setAuthError(null);
        setData((await res.json()) as GuestPortalData);
      } else {
        const err = await res.json().catch(() => ({}));
        setAuthError(err.error || 'Please scan the active QR code on your room TV to continue.');
      }
    },
    [roomId, guestHeaders]
  );

  useEffect(() => {
    load(true);
    const t = setInterval(() => load(false), 8000);
    return () => clearInterval(t);
  }, [load]);

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAction) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/guest/${encodeURIComponent(roomId)}/requests`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...guestHeaders },
          body: JSON.stringify({
            type: selectedAction.type,
            title: selectedAction.title,
            notes: notes.trim() || undefined,
          }),
        }
      );
      if (res.ok) {
        setConfirmation(`"${selectedAction.title}" sent to the front desk!`);
        setSelectedAction(null);
        setNotes('');
        await load(false);
        setTimeout(() => setConfirmation(null), 4500);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function copyWifiPassword() {
    if (!data?.property.wifiPassword) return;
    navigator.clipboard.writeText(data.property.wifiPassword).then(() => {
      setCopiedWifi(true);
      setTimeout(() => setCopiedWifi(false), 2000);
    });
  }

  if (authError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-neutral-950 p-6 text-center text-white">
        <div className="max-w-sm rounded-3xl border border-white/15 bg-white/[0.04] p-8">
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-300">
            Session Protected
          </p>
          <h1 className="mt-2 text-xl font-bold">Scan Your In-Room TV QR</h1>
          <p className="mt-2 text-sm text-white/70">{authError}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-950 text-white">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/20 border-t-amber-300" />
      </div>
    );
  }

  const accent = data.property.accentColor || '#9f1239';

  return (
    <div
      className="min-h-screen text-white pb-12"
      style={{
        background: `linear-gradient(160deg, ${accent}dd 0%, #140d14 42%, #0a0a0c 100%)`,
      }}
    >
      <div className="mx-auto max-w-lg px-5 pt-7">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/25 bg-white/10 text-base font-bold">
              {data.property.logoText}
            </div>
            <div>
              <p className="text-sm font-semibold text-white">{data.property.name}</p>
              <p className="text-[11px] uppercase tracking-wider text-white/65">
                {data.room.name} · Room {data.room.roomNumber}
              </p>
            </div>
          </div>
          {data.property.whatsappContact && (
            <a
              href={`https://wa.me/${data.property.whatsappContact.replace(/[^0-9]/g, '')}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3 py-1.5 text-xs font-semibold text-emerald-200"
            >
              <MessageSquare className="h-3.5 w-3.5" /> WhatsApp
            </a>
          )}
        </div>

        <div className="mt-6">
          <h1 className="text-2xl font-bold">Hi, {data.room.guestName}</h1>
          <p className="mt-1 text-sm text-white/75">
            Tap any service below — our team will attend to Room {data.room.roomNumber} right away.
          </p>
        </div>

        {confirmation && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-500/20 px-4 py-3 text-sm text-emerald-100">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{confirmation}</span>
          </div>
        )}

        {/* Quick Wi-Fi Strip */}
        <div className="mt-5 flex items-center justify-between rounded-2xl border border-white/15 bg-black/35 px-4 py-3 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <Wifi className="h-4 w-4 text-amber-300" />
            <div className="text-xs">
              <p className="font-semibold text-white">{data.property.wifiSsid}</p>
              <p className="font-mono text-white/65">{data.property.wifiPassword}</p>
            </div>
          </div>
          <button
            onClick={copyWifiPassword}
            className="inline-flex items-center gap-1 rounded-xl bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
          >
            {copiedWifi ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedWifi ? 'Copied' : 'Copy'}
          </button>
        </div>

        {/* Quick Service Grid */}
        <div className="mt-6 grid grid-cols-2 gap-3">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            const isSelected = selectedAction?.type === action.type;
            return (
              <button
                key={action.type}
                onClick={() => setSelectedAction(action)}
                className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                  isSelected
                    ? 'border-amber-300 bg-amber-400/20 shadow-lg'
                    : 'border-white/12 bg-white/[0.06] hover:bg-white/[0.11]'
                }`}
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-amber-200">
                  <Icon className="h-4 w-4" />
                </div>
                <p className="mt-3 text-sm font-semibold leading-snug text-white">{action.title}</p>
                <p className="mt-0.5 text-[11px] text-white/60">{action.subtitle}</p>
              </button>
            );
          })}
        </div>

        {/* Request Confirmation Form */}
        {selectedAction && (
          <form
            onSubmit={handleSubmitRequest}
            className="mt-4 rounded-2xl border border-amber-300/40 bg-black/50 p-4 backdrop-blur-xl"
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Confirm Request
            </p>
            <h2 className="mt-0.5 text-base font-bold text-white">{selectedAction.title}</h2>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add optional details (e.g., 2 extra bath towels, preferred time)..."
              className="mt-3 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white outline-none focus:border-amber-300"
            />
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => setSelectedAction(null)}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs font-medium text-white/75"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-400 py-2.5 text-xs font-bold text-neutral-950"
              >
                <Send className="h-3.5 w-3.5" />
                {submitting ? 'Sending...' : 'Send to Front Desk'}
              </button>
            </div>
          </form>
        )}

        {/* Active Room Requests Tracker */}
        <div className="mt-7">
          <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-white/60">
            Your Room Requests
          </h3>
          <div className="mt-2.5 space-y-2.5">
            {data.requests.length === 0 ? (
              <p className="rounded-2xl border border-white/10 bg-black/25 px-4 py-4 text-xs text-white/55">
                No requests yet. Tap any service above to notify our hospitality team.
              </p>
            ) : (
              data.requests.map((req) => (
                <div
                  key={req.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-white/12 bg-black/35 px-4 py-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{req.title}</p>
                    {req.notes && <p className="text-xs text-white/60">{req.notes}</p>}
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                      req.status === 'completed'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : req.status === 'in_progress'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'bg-amber-500/20 text-amber-200'
                    }`}
                  >
                    {req.status.replace('_', ' ')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
