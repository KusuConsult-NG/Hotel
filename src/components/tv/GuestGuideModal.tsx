import { useEffect, useState } from 'react';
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

interface GuestGuideModalProps {
  open: boolean;
  onClose: () => void;
  property: Property;
  roomId: string;
}

const TABS = [
  { id: 'all', label: 'All Guides', icon: Sparkles },
  { id: 'room', label: 'In-Room', icon: BedDouble },
  { id: 'dining', label: 'Dining', icon: Utensils },
  { id: 'services', label: 'Concierge', icon: Compass },
  { id: 'apps', label: 'Apps & Cast', icon: Tv },
] as const;

type TabId = (typeof TABS)[number]['id'];

const STREAMING_APPS = [
  { name: 'Netflix', subtitle: '4K HDR Streaming', color: 'from-red-600/80 to-red-900/80', url: 'https://www.netflix.com' },
  { name: 'YouTube', subtitle: 'Music, News & Videos', color: 'from-rose-600/80 to-neutral-900/80', url: 'https://www.youtube.com/tv' },
  { name: 'Prime Video', subtitle: 'Movies & Originals', color: 'from-sky-600/80 to-blue-950/80', url: 'https://www.primevideo.com' },
  { name: 'Screen Cast', subtitle: 'AirPlay & Chromecast Ready', color: 'from-emerald-600/80 to-teal-950/80', url: '' },
];

export function GuestGuideModal({ open, onClose, property, roomId }: GuestGuideModalProps) {
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const conciergeUrl = `${window.location.origin}/guest/${encodeURIComponent(roomId)}`;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'ArrowUp') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActiveTabIdx((prev) => (prev + 1) % TABS.length);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActiveTabIdx((prev) => (prev - 1 + TABS.length) % TABS.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeTab: TabId = TABS[activeTabIdx].id;
  const filteredItems =
    activeTab === 'all'
      ? property.guestGuide
      : property.guestGuide.filter((g) => g.category === activeTab || (activeTab === 'services' && g.category === 'local'));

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
            <span>Press ▲ or Esc to close</span>
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* D-Pad Tab Bar */}
        <div className="mt-5 flex flex-wrap gap-2">
          {TABS.map((tab, idx) => {
            const Icon = tab.icon;
            const isSelected = idx === activeTabIdx;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTabIdx(idx)}
                className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition ${
                  isSelected
                    ? 'bg-white text-neutral-950 shadow-lg'
                    : 'bg-white/8 text-white/75 hover:bg-white/15'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
          <span className="ml-auto self-center text-xs text-white/45">
            Use ◀ ▶ on TV remote to switch tabs
          </span>
        </div>

        {/* Content Grid */}
        <div className="mt-6 max-h-[52vh] overflow-y-auto no-scrollbar">
          {activeTab === 'apps' ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {STREAMING_APPS.map((app) => (
                <a
                  key={app.name}
                  href={app.url || '#'}
                  target={app.url ? '_blank' : undefined}
                  rel="noreferrer"
                  onClick={(e) => {
                    if (!app.url) e.preventDefault();
                  }}
                  className={`group flex flex-col justify-between rounded-2xl border border-white/15 bg-gradient-to-br ${app.color} p-5 transition hover:scale-[1.02] hover:border-white/40`}
                >
                  <div className="flex items-center justify-between">
                    {app.name === 'Screen Cast' ? (
                      <Cast className="h-7 w-7 text-white" />
                    ) : (
                      <PlaySquare className="h-7 w-7 text-white" />
                    )}
                    <span className="rounded-full bg-black/30 px-2.5 py-0.5 text-[10px] font-medium text-white/80">
                      Ready
                    </span>
                  </div>
                  <div className="mt-6">
                    <h3 className="text-lg font-bold text-white">{app.name}</h3>
                    <p className="mt-0.5 text-xs text-white/75">{app.subtitle}</p>
                  </div>
                </a>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:col-span-9">
                {filteredItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-2xl border border-white/10 bg-white/[0.04] p-5"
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
                      <p className="mt-1.5 text-sm leading-relaxed text-white/70">
                        {item.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Scannable Mobile Concierge QR Card */}
              <div className="flex flex-col items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-5 text-center lg:col-span-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                  <Smartphone className="h-4 w-4" />
                  <span>Mobile Concierge</span>
                </div>
                <p className="mt-1 text-[11px] text-white/70">
                  Scan to order room service, towels, or housekeeping
                </p>
                <div className="my-4 rounded-2xl bg-white p-3 shadow-lg">
                  <QRCodeSVG value={conciergeUrl} size={136} level="M" />
                </div>
                <p className="text-[10px] text-white/50">Instant Front-Desk Dispatch</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
