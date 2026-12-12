import type { ImgHTMLAttributes } from 'react';
import { useAdminMediaSrc } from '../../lib/useAdminMediaSrc';

/** <img> for admin screens: private media is loaded through a signed, expiring URL (AUD-033). */
export function AdminMediaImg({ src, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { src?: string }) {
  const resolved = useAdminMediaSrc(src);
  if (!resolved) return <div className={rest.className} aria-hidden="true" />;
  return <img src={resolved} {...rest} />;
}
