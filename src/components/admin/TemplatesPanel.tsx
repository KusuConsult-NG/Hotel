import { useState } from 'react';
import { Clock, Layers, Plus, Sparkles, Trash2 } from 'lucide-react';
import type {
  DisplayTemplate,
  Property,
  ResolvedScreenMode,
  ScreenOverrideRecord,
} from '../../../server/types';
import {
  clearScreenOverrideApi,
  createDisplayTemplateApi,
  createScreenOverrideApi,
  deleteDisplayTemplateApi,
  updatePropertyApi,
  type AdminRoom,
} from '../../lib/api';

interface TemplatesPanelProps {
  property: Property;
  rooms: AdminRoom[];
  templates: DisplayTemplate[];
  overrides: ScreenOverrideRecord[];
  canEdit: boolean;
  onUpdated: (msg: string) => void;
}

export function TemplatesPanel({
  property,
  rooms,
  templates,
  overrides,
  canEdit,
  onUpdated,
}: TemplatesPanelProps) {
  // New Template form
  const [tplName, setTplName] = useState('');
  const [tplAccent, setTplAccent] = useState(property.accentColor);
  const [tplWelcome, setTplWelcome] = useState(property.defaultWelcomeNote);
  const [tplFarewell, setTplFarewell] = useState(property.farewellMessage);
  const [tplQuiet, setTplQuiet] = useState(property.quietHours);

  // New Screen Override form
  const [ovrRoomId, setOvrRoomId] = useState(rooms[0]?.id || '');
  const [ovrMode, setOvrMode] = useState<ResolvedScreenMode>('maintenance');
  const [ovrReason, setOvrReason] = useState('');
  const [ovrHours, setOvrHours] = useState('2');

  const [busy, setBusy] = useState(false);

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!tplName.trim()) return;
    setBusy(true);
    try {
      await createDisplayTemplateApi({
        propertyId: property.id,
        name: tplName.trim(),
        accentColor: tplAccent,
        defaultWelcomeNote: tplWelcome,
        farewellMessage: tplFarewell,
        quietHours: tplQuiet,
      });
      setTplName('');
      onUpdated(`Saved template "${tplName.trim()}"`);
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyTemplate(tpl: DisplayTemplate) {
    setBusy(true);
    try {
      await updatePropertyApi(property.id, {
        accentColor: tpl.config.accentColor,
        defaultWelcomeNote: tpl.config.defaultWelcomeNote || property.defaultWelcomeNote,
        farewellMessage: tpl.config.farewellMessage || property.farewellMessage,
        quietHours: tpl.config.quietHours || property.quietHours,
      });
      onUpdated(`Applied template "${tpl.name}" to ${property.name} & broadcast live`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOverride(e: React.FormEvent) {
    e.preventDefault();
    const targetRoomId = ovrRoomId || rooms[0]?.id;
    if (!targetRoomId) return;
    setBusy(true);
    try {
      const hours = Number(ovrHours);
      const expiresAt =
        hours > 0 ? new Date(Date.now() + hours * 3600 * 1000).toISOString() : undefined;
      await createScreenOverrideApi({
        roomId: targetRoomId,
        mode: ovrMode,
        reason: ovrReason.trim() || undefined,
        expiresAt,
      });
      setOvrReason('');
      onUpdated(`Applied ${ovrMode} screen override`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Display Templates Section */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold">Display Templates</h2>
          <p className="text-xs text-white/60">
            Save reusable seasonal or brand themes (accent color, welcome note, farewell, quiet
            hours) and apply across all room TVs in one click.
          </p>
        </div>

        {canEdit && (
          <form
            onSubmit={handleCreateTemplate}
            className="rounded-2xl border border-white/12 bg-white/[0.03] p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-amber-300">
              <Layers className="h-4 w-4" />
              <h3 className="text-sm font-semibold text-white">Create Display Template</h3>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                required
                placeholder="Template Name (e.g., Holiday Gold)"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              />
              <input
                value={tplQuiet}
                onChange={(e) => setTplQuiet(e.target.value)}
                placeholder="Quiet Hours (22:00–07:00)"
                className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              />
              <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-black/50 px-3 py-1.5">
                <span className="text-xs text-white/65">Accent:</span>
                <input
                  type="color"
                  value={tplAccent}
                  onChange={(e) => setTplAccent(e.target.value)}
                  className="h-7 w-12 cursor-pointer bg-transparent"
                />
                <span className="font-mono text-xs text-white/70">{tplAccent}</span>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                value={tplWelcome}
                onChange={(e) => setTplWelcome(e.target.value)}
                placeholder="Welcome Note"
                className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
              />
              <input
                value={tplFarewell}
                onChange={(e) => setTplFarewell(e.target.value)}
                placeholder="Checkout Farewell Message"
                className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-amber-300"
            >
              <Plus className="h-3.5 w-3.5" /> Save Template
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {templates.length === 0 ? (
            <p className="col-span-full rounded-2xl border border-white/10 bg-white/[0.02] p-6 text-center text-xs text-white/45">
              No saved templates yet. Create one above to standardize property themes.
            </p>
          ) : (
            templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-2xl border border-white/12 bg-white/[0.03] p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-4 w-4 rounded-full border border-white/30"
                        style={{ backgroundColor: tpl.config.accentColor }}
                      />
                      <h4 className="font-bold text-white">{tpl.name}</h4>
                    </div>
                    {canEdit && (
                      <button
                        onClick={async () => {
                          await deleteDisplayTemplateApi(tpl.id);
                          onUpdated(`Deleted template "${tpl.name}"`);
                        }}
                        className="text-rose-300 hover:text-rose-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs text-white/65">
                    {tpl.config.defaultWelcomeNote}
                  </p>
                </div>
                {canEdit && (
                  <button
                    onClick={() => handleApplyTemplate(tpl)}
                    disabled={busy}
                    className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/10 py-2 text-xs font-semibold text-white hover:bg-white/20"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    Apply to {property.name}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Time-Limited Screen Overrides */}
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-bold">Time-Limited Screen Overrides</h2>
          <p className="text-xs text-white/60">
            Force a specific room display state with automatic expiry (Priority 2 — overrides
            regular stay schedules).
          </p>
        </div>

        {canEdit && (
          <form
            onSubmit={handleCreateOverride}
            className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/12 bg-white/[0.03] p-4"
          >
            <div>
              <label className="block text-xs text-white/60">Room</label>
              <select
                value={ovrRoomId || rooms[0]?.id || ''}
                onChange={(e) => setOvrRoomId(e.target.value)}
                className="mt-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              >
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} (#{r.roomNumber})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-white/60">Forced Mode</label>
              <select
                value={ovrMode}
                onChange={(e) => setOvrMode(e.target.value as ResolvedScreenMode)}
                className="mt-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              >
                <option value="maintenance">Maintenance</option>
                <option value="checkout">Checkout Reminder</option>
                <option value="occasion">Special Occasion</option>
                <option value="welcome">Welcome</option>
                <option value="vacant">Vacant</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-white/60">Auto-Expire (hours)</label>
              <input
                type="number"
                min="0"
                max="168"
                value={ovrHours}
                onChange={(e) => setOvrHours(e.target.value)}
                className="mt-1 w-24 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex-1 min-w-[160px]">
              <label className="block text-xs text-white/60">Reason (optional)</label>
              <input
                value={ovrReason}
                onChange={(e) => setOvrReason(e.target.value)}
                placeholder="e.g., TV firmware calibration"
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
              />
            </div>
            <button
              type="submit"
              disabled={busy || rooms.length === 0}
              className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
            >
              Set Override
            </button>
          </form>
        )}

        {overrides.length > 0 && (
          <div className="space-y-2">
            {overrides.map((ovr) => {
              const rm = rooms.find((r) => r.id === ovr.roomId);
              return (
                <div
                  key={ovr.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/25 bg-amber-500/[0.06] px-4 py-3 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <Clock className="h-4 w-4 text-amber-300" />
                    <div>
                      <span className="font-bold text-white">
                        {rm ? rm.name : ovr.roomId} → {ovr.mode.toUpperCase()}
                      </span>
                      {ovr.reason && <span className="ml-2 text-white/70">({ovr.reason})</span>}
                      {ovr.expiresAt && (
                        <p className="text-[11px] text-white/55">
                          Expires: {new Date(ovr.expiresAt).toLocaleString()}
                        </p>
                      )}
                    </div>
                  </div>
                  {canEdit && (
                    <button
                      onClick={async () => {
                        await clearScreenOverrideApi(ovr.roomId);
                        onUpdated('Cleared screen override');
                      }}
                      className="rounded-lg border border-white/20 px-3 py-1 font-semibold text-white hover:bg-white/10"
                    >
                      Clear
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
