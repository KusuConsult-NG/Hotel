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
    <div className="w-full rounded-2xl bg-black/35 p-6">
      <h3 className="text-[1.75rem] font-semibold leading-tight text-white">Connect to Wi-Fi</h3>
      <p className="mt-1 text-[1.25rem] text-white/70">Scan with your phone camera</p>

      {/* White quiet zone around the code so phone cameras lock on from the bed or sofa */}
      <div className="mt-5 flex w-full items-center justify-center rounded-2xl bg-white p-5">
        <QRCodeSVG
          value={qrValue}
          size={240}
          level="M"
          bgColor="#ffffff"
          fgColor="#0f172a"
          className="h-auto w-full max-w-[12.5rem]"
        />
      </div>

      <dl className="mt-5 space-y-4 text-[1.25rem]">
        <div>
          <dt className="flex items-center gap-2 text-white/65">
            <Wifi className="h-5 w-5" aria-hidden="true" /> Network
          </dt>
          <dd className="mt-1 break-words text-[1.5rem] font-semibold leading-tight text-white" data-testid="wifi-ssid">
            {ssid}
            {hidden ? <span className="ml-2 text-[1.125rem] font-normal text-white/60">(hidden)</span> : null}
          </dd>
        </div>
        <div>
          <dt className="flex items-center justify-between gap-4 text-white/65">
            <span className="flex items-center gap-2">
              <Lock className="h-5 w-5" aria-hidden="true" /> Password
            </span>
            <span data-testid="wifi-security">{SECURITY_LABEL[sec]}</span>
          </dt>
          <dd className="mt-1 break-words font-mono text-[1.5rem] font-semibold leading-tight text-white">
            {sec === 'nopass' ? 'Open' : password}
          </dd>
        </div>
      </dl>
    </div>
  );
}
