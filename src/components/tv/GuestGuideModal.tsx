import { useEffect, useRef, useState } from 'react';
import {
  BedDouble,
  Cast,
  Compass,
  PlaySquare,
  Smartphone,
  Sparkles,
  Tv,
  Utensils,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { Property } from '../../../server/types';

declare global {
  interface Window {
    AndroidBridge?: {
      launchApp?: (packageName: string) => void;
      clearPairedRoom?: () => void;
    };
  }
}

interface GuestGuideModalProps {
  open: boolean;
  onClose: () => void;
  property: Property;
  roomId: string;
  /** Server-issued concierge path for the active stay (absent when no guest is shown). */
  conciergePath?: string | null;
  inactivityTimeoutMs?: number;
}

const TABS = [
  { id: 'all', label: 'All Guides', icon: Sparkles },
  { id: 'room', label: 'In-Room', icon: BedDouble },
  { id: 'dining', label: 'Dining', icon: Utensils },
  { id: 'services', label: 'Concierge', icon: Compass },
  { id: 'apps', label: 'Apps & Cast', icon: Tv },
] as const;

type TabId = (typeof TABS)[number]['id'];

/** Grid columns at TV resolution; used for ▲/▼ row navigation. */
const GUIDE_COLUMNS = 2;
const APP_COLUMNS = 4;

const STREAMING_APPS = [
  {
    name: 'Netflix',
    subtitle: '4K HDR Streaming',
    color: 'from-red-600/80 to-red-900/80',
    androidPackage: 'com.netflix.ninja',
  },
  {
    name: 'YouTube',
    subtitle: 'Music, News & Videos',
    color: 'from-rose-600/80 to-neutral-900/80',
    androidPackage: 'com.google.android.youtube.tv',
  },
  {
    name: 'Prime Video',
    subtitle: 'Movies & Originals',
    color: 'from-sky-600/80 to-blue-950/80',
    androidPackage: 'com.amazon.amazonvideo.livingroom',
  },
  {
    name: 'Screen Cast',
    subtitle: 'AirPlay & Chromecast Ready',
    color: 'from-emerald-600/80 to-teal-950/80',
    androidPackage: '',
  },
];

export function GuestGuideModal({
  open,
  onClose,
  property,
  roomId: _roomId,
  conciergePath,
  inactivityTimeoutMs = 120_000,
}: GuestGuideModalProps) {
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const [focusZone, setFocusZone] = useState<'tabs' | 'items'>('tabs');
  const [focusedItemIdx, setFocusedItemIdx] = useState(0);
  const [launchFeedback, setLaunchFeedback] = useState<string | null>(null);
  /** Index (in the current tab) of the guide card opened with OK/Enter, or null. */
  const [detailIdx, setDetailIdx] = useState<number | null>(null);
  const inactivityRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);

  const activeTab: TabId = TABS[activeTabIdx].id;
  const filteredItems =
    activeTab === 'all'
      ? property.guestGuide
      : property.guestGuide.filter(
          (g) => g.category === activeTab || (activeTab === 'services' && g.category === 'local')
        );

  const itemCount = activeTab === 'apps' ? STREAMING_APPS.length : filteredItems.length;

  const conciergeUrl = conciergePath ? `${window.location.origin}${conciergePath}` : '';

  const columns = activeTab === 'apps' ? APP_COLUMNS : GUIDE_COLUMNS;
  const detailItem = detailIdx !== null && activeTab !== 'apps' ? filteredItems[detailIdx] ?? null : null;

  function showFeedback(message: string, ms: number) {
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    setLaunchFeedback(message);
    feedbackTimerRef.current = window.setTimeout(() => setLaunchFeedback(null), ms);
  }

  /**
   * AUD-037: apps launch only through the native Android TV bridge. The kiosk never
   * opens a browser tab/window (that would leave the kiosk on a Mini PC); without the
   * bridge the guest is told how to cast instead.
   */
  function activateStreamingApp(app: (typeof STREAMING_APPS)[number]) {
    if (app.androidPackage && window.AndroidBridge?.launchApp) {
      window.AndroidBridge.launchApp(app.androidPackage);
      showFeedback(`Launching ${app.name}...`, 2500);
      return;
    }
    if (app.androidPackage) {
      showFeedback(
        `${app.name} isn't available on this display. Connect your phone to the room Wi-Fi and cast it with Cast / AirPlay.`,
        5000
      );
    } else {
      showFeedback('Connect your phone to room Wi-Fi and tap Cast / AirPlay.', 3500);
    }
  }

  // Reset the detail view when the guide closes or the tab changes.
  useEffect(() => {
    if (!open) setDetailIdx(null);
  }, [open]);
  useEffect(() => {
    setDetailIdx(null);
  }, [activeTabIdx]);
  useEffect(
    () => () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    },
    []
  );

  // Keep the focused card visible inside the scrollable grid.
  useEffect(() => {
    if (focusZone !== 'items') return;
    itemRefs.current[focusedItemIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [focusZone, focusedItemIdx, activeTabIdx]);

  // Configurable inactivity auto-return timer (returns to main TV display)
  useEffect(() => {
    if (!open) return;

    const resetInactivity = () => {
      if (inactivityRef.current) window.clearTimeout(inactivityRef.current);
      inactivityRef.current = window.setTimeout(() => {
        onClose();
      }, inactivityTimeoutMs);
    };

    resetInactivity();
    window.addEventListener('keydown', resetInactivity);
    window.addEventListener('mousemove', resetInactivity);
    return () => {
      if (inactivityRef.current) window.clearTimeout(inactivityRef.current);
      window.removeEventListener('keydown', resetInactivity);
      window.removeEventListener('mousemove', resetInactivity);
    };
  }, [open, onClose, inactivityTimeoutMs]);

  // Full D-Pad remote navigation (Arrow keys, Enter/OK, Escape/Back)
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      // An open card detail is the innermost layer: Back/OK/▲ return to the grid first.
      if (detailIdx !== null) {
        if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowUp') {
          e.preventDefault();
          setDetailIdx(null);
        } else if (e.key === 'ArrowRight' && itemCount > 0) {
          e.preventDefault();
          const next = (detailIdx + 1) % itemCount;
          setDetailIdx(next);
          setFocusedItemIdx(next);
        } else if (e.key === 'ArrowLeft' && itemCount > 0) {
          e.preventDefault();
          const prev = (detailIdx - 1 + itemCount) % itemCount;
          setDetailIdx(prev);
          setFocusedItemIdx(prev);
        }
        return;
      }

      if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        onClose();
        return;
      }

      if (focusZone === 'tabs') {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setActiveTabIdx((prev) => (prev + 1) % TABS.length);
          setFocusedItemIdx(0);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setActiveTabIdx((prev) => (prev - 1 + TABS.length) % TABS.length);
          setFocusedItemIdx(0);
        } else if (e.key === 'ArrowDown' && itemCount > 0) {
          e.preventDefault();
          setFocusZone('items');
          setFocusedItemIdx(0);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          onClose();
        }
      } else {
        // Navigating inside cards / apps grid
        if (e.key === 'ArrowRight' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => (prev + 1) % itemCount);
        } else if (e.key === 'ArrowLeft' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => (prev - 1 + itemCount) % itemCount);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (focusedItemIdx + columns < itemCount) setFocusedItemIdx(focusedItemIdx + columns);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (focusedItemIdx - columns >= 0) setFocusedItemIdx(focusedItemIdx - columns);
          else setFocusZone('tabs');
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (activeTab === 'apps') {
            if (STREAMING_APPS[focusedItemIdx]) activateStreamingApp(STREAMING_APPS[focusedItemIdx]);
          } else if (filteredItems[focusedItemIdx]) {
            setDetailIdx(focusedItemIdx);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, focusZone, itemCount, activeTab, focusedItemIdx, detailIdx, columns, filteredItems]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guest Guide"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-6 backdrop-blur-md animate-tv-fade"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl rounded-3xl border border-white/15 bg-neutral-950/95 p-7 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300/90">
              {property.name} · Interactive Guest Guide
            </p>
            <h2 className="mt-1 text-2xl font-bold text-white">
              Everything you need for a comfortable stay
            </h2>
          </div>
          <button
            onClick={onClose}
            className="flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white transition hover:bg-white/20"
          >
            <span>Press ▲ or Back to return</span>
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* D-Pad Tab Bar with Visible Focus Rings */}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const isSelected = idx === activeTabIdx;
            const isFocused = focusZone === 'tabs' && isSelected;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTabIdx(idx);
                  setFocusZone('tabs');
                  setFocusedItemIdx(0);
                }}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition outline-none ${
                  isSelected
                    ? 'bg-white text-neutral-950 shadow-lg'
                    : 'bg-white/8 text-white/75 hover:bg-white/15'
                } ${isFocused ? 'ring-2 ring-amber-300 ring-offset-2 ring-offset-neutral-950' : ''}`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
          <span className="ml-auto text-xs text-white/50">
            {detailItem ? '◀ ▶ Previous / next · OK or Back Return' : '◀ ▶ ▲ ▼ Move · OK Open · Back Close'}
          </span>
        </div>

        {launchFeedback && (
          <div
            data-testid="guide-launch-feedback"
            role="status"
            className="mt-4 rounded-xl border border-amber-400/35 bg-amber-400/15 px-4 py-2 text-xs font-medium text-amber-200"
          >
            {launchFeedback}
          </div>
        )}

        {/* Content Grid */}
        <div className="mt-6 max-h-[52vh] overflow-y-auto no-scrollbar p-1">
          {detailItem ? (
            <div
              data-testid="guide-detail"
              role="region"
              aria-label={detailItem.title}
              className="rounded-2xl border border-amber-300/60 bg-white/[0.06] p-8 ring-2 ring-amber-300 ring-offset-2 ring-offset-neutral-950"
            >
              <div className="flex items-center justify-between gap-3">
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-200">
                  {detailItem.category}
                </span>
                <span className="text-xs text-white/50">
                  {(detailIdx ?? 0) + 1} / {itemCount}
                </span>
              </div>
              <h3 className="mt-4 text-3xl font-bold text-white">{detailItem.title}</h3>
              {detailItem.highlight && (
                <p className="mt-2 text-base font-medium text-amber-200/90">{detailItem.highlight}</p>
              )}
              <p className="mt-5 max-w-4xl whitespace-pre-line text-lg leading-relaxed text-white/85">
                {detailItem.description}
              </p>
              <button
                type="button"
                onClick={() => setDetailIdx(null)}
                className="mt-8 rounded-full border border-white/20 bg-white/10 px-5 py-2 text-sm font-medium text-white hover:bg-white/20"
              >
                Back to guide
              </button>
            </div>
          ) : activeTab === 'apps' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STREAMING_APPS.map((app, idx) => {
                const isFocused = focusZone === 'items' && focusedItemIdx === idx;
                return (
                  <button
                    type="button"
                    key={app.name}
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    data-testid={`guide-app-${idx}`}
                    data-focused={isFocused ? 'true' : undefined}
                    onClick={() => {
                      setFocusZone('items');
                      setFocusedItemIdx(idx);
                      activateStreamingApp(app);
                    }}
                    className={`group flex flex-col justify-between rounded-2xl border bg-gradient-to-br text-left ${app.color} p-5 transition outline-none ${
                      isFocused
                        ? 'scale-[1.03] border-amber-300 ring-2 ring-amber-300 ring-offset-2 ring-offset-neutral-950'
                        : 'border-white/15 hover:scale-[1.02] hover:border-white/40'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      {app.name === 'Screen Cast' ? (
                        <Cast className="h-7 w-7 text-white" />
                      ) : (
                        <PlaySquare className="h-7 w-7 text-white" />
                      )}
                      <span className="rounded-full bg-black/30 px-2.5 py-0.5 text-[10px] font-medium text-white/80">
                        {isFocused ? 'Press OK' : 'Ready'}
                      </span>
                    </div>
                    <div className="mt-6">
                      <h3 className="text-lg font-bold text-white">{app.name}</h3>
                      <p className="mt-0.5 text-xs text-white/75">{app.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:col-span-9">
                {filteredItems.map((item, idx) => {
                  const isFocused = focusZone === 'items' && focusedItemIdx === idx;
                  return (
                    <div
                      key={item.id}
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      data-testid={`guide-card-${idx}`}
                      data-focused={isFocused ? 'true' : undefined}
                      onClick={() => {
                        setFocusZone('items');
                        setFocusedItemIdx(idx);
                        setDetailIdx(idx);
                      }}
                      className={`flex flex-col justify-between rounded-2xl border p-5 transition ${
                        isFocused
                          ? 'border-amber-300 bg-white/[0.1] ring-2 ring-amber-300 ring-offset-2 ring-offset-neutral-950'
                          : 'border-white/10 bg-white/[0.04]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200">
                            {item.category}
                          </span>
                          {item.highlight && (
                            <span className="text-xs font-medium text-white/60">
                              {item.highlight}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-3 text-base font-semibold text-white">{item.title}</h3>
                        <p className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-white/70">
                          {item.description}
                        </p>
                      </div>
                      {isFocused && (
                        <p className="mt-3 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                          Press OK for details
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Scannable Tokenized Mobile Concierge QR Card */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-5 text-center lg:col-span-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                  <Smartphone className="h-4 w-4" />
                  <span>Mobile Concierge</span>
                </div>
                <p className="mt-1 text-[11px] text-white/70">
                  Scan to order room service, towels, or housekeeping
                </p>
                <div className="my-4 rounded-2xl bg-white p-3 shadow-lg">
                  {conciergeUrl ? (
                    <QRCodeSVG value={conciergeUrl} size={136} level="M" />
                  ) : (
                    <div className="flex h-[136px] w-[136px] items-center justify-center text-center text-xs text-neutral-600">
                      Available after guest check-in
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-white/50">Private Stay Session QR</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
