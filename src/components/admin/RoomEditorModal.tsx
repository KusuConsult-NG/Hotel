import { useState } from 'react';
import { Cake, LogOut, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type { ScreenMode, Stay } from '../../../server/types';
import { instantToZonedInput } from '../../../server/time';
import {
  checkoutRoom,
  deleteRoomApi,
  saveRoomStay,
  updateRoomDetailsApi,
  uploadImage,
  type AdminRoom,
} from '../../lib/api';
import { AdminMediaImg } from './AdminMediaImg';

interface RoomEditorModalProps {
  room: AdminRoom;
  defaultCheckoutTime: string;
  /** Property timezone: occasion windows are entered and shown in it (AUD-036). */
  timeZone: string;
  /** Managers / super admins may rename and delete rooms (REQ-023). */
  canManageRoom?: boolean;
  onClose: () => void;
  onSaved: () => void;
}

function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export function RoomEditorModal({
  room,
  defaultCheckoutTime,
  timeZone,
  canManageRoom = false,
  onClose,
  onSaved,
}: RoomEditorModalProps) {
  const [roomName, setRoomName] = useState(room.name);
  const [roomNumber, setRoomNumber] = useState(room.roomNumber);
  const existing = room.stay;

  const [guestName, setGuestName] = useState(existing?.guestName || '');
  const [checkIn, setCheckIn] = useState(existing?.checkIn || todayIso(0));
  const [checkOut, setCheckOut] = useState(existing?.checkOut || todayIso(2));
  const [checkoutTime, setCheckoutTime] = useState(existing?.checkoutTime || defaultCheckoutTime);
  const [customWelcomeNote, setCustomWelcomeNote] = useState(existing?.customWelcomeNote || '');
  const [modeOverride, setModeOverride] = useState<ScreenMode>(existing?.modeOverride || 'auto');

  const [occasionEnabled, setOccasionEnabled] = useState(existing?.occasion?.enabled || false);
  const [occasionType, setOccasionType] = useState<Stay['occasion']['type']>(
    existing?.occasion?.type || 'birthday'
  );
  const [occasionHeadline, setOccasionHeadline] = useState(
    existing?.occasion?.headline || 'Happy Birthday, Guest'
  );
  const [occasionMessage, setOccasionMessage] = useState(
    existing?.occasion?.message ||
      'Plans have been made to make today a memorable one. More surprises are coming.'
  );
  const [occasionImageUrl, setOccasionImageUrl] = useState(existing?.occasion?.imageUrl || '');
  const [occasionFrom, setOccasionFrom] = useState(
    instantToZonedInput(existing?.occasion?.activeFrom, timeZone)
  );
  const [occasionUntil, setOccasionUntil] = useState(
    instantToZonedInput(existing?.occasion?.activeUntil, timeZone)
  );

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { url } = await uploadImage(file, { roomId: room.id, category: 'occasion_photo' });
      setOccasionImageUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!guestName.trim()) {
      setError('Please enter a guest name');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const nextStay: Stay = {
        // Editing keeps the booking identity (so extensions update the same reservation and
        // the guest token survives); a different guest arrives via checkout + check-in.
        reservationId: existing?.reservationId,
        externalBookingId: existing?.externalBookingId,
        source: existing?.source,
        guestName: guestName.trim(),
        checkIn,
        checkOut,
        checkoutTime: checkoutTime.trim() || defaultCheckoutTime,
        customWelcomeNote: customWelcomeNote.trim() || undefined,
        status: 'active',
        modeOverride,
        occasion: {
          enabled: occasionEnabled,
          type: occasionType,
          headline: occasionHeadline.trim() || `Happy Birthday, ${guestName.trim()}`,
          message: occasionMessage.trim(),
          imageUrl: occasionImageUrl.trim() || undefined,
          // Zoneless wall time; the server applies the PROPERTY timezone.
          activeFrom: occasionFrom || undefined,
          activeUntil: occasionUntil || undefined,
        },
      };
      await saveRoomStay(room.id, nextStay);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveDetails() {
    setSaving(true);
    setError(null);
    try {
      await updateRoomDetailsApi(room.id, { name: roomName.trim(), roomNumber: roomNumber.trim() });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Room update failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteRoom() {
    if (!window.confirm(`Delete ${room.name} (Room ${room.roomNumber})? Paired TVs will be unpaired.`)) return;
    setSaving(true);
    setError(null);
    try {
      await deleteRoomApi(room.id);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Room deletion failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleCheckout() {
    setSaving(true);
    try {
      await checkoutRoom(room.id);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setSaving(false);
    }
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
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Room {room.roomNumber} · Live TV Controller
            </p>
            <h2 className="text-xl font-bold">{room.name}</h2>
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

          {canManageRoom && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3" data-testid="room-details">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/55">Room details</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs text-white/70">
                  Name
                  <input
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    data-testid="room-name-input"
                    className="mt-1 block w-48 rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <label className="text-xs text-white/70">
                  Room number
                  <input
                    value={roomNumber}
                    onChange={(e) => setRoomNumber(e.target.value)}
                    data-testid="room-number-input"
                    className="mt-1 block w-24 rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleSaveDetails}
                  disabled={saving || (roomName.trim() === room.name && roomNumber.trim() === room.roomNumber)}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950 disabled:opacity-40"
                >
                  Save details
                </button>
                <button
                  type="button"
                  onClick={handleDeleteRoom}
                  disabled={saving}
                  className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3 w-3" /> Delete room
                </button>
              </div>
            </div>
          )}

          {/* Guest Details */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-white/70">Guest Name</label>
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="e.g., Olabisi"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-white/70">Display Mode</label>
              <select
                value={modeOverride}
                onChange={(e) => setModeOverride(e.target.value as ScreenMode)}
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              >
                <option value="auto">Auto (Dates & Occasion)</option>
                <option value="welcome">Force Welcome Screen</option>
                <option value="occasion">Force Birthday / Occasion</option>
                <option value="checkout">Force Checkout Day Screen</option>
                <option value="vacant">Force Vacant Screen</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-white/70">Check-In Date</label>
              <input
                type="date"
                value={checkIn}
                onChange={(e) => setCheckIn(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-white/70">Check-Out Date</label>
              <input
                type="date"
                value={checkOut}
                onChange={(e) => setCheckOut(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-white/70">Checkout Time</label>
              <input
                type="text"
                value={checkoutTime}
                onChange={(e) => setCheckoutTime(e.target.value)}
                placeholder="11:00 AM"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-white/70">
              Custom Welcome Note (optional — overrides property default)
            </label>
            <textarea
              rows={2}
              value={customWelcomeNote}
              onChange={(e) => setCustomWelcomeNote(e.target.value)}
              placeholder="Leave blank to use property default welcome message"
              className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/40 px-3.5 py-2 text-sm text-white outline-none focus:border-amber-400"
            />
          </div>

          {/* Birthday / Special Occasion Studio */}
          <div className="rounded-2xl border border-amber-400/25 bg-amber-500/[0.06] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cake className="h-4 w-4 text-amber-300" />
                <h3 className="text-sm font-semibold text-amber-100">
                  Surprise Birthday / Special Occasion Takeover
                </h3>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={occasionEnabled}
                  onChange={(e) => {
                    setOccasionEnabled(e.target.checked);
                    if (e.target.checked && modeOverride === 'welcome') {
                      setModeOverride('auto');
                    }
                  }}
                  className="h-4 w-4 rounded accent-amber-400"
                />
                <span>Enable</span>
              </label>
            </div>

            {occasionEnabled && (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs text-white/70">Occasion Type</label>
                    <select
                      value={occasionType}
                      onChange={(e) =>
                        setOccasionType(e.target.value as Stay['occasion']['type'])
                      }
                      className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
                    >
                      <option value="birthday">Birthday Surprise</option>
                      <option value="anniversary">Anniversary</option>
                      <option value="honeymoon">Honeymoon</option>
                      <option value="vip">VIP Welcome</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-white/70">Headline</label>
                    <input
                      type="text"
                      value={occasionHeadline}
                      onChange={(e) => setOccasionHeadline(e.target.value)}
                      placeholder="Happy Birthday, Sharon"
                      className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-white/70">Personal Message</label>
                  <textarea
                    rows={2}
                    value={occasionMessage}
                    onChange={(e) => setOccasionMessage(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs text-white/70">
                      Schedule Start (optional, {timeZone} time)
                    </label>
                    <input
                      type="datetime-local"
                      value={occasionFrom}
                      onChange={(e) => setOccasionFrom(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-white/70">
                      Schedule End (optional, {timeZone} time)
                    </label>
                    <input
                      type="datetime-local"
                      value={occasionUntil}
                      onChange={(e) => setOccasionUntil(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-amber-300/40 bg-amber-400/15 px-4 py-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-400/25">
                    <Upload className="h-4 w-4" />
                    <span>{uploading ? 'Uploading...' : 'Upload Guest Portrait'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                  <input
                    type="text"
                    value={occasionImageUrl}
                    onChange={(e) => setOccasionImageUrl(e.target.value)}
                    placeholder="Or paste image URL..."
                    className="flex-1 rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>

                {occasionImageUrl && (
                  <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-2">
                    <AdminMediaImg
                      src={occasionImageUrl}
                      alt="Occasion preview"
                      className="h-16 w-16 rounded-lg object-cover object-top"
                    />
                    <div className="text-xs text-white/70">
                      <p className="font-medium text-white">Portrait Ready</p>
                      <p>Automatically purged from server on checkout for guest privacy.</p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
            {existing ? (
              <button
                type="button"
                onClick={handleCheckout}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                <LogOut className="h-4 w-4" />
                Check Out & Wipe Guest Data
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-white/15 px-4 py-2.5 text-sm font-medium text-white/80 hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploading}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-semibold text-neutral-950 transition hover:bg-amber-300 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {saving ? 'Pushing to TV...' : 'Save & Push to TV'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
