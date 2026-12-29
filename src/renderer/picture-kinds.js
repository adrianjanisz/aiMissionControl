// The pictures Claude can look at. The page checks before it sends one over, and the app checks again.

export const KINDS = {
  png: 'image/png',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

/** claude.ai takes this many with one message, and above it the API gets stricter about their size. */
export const MOST = 20;

function jpegSize(view) {
  for (let at = 2; at + 9 < view.byteLength; ) {
    if (view.getUint8(at) !== 0xff) return null;
    const mark = view.getUint8(at + 1);
    if (mark === 0xff) at += 1;
    // The frame header has the size. Three marks in that range are something else.
    else if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [view.getUint16(at + 7), view.getUint16(at + 5)];
    else at += 2 + view.getUint16(at + 2);
  }
  return null;
}

function webpSize(view, word) {
  const kind = word(12, 4);
  if (kind === 'VP8 ') return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
  if (kind === 'VP8L') {
    const bits = view.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  const three = (at) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16) + 1;
  return kind === 'VP8X' ? [three(24), three(27)] : null;
}

function sizeOf(view) {
  const word = (at, length) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, length));
  if (word(0, 8) === '\x89PNG\r\n\x1a\n') return ['png', [view.getUint32(16), view.getUint32(20)]];
  if (word(0, 3) === '\xff\xd8\xff') return ['jpg', jpegSize(view)];
  if (/^GIF8[79]a$/.test(word(0, 6))) return ['gif', [view.getUint16(6, true), view.getUint16(8, true)]];
  if (word(0, 4) === 'RIFF' && word(8, 4) === 'WEBP') return ['webp', webpSize(view, word)];
  return [];
}

/** What a file really is, from its bytes and not its name: { kind, width, height }, or null when Claude cannot look at it. */
export function measure(bytes) {
  try {
    const [kind, size] = sizeOf(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return size?.[0] > 0 && size[1] > 0 ? { kind, width: size[0], height: size[1] } : null;
  } catch {
    return null; // it ends too early
  }
}
