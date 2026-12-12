// What a file becomes before it reaches ZeChat — the desktop's roads, over
// the hub, each on a command of ZeChat's `chat` scope:
//
// - a picture is shrunk here (a phone photo is 4 000 px and 3 MB; the vision
//   model wants neither) and described by ZeChat's vision model;
// - a PDF is read by ZeChat (`pdf_extract_text`), page by page;
// - a .docx or .xlsx is read by ZeChat (`office_extract_text`) — unzipping a
//   stranger's archive is not the page's job;
// - a text file is read here;
// - a recording is transcribed by ZeChat (`speech_transcribe`).
//
// A text too long for the turn goes to ZeChat's short-term memory
// (`agent_offload_text`) and the message carries its reference, as on the
// desktop. The original is also kept in ZeChat's media library when this
// device may write there (`library` scope); without it only that second copy
// is lost, never the message.

export const MAX_ATTACHMENTS = 5;
// The bytes cross the hub as a JSON array — about four characters a byte —
// and the hub closes a connection whose message passes 48 MiB (zehub
// `max_frame_mib`). 10 MB keeps a file well inside that.
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** What reaches a turn from one file, as on the desktop. */
export const MAX_TEXT_CHARS = 50_000;

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|js|mjs|ts|tsx|jsx|py|rs|go|java|kt|swift|c|h|cpp|hpp|cs|rb|php|sh|zsh|bash|ps1|sql|ya?ml|toml|ini|cfg|conf|log|env|tex|srt|vtt|ics|vcf)$/i;
const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|opus|webm|flac|aac)$/i;

/** `image`, `pdf`, `docx`, `xlsx`, `audio`, `text`, or null for a file ZeChat cannot read. */
export function kindOf(file) {
  const name = String(file?.name || "").toLowerCase();
  const type = String(file?.type || "").toLowerCase();
  if (type.startsWith("image/") && !/svg/.test(type)) return "image";
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".docx")) return "docx";
  if (name.endsWith(".xlsx")) return "xlsx";
  if (type.startsWith("audio/") || AUDIO_EXT.test(name)) return "audio";
  if (type.startsWith("text/") || TEXT_EXT.test(name) || /json|xml|yaml|csv|javascript/.test(type)) return "text";
  return null;
}

/** The icon a kind wears in the composer and under the message. */
export const KIND_ICON = { image: "camera", pdf: "doc", docx: "doc", xlsx: "list", audio: "music", text: "doc" };

async function bytesOf(file) {
  return new Uint8Array(await file.arrayBuffer());
}

