import {
  MODEL_ID,
  MODEL_SIZE_MB,
  WHISPER_SAMPLE_RATE,
  formatLatency,
  progressText,
  resample,
  encodeWav,
  chunkAudio,
  formatSrt,
  normalizeSegments,
  countWords,
  readingTimeSeconds,
  clampTtsRate,
  clampTtsPitch,
  pickVoice,
  looksJapanese,
} from './speech.js?v=1';

const $ = (id) => document.getElementById(id);

const I18N = {
  en: {
    loadModel: 'Load model', modelReady: 'Model ready', modelLoading: 'Loading…',
    modelFailed: 'Model failed to load — Web Speech fallback available',
    record: 'Start recording', stop: 'Stop & transcribe', recording: 'Recording… speak now',
    transcribe: 'Transcribe', transcribing: 'Transcribing…',
    speak: 'Speak it', stopSpeak: 'Stop speaking',
    demo: 'Use demo transcript',
    noMic: 'Microphone unavailable in this browser.',
    noSpeechApi: 'Web Speech API is not available in this browser.',
    transcriptHint: 'Record your voice or upload an audio file, then transcribe it — fully on-device.',
    fallbackNote: 'Whisper could not be loaded, so transcription uses the built-in Web Speech API (Chrome/Edge) when available. Audio never leaves this device either way.',
    speaking: 'Speaking…', idle: 'Idle',
  },
  ja: {
    loadModel: 'モデルを読み込む', modelReady: 'モデル準備完了', modelLoading: '読み込み中…',
    modelFailed: 'モデルの読み込みに失敗 — Web Speech フォールバックが利用可能',
    record: '録音開始', stop: '停止して文字起こし', recording: '録音中… 話してください',
    transcribe: '文字起こし', transcribing: '文字起こし中…',
    speak: '読み上げる', stopSpeak: '読み上げ停止',
    demo: 'デモの文字起こしを使う',
    noMic: 'このブラウザではマイクが利用できません。',
    noSpeechApi: 'このブラウザでは Web Speech API が利用できません。',
    transcriptHint: '声を録音するか音声ファイルをアップロードして文字起こし — すべてデバイス内で行います。',
    fallbackNote: 'Whisper を読み込めなかったため、利用可能な場合は内蔵の Web Speech API（Chrome/Edge）で文字起こしします。どちらの場合も音声はデバイスから出ません。',
    speaking: '読み上げ中…', idle: '待機中',
  },
};

let lang = 'en';
let transcriber = null; // Transformers.js pipeline, or null
let modelState = 'idle'; // idle | loading | ready | failed
let mediaRecorder = null;
let recordedChunks = [];
let audioCtx = null;
let liveRecognizer = null; // webkitSpeechRecognition fallback
let liveTranscript = '';
let lastSamples = null; // Float32Array @16kHz of the last recording/upload
let lastSegments = [];
let speaking = false;

const t = (key) => (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;

function applyI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (I18N[lang][key]) el.textContent = I18N[lang][key];
  });
  $('langToggle').textContent = lang === 'en' ? '日本語' : 'English';
  document.documentElement.lang = lang === 'ja' ? 'ja' : 'en';
}

function setStatus(text) { $('modelStatus').textContent = text; }
function setProgress(visible, fraction) {
  $('progressWrap').classList.toggle('hidden', !visible);
  $('progressWrap').setAttribute('aria-hidden', String(!visible));
  if (typeof fraction === 'number') $('progressBar').style.width = `${Math.round(fraction * 100)}%`;
}
function showError(msg) {
  const el = $('modelError');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}
function setPipelineStep(step) {
  ['stepRecord', 'stepTranscribe', 'stepSpeak'].forEach((id) => {
    $(id).classList.toggle('active', id === step);
    $(id).classList.toggle('done', ['stepRecord', 'stepTranscribe', 'stepSpeak'].indexOf(id) < ['stepRecord', 'stepTranscribe', 'stepSpeak'].indexOf(step));
  });
}

async function loadModel() {
  if (modelState === 'ready' || modelState === 'loading') return transcriber;
  modelState = 'loading';
  setStatus(t('modelLoading'));
  setProgress(true, 0);
  showError('');
  $('loadModelBtn').disabled = true;
  try {
    const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2');
    env.allowLocalModels = false;
    transcriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
      progress_callback: (p) => {
        if (p && p.status === 'progress' && typeof p.progress === 'number') {
          setProgress(true, p.progress / 100);
          setStatus(progressText(p.progress / 100));
        } else if (p && p.status) {
          setStatus(`${t('modelLoading')} (${p.status})`);
        }
      },
    });
    modelState = 'ready';
    setProgress(false);
    setStatus(t('modelReady'));
    $('fallbackNote').classList.add('hidden');
    $('transcribeBtn').disabled = false;
    return transcriber;
  } catch (err) {
    console.error(err);
    modelState = 'failed';
    transcriber = null;
    setProgress(false);
    setStatus(t('modelFailed'));
    showError(String(err && err.message ? err.message : err));
    $('fallbackNote').textContent = t('fallbackNote');
    $('fallbackNote').classList.remove('hidden');
    return null;
  } finally {
    $('loadModelBtn').disabled = false;
  }
}

