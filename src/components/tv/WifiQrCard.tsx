import { Lock, Wifi } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { WifiSecurity } from '../../../server/types';
import { formatWifiQrString } from '../../lib/api';

interface WifiQrCardProps {
  ssid: string;
  password: string;
  security?: WifiSecurity;
  hidden?: boolean;
}

const SECURITY_LABEL: Record<WifiSecurity, string> = {
  WPA: 'WPA/WPA2',
  WPA3: 'WPA3',
  WEP: 'WEP',
  nopass: 'Open',
};

export function WifiQrCard({ ssid, password, security, hidden = false }: WifiQrCardProps) {
  const qrValue = formatWifiQrString(ssid, password, security, hidden);
  const sec: WifiSecurity = security || (password ? 'WPA' : 'nopass');

  return (
    <div className="w-full rounded-2xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl shadow-2xl">
      <div className="mb-3.5 flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
          <Wifi className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-tight text-white">Connect to Wi-Fi</h3>
          <p className="text-xs text-white/75">Scan the QR code with your phone</p>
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

      <div className="mt-3.5 space-y-2 rounded-xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-white/70">
            <Wifi className="h-4 w-4" /> Network
          </span>
          <span className="truncate font-semibold text-white" data-testid="wifi-ssid">
            {ssid}
            {hidden ? <span className="ml-1.5 text-xs font-normal text-white/60">(hidden)</span> : null}
          </span>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex items-center justify-between gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-white/70">
            <Lock className="h-4 w-4" /> Password
          </span>
          <span className="truncate font-mono font-semibold text-white">{sec === 'nopass' ? 'Open' : password}</span>
        </div>
        <div className="h-px bg-white/10" />
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="text-white/60">Security</span>
          <span className="font-semibold text-white/85" data-testid="wifi-security">{SECURITY_LABEL[sec]}</span>
        </div>
      </div>
    </div>
  );
}
