import { useCallback, useEffect, useMemo, useState } from 'react';
import { tvKey } from '../../lib/tvKeys';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Ban,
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
  const cls = 'h-9 w-9 text-white/90';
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
  const cls = 'h-6 w-6 shrink-0 text-rose-300';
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
      return <Moon className="h-6 w-6 shrink-0 text-amber-200" />;
    default:
      return <Info className="h-6 w-6 shrink-0 text-white/80" />;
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

/** Mix two #rrggbb colours; `t` is the share of `a`. */
function mixHex(a: string, b: string, t: number): string {
  const ch = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) * t + ch(b, i) * (1 - t)));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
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

  // Scale the 1920 x 1080 composition to the TV browser's width while this page is mounted.
  useEffect(() => {
    document.documentElement.classList.add('tv-stage');
    return () => document.documentElement.classList.remove('tv-stage');
  }, []);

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
        .replace(',', '');
      return { timeStr, dateStr };
    } catch {
      return { timeStr: now.toLocaleTimeString(), dateStr: now.toDateString() };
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
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-neutral-950 p-14 text-center text-white">
        <div className="max-w-[48rem]">
          <div className="mx-auto mb-8 flex h-20 w-20 items-center justify-center rounded-2xl bg-white/10 text-[2rem] font-bold">
            {property.logoText}
          </div>
          <p className="text-[1.5rem] text-white/70">
            {property.name} · Room {room.roomNumber}
          </p>
          <h1 className="mt-4 text-[4rem] font-bold leading-tight">Display under maintenance</h1>
          <p className="mt-5 text-[1.625rem] leading-[1.45] text-white/80">
            Our team is preparing this room display. Please contact reception for help.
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
  const accent = /^#[0-9a-f]{6}$/i.test(property.accentColor || '') ? property.accentColor! : '#9f1239';
  // Ground colours are mixed here, not with CSS color-mix(), which older TV browsers lack.
  const groundMid = mixHex(accent, '#0b080c', 0.42);
  const groundFar = mixHex(accent, '#0b080c', 0.22);

  const headline =
    resolvedMode === 'checkout' && stay
      ? null
      : resolvedMode === 'occasion' && stay?.occasion?.headline
        ? stay.occasion.headline
        : resolvedMode === 'welcome' && stay?.guestName
          ? `Welcome, ${stay.guestName}`
          : `Welcome to ${property.name}`;
  const headlineSize = (headline?.length ?? 0) > 26 ? 'text-[4rem]' : 'text-[4.75rem]';
  const nights = stay ? calcNights(stay.checkIn, stay.checkOut) : 0;
  const checkoutTime = stay?.checkoutTime || property.defaultCheckoutTime;

  return (
    <div
      className="relative h-screen w-screen overflow-hidden select-none text-white"
      style={{ background: `linear-gradient(100deg, #0b080c 0%, ${groundMid} 48%, ${groundFar} 100%)` }}
    >
      {/* Left picture. It has faded out completely before the text column starts at 42rem
          (672 px at 1920), so nothing in it runs behind the headline (VIDEO-HERO-CLEAR-OF-TEXT). */}
      <div
        data-testid="tv-hero"
        className="pointer-events-none absolute inset-y-0 left-0 w-[34%] overflow-hidden"
        style={{
          WebkitMaskImage: 'linear-gradient(90deg, black 0%, black 58%, transparent 100%)',
          maskImage: 'linear-gradient(90deg, black 0%, black 58%, transparent 100%)',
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
            style={{ background: `linear-gradient(165deg, ${accent} 0%, ${groundMid} 60%, #0b080c 100%)` }}
          />
        )}
        {/* Shade under the clock */}
        <div className="absolute inset-x-0 bottom-0 h-[26rem] bg-gradient-to-t from-black/90 via-black/55 to-transparent" />
      </div>

      {/* Wake notice (AUD-038). The page cannot know the TV's HDMI input, so it only acknowledges the wake. */}
      {hdmiOverlayKey > 0 && (
        <div
          key={hdmiOverlayKey}
          data-testid="tv-wake-notice"
          className="pointer-events-none absolute left-14 top-10 z-40 rounded-2xl bg-black/80 px-7 py-4 animate-hdmi-banner"
        >
          <p className="text-[1.75rem] font-semibold leading-tight text-white">Welcome</p>
          <p className="text-[1.25rem] text-white/75">Display ready</p>
        </div>
      )}

      {/* 1920 x 1080 content layer inside the TV safe area, with the OLED pixel shift */}
      <div
        className="relative z-10 flex h-full flex-col transition-transform duration-1000"
        style={{ transform: `translate3d(${pixelShift.x}px, ${pixelShift.y}px, 0)` }}
      >
        <div className="grid min-h-0 flex-1 grid-cols-[35rem_minmax(0,1fr)_25rem] grid-rows-[minmax(0,1fr)] gap-x-14 px-14 pb-10 pt-16">
          {/* Left: clock and date over the picture */}
          <div className="flex flex-col justify-end">
            <div data-testid="tv-clock" className="text-[6rem] font-light leading-none tracking-tight text-white [text-shadow:0_2px_28px_rgba(0,0,0,0.6)]">
              {timeFormatted.timeStr}
            </div>
            <div className="mt-3 text-[1.625rem] font-medium text-white/85 [text-shadow:0_1px_16px_rgba(0,0,0,0.6)]">{timeFormatted.dateStr}</div>
          </div>

          {/* Centre: property, headline, message, stay or checklist, amenities */}
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-5">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/12 text-[1.5rem] font-bold tracking-tight text-white">
                {property.logoUrl && !failedImages.has(property.logoUrl) ? (
                  <img
                    data-testid="tv-property-logo"
                    src={property.logoUrl}
                    alt=""
                    onError={() => markImageFailed(property.logoUrl!)}
                    className="h-10 w-10 rounded-lg object-contain"
                  />
                ) : (
                  property.logoText
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-[1.75rem] font-semibold leading-tight text-white">{property.name}</h2>
                <p className="text-[1.375rem] leading-snug text-white/70">
                  {[property.subtitle, property.locationLabel].filter(Boolean).join(' · ')}
                </p>
              </div>
            </div>

            {resolvedMode === 'checkout' && stay ? (
              <div key="checkout" className="mt-14 animate-tv-fade">
                <h1 className="text-[4.25rem] font-bold leading-[1.05] tracking-tight text-white">
                  Checkout today by <span className="text-amber-200">{checkoutTime}</span>
                </h1>
                <p className="mt-6 max-w-[40rem] text-[1.625rem] leading-[1.45] text-white/85">
                  Thank you for staying with us, <span className="font-semibold text-white">{stay.guestName}</span>.
                  We hope you enjoyed your stay.
                </p>

                <h3 className="mt-12 text-[1.5rem] font-semibold text-white">Before you leave</h3>
                <ol className="mt-5 space-y-5">
                  {property.checkoutChecklist.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-5 text-[1.625rem] leading-snug text-white/95">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-200 text-[1.25rem] font-bold text-neutral-950">
                        {idx + 1}
                      </span>
                      <span className="pt-0.5">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <div key={resolvedMode} className="mt-14 animate-tv-fade">
                <h1 className={`${headlineSize} font-bold leading-[1.04] tracking-tight text-white`}>{headline}</h1>

                <p className="mt-6 line-clamp-3 max-w-[40rem] text-[1.625rem] leading-[1.45] text-white/85">
                  {resolvedMode === 'occasion' && stay?.occasion?.message
                    ? stay.occasion.message
                    : (resolvedMode !== 'vacant' && stay?.customWelcomeNote) || property.defaultWelcomeNote}
                </p>

                {stay && resolvedMode !== 'vacant' && (
                  <dl className="mt-12 grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-x-12">
                    <div>
                      <dt className="text-[1.25rem] text-white/65">
                        Your stay · {nights} {nights === 1 ? 'night' : 'nights'}
                      </dt>
                      <dd className="mt-1 text-[1.875rem] font-semibold leading-tight text-white">
                        {formatShortDate(stay.checkIn)} – {formatShortDate(stay.checkOut)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[1.25rem] text-white/65">Checkout</dt>
                      <dd className="mt-1 text-[1.875rem] font-semibold leading-tight text-white">
                        {formatShortDate(stay.checkOut)}, {checkoutTime}
                      </dd>
                    </div>
                  </dl>
                )}

                {property.amenities.length > 0 && (
                  <ul className="mt-16 grid grid-cols-5 gap-x-5">
                    {property.amenities.slice(0, 5).map((item) => (
                      <li key={item.id} className="min-w-0">
                        <AmenityIcon icon={item.icon} />
                        <p className="mt-4 text-[1.375rem] font-semibold leading-tight text-white">{item.title}</p>
                        <p className="mt-1 text-[1.25rem] leading-snug text-white/65">{item.subtitle}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* Right: Wi-Fi QR above MET Norway weather, top-aligned with the centre column */}
          <div className="flex min-w-0 flex-col gap-6">
            <WifiQrCard
              ssid={effectiveWifi.ssid}
              password={effectiveWifi.password}
              security={effectiveWifi.security}
              hidden={effectiveWifi.hidden}
            />
            <WeatherCard weather={weather} />
          </div>
        </div>

        {/* Bottom band: rules and the guide key, or the farewell; contact and connection on the right */}
        <div className="flex items-center gap-10 bg-black/45 px-14 py-5">
          {resolvedMode === 'checkout' ? (
            <p className="min-w-0 flex-1 text-[1.5rem] leading-snug text-white/90">{property.farewellMessage}</p>
          ) : (
            <>
              <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-x-8 gap-y-2 text-[1.25rem] text-white/85">
                {property.houseRules.map((rule) => (
                  <li key={rule.id} className="flex items-center gap-2.5">
                    <RuleIcon icon={rule.icon} />
                    <span>{rule.label}</span>
                  </li>
                ))}
                <li className="flex items-center gap-2.5">
                  <Moon className="h-6 w-6 text-amber-200" aria-hidden="true" />
                  <span>Quiet hours {property.quietHours}</span>
                </li>
              </ul>
              <button
                type="button"
                aria-label="Press down for the guest guide"
                onClick={() => setGuideOpen(true)}
                className="flex shrink-0 items-center gap-4 rounded-full bg-white/10 py-2 pl-2 pr-6 text-[1.375rem] font-semibold text-white outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-neutral-950" aria-hidden="true">
                  <ChevronDown className="h-7 w-7" strokeWidth={2.5} />
                </span>
                <span>Guest guide</span>
              </button>
            </>
          )}

          <div className="flex shrink-0 items-center gap-5">
            {property.whatsappContact && (
              <div className="flex items-center gap-3">
                <MessageSquare className="h-7 w-7 text-emerald-300" aria-hidden="true" />
                <div className="leading-tight">
                  <p className="text-[1.375rem] font-semibold text-white">WhatsApp {property.whatsappContact}</p>
                  <p className="text-[1.125rem] text-white/65">Front desk and concierge</p>
                </div>
              </div>
            )}
            <span
              title={isOnline ? 'Connected to Hotel Cloud' : 'Offline Cache Mode'}
              className={`h-3 w-3 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-amber-400'}`}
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
