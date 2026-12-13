import { installWallpaperPanel } from "./panel.js";

const fragment = location.hash.slice(1);
const token = /^[a-f0-9]{64}$/.test(fragment) ? fragment : sessionStorage.getItem("bd2-library-token") || "";
if (/^[a-f0-9]{64}$/.test(token)) sessionStorage.setItem("bd2-library-token", token);
history.replaceState(null, "", location.pathname);
const connection = document.getElementById("connection");
const controller = new AbortController();
const clientId = crypto.randomUUID();
const handlers = new Map();
const cleanups = [];
const store = new Map();
let view, state = { selection: { characterId: "", version: "r18" }, animation: { loading: false, available: [], idles: [], current: "", idle: "", motion: "", hasMotion: false }, visual: {} };
let disconnected = false;
let resizeTimer;
function status(message) {
  connection.hidden = false;
  connection.replaceChildren(document.createTextNode(message));
}
function update(snapshot) {
  if (!snapshot) return;
  state = snapshot;
  view?.syncState?.();
}
async function request(route, input) {
  if (disconnected) throw new Error("连接已断开，请从 Codex 重新打开素材库。");
  const response = await fetch(route, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input), signal: controller.signal
  });
  let result;
  try { result = await response.json(); } catch { throw new Error("素材库连接中断"); }
  if (!response.ok || result.error) throw new Error(result.error || `HTTP ${response.status}`);
  return result.value;
}
const call = (method, args = {}) => request("/rpc", { method, args });
const action = (kind, args = {}) => request("/action", { kind, args });
const player = {
  id: "bd2-wallpaper-community",
  selection: () => state.selection,
  animationState: () => state.animation,
  animations: () => state.animation.available,
  visualSettings: () => state.visual,
  title: () => "",
  loadCharacter: args => action("loadCharacter", args),
  clearCharacter: () => { action("clearCharacter").catch(error => status(error.message)); },
  async applyLayers() {
    await action("applyLayers");
    return call("getLayers", { metadataOnly: true });
  },
  onPreviewFrame: () => () => {}
};
const ctx = {
  config: {},
  storage: { get: (key, fallback) => store.has(key) ? store.get(key) : fallback, set: (key, value) => store.set(key, value) },
  effect(fn) { const cleanup = fn(); if (typeof cleanup === "function") cleanups.push(cleanup); },
  listen(target, name, handler) { target.addEventListener(name, handler); cleanups.push(() => target.removeEventListener(name, handler)); },
  setTimeout(fn, ms) { const id = setTimeout(fn, ms); return () => clearTimeout(id); },
  setInterval(fn, ms) { const id = setInterval(fn, ms); return () => clearInterval(id); },
  registerSidePanel(definition) { definition.render({ container: document.getElementById("app") }); return { open() {} }; },
  registerNavEntry() {},
  registerCommand() {},
  backend: {
    call,
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(handler);
      return () => handlers.get(name)?.delete(handler);
    }
  }
};
async function connect() {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("窗口授权已失效，请从 Codex 重新打开素材库。");
  const response = await fetch("/events", { headers: { Authorization: `Bearer ${token}`, "X-BD2-Window-Client": clientId }, signal: controller.signal });
  if (!response.ok || !response.body) throw new Error("无法连接素材库，请从 Codex 重新打开。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Codex 后端已断开，请关闭此窗口并从 Codex 重新打开素材库。");
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        if (!event.startsWith("data: ")) continue;
        const { name, data } = JSON.parse(event.slice(6));
        if (name === "initial") {
          if (!view) {
            update(data.snapshot);
            installWallpaperPanel(ctx, player, { mode: "library-window", tab: data.tab, onReady(value) { view = value; } });
          } else update(data.snapshot);
          connection.hidden = true;
        } else if (name === "state") update(data);
        else if (name === "show") { view?.show(data.tab); window.focus(); }
        else handlers.get(name)?.forEach(handler => handler(data));
      }
    }
  } finally { reader.releaseLock(); }
}
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => request("/bounds", { width: outerWidth, height: outerHeight }).catch(error => status(error.message)), 400);
});
window.addEventListener("pagehide", () => {
  clearTimeout(resizeTimer);
  fetch("/closed", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ clientId }), keepalive: true }).catch(() => {});
  controller.abort();
  cleanups.reverse().forEach(cleanup => cleanup());
  handlers.clear();
});
connect().catch(error => {
  if (controller.signal.aborted) return;
  disconnected = true;
  status(error.message || "素材库连接已断开，请从 Codex 重新打开。");
  document.querySelectorAll("#app button,#app input").forEach(node => { node.disabled = true; });
});