function base64Of(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Keeps any file in ZeChat's library; returns its `zechat://library/…` reference. */
export async function keepFile(bridge, file) {
  const bytes = Array.from(await bytesOf(file));
  const info = await bridge.invoke("vault_save_attachment", { bytes, name: file.name || "file" });
  return `zechat://library/${encodeURIComponent(info?.name || file.name)}`;
}

/**
 * The text of a document, read by ZeChat or here.
 * @returns {Promise<{ text: string, detail: string, transcript?: boolean }>}
 */
export async function readDocument(bridge, file, kind) {
  if (kind === "pdf") {
    const res = await bridge.invoke("pdf_extract_text", { bytes: Array.from(await bytesOf(file)), maxPages: null });
    const pages = Array.isArray(res?.pages) ? res.pages : [];
    const text = pages
      .map(({ page, text: t }) => `--- Page ${page} ---\n${String(t || "").trim() || "[No selectable text found]"}`)
      .join("\n\n");
    if (!res?.hasText) throw new Error("no selectable text (a scan?) — send the pages as pictures instead");
    return { text, detail: `${res.totalPages ?? pages.length} page(s)` };
  }
  if (kind === "docx" || kind === "xlsx") {
    const res = await bridge.invoke("office_extract_text", { bytes: Array.from(await bytesOf(file)), kind });
    const text = String(res?.text || "");
    if (!text.trim()) throw new Error("no readable content");
    return { text, detail: res?.sheets?.length ? `${res.sheets.length} sheet(s)` : kind.toUpperCase() };
  }
  if (kind === "audio") {
    const bytes = await bytesOf(file);
    const res = await bridge.invoke("speech_transcribe", {
      profileId: null, audioBase64: base64Of(bytes), mimeType: file.type || "audio/mpeg", fileName: file.name || null
    });
    const text = String(typeof res === "string" ? res : res?.text || "").trim();
    if (!text) throw new Error("the recording transcribed to nothing");
    return { text: `[Transcription of the recording "${file.name}"]\n\n${text}`, detail: "transcribed", transcript: true };
  }
  const text = await file.text();
  if (!text.trim()) throw new Error("the file is empty");
  return { text, detail: `${text.length} characters` };
}

export const MAX_EDGE = 1600;
export const JPEG_QUALITY = 0.85;

/** A File/Blob → JPEG base64 (no prefix), longest edge ≤ MAX_EDGE. */
export async function toJpegBase64(file, { maxEdge = MAX_EDGE, quality = JPEG_QUALITY } = {}) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // a transparent PNG becomes a JPEG on white
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

/** Keeps the picture in ZeChat's library; returns the `zechat://library/…` reference. */
export async function keepImage(bridge, imageBase64, baseName = "photo") {
  const bin = atob(imageBase64);
  const bytes = new Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const name = `${String(baseName).replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_") || "photo"}_${stamp}.jpg`;
  const info = await bridge.invoke("vault_save_attachment", { bytes, name });
  return `zechat://library/${info?.name || name}`;
}

/** ZeChat's vision model reads the picture; the description is what the turn gets. */
export async function describeImage(bridge, imageBase64, question) {
  const prompt = question
    ? `The user attached this picture and asks: ${question}\nDescribe what is in it that matters for that, including any text you can read.`
    : "Describe what is in this picture, including any text you can read.";
  return bridge.invoke("agent_describe_image", { profileId: null, imageBase64, prompt, model: null });
}

/**
 * The message ZeChat receives: what the person typed, then one block per
 * attachment — a picture's description, a document's text or where ZeChat
 * stored it, or the reason there is none.
 *
 * @param {string} text
 * @param {Array<{ name: string, kind?: string, description?: string, ref?: string, error?: string,
 *   content?: string, stub?: { ref: string, chars: number, preview: string, note: string }, transcript?: boolean }>} attachments
 */
export function composeMessage(text, attachments = []) {
  const lines = [];
  const pictures = attachments.filter((a) => (a.kind || "image") === "image").length;
  let picture = 0;
  for (const a of attachments) {
    const kind = a.kind || "image";
    if (kind === "image") {
      picture++;
      const head = `Attached picture ${pictures > 1 ? `${picture} ` : ""}(${a.name})`;
      if (a.error) lines.push(`${head}: could not be read — ${a.error}`);
      else {
        const where = a.ref ? `\nKept as ${a.ref}; use the media library to look at it again.` : "";
        lines.push(`${head}, as seen by the vision model — no image is attached to this message:\n${a.description}${where}`);
      }
      continue;
    }
    const what = a.transcript ? `Transcription of the recording "${a.name}"` : `Attached file "${a.name}"`;
    const library = a.ref ? ` The original is in the media library as ${a.ref}.` : "";
    if (a.error) lines.push(`[${what}: could not be read — ${a.error}]`);
    else if (a.stub) lines.push(`[${what} — ${a.stub.chars} characters, stored as ${a.stub.ref}.${library}\nPreview:\n${a.stub.preview}\n\n${a.stub.note}]`);
    else lines.push(`[${what} — full content included below, nothing to fetch for this turn.${library}\n\`\`\`\n${a.content}\n\`\`\`]`);
  }
  if (!lines.length) return text;
  return `${text}\n\n---\n${lines.join("\n\n")}`;
}

/**
 * The work a file needs before any message, done the moment it is attached
 * rather than when Send is pressed: a picture shrunk and kept in the library,
 * a document read (and kept). Only what depends on the message — a picture's
 * description answers the question typed with it — is left for the send.
 * `onStage(stage)` follows it: `compressing` (a picture), `uploading`, `ready`,
 * `failed`. Never rejects: a failure is carried as `error`.
 *
 * @returns {Promise<{ image?: string, ref?: string|null, doc?: object, error?: string }>}
 */
export async function prepareAttachment(bridge, file, kind, { onStage = () => {}, shrink = toJpegBase64 } = {}) {
  const out = { ref: null };
  try {
    if (kind === "image") {
      onStage("compressing");
      out.image = await shrink(file);
      onStage("uploading");
      // Non-fatal: without the library copy the agent loses only its second look.
      out.ref = await keepImage(bridge, out.image, file.name || "photo").catch(() => null);
    } else {
      onStage("uploading");
      const [doc, ref] = await Promise.all([
        readDocument(bridge, file, kind),
        keepFile(bridge, file).catch(() => null),
      ]);
      out.doc = doc;
      out.ref = ref;
    }
    onStage("ready");
  } catch (err) {
    out.error = err?.message || String(err);
    onStage("failed");
  }
  return out;
}
