// Voice, both ways: a reply read aloud, and a question dictated.
//
// Both go through ZeChat — `speech_synthesize` and `speech_transcribe`
// resolve the provider and its key on ZeChat's side, because what this
// browser holds is a masked copy of the settings and could only hand back
// the mask. When ZeChat cannot (no provider, no TTS model, the hub is away)
// the reply is still read, by the browser's own voice, which sends nothing
// anywhere. Dictation has no such fallback: the transcript comes from the
// provider or not at all, and the composer says so.

export const ASR_SAMPLE_RATE = 16000;

/**
 * Markdown → something a voice can say. Code is named, not spelled;
 * links keep their text; cards keep their body; symbols and emphasis go.
 */
export function stripForSpeech(markdown) {
  let s = String(markdown ?? "").replace(/\r\n/g, "\n");
  s = s.replace(/```[\w:-]*\n([\s\S]*?)```/g, (_, body) => (/^\s*\{/.test(body) ? " " : ` ${body.replace(/^[a-z]+:\s*.*$/gim, "").replace(/^---$/gm, "")} `));
  s = s.replace(/`([^`]+)`/g, "$1");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, "");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  s = s.replace(/^\s*>\s?/gm, "");
  s = s.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/gm, "");
  s = s.replace(/^\s*[-*+]\s+/gm, "");
  s = s.replace(/^[ \t]*\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/gm, "");
  s = s.replace(/^[ \t]*\|.*\|[ \t]*$/gm, (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).join(", "));
  s = s.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, "");
  s = s.replace(/(\*\*|__)(.*?)\1/g, "$2").replace(/(\*|_)(.*?)\1/g, "$2").replace(/~~(.*?)~~/g, "$1");
  s = s.replace(/[#*_~>|`]/g, "");
  return s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
}

function base64ToBlob(b64, mime) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || "audio/wav" });
}

/**
 * Reads `text` aloud. Resolves when playback ends or is stopped; `onState`
 * hears "loading" → "playing" → "done", with `source` "provider" or "local".
 * Returns a handle whose `stop()` ends playback.
 */
// The last few syntheses, by text: a second tap on the same reply plays at once
// instead of asking the provider again.
const spoken = new Map();
const SPOKEN_MAX = 8;
let silence = "";

/**
 * An audio element unlocked by the tap that asked for speech. iOS lets an
 * element play only from inside a user gesture; synthesis answers seconds
 * later, outside it, and a fresh `new Audio().play()` then is refused — the
 * tap did nothing and had to be repeated. Playing a blip of silence now, in
 * the gesture, lets the same element play the real audio when it arrives.
 */
function primedAudio() {
  if (typeof Audio !== "function") return null;
  const el = new Audio();
  try {
    silence ||= URL.createObjectURL(encodeWav(new Float32Array(160)));
    el.src = silence;
    el.play()?.catch?.(() => {});
  } catch { /* priming is best effort */ }
  return el;
}