function getAudioContext() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') void audioCtx.resume();
  return audioCtx;
}

/** Decode an audio blob to mono Float32Array at 16 kHz (Whisper's rate). */
async function blobTo16kSamples(blob) {
  const ctx = getAudioContext();
  const arrayBuffer = await blob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(arrayBuffer);
  const channel = decoded.getChannelData(0);
  return resample(channel, decoded.sampleRate, WHISPER_SAMPLE_RATE);
}

function startLiveRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return false;
  liveRecognizer = new SR();
  liveRecognizer.lang = $('langSelect').value === 'auto' ? (lang === 'ja' ? 'ja-JP' : 'en-US') : $('langSelect').value;
  liveRecognizer.interimResults = true;
  liveRecognizer.continuous = true;
  liveTranscript = '';
  liveRecognizer.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const text = e.results[i][0].transcript;
      if (e.results[i].isFinal) liveTranscript += text + ' ';
      else interim += text;
    }
    $('transcript').value = (liveTranscript + interim).trim();
    updateTranscriptStats();
  };
  liveRecognizer.onerror = () => {};
  liveRecognizer.start();
  return true;
}

function stopLiveRecognition() {
  try { liveRecognizer && liveRecognizer.stop(); } catch { /* already stopped */ }
  liveRecognizer = null;
}

async function startRecording() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showError(t('noMic'));
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordedChunks = [];
    const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : undefined;
    mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recordedChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach((tr) => tr.stop());
      void finishRecording();
    };
    mediaRecorder.start(250);
    setPipelineStep('stepRecord');
    $('recordBtn').textContent = t('stop');
    $('recordBtn').dataset.state = 'recording';
    $('recStatus').textContent = t('recording');
    if (modelState !== 'ready') startLiveRecognition(); // live fallback while Whisper is unavailable
  } catch (err) {
    showError(t('noMic') + ' ' + (err && err.message ? err.message : ''));
  }
}

async function finishRecording() {
  stopLiveRecognition();
  $('recordBtn').textContent = t('record');
  $('recordBtn').dataset.state = 'idle';
  $('recStatus').textContent = '';
  const blob = new Blob(recordedChunks, { type: recordedChunks[0]?.type || 'audio/webm' });
  if (blob.size === 0) return;
  $('downloadWavBtn').disabled = false;
  if (modelState === 'ready' || modelState === 'idle') {
    try {
      lastSamples = await blobTo16kSamples(blob);
      lastSegments = [];
      await transcribeSamples();
    } catch (err) {
      showError(String(err && err.message ? err.message : err));
    }
  } else if (liveTranscript.trim()) {
    $('transcript').value = liveTranscript.trim();
    lastSegments = [{ start: 0, end: 0, text: liveTranscript.trim() }];
    updateTranscriptStats();
    setPipelineStep('stepSpeak');
  }
}

async function transcribeSamples() {
  if (!lastSamples || lastSamples.length === 0) return;
  const model = await loadModel();
  if (!model) {
    // Fallback already produced a live transcript if recording was used.
    if (!$('transcript').value.trim()) showError(t('modelFailed'));
    return;
  }
  setPipelineStep('stepTranscribe');
  $('transcribeBtn').disabled = true;
  $('transcribeBtn').textContent = t('transcribing');
  const started = performance.now();
  try {
    const langSel = $('langSelect').value;
    const language = langSel === 'auto' ? undefined : langSel;
    const chunks = chunkAudio(lastSamples, WHISPER_SAMPLE_RATE, 30);
    const allSegments = [];
    for (const chunk of chunks) {
      const out = await model(chunk, {
        language,
        task: 'transcribe',
        return_timestamps: true,
        chunk_length_s: 30,
      });
      const segs = normalizeSegments(out.chunks || []);
      const offset = allSegments.length === 0 ? 0 : allSegments[allSegments.length - 1].end;
      segs.forEach((s) => allSegments.push({ start: s.start + offset, end: s.end + offset, text: s.text }));
      if (!out.chunks) allSegments.push({ start: 0, end: chunk.length / WHISPER_SAMPLE_RATE, text: String(out.text || '').trim() });
    }
    lastSegments = allSegments.filter((s) => s.text);
    $('transcript').value = lastSegments.map((s) => s.text).join(' ');
    $('latency').textContent = formatLatency(performance.now() - started);
    if (looksJapanese($('transcript').value) && $('langSelect').value === 'auto') {
      $('ttsLang').value = 'ja-JP';
    }
    updateTranscriptStats();
    setPipelineStep('stepSpeak');
  } catch (err) {
    showError(String(err && err.message ? err.message : err));
  } finally {
    $('transcribeBtn').disabled = false;
    $('transcribeBtn').textContent = t('transcribe');
  }
}

