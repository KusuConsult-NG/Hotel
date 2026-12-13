import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MonitorSmartphone, RefreshCw } from 'lucide-react';
import { checkPairingApi, findPairedRoom, initPairingApi, saveDeviceToken } from '../../lib/api';

export function PairingScreen() {
  const navigate = useNavigate();
  const [code, setCode] = useState<string>('');
  const [status, setStatus] = useState('Generating pairing code...');

  useEffect(() => {
    let active = true;
    let pollTimer: number | undefined;

    // A screen that is still paired (e.g. restarted on this page) returns to its room.
    findPairedRoom()
      .then((pairedRoom) => {
        if (!active) return null;
        if (pairedRoom) {
          navigate(`/tv/${encodeURIComponent(pairedRoom)}`, { replace: true });
          return null;
        }
        return initPairingApi();
      })
      .then((session) => {
        if (!active || !session) return;
        setCode(session.code);
        setStatus('Waiting for front-desk staff to assign this screen to a room...');

        pollTimer = window.setInterval(async () => {
          try {
            const updated = await checkPairingApi(session.code);
            if (updated.roomId) {
              window.clearInterval(pollTimer);
              if (updated.deviceToken) {
                saveDeviceToken(updated.roomId, updated.deviceToken);
              }
              navigate(`/tv/${updated.roomId}?wake=1`, { replace: true });
            }
          } catch {
            // keep polling
          }
        }, 2500);
      })
      .catch(() => {
        if (active) setStatus('Unable to reach hotel server. Retrying...');
      });

    return () => {
      active = false;
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [navigate]);

  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center bg-gradient-to-br from-neutral-950 via-slate-900 to-neutral-950 p-8 text-center text-white">
      <div className="max-w-xl rounded-3xl border border-white/15 bg-white/[0.04] p-10 shadow-2xl backdrop-blur-xl">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300">
          <MonitorSmartphone className="h-7 w-7" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-amber-300">
          Smart Hotel TV · Device Setup
        </p>
        <h1 className="mt-2 text-3xl font-bold">Pair this TV or Mini PC</h1>
        <p className="mt-2 text-sm text-white/70">
          Open the Front-Desk Admin Dashboard on any computer or phone, enter this code under{' '}
          <strong className="text-white">Pair a Smart TV or Mini PC</strong>, and assign a room:
        </p>

        <div className="my-8 rounded-2xl border border-amber-400/30 bg-black/50 px-8 py-6 font-mono text-5xl font-bold tracking-[0.25em] text-amber-300 shadow-inner">
          {code || '--- ---'}
        </div>

        <div className="flex items-center justify-center gap-2 text-xs text-white/60">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-300" />
          <span>{status}</span>
        </div>
      </div>
    </div>
  );
}
