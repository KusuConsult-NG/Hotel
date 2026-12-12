import { useState } from 'react';
import { CalendarCheck, CalendarPlus, LogIn, LogOut, UserPlus } from 'lucide-react';
import type { Guest, Property, Reservation } from '../../../server/types';
import {
  checkInReservationApi,
  checkoutRoom,
  createGuestApi,
  createReservationApi,
  type AdminRoom,
} from '../../lib/api';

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
    const targetGuestId = guestId || guests[0]?.id;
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

  async function handleCheckOut(targetRoomId: string) {
    setBusy(true);
    setError(null);
    try {
      await checkoutRoom(targetRoomId);
      onUpdated('Guest checked out — PII, guest token & photos purged from room TV');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check-out failed');
    } finally {
      setBusy(false);
    }
  }

  const propGuests = guests.filter((g) => g.propertyId === property.id);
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
              value={guestId || propGuests[0]?.id || ''}
              onChange={(e) => setGuestId(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            >
              {propGuests.length === 0 ? (
                <option value="">Register a guest first</option>
              ) : (
                propGuests.map((g) => (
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
            disabled={busy || propGuests.length === 0}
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
                      {res.checkInDate} → {res.checkOutDate} ({res.checkoutTime})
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
                    <td className="px-4 py-3 text-right">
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
                          onClick={() => handleCheckOut(res.roomId)}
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
    </div>
  );
}
