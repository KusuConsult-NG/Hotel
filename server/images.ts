import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/** Longest edge kept for uploaded images: enough for a 4K TV hero, no more. */
export const MAX_IMAGE_EDGE_PX = 2560;
/** Refuse decompression bombs before decoding them. */
const MAX_INPUT_PIXELS = 50_000_000;

export interface ReencodedImage {
  filename: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  width: number;
  height: number;
}

/**
 * Decodes an uploaded image and writes a fresh copy (AUD-019): pixels only, EXIF/GPS/ICC
 * metadata and any trailing or embedded payload are dropped, orientation is applied, and
 * oversized images are scaled down. GIFs become a still PNG. The original file is deleted.
 * Returns null when the content cannot be decoded as an image.
 */
export async function reencodeUploadedImage(filePath: string, sniffedMime: string): Promise<ReencodedImage | null> {
  const dir = path.dirname(filePath);
  const target: ReencodedImage['mimeType'] =
    sniffedMime === 'image/jpeg' ? 'image/jpeg' : sniffedMime === 'image/webp' ? 'image/webp' : 'image/png';
  const ext = target === 'image/jpeg' ? '.jpg' : target === 'image/webp' ? '.webp' : '.png';
  const filename = `img-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${ext}`;
  const outPath = path.join(dir, filename);
  try {
    let pipeline = sharp(filePath, { limitInputPixels: MAX_INPUT_PIXELS, animated: false, failOn: 'error' })
      .rotate()
      .resize({ width: MAX_IMAGE_EDGE_PX, height: MAX_IMAGE_EDGE_PX, fit: 'inside', withoutEnlargement: true });
    pipeline =
      target === 'image/jpeg'
        ? pipeline.jpeg({ quality: 86, mozjpeg: true })
        : target === 'image/webp'
          ? pipeline.webp({ quality: 86 })
          : pipeline.png({ compressionLevel: 9 });
    const info = await pipeline.toFile(outPath);
    return { filename, mimeType: target, sizeBytes: info.size, width: info.width, height: info.height };
  } catch {
    fs.rmSync(outPath, { force: true });
    return null;
  } finally {
    fs.rmSync(filePath, { force: true });
  }
}
