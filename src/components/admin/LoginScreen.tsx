import { useState } from 'react';
import { Lock, LogIn, ShieldCheck, Tv } from 'lucide-react';
import type { User } from '../../../server/types';
import { loginApi } from '../../lib/api';

interface LoginScreenProps {
  onSuccess: (user: User) => void;
}

// Development-only quick-fill accounts created by `npm run seed:dev`. The whole array is a
// compile-time constant: production builds (import.meta.env.DEV === false) contain none of it.
const DEMO_ACCOUNTS: Array<{ label: string; email: string; pass: string }> = import.meta.env.DEV
  ? [
      { label: 'Dev Super Admin', email: 'dev-admin@demo.local', pass: 'dev-admin-pass-123' },
      { label: 'Dev Short-let Front Desk', email: 'frontdesk@demoapartments.local', pass: 'desk123' },
      { label: 'Dev Hotel Manager', email: 'manager@grandhorizon.local', pass: 'manager123' },
    ]
  : [];

export function LoginScreen({ onSuccess }: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const { user } = await loginApi(email, password);
      onSuccess(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-neutral-950 via-slate-950 to-neutral-900 p-6 text-white">
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-white/[0.04] p-8 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-rose-500 text-neutral-950 shadow-lg">
            <Tv className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Smart Hotel TV Cloud</h1>
            <p className="text-xs text-white/60">Staff & Property Control Center</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-white/70">Staff Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-white/15 bg-black/50 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-white/70">Password</label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-white/40" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-black/50 py-2.5 pl-10 pr-3.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-3 text-sm font-semibold text-neutral-950 transition hover:bg-amber-300 disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            {loading ? 'Signing in...' : 'Sign In to Dashboard'}
          </button>
        </form>

        {DEMO_ACCOUNTS.length > 0 && (
        <div className="mt-6 border-t border-white/10 pt-5">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/50">
            <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
            Development accounts (npm run seed:dev)
          </p>
          <div className="mt-2.5 grid gap-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setEmail(acc.email);
                  setPassword(acc.pass);
                }}
                className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-left text-xs transition hover:border-amber-400/40 hover:bg-white/[0.06]"
              >
                <span className="font-medium text-white/90">{acc.label}</span>
                <span className="font-mono text-[11px] text-white/50">{acc.email}</span>
              </button>
            ))}
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
