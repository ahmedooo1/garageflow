/**
 * Dimensions d'une image lues dans son en-tête, sans la décoder. Sert à
 * refuser une photo démesurée avant que le navigateur ne lui alloue sa mémoire
 * (quatre octets par pixel : 200 millions de pixels = 800 Mo).
 * Formats reconnus : JPEG, PNG, WebP. Autre format ou en-tête illisible : null.
 */
export type ImageSize = { width: number; height: number };

const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

function jpeg(b: Uint8Array): ImageSize | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    // Octets de remplissage, ou marqueurs sans longueur.
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    // Début d'image (SOF0 à SOF15, sauf DHT, JPG et DAC) : hauteur puis largeur.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: u16(b, i + 5), width: u16(b, i + 7) };
    if (marker === 0xda || marker === 0xd9) return null;
    i += 2 + u16(b, i + 2);
  }
  return null;
}

function webp(b: Uint8Array): ImageSize | null {
  if (b.length < 30) return null;
  const kind = ascii(b, 12, 4);
  if (kind === "VP8X") return { width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
  if (kind === "VP8 ") return { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
  if (kind === "VP8L") {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

export function imageSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 26) return null;
  let size: ImageSize | null = null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) size = jpeg(bytes);
  else if (u32(bytes, 0) === 0x89504e47 && ascii(bytes, 12, 4) === "IHDR") size = { width: u32(bytes, 16), height: u32(bytes, 20) };
  else if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") size = webp(bytes);
  return size && size.width > 0 && size.height > 0 ? size : null;
}

/** Photo au format HEIC ou HEIF, d'après son type ou, à défaut, son nom (certains navigateurs ne donnent pas le type). */
export function isHeic(file: { type: string; name: string }): boolean {
  return /^image\/hei[cf]/i.test(file.type) || (file.type === "" && /\.hei[cf]$/i.test(file.name));
}
