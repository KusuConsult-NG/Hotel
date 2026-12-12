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
    <div className="rounded-2xl border border-white/15 bg-black/30 p-4 backdrop-blur-xl shadow-2xl">
      <div className="flex items-center gap-2.5 mb-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white">
          <Wifi className="h-4 w-4" />
        </div>
        <div>
          <h3 className="text-base font-semibold leading-tight text-white">Connect to Wi-Fi</h3>
          <p className="text-[11px] text-white/65">Scan the QR code with your phone</p>
        </div>
      </div>

      <div className="mx-auto my-3 flex w-fit items-center justify-center rounded-2xl bg-white p-3 shadow-lg">
        <QRCodeSVG
          value={qrValue}
          size={156}
          level="M"
          bgColor="#ffffff"
          fgColor="#0f172a"
        />
      </div>

      <div className="mt-3 space-y-1.5 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-white/60">
            <Wifi className="h-3.5 w-3.5" /> Network
          </span>
          <span className="truncate font-semibold text-white">{ssid}</span>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-white/60">
            <Lock className="h-3.5 w-3.5" /> Password
          </span>
          <span className="truncate font-mono font-semibold text-white">{password || 'Open'}</span>
        </div>
      </div>
    </div>
  );
}
