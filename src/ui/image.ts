import { detectImageFormat, unsupportedFormatMessage } from '../core/fileFormat.js';

export interface DecodedImage {
  width: number;
  height: number;
  /** Full-resolution decoded RGBA pixels (8-bit). Measurements use these. */
  data: Uint8ClampedArray;
  /** Bitmap used only to draw the preview. */
  bitmap: ImageBitmap | HTMLImageElement;
  format: 'jpeg' | 'png';
}

const cache = new Map<string, DecodedImage>();

/** Check the file's real format from its bytes. Returns an error message or null. */
export async function checkFormat(file: Blob, name: string): Promise<{ error: string | null; format?: 'jpeg' | 'png' }> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const f = detectImageFormat(head);
  const msg = unsupportedFormatMessage(f, name);
  return msg ? { error: msg } : { error: null, format: f as 'jpeg' | 'png' };
}

/**
 * Decode an original JPEG/PNG at full resolution. EXIF orientation is applied
 * (imageOrientation: 'from-image') so the pixels match how the photo is
 * displayed. Colour-space conversion is disabled where supported, and no
 * resizing, contrast or brightness adjustment is applied.
 */
export async function decodeImage(key: string, blob: Blob, name: string): Promise<DecodedImage> {
  const hit = cache.get(key);
  if (hit) return hit;
  const chk = await checkFormat(blob, name);
  if (chk.error) throw new Error(chk.error);
  let bitmap: ImageBitmap | HTMLImageElement;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    bitmap = await new Promise<HTMLImageElement>((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error(`Could not decode "${name}". The file may be damaged.`));
      img.src = URL.createObjectURL(blob);
    });
  }
  const width = 'naturalWidth' in bitmap ? bitmap.naturalWidth : bitmap.width;
  const height = 'naturalHeight' in bitmap ? bitmap.naturalHeight : bitmap.height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' } as CanvasRenderingContext2DSettings);
  if (!ctx) throw new Error('This browser cannot read image pixels (no 2D canvas).');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bitmap, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const out: DecodedImage = { width, height, data, bitmap, format: chk.format! };
  cache.set(key, out);
  if (cache.size > 6) cache.delete(cache.keys().next().value as string);
  return out;
}

export function forgetDecoded(key: string): void { cache.delete(key); }

/**
 * Generate a clearly labelled SYNTHETIC test image (PNG) for trying the ROI
 * workflow. It is not a photograph and contains no measurement.
 */
export async function syntheticTestImage(blue: number, label: string): Promise<File> {
  const c = document.createElement('canvas');
  c.width = 1200; c.height = 900;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgb(8,8,12)'; g.fillRect(0, 0, 1200, 900);
  g.fillStyle = 'rgb(40,40,48)'; g.fillRect(470, 120, 260, 680);
  g.fillStyle = `rgb(20,${Math.round(blue * 0.45)},${Math.round(blue)})`; g.fillRect(490, 260, 220, 520);
  g.fillStyle = 'rgb(230,230,230)'; g.font = 'bold 34px sans-serif';
  g.fillText('SYNTHETIC TEST IMAGE — NOT A PHOTOGRAPH', 120, 70);
  g.font = '26px sans-serif';
  g.fillText(label, 120, 860);
  const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
  return new File([blob], `SYNTHETIC-test-blue${Math.round(blue)}.png`, { type: 'image/png' });
}
