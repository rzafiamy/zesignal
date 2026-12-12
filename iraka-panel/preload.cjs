// Iraka's panel: its only way out is ZeSignal's main process (app/iraka.main.ts),
// which holds the link to ZeCortex and Signal's data.
const { contextBridge, ipcRenderer } = require("electron");

const CHANNELS = new Set(["iraka:event", "iraka:status", "iraka:view", "iraka:draft", "iraka:thread"]);

contextBridge.exposeInMainWorld("iraka", {
  invoke: (cmd, args) => ipcRenderer.invoke("iraka:invoke", cmd, args),
  status: () => ipcRenderer.invoke("iraka:status"),
  view: () => ipcRenderer.invoke("iraka:view"),
  insert: (text) => ipcRenderer.invoke("iraka:insert", text),
  close: () => ipcRenderer.invoke("iraka:close"),
  on(channel, fn) {
    if (!CHANNELS.has(channel)) return () => {};
    const handler = (_event, data) => fn(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  },
});
