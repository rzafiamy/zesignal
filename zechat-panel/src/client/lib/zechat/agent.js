// The client's stand-in for the desktop's modules/agent.js.
//
// lib/zechat/assist.js (copied from the desktop for `normalizeNext`, which the
// renderer's follow-up chips use) lazy-imports agent.js for its model-backed
// tasks. This client runs none of them; the file exists so the import resolves.
export async function complete() {
  throw new Error("Assist tasks do not run in the web client.");
}
