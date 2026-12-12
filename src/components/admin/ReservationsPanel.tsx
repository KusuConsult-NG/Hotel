import { useState } from 'react';
import { Ban, CalendarCheck, CalendarPlus, Camera, LogIn, LogOut, Pencil, Trash2, UserPlus, Users, X } from 'lucide-react';
import type { Guest, Property, Reservation } from '../../../server/types';
import {
  cancelReservationApi,
  checkInReservationApi,
  checkOutReservationApi,
  createGuestApi,
  createReservationApi,
  deleteGuestApi,
  removeGuestPhotoApi,
  updateGuestApi,
  updateReservationApi,
  uploadGuestPhotoApi,
  type AdminRoom,
} from '../../lib/api';
import { AdminMediaImg } from './AdminMediaImg';

const ERASED_GUEST_NAME = 'Erased guest';

interface ReservationsPanelProps {
  property: Property;
  rooms: AdminRoom[];
  guests: Guest[];
  reservations: Reservation[];
  onUpdated: (msg: string) => void;
}

function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export function ReservationsPanel({
  property,
  rooms,
  guests,
  reservations,
  onUpdated,
}: ReservationsPanelProps) {
  // New Guest Form
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');

  // New Reservation Form
  const [roomId, setRoomId] = useState(rooms[0]?.id || '');
  const [guestId, setGuestId] = useState(guests[0]?.id || '');
  const [checkInDate, setCheckInDate] = useState(todayIso(0));
  const [checkOutDate, setCheckOutDate] = useState(todayIso(2));
  const [checkoutTime, setCheckoutTime] = useState(property.defaultCheckoutTime || '11:00 AM');
  const [customWelcomeNote, setCustomWelcomeNote] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inline editors
  const [editingResId, setEditingResId] = useState<string | null>(null);
  const [editRes, setEditRes] = useState({ checkInDate: '', checkOutDate: '', checkoutTime: '' });
  const [editingGuestId, setEditingGuestId] = useState<string | null>(null);
  const [editGuest, setEditGuest] = useState({ firstName: '', lastName: '', email: '', phone: '' });

  /** Run an action with shared busy/error handling. */
  async function run(action: () => Promise<unknown>, success: string, failure: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onUpdated(success);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function startEditReservation(res: Reservation) {
    setEditingResId(res.id);
    setEditRes({ checkInDate: res.checkInDate, checkOutDate: res.checkOutDate, checkoutTime: res.checkoutTime });
  }

  async function saveReservationEdit(res: Reservation) {
    const ok = await run(
      () =>
        updateReservationApi(res.id, {
          ...(res.status === 'created' ? { checkInDate: editRes.checkInDate } : {}),
          checkOutDate: editRes.checkOutDate,
          checkoutTime: editRes.checkoutTime,
        }),
      `Reservation updated (${editRes.checkInDate} → ${editRes.checkOutDate}); conflicts re-checked`,
      'Failed to update reservation'
    );
    if (ok) setEditingResId(null);
  }

  function startEditGuest(g: Guest) {
    setEditingGuestId(g.id);
    setEditGuest({ firstName: g.firstName, lastName: g.lastName, email: g.email || '', phone: g.phone || '' });
  }

  async function saveGuestEdit(g: Guest) {
    const ok = await run(
      () => updateGuestApi(g.id, editGuest),
      `Updated guest ${editGuest.firstName}`,
      'Failed to update guest'
    );
    if (ok) setEditingGuestId(null);
  }

  async function handleDeleteGuest(g: Guest) {
    if (!window.confirm(`Delete ${g.firstName} ${g.lastName}? Personal data will be erased.`)) return;
    await run(() => deleteGuestApi(g.id), `Guest ${g.firstName} deleted / erased`, 'Failed to delete guest');
  }

  async function handleGuestPhoto(g: Guest, file: File | undefined) {
    if (!file) return;
    await run(() => uploadGuestPhotoApi(g.id, file), `Photo saved for ${g.firstName} (purged at checkout)`, 'Photo upload failed');
  }

  async function handleCreateGuest(e: React.FormEvent) {
    e.preventDefault();
    if (!firstName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createGuestApi({
        propertyId: property.id,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
      });
      setFirstName('');
      setLastName('');
      setEmail('');
      setPhone('');
      setGuestId(created.id);
      onUpdated(`Registered guest ${created.firstName} ${created.lastName}`.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create guest');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateReservation(e: React.FormEvent) {
    e.preventDefault();
    const targetRoomId = roomId || rooms[0]?.id;
    const targetGuestId =
      (guestId && guests.find((g) => g.id === guestId && g.firstName !== ERASED_GUEST_NAME)?.id) ||
      guests.find((g) => g.propertyId === property.id && g.firstName !== ERASED_GUEST_NAME)?.id;
    if (!targetRoomId || !targetGuestId) {
      setError('Select both a room and a registered guest first');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createReservationApi({
        roomId: targetRoomId,
        guestId: targetGuestId,
        checkInDate,
        checkOutDate,
        checkoutTime,
        customWelcomeNote: customWelcomeNote.trim() || undefined,
      });
      setCustomWelcomeNote('');
      onUpdated(`Created reservation (${checkInDate} → ${checkOutDate})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create reservation');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckIn(resId: string) {
    setBusy(true);
    setError(null);
    try {
      await checkInReservationApi(resId);
      onUpdated('Guest checked in — room TV updated live with welcome screen');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckOut(resId: string) {
    await run(
      () => checkOutReservationApi(resId),
      'Guest checked out — PII, guest token & photos purged from room TV',
      'Check-out failed'
    );
  }

  async function handleCancel(resId: string) {
    if (!window.confirm('Cancel this reservation?')) return;
    await run(() => cancelReservationApi(resId), 'Reservation cancelled', 'Cancellation failed');
  }

  const propGuests = guests.filter((g) => g.propertyId === property.id);
  // Erased guests (DEC-031) stay in the history but cannot be booked again.
  const bookableGuests = propGuests.filter((g) => g.firstName !== ERASED_GUEST_NAME);
  const propReservations = reservations.filter((r) => r.propertyId === property.id);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Guests & Reservations ({property.name})</h2>
        <p className="text-xs text-white/60">
          Full lifecycle: Register Guest → Create Reservation (with overlap protection) → Check In →
          Live TV Welcome → Check Out & PII Purge
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Register Guest */}
        <form
          onSubmit={handleCreateGuest}
          className="rounded-2xl border border-white/12 bg-white/[0.03] p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-amber-300">
            <UserPlus className="h-4 w-4" />
            <h3 className="text-sm font-semibold text-white">1. Register Guest Profile</h3>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input
              required
              placeholder="First Name"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
            <input
              placeholder="Last Name"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input
              type="email"
              placeholder="Email (optional)"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
            <input
              placeholder="Phone (optional)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-amber-200"
          >
            Register Guest
          </button>
        </form>

        {/* Create Reservation */}
        <form
          onSubmit={handleCreateReservation}
          className="rounded-2xl border border-white/12 bg-white/[0.03] p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-sky-300">
            <CalendarPlus className="h-4 w-4" />
            <h3 className="text-sm font-semibold text-white">2. Create Reservation</h3>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select
              value={roomId || rooms[0]?.id || ''}
              onChange={(e) => setRoomId(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            >
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (Room {r.roomNumber})
                </option>
              ))}
            </select>
            <select
              value={(bookableGuests.some((g) => g.id === guestId) ? guestId : bookableGuests[0]?.id) || ''}
              onChange={(e) => setGuestId(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            >
              {bookableGuests.length === 0 ? (
                <option value="">Register a guest first</option>
              ) : (
                bookableGuests.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.firstName} {g.lastName}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input
              type="date"
              value={checkInDate}
              onChange={(e) => setCheckInDate(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
            />
            <input
              type="date"
              value={checkOutDate}
              onChange={(e) => setCheckOutDate(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
            />
            <input
              value={checkoutTime}
              onChange={(e) => setCheckoutTime(e.target.value)}
              placeholder="11:00 AM"
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
            />
          </div>
          <input
            value={customWelcomeNote}
            onChange={(e) => setCustomWelcomeNote(e.target.value)}
            placeholder="Custom welcome note (optional)"
            className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white"
          />
          <button
            type="submit"
            disabled={busy || bookableGuests.length === 0}
            className="rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-amber-300 disabled:opacity-40"
          >
            Create Reservation
          </button>
        </form>
      </div>

      {/* Reservations Table */}
      <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
          <CalendarCheck className="h-4 w-4 text-emerald-300" />
          <h3 className="text-sm font-semibold">Reservations ({propReservations.length})</h3>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 bg-white/[0.03] text-xs uppercase text-white/55">
            <tr>
              <th className="px-4 py-3">Guest</th>
              <th className="px-4 py-3">Room</th>
              <th className="px-4 py-3">Stay Dates</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Lifecycle Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/8">
            {propReservations.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-xs text-white/45">
                  No reservations yet for {property.name}.
                </td>
              </tr>
            ) : (
              propReservations.map((res) => {
                const rm = rooms.find((r) => r.id === res.roomId);
                return (
                  <tr key={res.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-medium text-white">{res.guestName}</td>
                    <td className="px-4 py-3 text-xs text-white/75">
                      {rm ? `${rm.name} (#${rm.roomNumber})` : res.roomId}
                    </td>
                    <td className="px-4 py-3 text-xs text-white/75">
                      {editingResId === res.id ? (
                        <div className="flex flex-wrap items-center gap-1.5" data-testid={`res-edit-${res.id}`}>
                          <input
                            type="date"
                            aria-label="Check-in date"
                            disabled={res.status !== 'created'}
                            value={editRes.checkInDate}
                            onChange={(e) => setEditRes({ ...editRes, checkInDate: e.target.value })}
                            className="rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs disabled:opacity-50"
                          />
                          <input
                            type="date"
                            aria-label="Checkout date"
                            value={editRes.checkOutDate}
                            onChange={(e) => setEditRes({ ...editRes, checkOutDate: e.target.value })}
                            className="rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs"
                          />
                          <input
                            aria-label="Checkout time"
                            value={editRes.checkoutTime}
                            onChange={(e) => setEditRes({ ...editRes, checkoutTime: e.target.value })}
                            className="w-20 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs"
                          />
                        </div>
                      ) : (
                        <>
                          {res.checkInDate} → {res.checkOutDate} ({res.checkoutTime})
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                          res.status === 'checked_in'
                            ? 'bg-emerald-500/20 text-emerald-200'
                            : res.status === 'created'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-white/10 text-white/55'
                        }`}
                      >
                        {res.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="space-x-1.5 whitespace-nowrap px-4 py-3 text-right">
                      {editingResId === res.id ? (
                        <>
                          <button
                            onClick={() => saveReservationEdit(res)}
                            disabled={busy}
                            className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setEditingResId(null)}
                            aria-label="Cancel edit"
                            className="rounded-lg border border-white/15 px-2 py-1.5 text-xs"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </>
                      ) : (res.status === 'created' || res.status === 'checked_in') && (
                        <button
                          onClick={() => startEditReservation(res)}
                          disabled={busy}
                          title={res.status === 'checked_in' ? 'Extend / shorten stay' : 'Edit dates'}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs hover:bg-white/10"
                        >
                          <Pencil className="h-3 w-3" /> {res.status === 'checked_in' ? 'Extend' : 'Edit'}
                        </button>
                      )}
                      {res.status === 'created' && editingResId !== res.id && (
                        <button
                          onClick={() => handleCancel(res.id)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-white/75 hover:bg-white/10"
                        >
                          <Ban className="h-3 w-3" /> Cancel
                        </button>
                      )}
                      {res.status === 'created' && (
                        <button
                          onClick={() => handleCheckIn(res.id)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-emerald-300"
                        >
                          <LogIn className="h-3 w-3" /> Check In
                        </button>
                      )}
                      {res.status === 'checked_in' && (
                        <button
                          onClick={() => handleCheckOut(res.id)}
                          disabled={busy}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
                        >
                          <LogOut className="h-3 w-3" /> Check Out & Purge
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Guest profiles (REQ-024): edit, erase, private photo purged at checkout */}
      <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
          <Users className="h-4 w-4 text-sky-300" />
          <h3 className="text-sm font-semibold">Guest Profiles ({propGuests.length})</h3>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 bg-white/[0.03] text-xs uppercase text-white/55">
            <tr>
              <th className="px-4 py-3">Photo</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Contact</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/8">
            {propGuests.map((g) => (
              <tr key={g.id} data-testid={`guest-row-${g.id}`}>
                <td className="px-4 py-2">
                  {g.photoAssetId ? (
                    <AdminMediaImg
                      src={`/api/media/${g.photoAssetId}`}
                      alt={`${g.firstName} portrait`}
                      className="h-9 w-9 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xs text-white/50">
                      —
                    </div>
                  )}
                </td>
                {editingGuestId === g.id ? (
                  <>
                    <td className="px-4 py-2">
                      <div className="flex gap-1.5">
                        <input
                          aria-label="First name"
                          value={editGuest.firstName}
                          onChange={(e) => setEditGuest({ ...editGuest, firstName: e.target.value })}
                          className="w-24 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs"
                        />
                        <input
                          aria-label="Last name"
                          value={editGuest.lastName}
                          onChange={(e) => setEditGuest({ ...editGuest, lastName: e.target.value })}
                          className="w-24 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs"
                        />
                      </div>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex gap-1.5">
                        <input
                          aria-label="Email"
                          value={editGuest.email}
                          onChange={(e) => setEditGuest({ ...editGuest, email: e.target.value })}
                          className="w-36 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs"
                        />
                        <input
                          aria-label="Phone"
                          value={editGuest.phone}
                          onChange={(e) => setEditGuest({ ...editGuest, phone: e.target.value })}
                          className="w-28 rounded-lg border border-white/15 bg-black/50 px-2 py-1 text-xs"
                        />
                      </div>
                    </td>
                    <td className="space-x-1.5 whitespace-nowrap px-4 py-2 text-right">
                      <button
                        onClick={() => saveGuestEdit(g)}
                        disabled={busy}
                        className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-neutral-950"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingGuestId(null)}
                        aria-label="Cancel edit"
                        className="rounded-lg border border-white/15 px-2 py-1.5 text-xs"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </td>
                  </>
                ) : (
                  <>
                    <td className="px-4 py-2 font-medium text-white">
                      {g.firstName} {g.lastName}
                    </td>
                    <td className="px-4 py-2 text-xs text-white/65">
                      {[g.email, g.phone].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="space-x-1.5 whitespace-nowrap px-4 py-2 text-right">
                      <label
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs hover:bg-white/10"
                        title="Private guest photo, shown on the occasion screen and purged at checkout"
                      >
                        <Camera className="h-3 w-3" /> Photo
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          data-testid={`guest-photo-input-${g.id}`}
                          onChange={(e) => {
                            void handleGuestPhoto(g, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {g.photoAssetId && (
                        <button
                          onClick={() => run(() => removeGuestPhotoApi(g.id), 'Guest photo removed', 'Failed to remove photo')}
                          disabled={busy}
                          className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs text-white/75 hover:bg-white/10"
                        >
                          Remove photo
                        </button>
                      )}
                      <button
                        onClick={() => startEditGuest(g)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs hover:bg-white/10"
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </button>
                      <button
                        onClick={() => handleDeleteGuest(g)}
                        disabled={busy}
                        aria-label={`Delete ${g.firstName}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
