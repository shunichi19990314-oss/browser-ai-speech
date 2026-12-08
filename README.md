# Browser AI Speech

**On-device speech recognition + speech synthesis — a full voice pipeline that runs entirely in your browser. No server, no upload.**

Record your voice, transcribe it with a real Whisper neural network running on-device (Transformers.js + ONNX Runtime Web), then speak the transcript back with the Speech Synthesis API. Export the result as `.txt`, `.srt`, or `.json`.

🔴 **Live demo:** https://shunichi19990314-oss.github.io/browser-ai-speech/

![CI](https://github.com/shunichi19990314-oss/browser-ai-speech/actions/workflows/ci.yml/badge.svg)

## What's new

Most "speech to text" web demos are thin wrappers around a cloud API — your audio is uploaded to a server. Browser AI Speech does the opposite:

- **Real Whisper, in the browser.** `Xenova/whisper-tiny` (~39 MB, quantized) runs locally via Transformers.js and ONNX Runtime Web / WebAssembly. The model downloads once from Hugging Face and is cached by the browser.
- **Recognition + synthesis as one pipeline.** Record → transcribe (with timestamps) → speak it back with a chosen voice, rate and pitch. The transcript can be edited before speaking.
- **Graceful fallback, never a blank screen.** If the model cannot load (offline, CDN blocked), transcription falls back to the built-in Web Speech API for live recognition, and a demo transcript is always available so every feature can be tried without a microphone.
- **Zero dependencies of its own.** The core logic (`speech.js`: WAV encoding, 16 kHz resampling, SRT export, voice picking) is dependency-free and covered by `node:test` unit tests.

## Features

- Microphone recording (MediaRecorder) or audio file upload — decoded and resampled to 16 kHz in-page
- Whisper tiny transcription with timestamps, auto language detection (en / ja / zh / es / fr / de / ko)
- Live transcription fallback via the Web Speech API when the model is unavailable
- Speech synthesis with voice, language, rate (0.5–2×) and pitch controls
- Transcript export: `.txt`, `.srt` (timestamps), `.json` (segments)
- Recording download as 16-bit PCM `.wav`
- Word count and estimated speaking time
- English UI with a 日本語 toggle

## Usage

1. Open the [live demo](https://shunichi19990314-oss.github.io/browser-ai-speech/).
2. Click **Load model** (downloads ~39 MB once; progress is shown).
3. Click **Start recording**, speak, then **Stop & transcribe** — or upload an audio file.
4. Edit the transcript if needed, then **Speak it** to hear it read back.
5. Export the transcript as `.txt` / `.srt` / `.json`, or download the recording as `.wav`.

No microphone? Click **Use demo transcript** to try the synthesis and export features.

## How it works

```
Record (MediaRecorder / file upload)
  → decodeAudioData → resample to 16 kHz (speech.js)
  → Whisper tiny (Transformers.js, ONNX Runtime Web, WASM)
  → transcript + timestamped segments
  → Speech Synthesis API (voice / rate / pitch)
```

If the model fails to load, `webkitSpeechRecognition` takes over live transcription during recording. Audio never leaves the device in either path.

## Development

```sh
npm test   # node:test, 14 tests
```

`speech.js` is pure and DOM-free so it can be unit-tested in Node; `app.js` wires it to the browser APIs (MediaRecorder, AudioContext, speechSynthesis, Transformers.js).

## License

MIT — see [LICENSE](LICENSE).

---

## 日本語

**ブラウザだけで動く音声認識＋音声合成のパイプラインです。サーバ不要・アップロードなし。**

マイクで録音した音声を、Transformers.js + ONNX Runtime Web で動く本物の Whisper モデル（`Xenova/whisper-tiny`、約39MB）でデバイス内で文字起こしし、その結果を Speech Synthesis API で読み上げます。文字起こし結果は `.txt` / `.srt` / `.json` で書き出せます。

### 新しい点

- クラウドAPIに音声を送るデモが大半の中、**フルサイズの Whisper をブラウザだけで動かす**実装です。
- 録音 → 文字起こし（タイムスタンプ付き）→ 読み上げ、という**一連のパイプライン**を1ページで体験できます。
- モデルが読み込めない場合（オフライン等）は Web Speech API によるライブ文字起こしに切り替わり、デモ用の文字起こしも内蔵しているため、**マイクが無くても全機能を試せます**。

### 使い方

1. [ライブデモ](https://shunichi19990314-oss.github.io/browser-ai-speech/)を開く
2. **Load model** でモデルを読み込む（初回のみ約39MBをダウンロード）
3. **Start recording** で録音して **Stop & transcribe**、または音声ファイルをアップロード
4. 文字起こし結果を編集して **Speak it** で読み上げ
5. `.txt` / `.srt` / `.json` で書き出し、録音は `.wav` でダウンロード可能

### 開発

```sh
npm test   # node:test（14件）
```
