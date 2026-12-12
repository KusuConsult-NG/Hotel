import { useState } from 'react';
import { CalendarSync, Check, Copy, RefreshCw, Webhook, X } from 'lucide-react';
import { saveRoomIntegrationsApi, syncRoomIcalApi, type AdminRoom } from '../../lib/api';

interface IntegrationsModalProps {
  room: AdminRoom;
  pmsWebhookSecret?: string;
  canEdit: boolean;
  onClose: () => void;
  onUpdated: (msg: string) => void;
}

export function IntegrationsModal({
  room,
  pmsWebhookSecret,
  canEdit,
  onClose,
  onUpdated,
}: IntegrationsModalProps) {
  const [icalUrl, setIcalUrl] = useState(room.icalUrl || '');
  const [pmsRoomId, setPmsRoomId] = useState(room.pmsRoomId || '');
  const [wifiSsidOverride, setWifiSsidOverride] = useState(room.wifiSsidOverride || '');
  const [wifiPasswordOverride, setWifiPasswordOverride] = useState(
    room.wifiPasswordOverride || ''
  );

  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await saveRoomIntegrationsApi(room.id, {
        icalUrl,
        pmsRoomId,
        wifiSsidOverride,
        wifiPasswordOverride,
      });
      setMessage('Integration settings saved');
      onUpdated(`Saved PMS & iCal config for ${room.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleSync(useSample = false) {
    setSyncing(true);
    setError(null);
    setMessage(null);
    try {
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const inThree = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
      const sampleIcs = useSample
        ? [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//Airbnb Inc//Hosting Calendar//EN',
            'BEGIN:VEVENT',
            `DTSTART;VALUE=DATE:${today}`,
            `DTEND;VALUE=DATE:${inThree}`,
            'SUMMARY:Reserved - Chinedu Okafor',
            'END:VEVENT',
            'END:VCALENDAR',
          ].join('\r\n')
        : undefined;

      const res = await syncRoomIcalApi(room.id, sampleIcs);
      setMessage(res.statusMessage);
      onUpdated(`${room.name}: ${res.statusMessage}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }

  const webhookCurl = `curl -X POST ${window.location.origin}/api/integrations/pms/webhook \\
  -H "Content-Type: application/json" \\
  -H "X-PMS-Webhook-Secret: ${pmsWebhookSecret || 'YOUR_SECRET'}" \\
  -d '{"provider":"cloudbeds","event":"check_in","pmsRoomId":"${pmsRoomId || room.id}","guestName":"Amaka","checkIn":"${new Date().toISOString().slice(0, 10)}","checkOut":"${new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)}"}'`;

  function copyCurl() {
    navigator.clipboard.writeText(webhookCurl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/15 bg-neutral-900 p-6 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
              Automation · Airbnb / Booking iCal & Hotel PMS
            </p>
            <h2 className="text-xl font-bold">{room.name} Integrations</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-5 space-y-5">
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm text-rose-200">
              {error}
            </div>
          )}
          {message && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-sm text-emerald-200">
              {message}
            </div>
          )}

          {/* Airbnb / Booking iCal */}
          <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-4 space-y-3">
            <div className="flex items-center gap-2 text-amber-300">
              <CalendarSync className="h-4 w-4" />
              <h3 className="text-sm font-semibold text-white">
                Airbnb / Booking.com iCal Auto-Sync (Short-lets)
              </h3>
            </div>
            <div>
              <label className="block text-xs text-white/65">Calendar .ics Feed URL</label>
              <input
                type="url"
                disabled={!canEdit}
                value={icalUrl}
                onChange={(e) => setIcalUrl(e.target.value)}
                placeholder="https://www.airbnb.com/calendar/ical/123456.ics?s=..."
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white disabled:opacity-60"
              />
              {room.lastIcalSyncStatus && (
                <p className="mt-1.5 text-[11px] text-white/55">
                  Last sync: {room.lastIcalSyncStatus}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={syncing || !icalUrl.trim()}
                onClick={() => handleSync(false)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Sync Live URL Now
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSync(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/15 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-400/25"
              >
                Test with Sample Airbnb .ics
              </button>
            </div>
          </div>

          {/* Hotel PMS Mapping & Webhook */}
          <div className="rounded-2xl border border-white/12 bg-white/[0.03] p-4 space-y-3">
            <div className="flex items-center gap-2 text-sky-300">
              <Webhook className="h-4 w-4" />
              <h3 className="text-sm font-semibold text-white">
                Hotel PMS Webhook (Cloudbeds / Mews / Opera)
              </h3>
            </div>
            <div>
              <label className="block text-xs text-white/65">External PMS Room ID</label>
              <input
                type="text"
                disabled={!canEdit}
                value={pmsRoomId}
                onChange={(e) => setPmsRoomId(e.target.value)}
                placeholder="e.g., GH-402"
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 font-mono text-sm text-white disabled:opacity-60"
              />
            </div>

            {pmsWebhookSecret && (
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-white/65">Sample PMS Check-In Webhook</span>
                  <button
                    type="button"
                    onClick={copyCurl}
                    className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy cURL'}
                  </button>
                </div>
                <pre className="mt-1.5 overflow-x-auto rounded-xl border border-white/10 bg-black/60 p-3 font-mono text-[11px] leading-relaxed text-emerald-200">
                  {webhookCurl}
                </pre>
              </div>
            )}
          </div>

          {/* Per-Room Wi-Fi Override */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-white/65">
                Room Wi-Fi SSID Override (optional)
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={wifiSsidOverride}
                onChange={(e) => setWifiSsidOverride(e.target.value)}
                placeholder="Uses property Wi-Fi if empty"
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs text-white/65">
                Room Wi-Fi Password Override (optional)
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={wifiPasswordOverride}
                onChange={(e) => setWifiPasswordOverride(e.target.value)}
                placeholder="Uses property password if empty"
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 font-mono text-sm text-white disabled:opacity-60"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/15 px-4 py-2 text-sm text-white/80 hover:bg-white/10"
            >
              Close
            </button>
            {canEdit && (
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-amber-400 px-5 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
              >
                {saving ? 'Saving...' : 'Save Integration Settings'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
