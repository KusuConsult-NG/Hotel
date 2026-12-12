import { useState } from 'react';
import { ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import type { Property, User, UserRole } from '../../../server/types';
import { createUserApi, deleteUserApi } from '../../lib/api';

interface StaffManagementPanelProps {
  currentUser: User;
  users: User[];
  properties: Property[];
  onUpdated: (msg: string) => void;
}

export function StaffManagementPanel({
  currentUser,
  users,
  properties,
  onUpdated,
}: StaffManagementPanelProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('receptionist');
  const [propertyId, setPropertyId] = useState<string>(
    currentUser.propertyId || properties[0]?.id || ''
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await createUserApi({
        name,
        email,
        password,
        role,
        propertyId: role === 'super_admin' ? null : propertyId || null,
      });
      setName('');
      setEmail('');
      setPassword('');
      onUpdated(`Added staff account ${email}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add staff');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(u: User) {
    try {
      await deleteUserApi(u.id);
      onUpdated(`Removed staff account ${u.email}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Team & Role-Based Access (RBAC)</h2>
        <p className="text-xs text-white/60">
          Manage property managers and front-desk receptionists across your hotels and short-lets
        </p>
      </div>

      {/* Add Staff Form */}
      <form
        onSubmit={handleCreate}
        className="rounded-2xl border border-white/12 bg-white/[0.03] p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-amber-300">
          <UserPlus className="h-4 w-4" />
          <h3 className="text-sm font-semibold text-white">Add Staff Member</h3>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            required
            placeholder="Full Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <input
            required
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder="Password (6+ chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
          >
            <option value="receptionist">Receptionist</option>
            <option value="manager">Property Manager</option>
            {currentUser.role === 'super_admin' && <option value="super_admin">Super Admin</option>}
          </select>
          {role !== 'super_admin' && currentUser.role === 'super_admin' ? (
            <select
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-sm text-white"
            >
              {properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
            >
              {submitting ? 'Adding...' : 'Add Staff'}
            </button>
          )}
        </div>

        {role !== 'super_admin' && currentUser.role === 'super_admin' && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-amber-400 px-5 py-2 text-sm font-semibold text-neutral-950 hover:bg-amber-300"
            >
              {submitting ? 'Adding...' : 'Add Staff Member'}
            </button>
          </div>
        )}
      </form>

      {/* Staff Table */}
      <div className="overflow-hidden rounded-2xl border border-white/12 bg-white/[0.03]">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 bg-white/[0.03] text-xs uppercase text-white/55">
            <tr>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Property Scope</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/8">
            {users.map((u) => {
              const prop = properties.find((p) => p.id === u.propertyId);
              return (
                <tr key={u.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 font-medium text-white">{u.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-white/75">{u.email}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-amber-200">
                      <ShieldCheck className="h-3 w-3" />
                      {u.role.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-white/65">
                    {u.role === 'super_admin' ? 'All Properties' : prop?.name || u.propertyId}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {u.id !== currentUser.id ? (
                      <button
                        onClick={() => handleDelete(u)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" /> Remove
                      </button>
                    ) : (
                      <span className="text-xs text-white/40">You</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
