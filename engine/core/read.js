import { EngineError } from './error.js';
import { checkSide, damaged, tooLarge } from './read-shared.js';
import { gifSize, readGif } from './read-gif.js';
import { jpegSize, readJpeg } from './read-jpeg.js';
import { pngSize, readPng } from './read-png.js';

const MB = 1024 * 1024;
const text = (u8, from, to) => {
  let s = '';
  for (let i = from; i < to && i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return s;
};

export function sniff(u8) {
  if (!(u8 instanceof Uint8Array) || u8.length < 4) return null;
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpeg';
  const head = text(u8, 0, 12);
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif';
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return 'webp';
  if (head.slice(4, 8) === 'ftyp') {
    const size = Math.min(u8.length, 64, u8[2] << 8 | u8[3]);
    const brands = text(u8, 8, 12) + text(u8, 16, size);
    if (/avi[fs]/.test(brands)) return 'avif';
    if (/he[iv][cxms]|mif1|msf1/.test(brands)) return 'heic';
    return null;
  }
  if (head.startsWith('BM') && u8.length > 26 && u8[15] === 0 && u8[16] === 0 && u8[17] === 0 && u8[14] >= 12) return 'bmp';
  if (/^(?:\xef\xbb\xbf)?\s*<(?:!doctype\s+html|html|head|body|script|title|meta|!--)/i.test(text(u8, 0, 256))) return 'html';
  return null;
}

// Header only. Sizes are as shown on screen, so a rotated photo reports its turned size.
// Types the engine cannot decode report 0 x 0.
export function probe(u8) {
  const type = sniff(u8);
  const size = type === 'png' ? pngSize(u8) : type === 'gif' ? gifSize(u8) : type === 'jpeg' ? jpegSize(u8) : { w: 0, h: 0 };
  return { type, w: size.w, h: size.h };
}

const REFUSED = {
  webp: 'WebP images are not supported here. Send a PNG, JPEG or GIF.',
  avif: 'AVIF images are not supported here. Send a PNG, JPEG or GIF.',
  heic: 'HEIC photos are not supported here. Send a PNG, JPEG or GIF.',
  bmp: 'BMP images are not supported here. Send a PNG, JPEG or GIF.',
  html: 'That is a web page, not an image. Use the address of the image itself.',
};

// max: the longest side of the result; maxMoving: the same for a file with several frames.
export async function read(u8, env, { max = Infinity, maxMoving = max, maxFrames = Infinity, limits = {} } = {}) {
  const { bytes = 20 * MB, side = 4096 } = limits;
  const type = sniff(u8);
  if (u8?.length > bytes) {
    const mb = n => (n / MB).toFixed(1).replace('.0', '');
    throw tooLarge(`This file is larger than ${mb(bytes)} MB. Send a smaller copy.`);
  }
  if (type !== 'png' && type !== 'jpeg' && type !== 'gif') {
    throw new EngineError(415, REFUSED[type] || 'This file is not an image we can read. Send a PNG, JPEG or GIF.', { type: 'value_error.image' });
  }
  const { w, h } = probe(u8);
  // A GIF may leave its size blank; its reader then takes the first frame's.
  if (type !== 'gif' || (w && h)) checkSide(w, h, side, type.toUpperCase());
  const opts = { max: max > 0 ? max : Infinity, maxMoving: maxMoving > 0 ? maxMoving : Infinity, maxFrames: maxFrames >= 1 ? maxFrames : 1, side };
  try {
    return await (type === 'png' ? readPng(u8, env, opts) : type === 'gif' ? readGif(u8, opts) : readJpeg(u8, opts));
  } catch (cause) {
    if (cause instanceof EngineError) throw cause;
    const error = damaged(type.toUpperCase());
    error.cause = cause; // a bug or a failed allocation, kept for whoever debugs it
    throw error;
  }
}
