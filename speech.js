// speech.js — pure, testable helpers for browser-ai-speech.
// No DOM / no network / no model dependency here: everything in this
// file is unit-testable with node:test.

export const MODEL_ID = 'Xenova/whisper-tiny';
export const MODEL_SIZE_MB = 39; // quantized (q8) weights, approx.
export const WHISPER_SAMPLE_RATE = 16000;

/** Human-readable latency, e.g. 142 -> "142 ms", 1830 -> "1.83 s". */
export function formatLatency(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

/** Download progress (0..1) -> "Loading model… 42%". */
export function progressText(progress) {
  if (typeof progress !== 'number' || !Number.isFinite(progress)) return 'Loading model…';
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return `Loading model… ${pct}%`;
}

/**
 * Linear-interpolation resample of a mono Float32Array to a new rate.
 * Returns a new Float32Array. Used to feed Whisper 16 kHz audio.
 */
export function resample(samples, fromRate, toRate) {
  if (!(samples instanceof Float32Array)) throw new TypeError('samples must be Float32Array');
  if (!Number.isFinite(fromRate) || fromRate <= 0) throw new RangeError('fromRate must be positive');
  if (!Number.isFinite(toRate) || toRate <= 0) throw new RangeError('toRate must be positive');
  if (fromRate === toRate) return samples.slice();
  if (samples.length === 0) return new Float32Array(0);
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx];
    const b = idx + 1 < samples.length ? samples[idx + 1] : a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Encode mono Float32 samples (-1..1) as a 16-bit PCM WAV (Uint8Array).
 * Handy for downloading the recorded audio.
 */
export function encodeWav(samples, sampleRate = WHISPER_SAMPLE_RATE) {
  if (!(samples instanceof Float32Array)) throw new TypeError('samples must be Float32Array');
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('sampleRate must be positive');
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

/** Parse a WAV header. Returns null for non-WAV / truncated input. */
export function parseWavHeader(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length < 44) return null;
  const str = (off, len) => String.fromCharCode(...b.slice(off, off + len));
  if (str(0, 4) !== 'RIFF' || str(8, 4) !== 'WAVE') return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const audioFormat = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  if (audioFormat !== 1 || channels < 1 || sampleRate <= 0) return null;
  return { sampleRate, channels, bitsPerSample, dataOffset: 44, dataLength: view.getUint32(40, true) };
}

/** Split mono samples into chunks of chunkSeconds (last chunk may be shorter). */
export function chunkAudio(samples, sampleRate, chunkSeconds = 30) {
  if (!(samples instanceof Float32Array)) throw new TypeError('samples must be Float32Array');
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new RangeError('sampleRate must be positive');
  if (!Number.isFinite(chunkSeconds) || chunkSeconds <= 0) throw new RangeError('chunkSeconds must be positive');
  const perChunk = Math.floor(sampleRate * chunkSeconds);
  const chunks = [];
  for (let i = 0; i < samples.length; i += perChunk) {
    chunks.push(samples.slice(i, i + perChunk));
  }
  return chunks;
}

/** Seconds -> SRT timestamp "00:01:23,456". */
export function formatTimestamp(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '00:00:00,000';
  const totalMs = Math.round(seconds * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

/** [{start, end, text}] -> SRT subtitle file content. */
export function formatSrt(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return '';
  return segments
    .map((seg, i) => {
      const text = typeof seg?.text === 'string' ? seg.text.trim() : '';
      return `${i + 1}\n${formatTimestamp(seg?.start ?? 0)} --> ${formatTimestamp(seg?.end ?? 0)}\n${text}`;
    })
    .join('\n\n') + '\n';
}

/** Whisper chunk timestamps -> flat segments [{start, end, text}]. */
export function normalizeSegments(chunks) {
  if (!Array.isArray(chunks)) return [];
  return chunks
    .filter((c) => c && typeof c.text === 'string' && c.text.trim().length > 0)
    .map((c) => ({
      start: typeof c.timestamp?.[0] === 'number' ? c.timestamp[0] : 0,
      end: typeof c.timestamp?.[1] === 'number' ? c.timestamp[1] : 0,
      text: c.text.trim(),
    }));
}

/** Word count for a transcript (splits on whitespace). */
export function countWords(text) {
  if (typeof text !== 'string') return 0;
  const words = text.trim().split(/\s+/).filter(Boolean);
  return text.trim().length === 0 ? 0 : words.length;
}

/** Estimated speaking time at wpm words per minute, in seconds. */
export function readingTimeSeconds(text, wpm = 150) {
  const words = countWords(text);
  if (words === 0 || !Number.isFinite(wpm) || wpm <= 0) return 0;
  return (words / wpm) * 60;
}

/** Clamp a speechSynthesis rate to the valid 0.1..10 range. */
export function clampTtsRate(rate) {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return 1;
  return Math.max(0.1, Math.min(10, rate));
}

/** Clamp a speechSynthesis pitch to the valid 0..2 range. */
export function clampTtsPitch(pitch) {
  if (typeof pitch !== 'number' || !Number.isFinite(pitch)) return 1;
  return Math.max(0, Math.min(2, pitch));
}

/**
 * Pick the best voice for a language from speechSynthesis.getVoices().
 * Prefers an exact lang match, then a same-language-family match,
 * then a default voice, then the first voice. Returns null when empty.
 */
export function pickVoice(voices, lang) {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  const target = typeof lang === 'string' ? lang.toLowerCase() : '';
  const exact = voices.find((v) => typeof v.lang === 'string' && v.lang.toLowerCase() === target);
  if (exact) return exact;
  const family = target.split('-')[0];
  const sameFamily = family
    ? voices.find((v) => typeof v.lang === 'string' && v.lang.toLowerCase().startsWith(family))
    : undefined;
  if (sameFamily) return sameFamily;
  return voices.find((v) => v.default) || voices[0];
}

/** Rough script detection: true when the text contains Japanese characters. */
export function looksJapanese(text) {
  if (typeof text !== 'string') return false;
  return /[\u3040-\u30ff\u4e00-\u9faf]/.test(text);
}

/** Split a transcript into sentences (keeps the punctuation). */
export function splitSentences(text) {
  if (typeof text !== 'string') return [];
  return text
    .split(/(?<=[。！？])|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
