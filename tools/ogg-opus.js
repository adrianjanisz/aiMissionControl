// Squeezes sound into an .ogg file with the browser's own Opus encoder. Runs in a page.
const FRAME = 960; // 20 ms at 48,000 a second

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let r = n << 24;
  for (let bit = 0; bit < 8; bit++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

function page(packets, { kind, position, serial, number }) {
  const lacing = packets.flatMap((packet) => [...Array(Math.floor(packet.length / 255)).fill(255), packet.length % 255]);
  const body = packets.reduce((sum, packet) => sum + packet.length, 0);
  const bytes = new Uint8Array(27 + lacing.length + body);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('OggS'));
  bytes[5] = kind; // 2 for the first page, 4 for the last
  view.setBigInt64(6, BigInt(position), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, number, true);
  bytes[26] = lacing.length;
  bytes.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const packet of packets) {
    bytes.set(packet, at);
    at += packet.length;
  }
  let crc = 0;
  for (const byte of bytes) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ byte) & 255]) >>> 0;
  view.setUint32(22, crc, true);
  return bytes;
}

/** Two sides of 48,000 samples a second, as a Blob. */
export async function encode([left, right], bitrate) {
  const packets = [];
  let head = null;
  let failure = null;
  const encoder = new AudioEncoder({
    output(chunk, info) {
      if (info?.decoderConfig?.description) {
        const from = info.decoderConfig.description;
        head = new Uint8Array(ArrayBuffer.isView(from) ? from.buffer.slice(from.byteOffset, from.byteOffset + from.byteLength) : from.slice(0));
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push(data);
    },
    error: (error) => (failure = error),
  });
  encoder.configure({ codec: 'opus', sampleRate: 48_000, numberOfChannels: 2, bitrate, opus: { frameDuration: 20_000, complexity: 10, application: 'audio' } });
  for (let at = 0; at < left.length; at += FRAME) {
    const data = new Float32Array(FRAME * 2);
    data.set(left.subarray(at, at + FRAME));
    data.set(right.subarray(at, at + FRAME), FRAME);
    const sound = new AudioData({ format: 'f32-planar', sampleRate: 48_000, numberOfFrames: FRAME, numberOfChannels: 2, timestamp: Math.round((at / 48_000) * 1e6), data });
    encoder.encode(sound);
    sound.close();
  }
  await encoder.flush();
  if (failure) throw failure;

  const text = new TextEncoder();
  const vendor = text.encode('Event Horizon');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(text.encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const serial = 0x4548;
  const pages = [page([head], { kind: 2, position: 0, serial, number: 0 }), page([tags], { kind: 0, position: 0, serial, number: 1 })];
  const each = 50; // one second a page
  for (let n = 0; n < packets.length; n += each) {
    const some = packets.slice(n, n + each);
    const last = n + each >= packets.length;
    pages.push(page(some, { kind: last ? 4 : 0, position: (n + some.length) * FRAME, serial, number: pages.length }));
  }
  return new Blob(pages, { type: 'audio/ogg' });
}
