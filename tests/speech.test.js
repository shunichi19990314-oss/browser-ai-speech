import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MODEL_ID,
  WHISPER_SAMPLE_RATE,
  formatLatency,
  progressText,
  resample,
  encodeWav,
  parseWavHeader,
  chunkAudio,
  formatTimestamp,
  formatSrt,
  normalizeSegments,
  countWords,
  readingTimeSeconds,
  clampTtsRate,
  clampTtsPitch,
  pickVoice,
  looksJapanese,
  splitSentences,
} from '../speech.js';

test('model constants', () => {
  assert.equal(MODEL_ID, 'Xenova/whisper-tiny');
  assert.equal(WHISPER_SAMPLE_RATE, 16000);
});

test('formatLatency', () => {
  assert.equal(formatLatency(142), '142 ms');
  assert.equal(formatLatency(1830), '1.83 s');
  assert.equal(formatLatency(-1), '—');
  assert.equal(formatLatency(NaN), '—');
});

test('progressText', () => {
  assert.equal(progressText(0.42), 'Loading model… 42%');
  assert.equal(progressText(1), 'Loading model… 100%');
  assert.equal(progressText(NaN), 'Loading model…');
});

test('resample downsamples 48kHz to 16kHz', () => {
  const src = new Float32Array(48000).fill(0.5);
  const out = resample(src, 48000, 16000);
  assert.equal(out.length, 16000);
  assert.ok(out.every((v) => v === 0.5));
});

test('resample upsamples and keeps endpoints', () => {
  const src = Float32Array.from([0, 1]);
  const out = resample(src, 8000, 16000);
  assert.equal(out.length, 4);
  assert.equal(out[0], 0);
  assert.equal(out[3], 1);
});

test('resample same rate returns a copy', () => {
  const src = Float32Array.from([0.1, 0.2]);
  const out = resample(src, 16000, 16000);
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[0] - 0.1) < 1e-6 && Math.abs(out[1] - 0.2) < 1e-6);
  assert.notEqual(out, src);
  assert.throws(() => resample([1, 2], 16000, 16000), TypeError);
});

test('encodeWav round-trips through parseWavHeader', () => {
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1]);
  const wav = encodeWav(samples, 16000);
  assert.equal(wav.length, 44 + samples.length * 2);
  const header = parseWavHeader(wav);
  assert.deepEqual(header, { sampleRate: 16000, channels: 1, bitsPerSample: 16, dataOffset: 44, dataLength: 10 });
  assert.equal(parseWavHeader(new Uint8Array([1, 2, 3])), null);
  assert.equal(parseWavHeader(new Uint8Array(44)), null);
});

test('chunkAudio splits into 30 s chunks', () => {
  const samples = new Float32Array(16000 * 65);
  const chunks = chunkAudio(samples, 16000, 30);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 16000 * 30);
  assert.equal(chunks[2].length, 16000 * 5);
  assert.deepEqual(chunkAudio(new Float32Array(0), 16000), []);
});

test('formatTimestamp', () => {
  assert.equal(formatTimestamp(0), '00:00:00,000');
  assert.equal(formatTimestamp(83.456), '00:01:23,456');
  assert.equal(formatTimestamp(3661.5), '01:01:01,500');
  assert.equal(formatTimestamp(-2), '00:00:00,000');
});

test('formatSrt and normalizeSegments', () => {
  const chunks = [
    { timestamp: [0, 2.5], text: 'Hello world' },
    { timestamp: [2.5, 4], text: '  ' },
    { timestamp: [4, 6], text: 'Goodbye' },
  ];
  const segs = normalizeSegments(chunks);
  assert.equal(segs.length, 2);
  assert.equal(
    formatSrt(segs),
    '1\n00:00:00,000 --> 00:00:02,500\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nGoodbye\n',
  );
  assert.equal(formatSrt([]), '');
  assert.deepEqual(normalizeSegments(null), []);
});

test('countWords and readingTimeSeconds', () => {
  assert.equal(countWords('hello world'), 2);
  assert.equal(countWords('  '), 0);
  assert.equal(countWords('one\ttwo\nthree'), 3);
  assert.equal(readingTimeSeconds('word '.repeat(150), 150), 60);
  assert.equal(readingTimeSeconds('', 150), 0);
});

test('clampTtsRate / clampTtsPitch', () => {
  assert.equal(clampTtsRate(1.5), 1.5);
  assert.equal(clampTtsRate(99), 10);
  assert.equal(clampTtsRate(0), 0.1);
  assert.equal(clampTtsRate(NaN), 1);
  assert.equal(clampTtsPitch(1.2), 1.2);
  assert.equal(clampTtsPitch(5), 2);
  assert.equal(clampTtsPitch(-1), 0);
});

test('pickVoice prefers exact lang, then family, then default', () => {
  const voices = [
    { name: 'A', lang: 'en-GB', default: false },
    { name: 'B', lang: 'ja-JP', default: true },
    { name: 'C', lang: 'en-US', default: false },
  ];
  assert.equal(pickVoice(voices, 'en-US').name, 'C');
  assert.equal(pickVoice(voices, 'en-AU').name, 'A');
  assert.equal(pickVoice(voices, 'fr-FR').name, 'B');
  assert.equal(pickVoice([], 'en-US'), null);
});

test('looksJapanese and splitSentences', () => {
  assert.equal(looksJapanese('こんにちは世界'), true);
  assert.equal(looksJapanese('Hello world'), false);
  assert.deepEqual(splitSentences('Hello world. How are you? Fine!'), ['Hello world.', 'How are you?', 'Fine!']);
  assert.deepEqual(splitSentences('今日は晴れです。明日も晴れ。'), ['今日は晴れです。', '明日も晴れ。']);
  assert.deepEqual(splitSentences(''), []);
});
