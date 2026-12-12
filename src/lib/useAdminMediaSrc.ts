import { useEffect, useState } from 'react';
import { signedAdminMediaUrl } from './api';

/** Resolves a private /api/media/ URL to a short-lived signed URL for <img> (AUD-033). */
export function useAdminMediaSrc(url?: string): string {
  const isPrivateMedia = Boolean(url && url.startsWith('/api/media/'));
  const [src, setSrc] = useState(isPrivateMedia ? '' : url || '');
  useEffect(() => {
    if (!isPrivateMedia) {
      setSrc(url || '');
      return;
    }
    let active = true;
    setSrc('');
    signedAdminMediaUrl(url).then((signed) => {
      if (active) setSrc(signed);
    });
    return () => {
      active = false;
    };
  }, [url, isPrivateMedia]);
  return src;
}
