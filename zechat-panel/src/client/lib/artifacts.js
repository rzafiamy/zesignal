// Portable library references used by generated images and charts. The hub
// sends the reference as text; the browser resolves its bytes separately.
import { readAsset } from "./library.js";

const IMAGE_REF = /!\[([^\]]*)\]\((zechat:\/\/library\/[^\s)]+)\)/g;
const BARE_REF = /zechat:\/\/library\/[^\s)\]<>]+/g;

export function imageArtifact(ref, title = "Generated image") {
  const clean = String(ref || "").replace(/\\_/g, "_");
  if (!clean.startsWith("zechat://library/")) return null;
  let name;
  try { name = decodeURIComponent(clean.slice("zechat://library/".length)); }
  catch { return null; }
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..") || !/\.(?:png|jpe?g|webp|gif|svg)$/i.test(name)) return null;
  return { ref: `zechat://library/${encodeURIComponent(name)}`, name, title: String(title || "Generated image") };
}

export function imageFromEvent(event) {
  const payload = event?.payload;
  const image = imageArtifact(payload?.ref, payload?.title);
  return payload?.sessionId && image ? { sessionId: payload.sessionId, image } : null;
}

export function imagesInText(text) {
  const found = new Map();
  for (const match of String(text || "").matchAll(IMAGE_REF)) {
    const image = imageArtifact(match[2], match[1]);
    if (image) found.set(image.ref, image);
  }
  for (const match of String(text || "").matchAll(BARE_REF)) {
    const image = imageArtifact(match[0]);
    if (image && !found.has(image.ref)) found.set(image.ref, image);
  }
  return [...found.values()];
}

export function appendImageRefs(text, artifacts) {
  let answer = String(text || "");
  const present = new Set(imagesInText(answer).map((a) => a.ref));
  for (const item of artifacts || []) {
    const image = imageArtifact(item.ref, item.title);
    if (!image || present.has(image.ref)) continue;
    present.add(image.ref);
    const alt = image.title.replace(/[\[\]\n]/g, " ");
    answer += `${answer.trim() ? "\n\n" : ""}![${alt}](${image.ref})`;
  }
  return answer;
}

export function withoutImageRefs(text) {
  return String(text || "").replace(IMAGE_REF, (_, alt, ref) => imageArtifact(ref, alt) ? "" : _).trim();
}

/** Ask ZeChat for the library path, then stream its bytes through the hub. */
export async function fetchImageArtifact(bridge, ref, toUrl = (bytes, mimeType) => URL.createObjectURL(new Blob([bytes], { type: mimeType }))) {
  const image = imageArtifact(ref);
  if (!image) throw new Error("Invalid image reference.");
  const path = await bridge.invoke("vault_attachment_path", { name: image.name });
  if (!path) throw new Error("The image is no longer in ZeChat's library.");
  const { parts, mimeType } = await readAsset(bridge, path);
  if (!mimeType?.startsWith("image/") || !parts.some((p) => p.length)) throw new Error("The library did not return an image.");
  const bytes = parts.length === 1 ? parts[0] : new Uint8Array(await new Blob(parts).arrayBuffer());
  return toUrl(bytes, mimeType);
}

/** Apply locally recorded artifacts to ZeChat's canonical JSON transcript. */
export function mergeImagesIntoTranscript(raw, marks) {
  const source = String(raw || "");
  const frontEnd = source.indexOf("\n---\n", 4);
  const data = /\n## Data\n\n```json\n([\s\S]*?)\n```\s*$/.exec(source);
  if (frontEnd < 0 || !data) return null;
  let turns;
  try { turns = JSON.parse(data[1]); } catch { return null; }
  if (!Array.isArray(turns)) return null;
  let ordinal = 0;
  const lastAssistant = turns.findLastIndex((t) => t?.role === "assistant");
  let changed = false;
  for (const [index, turn] of turns.entries()) {
    if (turn?.role !== "assistant" || typeof turn.content !== "string") continue;
    if (!turn.content.trim() && index !== lastAssistant) continue;
    ordinal++;
    const next = appendImageRefs(turn.content, (marks || []).filter((m) => m.ordinal === ordinal));
    if (next !== turn.content) { turn.content = next; changed = true; }
  }
  if (!changed) return null;
  const sections = turns
    .filter((t) => t?.role === "user" || t?.role === "assistant")
    .map((t) => `## ${t.role === "user" ? "You" : "Assistant"}\n\n${String(t.content || "").trim()}`)
    .filter((s) => !/\n\n$/.test(s));
  return `${source.slice(0, frontEnd + 5)}\n${sections.join("\n\n")}\n\n## Data\n\n\`\`\`json\n${JSON.stringify(turns, null, 2)}\n\`\`\`\n`;
}
