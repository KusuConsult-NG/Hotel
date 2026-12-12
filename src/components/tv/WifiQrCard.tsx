import { Lock, Wifi } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { formatWifiQrString } from '../../lib/api';

interface WifiQrCardProps {
  ssid: string;
  password: string;
}

export function WifiQrCard({ ssid, password }: WifiQrCardProps) {
  const qrValue = formatWifiQrString(ssid, password);

  return (
    <div className="w-full rounded-2xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl shadow-2xl">
      <div className="mb-3.5 flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
          <Wifi className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-tight text-white">Connect to Wi-Fi</h3>
          <p className="text-xs text-white/65">Scan the QR code with your phone</p>
        </div>
      </div>

      {/* Full-width aligned QR container matching card edges cleanly */}
      <div className="my-3.5 flex w-full items-center justify-center rounded-2xl bg-white p-4 shadow-lg">
        <QRCodeSVG
          value={qrValue}
          size={240}
          level="M"
          bgColor="#ffffff"
          fgColor="#0f172a"
          className="h-auto w-full max-w-[240px]"
        />
      </div>

      <div className="mt-3.5 space-y-2 rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-white/60">
            <Wifi className="h-3.5 w-3.5" /> Network
          </span>
          <span className="truncate font-semibold text-white">{ssid}</span>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex items-center justify-between gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-white/60">
            <Lock className="h-3.5 w-3.5" /> Password
          </span>
          <span className="truncate font-mono font-semibold text-white">{password || 'Open'}</span>
        </div>
      </div>
    </div>
  );
}
