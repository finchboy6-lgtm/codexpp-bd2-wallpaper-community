import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

export const LIBRARY_OPERATIONS = new Set([
  "listLibrary", "getLibraryImage", "getLayers", "applyLibraryImage",
  "deleteLibraryItems", "importLayerData", "clearLayer", "openLibraryFolder",
  "listBd2Characters", "getCharacterIcon", "getOnlineCharacterPreview", "saveOnlineCharacterPreview",
  "loadBd2Assets",
  "listHiddenOnlineCharacters", "hideOnlineCharacters", "restoreOnlineCharacters"
]);
const ACTIONS = new Set(["loadCharacter", "clearCharacter", "applyLayers"]);
export function normalizeWindowBounds(value = {}) {
  return {
    width: Math.max(480, Math.min(3840, Math.round(Number(value.width) || 1000))),
    height: Math.max(480, Math.min(2160, Math.round(Number(value.height) || 1000)))
  };
}

// No browser profile, file path, or command is accepted from an HTTP request.
export function createLibraryWindowServer({ api, emit, root, assets, launch, onError = () => {} }) {
  const token = crypto.randomBytes(32).toString("hex");
  const clients = new Set();
  const pending = new Map();
  const boundsPath = path.join(root, "artifacts", "library-window-bounds.json");
  const profile = path.join(root, "artifacts", "library-window-profile");
  let server, starting, address, opening, launchedAt = 0, snapshot = null, tab = "local";
  let boundsWrites = Promise.resolve();
  const publish = (name, data) => {
    const line = `data: ${JSON.stringify({ name, data })}\n\n`;
    for (const response of clients) response.write(line);
  };
  const json = (response, status, data) => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify(data));
  };
  const requestAction = (kind, args) => {
    if (!ACTIONS.has(kind)) throw new Error("Unsupported player action");
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("Codex 壁纸未响应，请打开 Codex 壁纸面板后重试。"));
      }, 45000);
      timeout.unref?.();
      pending.set(requestId, { resolve, reject, timeout });
      emit?.("libraryWindowAction", { requestId, kind, args });
    });
  };
  async function body(request) {
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 24 * 1024 * 1024) throw new Error("Request is too large");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  async function handle(request, response) {
    if (request.headers.host !== address?.host || !["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress)) {
      return json(response, 403, { error: "Invalid host" });
    }
    if (request.headers.origin && request.headers.origin !== address.origin) return json(response, 403, { error: "Invalid origin" });
    const pathname = new URL(request.url, address.origin).pathname;
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; connect-src 'self'; font-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (request.method === "GET" && ["/", "/library-window.bundle.js"].includes(pathname)) {
      const name = pathname === "/" ? "library-window.html" : "library-window.bundle.js";
      const data = await fs.readFile(path.join(assets(), name));
      response.writeHead(200, { "Content-Type": pathname === "/" ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
      return response.end(data);
    }
    const authorization = Buffer.from(String(request.headers.authorization || ""));
    const expected = Buffer.from(`Bearer ${token}`);
    if (authorization.length !== expected.length || !crypto.timingSafeEqual(authorization, expected)) return json(response, 401, { error: "Unauthorized" });
    if (request.method === "GET" && pathname === "/events") {
      // A single app owns the stream. A reconnected page replaces the old reader.
      for (const old of clients) old.end();
      clients.clear();
      response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      response.windowClientId = String(request.headers["x-bd2-window-client"] || "");
      clients.add(response);
      response.write(`data: ${JSON.stringify({ name: "initial", data: { snapshot, tab } })}\n\n`);
      const heartbeat = setInterval(() => response.write(": connected\n\n"), 20000);
      heartbeat.unref?.();
      response.on("close", () => {
        clearInterval(heartbeat);
        clients.delete(response);
        if (!clients.size) {
          launchedAt = 0;
          for (const task of pending.values()) { clearTimeout(task.timeout); task.reject(new Error("Library window closed")); }
          pending.clear();
        }
      });
      return;
    }
    if (request.method !== "POST" || !["/rpc", "/action", "/bounds", "/closed"].includes(pathname)) return json(response, 404, { error: "Unknown operation" });
    if (request.headers.origin !== address.origin || request.headers["content-type"]?.split(";")[0] !== "application/json") return json(response, 403, { error: "Invalid request type or origin" });
    const input = await body(request);
    if (pathname === "/bounds") {
      const bounds = normalizeWindowBounds(input);
      boundsWrites = boundsWrites.catch(() => {}).then(async () => {
        await fs.mkdir(path.dirname(boundsPath), { recursive: true });
        await fs.writeFile(boundsPath + ".tmp", JSON.stringify(bounds));
        await fs.rename(boundsPath + ".tmp", boundsPath);
      });
      await boundsWrites;
      return json(response, 200, { value: bounds });
    }
    if (pathname === "/closed") {
      for (const client of clients) if (input.clientId && client.windowClientId === input.clientId) {
        clients.delete(client);
        client.end();
      }
      if (!clients.size) launchedAt = 0;
      return json(response, 200, { value: true });
    }
    if (pathname === "/action") return json(response, 200, { value: await requestAction(input.kind, input.args) });
    if (!LIBRARY_OPERATIONS.has(input.method) || typeof api[input.method] !== "function") return json(response, 403, { error: "Operation is not allowed" });
    const value = await api[input.method](input.args || {});
    return json(response, 200, { value });
  }
  async function start() {
    if (starting) return starting;
    if (server?.listening) return;
    starting = (async () => {
      server = http.createServer((request, response) => {
        handle(request, response).catch(error => {
          if (!response.headersSent) json(response, 400, { error: error.message });
          else response.end();
        });
      });
      server.requestTimeout = 200000;
      server.headersTimeout = 10000;
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const port = server.address().port;
      address = { origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}` };
      server.unref();
    })().catch(error => { server = null; throw error; }).finally(() => { starting = null; });
    return starting;
  }
  const defaultLaunch = async ({ url, bounds }) => {
    let executable;
    for (const browser of ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"]) {
      for (const dir of [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)) {
        const candidate = path.join(dir, browser);
        if (await fs.stat(candidate).then(s => s.isFile(), () => false)) { executable = candidate; break; }
      }
      if (executable) break;
    }
    if (!executable) throw new Error("未找到 Edge 或 Chrome，请先安装浏览器。");
    await fs.mkdir(profile, { recursive: true });
    const child = spawn(executable, [
      `--user-data-dir=${profile}`, `--app=${url}`, `--window-size=${bounds.width},${bounds.height}`,
      "--no-first-run", "--no-default-browser-check", "--disable-background-mode"
    ], { detached: true, stdio: "ignore", windowsHide: false });
    await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    child.unref();
  };
  return {
    publish,
    publishState(value) { snapshot = value; publish("state", value); return true; },
    settle({ requestId, value, error }) {
      const task = pending.get(requestId);
      if (!task) return false;
      pending.delete(requestId); clearTimeout(task.timeout);
      if (error) task.reject(new Error(String(error).slice(0, 500)));
      else task.resolve(value);
      return true;
    },
    async open(input = {}) {
      tab = input.tab === "online" ? "online" : "local";
      await start();
      emit?.("libraryWindowStateRequested", {});
      if (clients.size || Date.now() - launchedAt < 20000) {
        publish("show", { tab });
        return { opened: true, reused: true };
      }
      if (opening) return opening;
      opening = (async () => {
        let bounds = { width: 1000, height: 1000 };
        try { bounds = normalizeWindowBounds(JSON.parse(await fs.readFile(boundsPath, "utf8"))); } catch {}
        const url = `${address.origin}/#${token}`;
        await (launch || defaultLaunch)({ url, bounds, profile });
        launchedAt = Date.now();
        return { opened: true, reused: false, bounds };
      })().catch(error => { onError(error); throw error; }).finally(() => { opening = null; });
      return opening;
    },
    async close() {
      for (const client of clients) client.end();
      clients.clear();
      for (const task of pending.values()) { clearTimeout(task.timeout); task.reject(new Error("Library window disconnected")); }
      pending.clear();
      await new Promise(resolve => server ? server.close(resolve) : resolve());
      server = null; address = null; launchedAt = 0;
    }
  };
}