function updateTranscriptStats() {
  const text = $('transcript').value;
  const words = countWords(text);
  $('wordCount').textContent = words ? `${words} words` : '';
  $('speakTime').textContent = words ? `~${Math.round(readingTimeSeconds(text))} s to speak` : '';
  $('exportTxtBtn').disabled = !text.trim();
  $('exportSrtBtn').disabled = !text.trim();
  $('exportJsonBtn').disabled = !text.trim();
  $('speakBtn').disabled = !text.trim();
}

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function refreshVoices() {
  const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  const sel = $('voiceSelect');
  sel.innerHTML = '';
  voices.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = `${v.name} (${v.lang})${v.default ? ' — default' : ''}`;
    sel.appendChild(opt);
  });
  const best = pickVoice(voices, $('ttsLang').value);
  if (best) sel.value = best.name;
}

function speak() {
  if (!window.speechSynthesis) { showError(t('noSpeechApi')); return; }
  speechSynthesis.cancel();
  const text = $('ttsText').value.trim() || $('transcript').value.trim();
  if (!text) return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = $('ttsLang').value;
  utter.rate = clampTtsRate(parseFloat($('rateRange').value));
  utter.pitch = clampTtsPitch(parseFloat($('pitchRange').value));
  const voice = speechSynthesis.getVoices().find((v) => v.name === $('voiceSelect').value);
  if (voice) utter.voice = voice;
  utter.onstart = () => { speaking = true; $('speakStatus').textContent = t('speaking'); $('speakBtn').textContent = t('stopSpeak'); };
  utter.onend = utter.onerror = () => { speaking = false; $('speakStatus').textContent = t('idle'); $('speakBtn').textContent = t('speak'); };
  speechSynthesis.speak(utter);
}

function useDemoTranscript() {
  const demoEn = 'Hello, this is a demo transcript. Speech recognition runs entirely in your browser with a real Whisper model, and speech synthesis reads the text back out loud. No server, no upload.';
  $('transcript').value = demoEn;
  lastSegments = [{ start: 0, end: 12, text: demoEn }];
  $('ttsText').value = demoEn;
  $('latency').textContent = 'demo';
  updateTranscriptStats();
  setPipelineStep('stepSpeak');
}

function wire() {
  $('langToggle').addEventListener('click', () => { lang = lang === 'en' ? 'ja' : 'en'; applyI18n(); });
  $('loadModelBtn').addEventListener('click', () => void loadModel());
  $('recordBtn').addEventListener('click', () => {
    if ($('recordBtn').dataset.state === 'recording') mediaRecorder && mediaRecorder.stop();
    else void startRecording();
  });
  $('uploadInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      lastSamples = await blobTo16kSamples(file);
      lastSegments = [];
      await transcribeSamples();
    } catch (err) {
      showError(String(err && err.message ? err.message : err));
    }
  });
  $('transcribeBtn').addEventListener('click', () => void transcribeSamples());
  $('demoBtn').addEventListener('click', useDemoTranscript);
  $('downloadWavBtn').addEventListener('click', () => {
    if (!lastSamples) return;
    download('recording.wav', encodeWav(lastSamples, WHISPER_SAMPLE_RATE), 'audio/wav');
  });
  $('exportTxtBtn').addEventListener('click', () => download('transcript.txt', $('transcript').value, 'text/plain'));
  $('exportSrtBtn').addEventListener('click', () => download('transcript.srt', formatSrt(lastSegments.length ? lastSegments : [{ start: 0, end: 0, text: $('transcript').value }]), 'text/plain'));
  $('exportJsonBtn').addEventListener('click', () => download('transcript.json', JSON.stringify({ text: $('transcript').value, segments: lastSegments }, null, 2), 'application/json'));
  $('speakBtn').addEventListener('click', () => {
    if (speaking) { speechSynthesis.cancel(); return; }
    speak();
  });
  $('transcript').addEventListener('input', () => { $('ttsText').value = $('transcript').value; updateTranscriptStats(); });
  $('rateRange').addEventListener('input', () => { $('rateVal').textContent = `${parseFloat($('rateRange').value).toFixed(2)}×`; });
  $('pitchRange').addEventListener('input', () => { $('pitchVal').textContent = parseFloat($('pitchRange').value).toFixed(2); });
  $('ttsLang').addEventListener('change', refreshVoices);
  if (window.speechSynthesis) {
    refreshVoices();
    speechSynthesis.onvoiceschanged = refreshVoices;
  }
  $('transcribeBtn').disabled = false;
  applyI18n();
  updateTranscriptStats();
}

document.addEventListener('DOMContentLoaded', wire);
