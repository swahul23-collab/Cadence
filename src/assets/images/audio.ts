// Long-running Web Audio utilities engineered for 5+ hours of continuous use:
// - Single reused AudioContext instances (no browser context limit exhaustion)
// - Bounded PCM utterance buffer (max 30s) so memory stays flat forever
// - Gapless 24kHz scheduled playback with instant barge-in cancellation
// - Pure RMS voice-activity detection + silence gate

export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;
const MAX_UTTERANCE_SECONDS = 30;
const MAX_UTTERANCE_SAMPLES = INPUT_SAMPLE_RATE * MAX_UTTERANCE_SECONDS;

export function float32ToInt16(float32: Float32Array): Int16Array {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16;
}

export function arrayBufferToBase64(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

export function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
}

export function resampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outputLength = Math.round(input.length / ratio);
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[idx + 1] ?? a;
    output[i] = a + (b - a) * frac;
  }
  return output;
}

export function encodeWavBase64(pcmChunks: Int16Array[], sampleRate = INPUT_SAMPLE_RATE): {
  base64: string;
  durationSeconds: number;
} {
  let totalSamples = 0;
  for (const chunk of pcmChunks) totalSamples += chunk.length;

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (const chunk of pcmChunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }

  return {
    base64: arrayBufferToBase64(buffer),
    durationSeconds: totalSamples / sampleRate,
  };
}

/**
 * Bounded collector keeping at most 30 seconds of 16kHz PCM so a 5-hour session
 * never accumulates unbounded memory.
 */
export class UtteranceBuffer {
  private chunks: Int16Array[] = [];
  private sampleCount = 0;
  private speechSamples = 0;

  push(chunk: Int16Array, isSpeech: boolean): void {
    this.chunks.push(chunk);
    this.sampleCount += chunk.length;
    if (isSpeech) {
      this.speechSamples += chunk.length;
    }
    while (this.sampleCount > MAX_UTTERANCE_SAMPLES && this.chunks.length > 1) {
      const dropped = this.chunks.shift();
      if (dropped) {
        this.sampleCount -= dropped.length;
      }
    }
  }

  get durationSeconds(): number {
    return this.sampleCount / INPUT_SAMPLE_RATE;
  }

  get hasMeaningfulSpeech(): boolean {
    return this.speechSamples >= INPUT_SAMPLE_RATE * 0.45 && this.sampleCount >= INPUT_SAMPLE_RATE * 0.6;
  }

  flush(): { base64: string; durationSeconds: number } | null {
    if (!this.hasMeaningfulSpeech) {
      this.clear();
      return null;
    }
    const encoded = encodeWavBase64(this.chunks, INPUT_SAMPLE_RATE);
    this.clear();
    return encoded;
  }

  clear(): void {
    this.chunks = [];
    this.sampleCount = 0;
    this.speechSamples = 0;
  }
}

/**
 * Reused gapless 24kHz PCM player for Gemini Live responses.
 */
export class LiveAudioPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));

  ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === "closed") {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx({ sampleRate: OUTPUT_SAMPLE_RATE });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.72;
      this.analyser.connect(this.ctx.destination);
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  enqueuePcmBase64(base64: string): void {
    const ctx = this.ensureContext();
    const int16 = base64ToInt16(base64);
    if (int16.length === 0) return;

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 0x8000;
    }

    const buffer = ctx.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (this.analyser) {
      source.connect(this.analyser);
    } else {
      source.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    if (this.nextStartTime < now + 0.02) {
      this.nextStartTime = now + 0.03;
    }
    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      source.disconnect();
      this.activeSources.delete(source);
    };
  }

  interrupt(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
  }

  get isPlaying(): boolean {
    if (!this.ctx) return false;
    return this.activeSources.size > 0 || this.nextStartTime > this.ctx.currentTime + 0.04;
  }

  getOutputLevel(): number {
    if (!this.analyser || !this.isPlaying) return 0;
    this.analyser.getByteFrequencyData(this.freqData);
    let sum = 0;
    for (let i = 0; i < this.freqData.length; i++) {
      sum += this.freqData[i];
    }
    return Math.min(1, sum / (this.freqData.length * 140));
  }

  getFrequencyBins(): number[] {
    if (!this.analyser || !this.isPlaying) return [];
    this.analyser.getByteFrequencyData(this.freqData);
    return Array.from(this.freqData.slice(0, 32)).map((v) => v / 255);
  }

  destroy(): void {
    this.interrupt();
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close();
    }
    this.ctx = null;
    this.analyser = null;
  }
}

let sharedTtsCtx: AudioContext | null = null;
let activeTtsSource: AudioBufferSourceNode | null = null;
let sharedFallbackAudio: HTMLAudioElement | null = null;
let sharedFallbackUrl: string | null = null;
let currentPlayToken = 0;

const ttsCache = new Map<string, ArrayBuffer>();
const MAX_TTS_CACHE = 40;

function getTtsAudioContext(): AudioContext {
  if (!sharedTtsCtx || sharedTtsCtx.state === "closed") {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedTtsCtx = new Ctx();
  }
  return sharedTtsCtx;
}

/**
 * Call synchronously inside a click handler before any await so browsers/iframes
 * keep audio unlocked after async TTS network fetches.
 */
export function unlockPlaybackAudio(): void {
  try {
    const ctx = getTtsAudioContext();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    // Play a 1-sample silent buffer to guarantee unlock on iOS/Chrome iframes
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // ignore unlock errors
  }
}

