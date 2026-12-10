/** Detect supported original image formats from leading bytes (not the filename). */
export type ImageFormat = 'jpeg' | 'png' | 'heic' | 'webp' | 'gif' | 'tiff' | 'bmp' | 'unknown';

export function detectImageFormat(bytes: Uint8Array): ImageFormat {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'png';
  if (b.length >= 12) {
    const ftyp = String.fromCharCode(b[4], b[5], b[6], b[7]);
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (ftyp === 'ftyp' && /^(heic|heix|hevc|hevx|mif1|msf1|avif)$/.test(brand)) return 'heic';
    if (String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF' && String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP') return 'webp';
  }
  if (b.length >= 3 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 0x2a))) return 'tiff';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  return 'unknown';
}

export function unsupportedFormatMessage(format: ImageFormat, filename: string): string | null {
  if (format === 'jpeg' || format === 'png') return null;
  const name = format === 'unknown' ? 'an unrecognised format' : format.toUpperCase();
  const hint = format === 'heic'
    ? ' On iPhone, set Camera → Formats → Most Compatible, or export the photo as JPEG.'
    : ' Export the original photo as JPEG or PNG.';
  return `"${filename}" is ${name}. Soil Probe accepts original JPEG or PNG files only.${hint} Do not upload screenshots of photos.`;
}