export function speak(bridge, text, { onState, signal } = {}) {
  const say = stripForSpeech(text);
  let audio = say ? primedAudio() : null;
  let utter = null;
  let stopped = false;
  const state = (s, source, detail) => onState?.(s, source, detail);

  const local = () =>
    new Promise((resolve) => {
      const synth = globalThis.speechSynthesis;
      if (!synth || !say) return resolve(false);
      utter = new SpeechSynthesisUtterance(say);
      utter.onend = utter.onerror = () => resolve(true);
      state("playing", "local");
      synth.speak(utter);
    });

  const run = (async () => {
    if (!say) return state("done");
    state("loading", "provider");
    let blob = spoken.get(say) || null;
    if (!blob && bridge) {
      try {
        const out = await bridge.invoke("speech_synthesize", { profileId: null, text: say, voice: null });
        const b64 = out?.audioBase64 || out?.audio_base64 || "";
        if (b64) blob = base64ToBlob(b64, out?.mimeType || out?.mime_type);
      } catch {
        blob = null; // the provider could not — the browser's voice will
      }
      if (blob) {
        spoken.delete(say);
        spoken.set(say, blob);
        if (spoken.size > SPOKEN_MAX) spoken.delete(spoken.keys().next().value);
      }
    }
    if (stopped) return state("done");
    if (blob) {
      const refused = await new Promise((resolve) => {
        const url = URL.createObjectURL(blob);
        audio ||= new Audio();
        const end = (err) => {
          URL.revokeObjectURL(url);
          resolve(err || null);
        };
        audio.onended = () => end();
        audio.onerror = () => end(audio?.error?.message || "the audio could not be decoded");
        audio.src = url;
        state("playing", "provider");
        audio.play().catch((err) => end(err?.name === "NotAllowedError" ? "the browser blocked playback — tap again" : err?.message || String(err)));
      });
      if (refused && !stopped) return state("error", "provider", refused);
    } else {
      await local();
    }
    state("done");
  })();

  const handle = {
    done: run,
    stop() {
      stopped = true;
      if (audio) {
        audio.pause();
        audio.onended?.();
        audio.onended = audio.onerror = null;
        audio = null;
      }
      if (utter) globalThis.speechSynthesis?.cancel();
    },
  };
  signal?.addEventListener("abort", handle.stop, { once: true });
  return handle;
}

/* ---- dictation --------------------------------------------------------- */

/**
 * Any recording the browser made → 16 kHz mono 16-bit WAV, the one format
 * every transcription server accepts (the desktop app learnt this the hard
 * way; see src/modules/audio.js).
 */
export async function toWav16k(blob) {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Ctx || !Offline) throw new Error("this browser cannot decode audio");
  const decoder = new Ctx();
  let decoded;
  try {
    decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
  } finally {
    decoder.close?.();
  }
  const frames = Math.max(1, Math.ceil(decoded.duration * ASR_SAMPLE_RATE));
  const offline = new Offline(1, frames, ASR_SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const mono = (await offline.startRendering()).getChannelData(0);
  return encodeWav(mono, ASR_SAMPLE_RATE);
}

/** PCM float samples → a WAV Blob. Pure; the tests call it directly. */
export function encodeWav(samples, sampleRate = ASR_SAMPLE_RATE) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Starts recording from the microphone. The returned handle's `stop()`
 * resolves to the transcript from ZeChat's provider. `onLevel` gets a 0–1
 * loudness a few times a second, for the pulsing button.
 */
export async function startDictation(bridge, { onLevel } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("no microphone access in this browser");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const rec = new MediaRecorder(stream);
  const chunks = [];
  rec.ondataavailable = (e) => e.data?.size && chunks.push(e.data);
  const stopped = new Promise((resolve) => (rec.onstop = resolve));
  rec.start(250);

  let meterTimer = null;
  let ac = null;
  if (onLevel) {
    try {
      ac = new (globalThis.AudioContext || globalThis.webkitAudioContext)();
      const an = ac.createAnalyser();
      an.fftSize = 512;
      ac.createMediaStreamSource(stream).connect(an);
      const data = new Uint8Array(an.frequencyBinCount);
      meterTimer = setInterval(() => {
        an.getByteTimeDomainData(data);
        let sum = 0;
        for (const x of data) sum += (x - 128) ** 2;
        onLevel(Math.min(1, Math.sqrt(sum / data.length) / 40));
      }, 80);
    } catch { /* no meter, still a recording */ }
  }

  const teardown = () => {
    clearInterval(meterTimer);
    ac?.close?.();
    stream.getTracks().forEach((t) => t.stop());
  };
  return {
    async stop() {
      if (rec.state !== "inactive") rec.stop();
      await stopped;
      teardown();
      const raw = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
      if (!raw.size) return "";
      const wav = await toWav16k(raw);
      const audioBase64 = await blobToBase64(wav);
      return bridge.invoke("speech_transcribe", { profileId: null, audioBase64, mimeType: "audio/wav", fileName: "dictation.wav" });
    },
    cancel() {
      if (rec.state !== "inactive") rec.stop();
      teardown();
    },
  };
}
