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

/** Light card that sits on the picture panel: the brightest thing on screen, so it reads as the one thing to do. */
export function WifiQrCard({ ssid, password, security, hidden = false }: WifiQrCardProps) {
  const qrValue = formatWifiQrString(ssid, password, security, hidden);
  const sec: WifiSecurity = security || (password ? 'WPA' : 'nopass');

  return (
    <div className="flex w-full items-start gap-7 rounded-2xl bg-white p-6 text-neutral-950">
      {/* White quiet zone around the code so phone cameras lock on from the bed or sofa */}
      <div className="shrink-0 rounded-xl bg-white p-3">
        <QRCodeSVG
          value={qrValue}
          size={240}
          level="M"
          bgColor="#ffffff"
          fgColor="#0f172a"
          className="h-auto w-[10.5rem]"
        />
      </div>

      <div className="min-w-0 flex-1 pt-1">
        <h3 className="text-[1.75rem] font-bold leading-tight">Connect to Wi-Fi</h3>
        <p className="mt-1 text-[1.25rem] text-neutral-600">Scan with your phone camera</p>
        <dl className="mt-5 space-y-3 text-[1.25rem]">
          <div>
            <dt className="flex items-center gap-2 text-neutral-500">
              <Wifi className="h-5 w-5" aria-hidden="true" /> Network
            </dt>
            <dd className="break-words text-[1.5rem] font-semibold leading-tight" data-testid="wifi-ssid">
              {ssid}
              {hidden ? <span className="ml-2 text-[1.25rem] font-normal text-neutral-500">(hidden)</span> : null}
            </dd>
          </div>
          <div>
            <dt className="flex items-center justify-between gap-4 text-neutral-500">
              <span className="flex items-center gap-2">
                <Lock className="h-5 w-5" aria-hidden="true" /> Password
              </span>
              <span data-testid="wifi-security">{SECURITY_LABEL[sec]}</span>
            </dt>
            <dd className="break-words font-mono text-[1.5rem] font-semibold leading-tight">
              {sec === 'nopass' ? 'Open' : password}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
