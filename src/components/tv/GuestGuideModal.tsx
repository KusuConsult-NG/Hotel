import { useEffect, useRef, useState } from 'react';
import { tvKey } from '../../lib/tvKeys';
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
      clearStreamingAppData?: () => boolean;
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
  { id: 'all', label: 'Everything', icon: Sparkles },
  { id: 'room', label: 'In-Room', icon: BedDouble },
  { id: 'dining', label: 'Dining', icon: Utensils },
  { id: 'services', label: 'Concierge', icon: Compass },
  { id: 'apps', label: 'Apps & Cast', icon: Tv },
] as const;

type TabId = (typeof TABS)[number]['id'];

const CATEGORY_LABEL: Record<string, string> = {
  room: 'In the room',
  dining: 'Dining',
  services: 'Concierge',
  local: 'Nearby',
};
function categoryLabel(category: string): string {
  return CATEGORY_LABEL[category] ?? category.charAt(0).toUpperCase() + category.slice(1);
}

/** Grid columns at TV resolution; used for ▲/▼ row navigation. */
const GUIDE_COLUMNS = 2;
const APP_COLUMNS = 4;

const STREAMING_APPS = [
  {
    name: 'Netflix',
    subtitle: '4K HDR Streaming',
    color: 'from-red-700/70 to-neutral-900',
    androidPackage: 'com.netflix.ninja',
  },
  {
    name: 'YouTube',
    subtitle: 'Music, News & Videos',
    color: 'from-rose-700/60 to-neutral-900',
    androidPackage: 'com.google.android.youtube.tv',
  },
  {
    name: 'Prime Video',
    subtitle: 'Movies & Originals',
    color: 'from-sky-700/60 to-neutral-900',
    androidPackage: 'com.amazon.amazonvideo.livingroom',
  },
  {
    name: 'Screen Cast',
    subtitle: 'AirPlay & Chromecast Ready',
    color: 'from-emerald-700/60 to-neutral-900',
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
      const k = tvKey(e);
      // An open card detail is the innermost layer: Back/OK/▲ return to the grid first.
      if (detailIdx !== null) {
        if (k === 'back' || k === 'ok' || k === 'up') {
          e.preventDefault();
          setDetailIdx(null);
        } else if (k === 'right' && itemCount > 0) {
          e.preventDefault();
          const next = (detailIdx + 1) % itemCount;
          setDetailIdx(next);
          setFocusedItemIdx(next);
        } else if (k === 'left' && itemCount > 0) {
          e.preventDefault();
          const prev = (detailIdx - 1 + itemCount) % itemCount;
          setDetailIdx(prev);
          setFocusedItemIdx(prev);
        }
        return;
      }

      if (k === 'back') {
        e.preventDefault();
        onClose();
        return;
      }

      if (focusZone === 'tabs') {
        if (k === 'right') {
          e.preventDefault();
          setActiveTabIdx((prev) => (prev + 1) % TABS.length);
          setFocusedItemIdx(0);
        } else if (k === 'left') {
          e.preventDefault();
          setActiveTabIdx((prev) => (prev - 1 + TABS.length) % TABS.length);
          setFocusedItemIdx(0);
        } else if (k === 'down' && itemCount > 0) {
          e.preventDefault();
          setFocusZone('items');
          setFocusedItemIdx(0);
        } else if (k === 'up') {
          e.preventDefault();
          onClose();
        }
      } else {
        // Navigating inside cards / apps grid
        if (k === 'right' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => (prev + 1) % itemCount);
        } else if (k === 'left' && itemCount > 0) {
          e.preventDefault();
          setFocusedItemIdx((prev) => (prev - 1 + itemCount) % itemCount);
        } else if (k === 'down') {
          e.preventDefault();
          if (focusedItemIdx + columns < itemCount) setFocusedItemIdx(focusedItemIdx + columns);
        } else if (k === 'up') {
          e.preventDefault();
          if (focusedItemIdx - columns >= 0) setFocusedItemIdx(focusedItemIdx - columns);
          else setFocusZone('tabs');
        } else if (k === 'ok') {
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

  const focusRing = 'ring-2 ring-amber-300 ring-offset-4 ring-offset-neutral-950';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guest Guide"
      className="fixed inset-0 z-50 bg-neutral-950/95 backdrop-blur-md animate-tv-fade"
      onClick={onClose}
    >
      {/* Same safe area and columns as the home screen: content left, concierge where the Wi-Fi panel is */}
      <div className="flex h-full flex-col px-14 pb-10 pt-16" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-10">
          <div className="min-w-0">
            <h2 className="text-[3rem] font-bold leading-tight tracking-tight text-white">Guest guide</h2>
            <p className="mt-1 text-[1.375rem] text-white/70">{property.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex shrink-0 items-center gap-3 rounded-full bg-white/10 py-3 pl-6 pr-5 text-[1.25rem] text-white outline-none hover:bg-white/20"
          >
            <span>Back to return</span>
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>

        {/* Tabs: the focused one carries the amber ring (spec: ring-2 ring-amber-300) */}
        <div className="mt-10 flex items-center gap-4">
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const isSelected = idx === activeTabIdx;
            const isFocused = focusZone === 'tabs' && isSelected;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTabIdx(idx);
                  setFocusZone('tabs');
                  setFocusedItemIdx(0);
                }}
                className={`flex items-center gap-3 rounded-full px-7 py-3.5 text-[1.375rem] font-semibold outline-none transition ${
                  isSelected ? 'bg-white text-neutral-950' : 'bg-white/10 text-white/80 hover:bg-white/15'
                } ${isFocused ? focusRing : ''}`}
              >
                <Icon className="h-6 w-6" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <p className="mt-6 text-[1.25rem] text-white/60">
          {detailItem
            ? '◀ ▶ previous or next · OK or Back returns to the guide'
            : focusZone === 'tabs'
              ? '◀ ▶ change section · ▼ choose · ▲ or Back closes'
              : '◀ ▶ ▲ ▼ move · OK opens · Back closes'}
        </p>

        {launchFeedback && (
          <div
            data-testid="guide-launch-feedback"
            role="status"
            className="mt-5 rounded-2xl bg-amber-300/15 px-6 py-4 text-[1.375rem] font-medium text-amber-100"
          >
            {launchFeedback}
          </div>
        )}

        {/* Content: scrolls inside the screen; the focused card is kept in view */}
        <div className="mt-8 min-h-0 flex-1 overflow-y-auto no-scrollbar p-2">
          {activeTab === 'apps' && !detailItem ? (
            <div className="grid grid-cols-4 gap-8">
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
                    className={`flex min-h-[15rem] flex-col justify-between rounded-3xl bg-gradient-to-br ${app.color} p-8 text-left outline-none transition ${
                      isFocused ? focusRing : 'hover:brightness-110'
                    }`}
                  >
                    {app.name === 'Screen Cast' ? (
                      <Cast className="h-11 w-11 text-white" aria-hidden="true" />
                    ) : (
                      <PlaySquare className="h-11 w-11 text-white" aria-hidden="true" />
                    )}
                    <div>
                      <h3 className="text-[1.875rem] font-bold leading-tight text-white">{app.name}</h3>
                      <p className="mt-1 text-[1.25rem] text-white/80">{isFocused ? 'Press OK to open' : app.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-[minmax(0,1fr)_25rem] items-start gap-x-14">
              {detailItem ? (
                <div
                  data-testid="guide-detail"
                  role="region"
                  aria-label={detailItem.title}
                  className={`rounded-3xl bg-white/[0.07] p-10 ${focusRing}`}
                >
                  <p className="text-[1.25rem] text-white/60">
                    {categoryLabel(detailItem.category)} · {(detailIdx ?? 0) + 1} of {itemCount}
                  </p>
                  <h3 className="mt-3 text-[3.25rem] font-bold leading-tight tracking-tight text-white">{detailItem.title}</h3>
                  {detailItem.highlight && (
                    <p className="mt-3 text-[1.625rem] font-medium text-amber-200">{detailItem.highlight}</p>
                  )}
                  <p className="mt-8 max-w-[56rem] whitespace-pre-line text-[1.625rem] leading-[1.5] text-white/90">
                    {detailItem.description}
                  </p>
                  <button
                    type="button"
                    onClick={() => setDetailIdx(null)}
                    className="mt-10 rounded-full bg-white/10 px-7 py-3 text-[1.25rem] font-medium text-white outline-none hover:bg-white/20"
                  >
                    Back to guide
                  </button>
                </div>
              ) : filteredItems.length > 0 ? (
                <div className="grid grid-cols-2 gap-8">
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
                        className={`flex min-h-[14rem] flex-col rounded-3xl p-8 transition ${
                          isFocused ? `bg-white/[0.12] ${focusRing}` : 'bg-white/[0.05]'
                        }`}
                      >
                        <p className="text-[1.25rem] text-white/60">
                          {categoryLabel(item.category)}
                          {item.highlight ? <span className="text-amber-200"> · {item.highlight}</span> : null}
                        </p>
                        <h3 className="mt-2 text-[1.75rem] font-semibold leading-tight text-white">{item.title}</h3>
                        <p className="mt-3 line-clamp-3 text-[1.375rem] leading-[1.45] text-white/80">{item.description}</p>
                        {isFocused && (
                          <p className="mt-auto pt-4 text-[1.25rem] font-semibold text-amber-200">Press OK for details</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[1.5rem] text-white/70">Nothing in this section yet. Ask the front desk.</p>
              )}

              {/* Private mobile concierge for this stay */}
              <div className="rounded-2xl bg-black/35 p-6">
                <h3 className="flex items-center gap-3 text-[1.625rem] font-semibold leading-tight text-white">
                  <Smartphone className="h-7 w-7 shrink-0 text-amber-200" aria-hidden="true" />
                  Mobile concierge
                </h3>
                <p className="mt-2 text-[1.25rem] leading-snug text-white/75">
                  {conciergeUrl
                    ? 'Scan to ask for room service, towels or housekeeping'
                    : 'Ask for room service, towels or housekeeping from your phone'}
                </p>
                {conciergeUrl ? (
                  <>
                    <div className="mt-5 flex items-center justify-center rounded-2xl bg-white p-5">
                      <QRCodeSVG value={conciergeUrl} size={200} level="M" className="h-auto w-full max-w-[12.5rem]" />
                    </div>
                    <p className="mt-4 text-[1.25rem] text-white/60">This code works only for your stay</p>
                  </>
                ) : (
                  <p className="mt-5 rounded-2xl bg-white/[0.06] px-5 py-6 text-[1.375rem] text-white/80">
                    Available after check-in
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
