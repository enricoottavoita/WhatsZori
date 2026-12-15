// Voice notes are Ogg/Opus; whisper.cpp reads 16 kHz mono WAV. The webview decodes Opus and
// resamples, so the conversion happens here and Go only gets the WAV.

export const RATE = 16000;

// 16-bit PCM WAV from mono float samples (-1..1)
export function encodeWav(samples: Float32Array, rate = RATE): Uint8Array {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  out.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); // PCM
  out.setUint16(22, 1, true); // mono
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

// A sound the user picked (mp3, ogg, wav, m4a...), as a 44.1 kHz mono WAV of at most maxSeconds:
// the one format the notification player in Go takes.
export async function soundToWav(file: Blob, maxSeconds = 30): Promise<Blob> {
  const rate = 44100;
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  } finally {
    void ctx.close();
  }
  const frames = Math.max(1, Math.ceil(Math.min(decoded.duration, maxSeconds) * rate));
  const off = new OfflineAudioContext(1, frames, rate);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  const samples = rendered.getChannelData(0);
  // a short fade at the cut, so a long sound doesn't end in a click
  if (decoded.duration > maxSeconds) {
    const fade = Math.min(samples.length, Math.round(rate * 0.05));
    for (let i = 0; i < fade; i++) samples[samples.length - 1 - i] *= i / fade;
  }
  return new Blob([encodeWav(samples, rate) as BlobPart], { type: 'audio/wav' });
}

// fetches the audio at url and returns it as base64 16 kHz mono WAV
export async function voiceToWav(url: string): Promise<string> {
  const data = await (await fetch(url)).arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(data);
  } finally {
    void ctx.close();
  }
  const frames = Math.ceil(decoded.duration * RATE);
  const off = new OfflineAudioContext(1, Math.max(frames, 1), RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return toBase64(encodeWav(rendered.getChannelData(0)));
}
