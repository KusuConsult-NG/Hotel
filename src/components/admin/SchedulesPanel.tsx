import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Trash2 } from 'lucide-react';
import type { DisplaySchedule, Property, ResolvedScreenMode } from '../../../server/types';
import { instantToZonedInput } from '../../../server/time';
import {
  createDisplayScheduleApi,
  deleteDisplayScheduleApi,
  fetchDisplaySchedulesApi,
  type AdminRoom,
} from '../../lib/api';

interface SchedulesPanelProps {
  property: Property;
  rooms: AdminRoom[];
  canEdit: boolean;
  onUpdated: (msg: string) => void;
}

const MODE_LABEL: Record<ResolvedScreenMode, string> = {
  maintenance: 'Maintenance',
  vacant: 'Vacant / property screen',
  welcome: 'Welcome (guest rooms only)',
  occasion: 'Occasion (guest rooms only)',
  checkout: 'Checkout (guest rooms only)',
};

/**
 * Display schedules (REQ-028): time-boxed screen modes for one room or the whole property.
 * Times are entered and shown in the PROPERTY timezone; the server converts them.
 */
export function SchedulesPanel({ property, rooms, canEdit, onUpdated }: SchedulesPanelProps) {
  const [schedules, setSchedules] = useState<DisplaySchedule[]>([]);
  const [label, setLabel] = useState('');
  const [roomId, setRoomId] = useState('');
  const [targetMode, setTargetMode] = useState<ResolvedScreenMode>('maintenance');
  const [startAt, setStartAt] = useState(() => instantToZonedInput(new Date().toISOString(), property.timezone));
  const [endAt, setEndAt] = useState(() =>
    instantToZonedInput(new Date(Date.now() + 2 * 3600 * 1000).toISOString(), property.timezone)
  );
  const [priority, setPriority] = useState('10');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const all = await fetchDisplaySchedulesApi();
      setSchedules(all.filter((s) => s.propertyId === property.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load schedules');
    }
  }, [property.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createDisplayScheduleApi({
        propertyId: property.id,
        roomId: roomId || null,
        label: label.trim(),
        targetMode,
        startAt,
        endAt,
        priority: Number(priority),
      });
      setLabel('');
      await load();
      onUpdated(`Scheduled ${MODE_LABEL[targetMode]} ${startAt.replace('T', ' ')} → ${endAt.replace('T', ' ')}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create schedule');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    setError(null);
    try {
      await deleteDisplayScheduleApi(id);
      await load();
      onUpdated('Schedule removed and displays refreshed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete schedule');
    } finally {
      setBusy(false);
    }
  }

  const now = new Date().toISOString();
  const fmt = (iso: string) => instantToZonedInput(iso, property.timezone).replace('T', ' ');

  return (
    <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-5" data-testid="schedules-panel">
      <div className="mb-3 flex items-center gap-2">
        <CalendarClock className="h-4 w-4 text-violet-300" />
        <h3 className="text-sm font-semibold">Display Schedules</h3>
        <span className="text-xs text-white/50">times in {property.timezone}</span>
      </div>
      {error && (
        <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {canEdit && (
        <form onSubmit={handleCreate} className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-7">
          <input
            placeholder="Label (e.g. Deep clean)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="col-span-2 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
          />
          <select
            aria-label="Room"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
          >
            <option value="">All rooms</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} (#{r.roomNumber})
              </option>
            ))}
          </select>
          <select
            aria-label="Screen mode"
            value={targetMode}
            onChange={(e) => setTargetMode(e.target.value as ResolvedScreenMode)}
            className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs"
          >
            {(Object.keys(MODE_LABEL) as ResolvedScreenMode[]).map((m) => (
              <option key={m} value={m}>
                {MODE_LABEL[m]}
              </option>
            ))}
          </select>
          <input
            type="datetime-local"
            aria-label="Start"
            required
            value={startAt}
            onChange={(e) => setStartAt(e.target.value)}
            className="rounded-xl border border-white/15 bg-black/50 px-2 py-2 text-xs"
          />
          <input
            type="datetime-local"
            aria-label="End"
            required
            value={endAt}
            onChange={(e) => setEndAt(e.target.value)}
            className="rounded-xl border border-white/15 bg-black/50 px-2 py-2 text-xs"
          />
          <div className="flex gap-2">
            <input
              type="number"
              aria-label="Priority"
              title="Higher wins when schedules overlap"
              min={0}
              max={100}
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="w-16 rounded-xl border border-white/15 bg-black/50 px-2 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-xl bg-violet-400 px-3 py-2 text-xs font-semibold text-neutral-950 hover:bg-violet-300 disabled:opacity-40"
            >
              Add
            </button>
          </div>
        </form>
      )}

      {schedules.length === 0 ? (
        <p className="text-xs text-white/45">No display schedules for {property.name}.</p>
      ) : (
        <ul className="divide-y divide-white/8 text-xs">
          {schedules.map((sch) => {
            const room = rooms.find((r) => r.id === sch.roomId);
            const state = sch.endAt <= now ? 'ended' : sch.startAt <= now ? 'active' : 'upcoming';
            return (
              <li key={sch.id} className="flex items-center justify-between gap-3 py-2">
                <div>
                  <span className="font-semibold text-white">{sch.label || MODE_LABEL[sch.targetMode]}</span>
                  <span className="ml-2 text-white/60">
                    {MODE_LABEL[sch.targetMode]} · {room ? `${room.name} (#${room.roomNumber})` : 'All rooms'} ·{' '}
                    {fmt(sch.startAt)} → {fmt(sch.endAt)} · priority {sch.priority}
                  </span>
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      state === 'active'
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : state === 'upcoming'
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-white/10 text-white/50'
                    }`}
                  >
                    {state}
                  </span>
                </div>
                {canEdit && (
                  <button
                    onClick={() => handleDelete(sch.id)}
                    disabled={busy}
                    aria-label="Delete schedule"
                    className="rounded-lg border border-white/15 p-1.5 text-white/70 hover:bg-white/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
