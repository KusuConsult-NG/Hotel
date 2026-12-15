import { useCallback, useEffect, useMemo, useState } from 'react';
import { tvKey } from '../../lib/tvKeys';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Ban,
  Calendar,
  Car,
  ChevronDown,
  CigaretteOff,
  ConciergeBell,
  Dumbbell,
  Info,
  MessageSquare,
  Moon,
  PawPrint,
  Sparkles,
  Tv,
  Utensils,
  VolumeX,
  Waves,
  Wifi,
} from 'lucide-react';
import type { AmenityItem, HouseRuleItem, TvPayload } from '../../../server/types';
import {
  TvAccessError,
  clearCachedTvPayload,
  clearDeviceToken,
  effectiveTvMode,
  fetchTvPayload,
  getCachedTvPayload,
  getDeviceToken,
  openTicketedStream,
  sendHeartbeatApi,
  tvAuthHeaders,
  sendTvEventApi,
  setCachedTvPayload,
} from '../../lib/api';
import { GuestGuideModal } from './GuestGuideModal';
import { WeatherCard } from './WeatherCard';
import { WifiQrCard } from './WifiQrCard';

function AmenityIcon({ icon }: { icon: AmenityItem['icon'] }) {
  const cls = 'h-6 w-6 text-white/95';
  switch (icon) {
    case 'wifi':
      return <Wifi className={cls} />;
    case 'tv':
      return <Tv className={cls} />;
    case 'gym':
      return <Dumbbell className={cls} />;
    case 'pool':
      return <Waves className={cls} />;
    case 'kitchen':
      return <Utensils className={cls} />;
    case 'spa':
      return <Sparkles className={cls} />;
    case 'parking':
      return <Car className={cls} />;
    case 'concierge':
      return <ConciergeBell className={cls} />;
  }
}

function RuleIcon({ icon }: { icon: HouseRuleItem['icon'] }) {
  const cls = 'h-3.5 w-3.5 text-rose-300';
  switch (icon) {
    case 'no-smoking':
      return <CigaretteOff className={cls} />;
    case 'no-visitors':
      return <Ban className={cls} />;
    case 'no-pets':
      return <PawPrint className={cls} />;
    case 'quiet':
      return <VolumeX className={cls} />;
    case 'moon':
      return <Moon className="h-3.5 w-3.5 text-amber-200" />;
    default:
      return <Info className="h-3.5 w-3.5 text-white/80" />;
  }
}

function formatShortDate(isoDate: string): string {
  if (!isoDate) return '';
  const d = new Date(`${isoDate}T12:00:00Z`);
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d);
}

function calcNights(checkIn: string, checkOut: string): number {
  const a = new Date(`${checkIn}T00:00:00Z`).getTime();
  const b = new Date(`${checkOut}T00:00:00Z`).getTime();
  const diff = Math.round((b - a) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff || 1);
}

const TV_APP_VERSION = '2.2.0';

