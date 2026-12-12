// Files in ZeChat's media library, from the browser.
//
// A reply names a library file as `zechat://library/<name>` — a PDF the agent
// wrote, a spreadsheet, a chart. The bytes live at home; the page asks ZeChat
// for the file's path (`vault_attachment_path`), then for its bytes
// in slices (`asset_read_range`, at most 4 MB a call, refusing anything outside
// ZeChat's data folder), so a file of any size arrives without one giant
// message. A ZeChat too old to know that command answers "unknown command",
// and the page falls back to `asset_read` (whole file, 32 MB cap). Both sit in
// ZeChat's `library` scope.

const PREFIX = "zechat://library/";

/** `zechat://library/<name>` → `{ ref, name }`, or null for anything else. */
export function libraryFile(href) {
  const clean = String(href || "").trim().replace(/\\_/g, "_");
  if (!clean.toLowerCase().startsWith(PREFIX)) return null;
  let name;
  try { name = decodeURIComponent(clean.slice(PREFIX.length).split(/[?#]/)[0]); }
  catch { return null; }
  // A name, never a path: the library is flat.
  if (!name || name.includes("/") || name.includes("\\") || name.includes("..")) return null;
  return { ref: `${PREFIX}${encodeURIComponent(name)}`, name };
}

/** Bytes one slice asks for; ZeChat caps a slice at the same 4 MB. */
export const SLICE_BYTES = 4 * 1024 * 1024;

const decode = (base64) => Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));

/**
 * A data-folder file's bytes, fetched in slices: `{ parts, mimeType }`, where
 * `parts` are the Uint8Array slices in order (a Blob takes them as they are,
 * so the file is never copied into one buffer here).
 */
export async function readAsset(bridge, path) {
  let first;
  try {
    first = await bridge.invoke("asset_read_range", { path, offset: 0, length: SLICE_BYTES });
  } catch (e) {
    if (!/unknown command/i.test(String(e?.message || e))) throw e;
    const { base64, mimeType } = await bridge.invoke("asset_read", { path }) || {};
    if (typeof base64 !== "string") throw new Error("ZeChat returned no file");
    return { parts: [decode(base64)], mimeType };
  }
  if (typeof first?.base64 !== "string") throw new Error("ZeChat returned no file");
  const parts = [decode(first.base64)];
  let offset = parts[0].length;
  let slice = first;
  while (!slice.done) {
    slice = await bridge.invoke("asset_read_range", { path, offset, length: SLICE_BYTES });
    const bytes = decode(slice?.base64 ?? "");
    // A slice that brings nothing while the file is not done would loop forever.
    if (!bytes.length && !slice?.done) throw new Error("ZeChat stopped sending the file");
    parts.push(bytes);
    offset += bytes.length;
  }
  if (typeof first.size === "number" && offset !== first.size) throw new Error("the file changed while it was being read");
  return { parts, mimeType: first.mimeType };
}

/** The file's bytes, as a Blob of the type ZeChat reports. */
export async function fetchLibraryFile(bridge, file) {
  const path = await bridge.invoke("vault_attachment_path", { name: file.name });
  if (!path) throw new Error("it is no longer in ZeChat's library");
  const { parts, mimeType } = await readAsset(bridge, path);
  const type = mimeType || "application/octet-stream";
  return { blob: new Blob(parts, { type }), mimeType: type };
}

/** Hands a Blob to the browser as a download named `name`. */
export function saveBlob(blob, name, doc = document) {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
