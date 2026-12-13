/**
 * Settings that are easy to get wrong when the server goes live (2026-12-13).
 *
 * TRUST_PROXY: behind a reverse proxy or load balancer (Render, nginx, Caddy, Cloudflare) every
 * request arrives from the proxy's address. The login lockout counts failures per address, so
 * without this a few wrong passwords from anyone lock every staff member out. Set it to the number
 * of proxies in front of the server (usually 1), or a comma list of proxy addresses/subnets
 * (`loopback`, `10.0.0.0/8`, ...). Leave it unset when clients connect directly: trusting
 * X-Forwarded-For without a proxy lets a client choose its own address and dodge the lockout.
 */

export type TrustProxy = false | number | string;

export function trustProxySetting(env: NodeJS.ProcessEnv): TrustProxy {
  const raw = (env.TRUST_PROXY || '').trim();
  if (!raw || raw === '0' || raw.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  // `true` would trust any X-Forwarded-For chain, which any client can forge: not offered.
  if (raw.toLowerCase() === 'true') {
    throw new Error('TRUST_PROXY=true trusts addresses any client can forge. Set the number of proxies in front of the server (usually 1) instead.');
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .join(',');
}

/** Warnings printed once at start-up in production. Nothing here stops the server. */
export function productionConfigWarnings(env: NodeJS.ProcessEnv): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const warnings: string[] = [];
  if (!env.WEATHER_USER_AGENT) {
    warnings.push(
      'WEATHER_USER_AGENT is not set. MET Norway (the weather source) asks each site to identify itself with its own contact, e.g. WEATHER_USER_AGENT="YourHotelTV/1.0 ops@your-domain.example". Without it, weather requests use the project default and may be blocked.'
    );
  }
  if (env.ICAL_ALLOW_PRIVATE_HOSTS === '1') {
    warnings.push('ICAL_ALLOW_PRIVATE_HOSTS=1 lets booking-calendar URLs reach internal addresses. Use it only for a calendar server on your own network.');
  }
  if (!env.TRUST_PROXY) {
    warnings.push(
      'TRUST_PROXY is not set. If the server is behind a proxy or load balancer (Render, nginx, Cloudflare), set TRUST_PROXY=1, or failed logins from one person lock out every staff member.'
    );
  }
  return warnings;
}