export function TvDisplay() {
  const navigate = useNavigate();
  const { roomId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const platform = searchParams.get('platform') || 'smart-tv';
  // Admin preview: short-lived token in the URL, never persisted, never cached.
  const previewToken = searchParams.get('preview');

  const [payload, setPayload] = useState<TvPayload | null>(() =>
    previewToken ? null : getCachedTvPayload(roomId)
  );
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [guideOpen, setGuideOpen] = useState(false);
  const [standbyDim, setStandbyDim] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [pixelShift, setPixelShift] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  // Images that failed to load (blocked CDN, missing file, offline): the gradient shows instead (AUD-032).
  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(() => new Set());
  const markImageFailed = useCallback((src: string) => {
    setFailedImages((prev) => (prev.has(src) ? prev : new Set(prev).add(src)));
  }, []);
  const [hdmiOverlayKey, setHdmiOverlayKey] = useState<number>(
    searchParams.get('wake') === '1' ? 1 : 0
  );

  // Live clock tick every second + gentle OLED burn-in pixel shift every 15 minutes
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    const shift = setInterval(() => {
      setPixelShift((prev) => ({
        x: prev.x === 0 ? 2 : prev.x === 2 ? -2 : 0,
        y: prev.y === 0 ? 1 : prev.y === 1 ? -1 : 0,
      }));
    }, 15 * 60 * 1000);
    return () => {
      clearInterval(t);
      clearInterval(shift);
    };
  }, []);

  // Load initial data + subscribe to realtime SSE updates
  useEffect(() => {
    let active = true;
    const cached = previewToken ? null : getCachedTvPayload(roomId);
    if (cached) setPayload(cached);

    const devToken = previewToken ? null : getDeviceToken(roomId);
    if (!previewToken && !devToken) {
      // Device tokens are mandatory: an unpaired screen goes straight to pairing.
      clearCachedTvPayload(roomId);
      navigate('/pair', { replace: true });
      return;
    }

    fetchTvPayload(roomId, previewToken)
      .then((data) => {
        if (!active) return;
        setPayload(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        if (err instanceof TvAccessError && (err.status === 401 || err.status === 403)) {
          if (previewToken) {
            setError('Preview session expired. Close and reopen the preview.');
            return;
          }
          clearDeviceToken(roomId);
          clearCachedTvPayload(roomId);
          navigate('/pair', { replace: true });
          return;
        }
        if (!cached) setError(err.message || 'Unable to load room display');
      });

    // One-time ticket per connection; tokens stay in headers (AUD-033).
    const stream = openTicketedStream({
      ticketUrl: `/api/tv/${encodeURIComponent(roomId)}/stream-ticket`,
      ticketHeaders: () => tvAuthHeaders(roomId, previewToken),
      streamUrl: (ticket) =>
        `/api/tv/${encodeURIComponent(roomId)}/stream?platform=${encodeURIComponent(platform)}&ticket=${encodeURIComponent(ticket)}`,
      onOpen: () => setIsOnline(true),
      onDisconnect: () => setIsOnline(false),
      onAuthFailure: () => {
        if (!active) return;
        if (previewToken) {
          setError('Preview session expired. Close and reopen the preview.');
          return;
        }
        clearDeviceToken(roomId);
        clearCachedTvPayload(roomId);
        navigate('/pair', { replace: true });
      },
      setup: (es) => {
        es.addEventListener('update', (event) => {
          try {
            const next = JSON.parse((event as MessageEvent).data) as TvPayload;
            setPayload((prev) => {
              if (!previewToken && prev?.room.stay && !next.room.stay) {
                window.AndroidBridge?.clearStreamingAppData?.();
              }
              return next;
            });
            if (!previewToken) setCachedTvPayload(roomId, next);
            setIsOnline(true);
            setError(null);
          } catch {
            // ignore parse errors
          }
        });

        es.addEventListener('wake', () => {
          setStandbyDim(false);
          setGuideOpen(false);
          setHdmiOverlayKey((k) => k + 1);
          sendTvEventApi(roomId, 'tv_wake', previewToken);
        });

        es.addEventListener('standby', () => {
          if (previewToken) return;
          setGuideOpen(false);
          setStandbyDim(true);
        });

        es.addEventListener('reload', () => {
          window.location.reload();
        });

        es.addEventListener('revoke', () => {
          if (previewToken) return;
          clearDeviceToken(roomId);
          clearCachedTvPayload(roomId);
          window.AndroidBridge?.clearPairedRoom?.();
          navigate('/pair', { replace: true });
        });
      },
    });

    return () => {
      active = false;
      stream.close();
    };
  }, [roomId, platform, previewToken]);

  // Heartbeat so the fleet view can tell a live screen from a dead one (AUD-030).
  useEffect(() => {
    if (previewToken) return;
    const beat = () => {
      const p = platform === 'mini-pc' || platform === 'browser' ? platform : 'smart-tv';
      void sendHeartbeatApi(roomId, { platform: p, appVersion: TV_APP_VERSION });
    };
    beat();
    const timer = setInterval(beat, 60_000);
    return () => clearInterval(timer);
  }, [roomId, platform, previewToken]);

  // TV Remote D-Pad handler + Tizen/webOS iframe postMessage key bridge
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (standbyDim) setStandbyDim(false);
      if (tvKey(e) === 'down' && !guideOpen) {
        e.preventDefault();
        setGuideOpen(true);
        sendTvEventApi(roomId, 'guide_open', previewToken);
      } else if ((e.key || '').toLowerCase() === 'k' && !guideOpen) {
        setHdmiOverlayKey((k) => k + 1);
        sendTvEventApi(roomId, 'tv_wake', previewToken);
      }
    };
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'TV_REMOTE_KEY' && typeof e.data.key === 'string') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: e.data.key, bubbles: true }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('message', onMessage);
    };
  }, [guideOpen, standbyDim, roomId, previewToken]);

  // Stable identity so the guide's inactivity timer is not re-armed on every clock tick (AUD-025).
  const closeGuide = useCallback(() => setGuideOpen(false), []);

  const timeFormatted = useMemo(() => {
    const tz = payload?.property.timezone || 'Africa/Lagos';
    try {
      const timeStr = new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: tz,
      }).format(now);
      const dateStr = new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: tz,
      })
        .format(now)
        .replace(',', '')
        .toUpperCase();
      return { timeStr, dateStr };
    } catch {
      return { timeStr: now.toLocaleTimeString(), dateStr: now.toDateString().toUpperCase() };
    }
  }, [now, payload?.property.timezone]);

  if (error && !payload) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-neutral-950 p-8 text-center">
        <p className="text-xl font-semibold text-white">{error}</p>
        <Link
          to="/admin"
          className="mt-4 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-neutral-950"
        >
          Open Front-Desk Admin
        </Link>
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-neutral-950">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
      </div>
    );
  }

  const { property, room, effectiveWifi, weather } = payload;
  const rawStay = room.stay;

  // DEF-006 Fix: Offline TVs must never continue displaying expired guest PII
  const todayInPropertyTz = new Intl.DateTimeFormat('en-CA', {
    timeZone: property.timezone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  // Suppress guest data locally once the server-computed checkout deadline passes, whether or
  // not the server has pushed the change yet (offline TVs, AUD-021/024). Date-only fallback
  // for payloads cached by older builds.
  const deadlineMs = payload.checkoutDeadline ? Date.parse(payload.checkoutDeadline) : NaN;
  const isExpired = Number.isFinite(deadlineMs)
    ? now.getTime() >= deadlineMs
    : !isOnline && Boolean(rawStay?.checkOut) && todayInPropertyTz > rawStay!.checkOut;

  // Follow the server-computed mode timeline locally, so occasion start/end, override expiry and
  // checkout day take effect at the right instant even while offline (AUD-024/027).
  const timelineMode = effectiveTvMode(payload, now);
  const guestFacing = timelineMode === 'welcome' || timelineMode === 'occasion' || timelineMode === 'checkout';
  const stay = isExpired || !guestFacing ? null : rawStay;
  // A guest-facing mode without guest data (none was sent) falls back to the vacant screen.
  const resolvedMode = isExpired ? 'vacant' : guestFacing && !rawStay ? 'vacant' : timelineMode;
  const conciergePath = stay ? payload.conciergePath : null;

  if (resolvedMode === 'maintenance') {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-neutral-950 p-10 text-center text-white">
        <div className="max-w-xl rounded-3xl border border-amber-400/25 bg-white/[0.04] p-12 backdrop-blur-xl">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/20 bg-white/10 text-xl font-bold">
            {property.logoText}
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-amber-300">
            {property.name} · Room {room.roomNumber}
          </p>
          <h1 className="mt-3 text-3xl font-bold">Display Under Maintenance</h1>
          <p className="mt-2 text-sm text-white/70">
            Our hospitality team is preparing this room display. Please contact reception for
            assistance.
          </p>
        </div>
      </div>
    );
  }

  // Private media arrives as a short-lived signed URL from the server (AUD-033).
  const occasionImg = stay?.occasion?.imageUrl;

  // Choose left hero image based on resolvedMode
  const heroImage =
    resolvedMode === 'occasion' && occasionImg
      ? occasionImg
      : resolvedMode === 'checkout'
        ? property.defaultCheckoutImage
        : property.defaultWelcomeImage;

  const isPortraitHero = resolvedMode === 'occasion' && Boolean(stay?.occasion?.imageUrl);
  const accent = property.accentColor || '#9f1239';

  return (
    <div
      className="relative h-screen w-screen overflow-hidden select-none text-white"
      style={{
        background: `radial-gradient(circle at 65% 25%, ${accent}cc 0%, #1c0c13 55%, #0b080c 100%)`,
      }}
    >
      {/* Left Full-Bleed Atmospheric Image with seamless alpha mask (zero vertical seam). As in the
          reference video, it has faded out completely before the text column starts at ~35% of the
          width, so nothing in the picture runs behind the headline or the cards. */}
      <div
        data-testid="tv-hero"
        className="pointer-events-none absolute inset-y-0 left-0 w-[34%] overflow-hidden"
        style={{
          WebkitMaskImage: 'linear-gradient(90deg, black 0%, black 62%, transparent 100%)',
          maskImage: 'linear-gradient(90deg, black 0%, black 62%, transparent 100%)',
        }}
      >
        {heroImage && !failedImages.has(heroImage) ? (
          <img
            key={heroImage}
            src={heroImage}
            alt=""
            data-testid="tv-hero-image"
            onError={() => markImageFailed(heroImage)}
            className={`h-full w-full object-cover animate-tv-fade ${
              isPortraitHero ? 'object-top' : 'object-center'
            }`}
          />
        ) : (
          <div
            data-testid="tv-hero-fallback"
            aria-hidden="true"
            className="h-full w-full"
            style={{ background: `linear-gradient(160deg, ${accent} 0%, #2a1520 55%, #0b080c 100%)` }}
          />
        )}
        {/* Bottom legibility vignette for clock */}
        <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black/80 via-black/35 to-transparent" />
      </div>

      {/* Subtle ambient glow overlay */}
      <div
        className="pointer-events-none absolute -top-24 right-1/4 h-96 w-96 rounded-full blur-[130px] opacity-35"
        style={{ backgroundColor: accent }}
      />

      {/* Wake notice (AUD-038). The web page cannot know the TV's HDMI input or signal, so it
          no longer imitates the TV's own on-screen display; it only acknowledges the wake. */}
      {hdmiOverlayKey > 0 && (
        <div
          key={hdmiOverlayKey}
          data-testid="tv-wake-notice"
          className="pointer-events-none absolute left-8 top-8 z-40 rounded-xl border border-white/25 bg-black/75 px-5 py-3 backdrop-blur-md animate-hdmi-banner"
        >
          <p className="text-lg font-semibold tracking-wide text-white">Welcome</p>
          <p className="text-xs text-white/75">Display ready</p>
        </div>
      )}

      {/* Main 16:9 TV Content Layer (with subtle OLED burn-in pixel shift) */}
      <div
        className="relative z-10 flex h-full flex-col justify-between px-10 py-8 transition-transform duration-1000 lg:px-14 lg:py-10"
        style={{ transform: `translate3d(${pixelShift.x}px, ${pixelShift.y}px, 0)` }}
      >
        {/* Top + Middle 3-Column Layout — Center & Right columns share the exact same top alignment */}
        <div className="grid flex-1 grid-cols-12 items-center gap-10">
          {/* Left Column Spacer (Clock sits at bottom-left over the hero photo) */}
          <div className="col-span-4 flex h-full flex-col justify-end pb-4">
            <div>
              <div className="text-5xl font-light tracking-tight text-white drop-shadow-md lg:text-6xl">
                {timeFormatted.timeStr}
              </div>
              <div className="mt-1 text-sm font-semibold tracking-[0.2em] text-white/80">
                {timeFormatted.dateStr}
              </div>
            </div>
          </div>

          {/* Center + Right Columns aligned on the exact same top baseline */}
          <div className="col-span-8 grid grid-cols-8 items-start gap-8">
            {/* Center Column: Brand, Greeting, Stay Dates or Checkout Checklist, Amenities */}
            <div className="col-span-5 flex flex-col justify-start pr-2">
              {/* Property Header */}
              <div className="mb-6">
                <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/25 bg-white/10 text-lg font-bold tracking-tight text-white backdrop-blur-md">
                  {property.logoUrl && !failedImages.has(property.logoUrl) ? (
                    <img
                      data-testid="tv-property-logo"
                      src={property.logoUrl}
                      alt=""
                      onError={() => markImageFailed(property.logoUrl!)}
                      className="h-8 w-8 rounded object-contain"
                    />
                  ) : (
                    property.logoText
                  )}
                </div>
                <h2 className="text-xl font-semibold tracking-tight text-white/95">
                  {property.name}
                </h2>
                <p className="mt-0.5 text-xs font-semibold uppercase tracking-[0.22em] text-white/70">
                  {property.subtitle} · {property.locationLabel}
                </p>
              </div>

              {/* Dynamic Mode Content */}
              {resolvedMode === 'checkout' && stay ? (
                <div key="checkout" className="animate-tv-fade">
                  <h1 className="text-4xl font-bold tracking-tight text-white lg:text-5xl">
                    Checkout today by{' '}
                    <span className="text-amber-200">{stay.checkoutTime || property.defaultCheckoutTime}</span>
                  </h1>
                  <p className="mt-3 text-base leading-relaxed text-white/85">
                    Thank you for staying with us, <span className="font-semibold text-white">{stay.guestName}</span>!
                    We hope you enjoyed your stay.
                  </p>

                  {/* Before You Leave Checklist Card */}
                  <div className="mt-6 rounded-2xl border border-white/20 bg-white/[0.08] p-6 backdrop-blur-xl">
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-200/95">
                      Before you leave
                    </p>
                    <ol className="mt-4 space-y-3.5">
                      {property.checkoutChecklist.map((step, idx) => (
                        <li key={idx} className="flex items-center gap-3.5 text-base text-white/95">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-300/95 text-xs font-bold text-neutral-950">
                            {idx + 1}
                          </span>
                          <span className="leading-snug">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              ) : (
                <div key={resolvedMode} className="animate-tv-fade">
                  <h1 className="text-4xl font-bold tracking-tight text-white lg:text-[3.1rem] lg:leading-[1.1]">
                    {resolvedMode === 'occasion' && stay?.occasion?.headline
                      ? stay.occasion.headline
                      : resolvedMode === 'welcome' && stay?.guestName
                        ? `Welcome, ${stay.guestName}`
                        : `Welcome to ${property.name}`}
                  </h1>

                  <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/80 lg:text-base">
                    {resolvedMode === 'occasion' && stay?.occasion?.message
                      ? stay.occasion.message
                      : (resolvedMode !== 'vacant' && stay?.customWelcomeNote) || property.defaultWelcomeNote}
                  </p>

                  {/* Stay Dates Glass Pill */}
                  {stay && resolvedMode !== 'vacant' && (
                    <div className="mt-6 grid grid-cols-12 items-center rounded-2xl border border-white/20 bg-white/[0.1] px-5 py-4 backdrop-blur-xl">
                      <div className="col-span-7 flex items-center gap-3.5 border-r border-white/15 pr-4">
                        <Calendar className="h-5 w-5 shrink-0 text-white/85" />
                        <div>
                          <p className="text-xs font-medium text-white/70">Your stay</p>
                          <p className="text-base font-semibold text-white">
                            {formatShortDate(stay.checkIn)} → {formatShortDate(stay.checkOut)}
                          </p>
                          <p className="text-xs text-white/70">
                            {calcNights(stay.checkIn, stay.checkOut)}{' '}
                            {calcNights(stay.checkIn, stay.checkOut) === 1 ? 'night' : 'nights'}
                          </p>
                        </div>
                      </div>
                      <div className="col-span-5 flex items-center gap-3 pl-4">
                        <Calendar className="h-5 w-5 shrink-0 text-white/85" />
                        <div>
                          <p className="text-xs font-medium text-white/70">Checkout</p>
                          <p className="text-base font-semibold text-white">
                            {formatShortDate(stay.checkOut)}, {stay.checkoutTime || property.defaultCheckoutTime}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Amenities Row */}
                  <div className="mt-7 grid grid-cols-5 gap-3">
                    {property.amenities.slice(0, 5).map((item) => (
                      <div key={item.id} className="flex flex-col items-start">
                        <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.08]">
                          <AmenityIcon icon={item.icon} />
                        </div>
                        <span className="text-sm font-semibold text-white">{item.title}</span>
                        <span className="text-xs leading-tight text-white/70">
                          {item.subtitle}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Wi-Fi QR + MET Norway Weather */}
            <div className="col-span-3 flex flex-col gap-4">
              <WifiQrCard
                ssid={effectiveWifi.ssid}
                password={effectiveWifi.password}
                security={effectiveWifi.security}
                hidden={effectiveWifi.hidden}
              />
              <WeatherCard weather={weather} />
            </div>
          </div>
        </div>

        {/* Bottom Status / Rules / Farewell Bar */}
        <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-black/45 px-5 py-3 backdrop-blur-xl">
          {resolvedMode === 'checkout' ? (
            <div className="flex flex-1 items-center gap-3">
              <Sparkles className="h-4 w-4 shrink-0 text-amber-300" />
              <p className="text-sm font-medium text-white/90">{property.farewellMessage}</p>
            </div>
          ) : (
            <div className="flex flex-1 flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-white/85">
              {property.houseRules.map((rule) => (
                <span key={rule.id} className="flex items-center gap-1.5">
                  <RuleIcon icon={rule.icon} />
                  <span>{rule.label}</span>
                </span>
              ))}
              <span className="flex items-center gap-1.5 text-white/75">
                <Moon className="h-3.5 w-3.5 text-amber-200" />
                Quiet hours {property.quietHours}
              </span>
              <button
                onClick={() => setGuideOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-xs font-medium text-white transition hover:bg-white/20"
              >
                <Info className="h-3.5 w-3.5" />
                <span>Press</span>
                <ChevronDown className="h-3.5 w-3.5 text-amber-300" />
                <span>for the guest guide</span>
              </button>
            </div>
          )}

          {/* Right Concierge / Offline indicator */}
          <div className="flex shrink-0 items-center gap-4 border-l border-white/15 pl-4">
            {property.whatsappContact && (
              <div className="flex items-center gap-2.5 text-sm">
                <MessageSquare className="h-4 w-4 text-emerald-300" />
                <div className="leading-tight">
                  <p className="font-semibold text-white">WhatsApp {property.whatsappContact}</p>
                  <p className="text-xs text-white/65">Front Desk & Concierge</p>
                </div>
              </div>
            )}
            <span
              title={isOnline ? 'Connected to Hotel Cloud' : 'Offline Cache Mode'}
              className={`h-2 w-2 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`}
            />
          </div>
        </div>
      </div>

      {/* Interactive Guest Guide Overlay (▼) */}
      <GuestGuideModal
        open={guideOpen}
        onClose={closeGuide}
        property={property}
        roomId={room.id}
        conciergePath={conciergePath}
        inactivityTimeoutMs={(property.guideInactivitySeconds || 120) * 1000}
      />

      {/* Key-Card Removed Standby Power-Save Dim Overlay */}
      {standbyDim && (
        <div
          onClick={() => setStandbyDim(false)}
          className="fixed inset-0 z-50 bg-black/85 transition-opacity duration-1000"
          aria-label="Standby Mode"
        />
      )}
    </div>
  );
}