export function stopAnyPlayback(): void {
  currentPlayToken += 1;
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // ignore
  }
  if (activeTtsSource) {
    try {
      activeTtsSource.onended = null;
      activeTtsSource.stop();
      activeTtsSource.disconnect();
    } catch {
      // already stopped
    }
    activeTtsSource = null;
  }
  if (sharedFallbackAudio) {
    try {
      sharedFallbackAudio.pause();
      sharedFallbackAudio.removeAttribute("src");
      sharedFallbackAudio.load();
    } catch {
      // ignore
    }
    sharedFallbackAudio = null;
  }
  if (sharedFallbackUrl) {
    try {
      URL.revokeObjectURL(sharedFallbackUrl);
    } catch {
      // ignore
    }
    sharedFallbackUrl = null;
  }
}

function speakWithDeviceVoice(
  text: string,
  accent: string,
  slow: boolean,
  token: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      reject(new Error("Audio playback is temporarily rate-limited. Please try again in a moment."));
      return;
    }
    if (token !== currentPlayToken) {
      resolve();
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const targetPrefix = accent.toLowerCase().includes("british")
      ? "en-GB"
      : accent.toLowerCase().includes("indian")
        ? "en-IN"
        : "en-US";
    const voices = synth.getVoices();
    const exact = voices.find((v) => v.lang.toLowerCase() === targetPrefix.toLowerCase());
    const fallback = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
    if (exact || fallback) {
      utter.voice = exact || fallback || null;
    }
    utter.lang = targetPrefix;
    utter.rate = slow ? 0.78 : 0.96;
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    setTimeout(() => {
      if (token === currentPlayToken) {
        try {
          synth.speak(utter);
        } catch {
          resolve();
        }
      } else {
        resolve();
      }
    }, 25);
  });
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function dataUrlToArrayBuffer(dataUrl: string): { buffer: ArrayBuffer; mimeType: string } {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Invalid audio data.");
  }
  const header = dataUrl.slice(0, commaIdx);
  const match = header.match(/data:([^;]+)/);
  const mimeType = match ? match[1] : "audio/wav";
  return {
    buffer: base64ToArrayBuffer(dataUrl.slice(commaIdx + 1)),
    mimeType,
  };
}

async function playArrayBuffer(
  sourceBuffer: ArrayBuffer,
  mimeType: string,
  token: number,
): Promise<void> {
  if (token !== currentPlayToken) return;

  // Primary path: Web Audio API on the synchronously unlocked AudioContext
  try {
    const ctx = getTtsAudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    // Clone buffer because decodeAudioData detaches its input ArrayBuffer
    const copy = sourceBuffer.slice(0);
    const decoded = await ctx.decodeAudioData(copy);
    if (token !== currentPlayToken) return;

    await new Promise<void>((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = decoded;
      src.connect(ctx.destination);
      activeTtsSource = src;
      src.onended = () => {
        src.disconnect();
        if (activeTtsSource === src) activeTtsSource = null;
        resolve();
      };
      src.start(0);
    });
    return;
  } catch {
    // Fallback to Blob URL HTMLAudioElement if Web Audio decoding fails
  }

  if (token !== currentPlayToken) return;

  const blob = new Blob([sourceBuffer.slice(0)], { type: mimeType || "audio/wav" });
  const blobUrl = URL.createObjectURL(blob);
  sharedFallbackUrl = blobUrl;

  const audio = new Audio(blobUrl);
  sharedFallbackAudio = audio;

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      if (sharedFallbackAudio === audio) sharedFallbackAudio = null;
      if (sharedFallbackUrl === blobUrl) {
        URL.revokeObjectURL(blobUrl);
        sharedFallbackUrl = null;
      }
    };
    audio.onended = () => {
      cleanup();
      resolve();
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error("Browser could not play the audio clip."));
    };
    audio.play().catch((err) => {
      cleanup();
      reject(err);
    });
  });
}

export async function playModelTts(params: {
  text: string;
  voice: string;
  accent: string;
  slow?: boolean;
  onStatus?: (status: "loading" | "playing") => void;
}): Promise<void> {
  // Unlock immediately while still inside the user's click event
  unlockPlaybackAudio();
  stopAnyPlayback();
  const token = currentPlayToken;

  const cleanText = params.text.trim().replace(/^["'“”]+|["'“”]+$/g, "");
  if (!cleanText) return;

  const cacheKey = `${params.voice}|${params.accent}|${params.slow ? "1" : "0"}|${cleanText.toLowerCase()}`;
  let audioBuffer = ttsCache.get(cacheKey);

  if (!audioBuffer) {
    params.onStatus?.("loading");
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: cleanText,
        voice: params.voice,
        accent: params.accent,
        slow: params.slow,
      }),
    });
    if (res.status === 429 || res.status === 503) {
      // Keep single-word & sentence pronunciation playable even under temporary rate limits
      params.onStatus?.("playing");
      await speakWithDeviceVoice(cleanText, params.accent, Boolean(params.slow), token);
      return;
    }
    const json = await res.json();
    if (!res.ok || !json.audio) {
      throw new Error(json.error || "Unable to generate audio.");
    }
    if (token !== currentPlayToken) return;
    audioBuffer = base64ToArrayBuffer(json.audio);
    if (ttsCache.size >= MAX_TTS_CACHE) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(cacheKey, audioBuffer);
  }

  params.onStatus?.("playing");
  await playArrayBuffer(audioBuffer, "audio/wav", token);
}

export async function playDataUrl(dataUrl: string): Promise<void> {
  unlockPlaybackAudio();
  stopAnyPlayback();
  const token = currentPlayToken;
  const { buffer, mimeType } = dataUrlToArrayBuffer(dataUrl);
  await playArrayBuffer(buffer, mimeType, token);
}
