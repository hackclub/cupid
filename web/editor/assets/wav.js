// WAV files: 16-bit PCM in, 16-bit PCM out. The sound and music editors bake
// their sources (.sfx, .song) to WAV so LÖVE plays them with no helper code:
//   love.audio.newSource("sfx/coin.wav", "static")
// DOM-free, so the tests run it in Node.

/** Float samples (-1..1, mono) -> a 16-bit PCM mono WAV file. */
export function encodeWav(samples, sampleRate = 44100) {
  const n = samples.length;
  const bytes = new Uint8Array(44 + n * 2);
  const dv = new DataView(bytes.buffer);
  const ascii = (offset, s) => { for (let i = 0; i < s.length; i++) bytes[offset + i] = s.charCodeAt(i); };
  ascii(0, 'RIFF');
  dv.setUint32(4, 36 + n * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  dv.setUint32(16, 16, true);         // fmt chunk size
  dv.setUint16(20, 1, true);          // PCM
  dv.setUint16(22, 1, true);          // mono
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true); // byte rate
  dv.setUint16(32, 2, true);          // block align
  dv.setUint16(34, 16, true);         // bits per sample
  ascii(36, 'data');
  dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    let v = samples[i];
    v = v > 1 ? 1 : v < -1 ? -1 : v || 0;
    dv.setInt16(44 + i * 2, v < 0 ? Math.round(v * 32768) : Math.round(v * 32767), true);
  }
  return bytes;
}

/**
 * A WAV file -> {sampleRate, channels, samples} with the channels mixed to
 * mono floats. Reads 8, 16, 24 and 32-bit PCM and 32-bit float. Throws on
 * anything else.
 */
export function decodeWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error("This isn't a WAV file.");
  let fmt = null;
  let data = null;
  for (let o = 12; o + 8 <= u8.length;) {
    const id = tag(o);
    const size = dv.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      fmt = {
        format: dv.getUint16(body, true),
        channels: dv.getUint16(body + 2, true),
        sampleRate: dv.getUint32(body + 4, true),
        bits: dv.getUint16(body + 14, true),
      };
      if (fmt.format === 0xfffe && size >= 26) fmt.format = dv.getUint16(body + 24, true);
    } else if (id === 'data') {
      data = { offset: body, size: Math.min(size, u8.length - body) };
    }
    o = body + size + (size & 1);
  }
  if (!fmt || !data) throw new Error('This WAV file has no sound data.');
  const { channels, bits, format, sampleRate } = fmt;
  const bytesPer = bits / 8;
  if (!channels || ![8, 16, 24, 32].includes(bits)) throw new Error(`This WAV file uses ${bits}-bit samples, which aren't supported.`);
  const frames = Math.floor(data.size / (bytesPer * channels));
  const samples = new Float32Array(frames);
  const read = (o) => {
    if (format === 3 && bits === 32) return dv.getFloat32(o, true);
    if (bits === 8) return (u8[o] - 128) / 128;
    if (bits === 16) return dv.getInt16(o, true) / 32768;
    if (bits === 24) {
      let v = u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16);
      if (v & 0x800000) v -= 0x1000000;
      return v / 8388608;
    }
    return dv.getInt32(o, true) / 2147483648;
  };
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const base = data.offset + f * bytesPer * channels;
    for (let c = 0; c < channels; c++) sum += read(base + c * bytesPer);
    samples[f] = sum / channels;
  }
  return { sampleRate, channels, samples };
}

/** "1.2 s", "340 ms" */
export function formatSeconds(s) {
  if (!Number.isFinite(s)) return '–';
  return s < 1 ? `${Math.round(s * 1000)} ms` : `${s.toFixed(s < 10 ? 2 : 1)} s`;
}

/** "12 KB" */
export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
