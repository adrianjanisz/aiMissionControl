// Gets a picture ready for Claude: as sharp as Claude can see it, and no bigger than that.
import { KINDS, measure } from '../picture-kinds.js';

const LONGEST = 2576; // pixels. Newer models look at this much of the long side, older ones shrink it further themselves
const ENOUGH = 2_000_000; // bytes. Every picture goes along again with each later message
const TOO_MUCH = 60_000_000; // bytes

/** A photo carries how it was held, which Claude does not read, and often where it was taken, which is nobody's business. */
function hasCameraNotes(bytes) {
  const start = String.fromCharCode(...bytes.subarray(0, 4_000));
  return start.includes('Exif\0');
}

/** Letters stay clean in a PNG. When that gets big it is a photo or a game, and a JPEG looks the same. */
async function write(canvas, paint, kind) {
  let blob = kind === 'jpg' ? null : await canvas.convertToBlob({ type: KINDS.png });
  if (blob?.size <= ENOUGH) return blob;
  // What was see-through would turn black.
  paint.globalCompositeOperation = 'destination-over';
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, canvas.width, canvas.height);
  let quality = 0.92;
  do {
    blob = await canvas.convertToBlob({ type: KINDS.jpg, quality });
    quality -= 0.15;
  } while (blob.size > ENOUGH && quality > 0.4);
  return blob;
}

/** Resolves to the bytes to send. Rejects with a sentence for the user. */
export async function fitPicture(file) {
  if (file.size > TOO_MUCH) throw new Error('it is larger than 60 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer().catch(() => new ArrayBuffer(0)));
  const found = measure(bytes);
  if (!found) throw new Error('only PNG, JPEG, GIF and WebP pictures work.');
  let bitmap;
  try {
    // Also done for a good size: a damaged picture would spoil every later message of the chat.
    bitmap = await createImageBitmap(new Blob([bytes], { type: KINDS[found.kind] }));
  } catch {
    throw new Error('the picture is damaged.');
  }
  try {
    const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && bytes.length <= ENOUGH && !(found.kind === 'jpg' && hasCameraNotes(bytes))) return bytes.buffer;
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
    const paint = canvas.getContext('2d');
    paint.imageSmoothingQuality = 'high';
    paint.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await (await write(canvas, paint, found.kind)).arrayBuffer();
  } finally {
    bitmap.close();
  }
}
