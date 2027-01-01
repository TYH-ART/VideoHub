import type { Page } from '@playwright/test';

export async function buildSyntheticWebmBuffer(page: Page, durationMs = 4000): Promise<Buffer> {
  const bytes = await page.evaluate(async (targetDurationMs) => {
    const width = 32;
    const height = 32;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2d context unavailable');
    }

    if (typeof VideoEncoder === 'undefined') {
      throw new Error('VideoEncoder requires a secure context');
    }

    const timestampsMs = [0, 1000, 2000, 3000, Math.max(3000, targetDurationMs - 100)];
    const chunks: Uint8Array[] = [];
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        chunks.push(buf);
      },
      error: (err) => {
        throw err;
      },
    });

    encoder.configure({
      codec: 'vp8',
      width,
      height,
      bitrate: 100_000,
      framerate: 1,
    });

    for (let i = 0; i < timestampsMs.length; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? '#0d9488' : '#14b8a6';
      ctx.fillRect(0, 0, width, height);
      const frame = new VideoFrame(canvas, { timestamp: timestampsMs[i] * 1000 });
      encoder.encode(frame, { keyFrame: true });
      frame.close();
    }

    await encoder.flush();
    encoder.close();

    function concatBytes(parts: Uint8Array[]): Uint8Array {
      const total = parts.reduce((sum, part) => sum + part.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    }

    function encodeSize(length: number): Uint8Array {
      if (length < 0x7f) {
        return new Uint8Array([0x80 | length]);
      }
      if (length < 0x3fff) {
        return new Uint8Array([0x40 | (length >> 8), length & 0xff]);
      }
      if (length < 0x1f_ffff) {
        return new Uint8Array([0x20 | (length >> 16), (length >> 8) & 0xff, length & 0xff]);
      }
      return new Uint8Array([
        0x10 | ((length >> 24) & 0x0f),
        (length >> 16) & 0xff,
        (length >> 8) & 0xff,
        length & 0xff,
      ]);
    }

    function el(idBytes: number[], payload: Uint8Array): Uint8Array {
      return concatBytes([new Uint8Array(idBytes), encodeSize(payload.length), payload]);
    }

    function uintBytes(value: number, byteLength: number): Uint8Array {
      const out = new Uint8Array(byteLength);
      let v = value;
      for (let i = byteLength - 1; i >= 0; i -= 1) {
        out[i] = v & 0xff;
        v >>= 8;
      }
      return out;
    }

    function float64Bytes(value: number): Uint8Array {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setFloat64(0, value, false);
      return new Uint8Array(buf);
    }

    const ascii = (text: string) => new TextEncoder().encode(text);

    const ebmlHeader = el(
      [0x1a, 0x45, 0xdf, 0xa3],
      concatBytes([
        el([0x42, 0x86], new Uint8Array([1])),
        el([0x42, 0xf7], new Uint8Array([1])),
        el([0x42, 0xf2], new Uint8Array([4])),
        el([0x42, 0xf3], new Uint8Array([8])),
        el([0x42, 0x82], ascii('webm')),
        el([0x42, 0x87], new Uint8Array([2])),
        el([0x42, 0x85], new Uint8Array([2])),
      ]),
    );

    const info = el(
      [0x15, 0x49, 0xa9, 0x66],
      concatBytes([
        el([0x2a, 0xd7, 0xb1], uintBytes(1_000_000, 3)),
        el([0x44, 0x89], float64Bytes(targetDurationMs)),
      ]),
    );

    const videoTrack = el(
      [0xe0],
      concatBytes([el([0xb0], uintBytes(width, 1)), el([0xba], uintBytes(height, 1))]),
    );

    const trackEntry = el(
      [0xae],
      concatBytes([
        el([0xd7], new Uint8Array([1])),
        el([0x73, 0xc5], new Uint8Array([1])),
        el([0x83], new Uint8Array([1])),
        el([0x86], ascii('V_VP8')),
        videoTrack,
      ]),
    );

    const tracks = el([0x16, 0x54, 0xae, 0x6b], trackEntry);

    function makeSimpleBlock(frame: Uint8Array): Uint8Array {
      const header = new Uint8Array([0x81, 0x00, 0x00, 0x80]);
      return el([0xa3], concatBytes([header, frame]));
    }

    const clusters = timestampsMs.map((timeMs, index) => {
      const tcBytes = timeMs < 256 ? uintBytes(timeMs, 1) : uintBytes(timeMs, 2);
      return el(
        [0x1f, 0x43, 0xb6, 0x75],
        concatBytes([el([0xe7], tcBytes), makeSimpleBlock(chunks[index] ?? chunks[0])]),
      );
    });

    const segment = el(
      [0x18, 0x53, 0x80, 0x67],
      concatBytes([info, tracks, ...clusters]),
    );

    return Array.from(concatBytes([ebmlHeader, segment]));
  }, durationMs);

  return Buffer.from(bytes);
}
