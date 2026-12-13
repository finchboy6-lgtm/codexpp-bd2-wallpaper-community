import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createSkillService } from "./skill-backend.mjs";
import { createLibraryWindowServer } from "./library-window-server.mjs";

export default async ({ provide, emit, dataDir, config = {} } = {}) => {
if (!dataDir || !path.isAbsolute(dataDir)) throw new Error("请在支持 dataDir 的 Codex++ 中启动");
const task = path.join(dataDir, "community");
const origin = String(config.viewerUrl || "").trim().replace(/\/$/, "");
const viewer = "https://bd2l2dviewer.jelosus1.dev";
function requireViewer() {
  if (origin !== viewer) throw new Error("请在 Codex++ 的拓展设置中填写 BD2 Viewer 站点地址，参考 README。");
}
const cache = path.join(task, "artifacts", "character-cache");
const characterRoot = path.join(task, "artifacts", "characters");
const libraryRoot = path.join(task, "images", "library");
const catalogPath = path.join(task, "artifacts", "character-catalog.json");
const iconsPath = path.join(task, "artifacts", "character-icons.json");
const hiddenOnlinePath = path.join(task, "artifacts", "online-hidden-characters.json");

function trustedPath(relative) {
  requireViewer();
  if (typeof relative !== "string" || !/^(?:data|assets)\/[A-Za-z0-9_./-]+$/.test(relative) || relative.split("/").includes("..")) {
    throw new Error("Invalid viewer asset path");
  }
  return new URL(relative, origin).href;
}

function requestSignal({ timeout = 18000, signal } = {}) {
  const limit = AbortSignal.timeout(timeout);
  if (!signal) return limit;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([limit, signal]);
  const controller = new AbortController();
  for (const source of [limit, signal]) { if (source.aborted) controller.abort(source.reason); else source.addEventListener("abort", () => controller.abort(source.reason), { once: true }); }
  return controller.signal;
}

async function json(relative, options) {
  const response = await fetch(trustedPath(relative), { signal: requestSignal(options) });
  if (!response.ok) throw new Error(`Viewer returned HTTP ${response.status}`);
  return response.json();
}

// Bounded raw download from the trusted viewer origin (callers verify checksums).
async function raw(relative, options = {}) {
  const limit = options.limit || 8 * 1024 * 1024;
  const response = await fetch(trustedPath(relative), { signal: requestSignal(options) });
  if (!response.ok) throw new Error(`Viewer returned HTTP ${response.status}`);
  if (Number(response.headers.get("content-length") || 0) > limit) throw new Error("Viewer resource is too large");
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > limit) throw new Error("Viewer resource is too large");
  return data;
}

const assetDownloads = new Map();
const jobDownloads = new WeakMap();
async function asset(file, options = {}) {
  if (!file || !/^[0-9a-f]{64}$/i.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > 32 * 1024 * 1024) {
    throw new Error("Invalid viewer asset metadata");
  }
  options.signal?.throwIfAborted();
  await fs.mkdir(cache, { recursive: true });
  const key = file.sha256.toLowerCase();
  const cached = path.join(cache, key);
  let data;
  try { data = await fs.readFile(cached); } catch { /* download below */ }
  const valid = bytes => bytes?.length === file.bytes && crypto.createHash("sha256").update(bytes).digest("hex") === key;
  if (!valid(data)) {
    // A cancelled skill must not abort a separate installation of the same asset.
    options.signal?.throwIfAborted();
    const pending = options.signal ? jobDownloads.get(options.signal) || new Map() : assetDownloads;
    if (options.signal) jobDownloads.set(options.signal, pending);
    if (!pending.has(key)) {
      pending.set(key, (async () => {
        const response = await fetch(trustedPath(file.url), { signal: requestSignal(options) });
        if (!response.ok) throw new Error(`Asset download returned HTTP ${response.status}`);
        const length = Number(response.headers.get("content-length") || 0);
        if (length > 32 * 1024 * 1024) throw new Error("Viewer asset is too large");
        const body = Buffer.from(await response.arrayBuffer());
        if (!valid(body)) throw new Error("Viewer asset checksum mismatch");
        const temporary = `${cached}.${crypto.randomUUID()}.tmp`;
        await fs.writeFile(temporary, body);
        await fs.rename(temporary, cached);
        return body;
      })().finally(() => pending.delete(key)));
    }
    data = await pending.get(key);
  }
  return data;
}

// Windows Explorer needs a native backslash path; the viewer task root is configured with forward slashes.
function nativeWindowsPath(directory) {
  return path.win32.normalize(path.win32.resolve(String(directory).replace(/\//g, "\\")));
}

async function openFolderInExplorer(directory) {
  if (process.platform !== "win32") throw new Error("仅支持在 Windows 资源管理器中打开文件夹");
  const target = nativeWindowsPath(directory);
  const info = await fs.stat(target).catch(error => { throw new Error(`文件夹不可用：${target}（${error.code || error.message}）`); });
  if (!info.isDirectory()) throw new Error(`不是文件夹：${target}`);
  const explorer = path.win32.join(process.env.SystemRoot || process.env.windir || "C:\\Windows", "explorer.exe");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    // windowsHide must stay false: it would start the Explorer window hidden.
    const child = spawn(explorer, [target], { windowsHide: false, detached: true, stdio: "ignore" });
    // explorer.exe reports exit code 1 even when it opened the folder, so only other early exits are failures.
    child.once("error", error => finish(new Error(`无法启动资源管理器：${error.code || error.message}`)));
    child.once("exit", (code, signal) => { if (code !== null && code !== 0 && code !== 1) finish(new Error(`资源管理器异常退出（代码 ${code}）：${target}`)); else if (signal) finish(new Error(`资源管理器被终止（${signal}）：${target}`)); });
    const timer = setTimeout(() => { child.unref(); finish(null, { opened: true, path: target, pid: child.pid, message: `已请求资源管理器打开：${target}` }); }, 900);
    child.once("spawn", () => child.unref());
  });
}

const layerStatePath = path.join(task, "artifacts", "layer-settings.json");
const presetsRoot = path.join(task, "artifacts", "presets");
const imported = path.join(task, "images", "imported");
const layerKeys = ["title", "background", "decoration"];
const MAX_PRESET_THUMBNAIL_BYTES = 1 * 1024 * 1024;
const MAX_PRESET_THUMBNAIL_BASE64_CHARS = 1500000;
async function readLayers() {
  try { return JSON.parse(await fs.readFile(layerStatePath, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return {}; throw error; }
}
function imageType(data) {
  if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return ["png", "image/png"];
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return ["jpg", "image/jpeg"];
  if (data.toString("ascii",0,4) === "RIFF" && data.toString("ascii",8,12) === "WEBP") return ["webp", "image/webp"];
  throw new Error("请选择 PNG、JPG 或 WebP 图片");
}

  let libraryWindow;
  const hostEmit = emit;
  emit = (name, data) => {
    hostEmit?.(name, data);
    libraryWindow?.publish(name, data);
  };
  let writes = Promise.resolve();
  let remoteCatalog;
  let remoteIcons;
  let standingVersions;
  let hiddenOnlineIds = null;
  let hiddenOnlineLoadPromise = null;
  let hiddenOnlineQueue = Promise.resolve();
  let installedHiddenReconciliation;
  let migrated = false;
  const characterWrites = new Map();
  const layerHashCache = new Map();
  const ensureCharacterId = value => {
    if (typeof value !== "string" || !/^\d{6}$/.test(value)) throw new Error("人物编号无效");
    return value;
  };
  const ensurePresetId = value => {
    if (typeof value !== "string" || path.basename(value) !== value || !/^[a-f0-9-]{1,80}$/i.test(value)) throw new Error("预设编号无效");
    return value;
  };
  const normalizeSha256 = value => (typeof value === "string" && /^[0-9a-f]{64}$/i.test(value)) ? value.toLowerCase() : "";
  const parsePresetThumbnail = thumbnail => {
    if (thumbnail === undefined || thumbnail === null || thumbnail === "") return null;
    if (typeof thumbnail !== "string" || thumbnail.length > MAX_PRESET_THUMBNAIL_BASE64_CHARS) throw new Error("预设缩略图过大");
    const rawBase64 = thumbnail.replace(/^data:image\/(?:webp|png);base64,/i, "");
    const data = Buffer.from(rawBase64, "base64");
    if (!data.length || data.length > MAX_PRESET_THUMBNAIL_BYTES) throw new Error("预设缩略图大小需在 1 MB 以内");
    const [ext, mime] = imageType(data);
    if (ext !== "webp" && ext !== "png") throw new Error("预设缩略图仅支持 WebP 或 PNG");
    return { data, ext, mime };
  };
  async function safeRemoveInRoot(root, filePath) {
    let info;
    try { info = await fs.lstat(filePath); }
    catch (error) { if (error.code === "ENOENT") return false; throw error; }
    if (info.isSymbolicLink()) throw new Error("不支持删除链接预设文件");
    const resolved = await fs.realpath(filePath);
    if (!resolved.toLowerCase().startsWith((root + path.sep).toLowerCase())) throw new Error("预设文件路径超出了预设目录");
    try { await fs.rm(resolved); return true; }
    catch (error) { if (error.code === "ENOENT") return false; throw error; }
  }
  async function resolvePresetFile(fileName) {
    if (typeof fileName !== "string" || path.basename(fileName) !== fileName) return null;
    await fs.mkdir(presetsRoot, { recursive: true });
    const root = await fs.realpath(presetsRoot);
    const candidate = path.join(root, fileName);
    let info;
    try { info = await fs.lstat(candidate); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
    if (info.isSymbolicLink() || !info.isFile()) return null;
    const resolved = await fs.realpath(candidate);
    if (!resolved.toLowerCase().startsWith((root + path.sep).toLowerCase())) return null;
    return { path: resolved, stat: info };
  }
  async function deletePresetFiles(id, preset) {
    await fs.mkdir(presetsRoot, { recursive: true });
    const root = await fs.realpath(presetsRoot);
    const candidates = new Set([
      path.join(root, `${id}.json`),
      path.join(root, `${id}.webp`),
      path.join(root, `${id}.png`)
    ]);
    const thumbFile = preset?.thumbnail?.file;
    if (thumbFile === `${id}.webp` || thumbFile === `${id}.png`) {
      candidates.add(path.join(root, thumbFile));
    }
    for (const candidate of candidates) await safeRemoveInRoot(root, candidate);
  }
  async function readInstalledCharacter(id) {
    const dir = path.join(characterRoot, id);
    try {
      const files = await fs.readdir(dir, { withFileTypes: true });
      const names = new Set(files.filter(file => file.isFile()).map(file => file.name));
      if (!["character.json", "skeleton.skel", "model.atlas", "texture.png"].every(name => names.has(name))) return null;
      const entry = await readJson(path.join(dir, "character.json"), null);
      return entry?.installed ? entry : null;
    } catch (error) {
      if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
      throw error;
    }
  }
  async function scanInstalledCharacters() {
    const installed = new Map();
    let entries;
    try { entries = await fs.readdir(characterRoot, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") return installed; throw error; }
    const dirs = entries.filter(entry => entry.isDirectory() && /^\d{6}$/.test(entry.name));
    for (let i = 0; i < dirs.length; i += 8) {
      await Promise.all(dirs.slice(i, i + 8).map(async ({ name }) => {
        const entry = await readInstalledCharacter(name);
        if (entry) installed.set(name, entry);
      }));
    }
    return installed;
  }
  async function scanLayerLibrary(kind) {
    const byId = new Map();
    const bySha = new Map();
    const dir = folder(kind);
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") return { byId, bySha, missingFolder: true }; throw error; }
    const present = new Set(entries.map(entry => entry.name));
    const seenKeys = new Set();
    for (const entry of entries.filter(item => item.isFile() && /\.(?:png|jpe?g|webp)$/i.test(item.name))) {
      const fullPath = path.join(dir, entry.name);
      let stat;
      try { stat = await fs.lstat(fullPath); }
      catch (error) { if (error.code === "ENOENT") continue; throw error; }
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      const cacheKey = `${kind}/${entry.name}`;
      seenKeys.add(cacheKey);
      let cached = layerHashCache.get(cacheKey);
      if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs) {
        let data;
        try { data = await fs.readFile(fullPath); }
        catch (error) { if (error.code === "ENOENT") continue; throw error; }
        let mime;
        try { [, mime] = imageType(data); }
        catch { continue; }
        const sha256 = crypto.createHash("sha256").update(data).digest("hex");
        cached = { size: stat.size, mtimeMs: stat.mtimeMs, sha256, mime };
        layerHashCache.set(cacheKey, cached);
      }
      const item = { id: entry.name, path: fullPath, sha256: cached.sha256, mime: cached.mime };
      byId.set(entry.name, item);
      if (!bySha.has(item.sha256)) bySha.set(item.sha256, []);
      bySha.get(item.sha256).push(item);
    }
    for (const key of layerHashCache.keys()) {
      if (key.startsWith(`${kind}/`) && !seenKeys.has(key)) layerHashCache.delete(key);
    }
    return { byId, bySha, present };
  }
  async function librarySnapshot() {
    const [characters, title, background, decoration] = await Promise.all([
      scanInstalledCharacters(),
      scanLayerLibrary("title"),
      scanLayerLibrary("background"),
      scanLayerLibrary("decoration")
    ]);
    return { characters, layers: { title, background, decoration } };
  }
  function resolveLayerDependency(dep, layer, index) {
    if (!dep && !layer) return { required: false, match: null };
    const libraryId = typeof (dep?.libraryId || layer?.libraryId) === "string" ? (dep?.libraryId || layer?.libraryId) : "";
    const sha256 = normalizeSha256(dep?.sha256 || layer?.sha256);
    if (libraryId) {
      const byId = index.byId.get(libraryId);
      if (byId) return { required: true, match: byId };
      return { required: true, match: null };
    }
    if (sha256) {
      const matches = index.bySha.get(sha256);
      if (matches?.length) return { required: true, match: matches[0] };
    }
    if (typeof layer?.path === "string" && layer.path) {
      const base = path.basename(layer.path);
      if (index.byId.has(base)) {
        const byBase = index.byId.get(base);
        if (!sha256 || byBase.sha256 === sha256) return { required: true, match: byBase };
      }
      const shaMatch = /^([0-9a-f]{64})\.(?:png|jpe?g|webp)$/i.exec(base);
      if (shaMatch) {
        const matches = index.bySha.get(shaMatch[1].toLowerCase());
        if (matches?.length) return { required: true, match: matches[0] };
      }
    }
    return { required: true, match: null };
  }
  async function validatePresetDependencies(preset, snapshot) {
    const characterId = preset?.dependencies?.characterId || preset?.settings?.character?.characterId;
    if (typeof characterId !== "string" || !/^\d{6}$/.test(characterId)) return { valid: false };
    if (!snapshot.characters.has(characterId)) {
      const root = await fs.readdir(characterRoot);
      return { valid: false, missing: !root.includes(characterId) };
    }
    const resolvedLayers = {};
    for (const kind of layerKeys) {
      const dep = preset?.dependencies?.layers?.[kind];
      const layer = preset?.layers?.[kind];
      const resolved = resolveLayerDependency(dep, layer, snapshot.layers[kind]);
      if (resolved.required && !resolved.match) {
        const index = snapshot.layers[kind];
        const id = dep?.libraryId || layer?.libraryId || (layer?.path && path.basename(layer.path));
        return { valid: false, missing: !index.missingFolder && Boolean(id) && !index.present.has(id) };
      }
      if (resolved.match) resolvedLayers[kind] = resolved.match;
    }
    return { valid: true, characterId, character: snapshot.characters.get(characterId), resolvedLayers };
  }
  async function readPreset(id) {
    const resolved = await resolvePresetFile(`${id}.json`);
    if (!resolved) throw new Error("预设不存在");
    const preset = await readJson(resolved.path, null);
    if (!preset) throw new Error("预设不存在");
    return preset;
  }
  async function checkPreset(id, preset) {
    const check = await validatePresetDependencies(preset, await librarySnapshot());
    if (check.valid) return check;
    if (check.missing) {
      await deletePresetFiles(id, preset);
      emit?.("presetsChanged", { reason: "prune", deletedIds: [id] });
      throw new Error("预设依赖的素材已删除");
    }
    throw new Error("预设素材暂不可用，已保留预设");
  }
  async function findPresetThumbnailFile(id, preset) {
    const candidates = [];
    const declared = preset?.thumbnail?.file;
    if (declared === `${id}.webp` || declared === `${id}.png`) {
      candidates.push(declared);
    }
    candidates.push(`${id}.webp`, `${id}.png`);
    for (const candidate of new Set(candidates)) {
      const found = await resolvePresetFile(candidate);
      if (found) return found;
    }
    return null;
  }
  async function pruneAndLoadPresets({ emitChange = true, reason = "prune" } = {}) {
    await fs.mkdir(presetsRoot, { recursive: true });
    const files = await fs.readdir(presetsRoot);
    const snapshot = await librarySnapshot();
    const valid = [];
    const deletedIds = [];
    for (const file of files.filter(name => /^[a-f0-9-]{1,80}\.json$/i.test(name))) {
      const id = file.slice(0, -5);
      const resolved = await resolvePresetFile(file);
      if (!resolved) continue;
      let preset;
      try { preset = JSON.parse(await fs.readFile(resolved.path, "utf8")); }
      catch (error) {
        if (error.code === "ENOENT") continue;
        if (error instanceof SyntaxError) {
          // Preserve malformed user records; only known missing dependencies authorize removal.
          continue;
        }
        throw error;
      }
      const check = await validatePresetDependencies(preset, snapshot);
      if (!check.valid) {
        if (!check.missing) continue;
        await deletePresetFiles(id, preset);
        deletedIds.push(id);
        continue;
      }
      const thumb = await findPresetThumbnailFile(id, preset);
      valid.push({ id, preset, check, hasThumbnail: Boolean(thumb) });
    }
    if (deletedIds.length && emitChange) emit?.("presetsChanged", { reason, deletedIds });
    return { valid, deletedIds, snapshot };
  }
  const folder = kind => {
    if (kind === "characters") return characterRoot;
    if (!layerKeys.includes(kind)) throw new Error("图库类型无效");
    return path.join(libraryRoot, kind);
  };
  const libraryFile = (kind, id) => {
    if (!layerKeys.includes(kind) || typeof id !== "string" || path.basename(id) !== id || !/\.(?:png|jpe?g|webp)$/i.test(id)) throw new Error("图片编号无效");
    return path.join(folder(kind), id);
  };
  async function readJson(file, fallback) {
    try { return JSON.parse(await fs.readFile(file, "utf8")); }
    catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
  }
  async function atomicJson(file, value) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(value, null, 2));
    await fs.rename(temporary, file);
  }
  function enqueueHiddenOnline(task) {
    const run = hiddenOnlineQueue.catch(() => {}).then(task);
    hiddenOnlineQueue = run;
    return run;
  }
  function loadHiddenOnlineIds() {
    if (hiddenOnlineIds) return Promise.resolve(hiddenOnlineIds);
    if (!hiddenOnlineLoadPromise) {
      hiddenOnlineLoadPromise = (async () => {
        const saved = await readJson(hiddenOnlinePath, null);
        if (saved && Array.isArray(saved.ids)) {
          hiddenOnlineIds = new Set(saved.ids.filter(id => typeof id === "string" && /^\d{6}$/.test(id)));
          return hiddenOnlineIds;
        }
        const installed = await scanInstalledCharacters();
        const candidate = new Set(installed.keys());
        await atomicJson(hiddenOnlinePath, { ids: [...candidate].sort() });
        hiddenOnlineIds = candidate;
        return hiddenOnlineIds;
      })().catch(error => {
        hiddenOnlineLoadPromise = null;
        throw error;
      });
    }
    return hiddenOnlineLoadPromise;
  }
  function readHiddenOnlineSnapshot() {
    return enqueueHiddenOnline(async () => new Set(await loadHiddenOnlineIds()));
  }
  function mutateHiddenOnlineIds(addIds = [], removeIds = [], { emitChange = true } = {}) {
    for (const id of addIds) ensureCharacterId(id);
    for (const id of removeIds) ensureCharacterId(id);
    return enqueueHiddenOnline(async () => {
      const current = await loadHiddenOnlineIds();
      const candidate = new Set(current);
      let changed = false;
      for (const id of addIds) {
        if (!candidate.has(id)) { candidate.add(id); changed = true; }
      }
      for (const id of removeIds) {
        if (candidate.delete(id)) changed = true;
      }
      const sorted = [...candidate].sort();
      if (changed) {
        await atomicJson(hiddenOnlinePath, { ids: sorted });
        hiddenOnlineIds = candidate;
        if (emitChange) emit?.("onlineHiddenChanged", { ids: sorted });
      }
      return sorted;
    });
  }
  async function updateCharacter(characterId, patch) {
    const previous = characterWrites.get(characterId) || Promise.resolve();
    const update = previous.catch(() => {}).then(async () => {
      const file = path.join(characterRoot, characterId, "character.json");
      const entry = await readJson(file, { id: characterId, name: characterId, version: "r18", parseScale: .01 });
      const value = { ...entry, ...patch, id: characterId, version: "r18" };
      await atomicJson(file, value);
      return value;
    });
    characterWrites.set(characterId, update);
    try { return await update; }
    finally { if (characterWrites.get(characterId) === update) characterWrites.delete(characterId); }
  }
  async function installCharacter(characterId, name, resources) {
    const directory = path.join(characterRoot, characterId);
    await fs.mkdir(directory, { recursive: true });
    for (const [filename, data] of [["skeleton.skel", resources.skeleton], ["model.atlas", resources.atlas], ["texture.png", resources.texture]]) {
      const file = path.join(directory, filename);
      try { await fs.writeFile(file, data, { flag: "wx" }); }
      catch (error) { if (error.code === "EEXIST") continue; throw error; }
      // Only replace a cache entry, never another editable costume's file.
      const cached = path.join(cache, crypto.createHash("sha256").update(data).digest("hex"));
      const temporary = `${cached}.${crypto.randomUUID()}.tmp`;
      try {
        const info = await fs.lstat(cached);
        if (info.isFile() && info.nlink === 1 && info.size === data.length) {
          await fs.link(file, temporary);
          try { await fs.rename(temporary, cached); }
          catch (error) { await fs.unlink(temporary); throw error; }
        }
      } catch (error) {
        if (!["ENOENT", "EXDEV", "EPERM", "ENOTSUP", "EMLINK", "EACCES", "EBUSY", "EEXIST"].includes(error.code)) throw error;
      }
    }
    return updateCharacter(characterId, { name, parseScale: resources.parseScale || .01, animationAliases: resources.animationAliases || {}, installed: true });
  }
  const skills = createSkillService({ json, raw, asset, cacheDir: path.join(task, "artifacts", "scene-cache") });
  async function initializeLibrary() {
    await Promise.all(["characters", ...layerKeys].map(kind => fs.mkdir(folder(kind), { recursive: true })));
    if (migrated) return;
    const marker = path.join(libraryRoot, ".initialized");
    try { await fs.access(marker); migrated = true; return; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    const state = await readLayers();
    for (const kind of layerKeys) if (state[kind]) {
      try {
        const data = await fs.readFile(state[kind].path);
        const [ext] = imageType(data);
        const sha = crypto.createHash("sha256").update(data).digest("hex");
        await fs.writeFile(path.join(folder(kind), `${sha}.${ext}`), data, { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
        const sidecar = path.join(folder(kind), `${sha}.${ext}.json`);
        await fs.writeFile(sidecar, JSON.stringify({ name: state[kind].name }), { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    await fs.writeFile(marker, "", { flag: "wx" }).catch(error => { if (error.code !== "EEXIST") throw error; });
    migrated = true;
  }
  async function catalog() {
    if (remoteCatalog) return remoteCatalog;
    try {
      const value = await json("data/standing-previews.json");
      if (!Array.isArray(value.items)) throw new Error("Invalid character catalog");
      remoteCatalog = value.items.filter(item => ["character", "npc"].includes(item.kind) && /^\d{6}$/.test(item.id) && typeof item.label === "string").map(item => ({ id: item.id, name: item.label }));
      await atomicJson(catalogPath, remoteCatalog);
    } catch (error) {
      remoteCatalog = await readJson(catalogPath, null);
      if (!remoteCatalog) throw error;
    }
    return remoteCatalog;
  }
  async function icons() {
    if (remoteIcons) return remoteIcons;
    try {
      const value = await json("data/character-icons.json");
      if (!Array.isArray(value.items)) throw new Error("Invalid character icons");
      remoteIcons = value.items.filter(item => /^\d{6}$/.test(item.id) && item.file).map(item => ({ id: item.id, file: item.file }));
      await atomicJson(iconsPath, remoteIcons);
    } catch (error) {
      remoteIcons = await readJson(iconsPath, null);
      if (!remoteIcons) throw error;
    }
    return remoteIcons;
  }
  await initializeLibrary();
  async function importData({ layer, name, data, libraryId } = {}) {
    if (!layerKeys.includes(layer)) throw new Error("Unknown layer");
    if (!data.length || data.length > 16 * 1024 * 1024) throw new Error("图片大小需在 16 MB 以内");
    const [ext, mime] = imageType(data);
    const sha = crypto.createHash("sha256").update(data).digest("hex");
    await fs.mkdir(imported, { recursive: true });
    const destination = path.join(imported, `${sha}.${ext}`);
    await fs.writeFile(destination, data);
    const effectiveLibraryId = libraryId || `${sha}.${ext}`;
    if (!libraryId) {
      await fs.mkdir(folder(layer), { recursive: true });
      await fs.writeFile(path.join(folder(layer), effectiveLibraryId), data);
      await atomicJson(path.join(folder(layer), `${effectiveLibraryId}.json`), { name: path.basename(name || `${layer}.${ext}`) });
    }
    const update = writes.catch(() => {}).then(async () => {
      const state = await readLayers();
      state[layer] = { path: destination, name: path.basename(name || `${layer}.${ext}`), mime, sha256: sha, libraryId: effectiveLibraryId };
      await fs.mkdir(path.dirname(layerStatePath), { recursive: true });
      await fs.writeFile(layerStatePath + ".tmp", JSON.stringify(state, null, 2));
      await fs.rename(layerStatePath + ".tmp", layerStatePath);
      emit?.("layersChanged", { layer });
      if (!libraryId) emit?.("libraryChanged", { kind: layer });
      return { layer, ...state[layer], imported: true };
    });
    writes = update;
    return update;
  }
  async function getSavedPreview(characterId) {
    for (const file of [
      path.join(characterRoot, characterId, "preview.png"),
      path.join(task, "artifacts", "portrait-previews", `${characterId}.png`)
    ]) {
      try {
        const data = await fs.readFile(file);
        if (data.length > 4 * 1024 * 1024) continue;
        const [, mime] = imageType(data);
        return { url: `data:${mime};base64,${data.toString("base64")}` };
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  const api = {
  async deleteLibraryItems({ kind, ids }) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw new Error("请勾选要删除的素材");
    const root = await fs.realpath(folder(kind));
    const targets = [];
    for (const id of [...new Set(ids)]) {
      if (kind === "characters") ensureCharacterId(id);
      const target = kind === "characters" ? path.join(root, id) : libraryFile(kind, id);
      const info = await fs.lstat(target);
      if (info.isSymbolicLink()) throw new Error("不支持删除链接素材");
      const resolved = await fs.realpath(target);
      if (!resolved.toLowerCase().startsWith((root + path.sep).toLowerCase())) throw new Error("素材路径超出了本地图库");
      targets.push({ id, path: resolved });
    }
    const update = writes.catch(() => {}).then(async () => {
      const state = await readLayers();
      let cleared = false;
      for (const target of targets) {
        if (kind !== "characters" && state[kind]) {
          const active = state[kind];
          const matches = active.libraryId ? active.libraryId === target.id
            : active.sha256 === crypto.createHash("sha256").update(await fs.readFile(target.path)).digest("hex");
          if (matches) { delete state[kind]; cleared = true; }
        }
        await fs.rm(target.path, { recursive: kind === "characters" });
        if (kind !== "characters") await fs.rm(target.path + ".json", { force: true });
      }
      if (cleared) { await atomicJson(layerStatePath, state); emit?.("layersChanged", { layer: kind }); }
      if (kind === "characters") {
        await mutateHiddenOnlineIds(targets.map(target => target.id), []);
      }
      const { deletedIds } = await pruneAndLoadPresets({ emitChange: true, reason: "cascade" });
      emit?.("libraryChanged", { kind });
      return { deleted: targets.map(target => target.id), cleared, deletedPresets: deletedIds };
    });
    writes = update;
    return update;
  },
  async listLibrary({ kind, characterId } = {}) {
    await initializeLibrary();
    const run = writes.catch(() => {}).then(async () => {
      if (kind === "characters") {
        if (characterId !== undefined) {
          ensureCharacterId(characterId);
          return await readInstalledCharacter(characterId) ? [{ id: characterId }] : [];
        }
        const installed = await scanInstalledCharacters();
        // Sorting the local library must not require a network request.
        const portraits = remoteIcons || await readJson(iconsPath, []).catch(() => []);
        const iconIds = new Set(Array.isArray(portraits) ? portraits.filter(item => item?.file?.url).map(item => item.id) : []);
        const result = [];
        for (const [id, entry] of installed) {
          result.push({ id, name: entry.name, version: "r18", hasIcon: iconIds.has(id), animations: entry.animations || [], animationKnown: Array.isArray(entry.animations), hasMotion: (entry.animations || []).some(item => /^motion/i.test(item.name)) });
        }
        return result.sort((a, b) => a.name.localeCompare(b.name));
      }
      const files = await fs.readdir(folder(kind), { withFileTypes: true });
      const result = [];
      for (const file of files.filter(entry => entry.isFile() && /\.(?:png|jpe?g|webp)$/i.test(entry.name))) {
        const metadata = await readJson(path.join(folder(kind), file.name + ".json"), {});
        result.push({ id: file.name, name: metadata.name || file.name, kind });
      }
      return result.sort((a, b) => a.name.localeCompare(b.name));
    });
    writes = run;
    return run;
  },
  async getLibraryImage({ kind, id }) {
    const file = libraryFile(kind, id);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("请选择 16 MB 以内的图片文件");
    const data = await fs.readFile(file);
    const [, mime] = imageType(data);
    const metadata = await readJson(file + ".json", {});
    return { name: metadata.name || id, url: `data:${mime};base64,${data.toString("base64")}` };
  },
  async applyLibraryImage({ kind, id }) {
    const file = libraryFile(kind, id);
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("请选择 16 MB 以内的图片文件");
    const metadata = await readJson(file + ".json", {});
    return importData({ layer: kind, name: metadata.name || id, data: await fs.readFile(file), libraryId: id });
  },
  async openLibraryFolder({ kind }) {
    const directory = folder(kind);
    await fs.mkdir(directory, { recursive: true });
    return openFolderInExplorer(directory);
  },
  listCharacterSkills: input => skills.listSkills({ characterId: input?.characterId }),
  prepareCharacterSkill: input => skills.prepare({ characterId: input?.characterId, optionId: input?.optionId }),
  characterSkillStatus: input => skills.status({ jobId: input?.jobId }),
  readCharacterSkillResource: input => skills.read({ jobId: input?.jobId, key: input?.key, offset: input?.offset }),
  releaseCharacterSkill: input => skills.release({ jobId: input?.jobId }),
  async saveCharacterPreview({ characterId, name, base64, animations }) {
    ensureCharacterId(characterId);
    if (typeof base64 !== "string" || base64.length > 4 * 1024 * 1024) throw new Error("人物预览过大");
    const data = Buffer.from(base64.replace(/^data:image\/png;base64,/, ""), "base64");
    if (imageType(data)[0] !== "png") throw new Error("人物预览需为 PNG");
    if (!Array.isArray(animations) || animations.length > 500 || animations.some(item => typeof item.name !== "string" || item.name.length > 200 || !Number.isFinite(item.duration) || item.duration < 0)) throw new Error("人物动作信息无效");
    const directory = path.join(characterRoot, characterId);
    const entry = await readJson(path.join(directory, "character.json"), null);
    if (!entry?.installed) throw new Error("请先加载人物模型");
    await fs.writeFile(path.join(directory, "preview.png"), data);
    await updateCharacter(characterId, { animations, ...(typeof name === "string" && name.trim() ? { name: name.slice(0, 120) } : {}) });
    emit?.("libraryChanged", { kind: "characters" });
    return { id: characterId, saved: true };
  },
  async getCharacterIcon({ characterId }) {
    ensureCharacterId(characterId);
    const metadata = (await icons().catch(() => [])).find(item => item.id === characterId);
    if (!metadata) {
      const preview = await getSavedPreview(characterId);
      if (preview) return preview;
      throw new Error("此人物暂无头像，请展开服装查看外观");
    }
    const data = await asset(metadata.file);
    const [, mime] = imageType(data);
    return { url: `data:${mime};base64,${data.toString("base64")}` };
  },
  async getOnlineCharacterPreview({ characterId }) {
    ensureCharacterId(characterId);
    const preview = await getSavedPreview(characterId);
    if (preview) return preview;
    return { assets: await api.loadBd2Assets({ characterId, previewOnly: true }) };
  },
  async saveOnlineCharacterPreview({ characterId, base64 }) {
    ensureCharacterId(characterId);
    if (typeof base64 !== "string" || base64.length > 512 * 1024) throw new Error("外观预览过大");
    const data = Buffer.from(base64.replace(/^data:image\/png;base64,/, ""), "base64");
    if (imageType(data)[0] !== "png") throw new Error("外观预览需为 PNG");
    const directory = path.join(task, "artifacts", "portrait-previews");
    await fs.mkdir(directory, { recursive: true });
    const file = path.join(directory, `${characterId}.png`);
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, data);
    await fs.rename(temporary, file);
    emit?.("characterPreviewReady", { characterId });
    return { saved: true };
  },
  async listPresets() {
    await initializeLibrary();
    const run = writes.catch(() => {}).then(async () => {
      const { valid } = await pruneAndLoadPresets({ emitChange: true, reason: "prune" });
      return valid.map(({ id, preset, check, hasThumbnail }) => ({
        id,
        name: preset.name,
        hasThumbnail,
        characterId: check.characterId,
        characterName: check.character?.name || check.characterId,
        titleText: preset.settings?.titleText ?? "",
        colors: preset.settings?.colors || null,
        dim: preset.settings?.dim ?? 20,
        hasTitleImage: Boolean(check.resolvedLayers.title),
        hasBackgroundImage: Boolean(check.resolvedLayers.background)
      })).sort((a, b) => a.name.localeCompare(b.name));
    });
    writes = run;
    return run;
  },
  async getPresetThumbnail({ id }) {
    ensurePresetId(id);
    await initializeLibrary();
    const run = writes.catch(() => {}).then(async () => {
      const preset = await readPreset(id);
      const thumb = await findPresetThumbnailFile(id, preset);
      if (thumb) {
        if (thumb.stat.size > MAX_PRESET_THUMBNAIL_BYTES) throw new Error("预设缩略图过大");
        const data = await fs.readFile(thumb.path);
        const [, mime] = imageType(data);
        return { id, kind: "saved", url: `data:${mime};base64,${data.toString("base64")}` };
      }
      const check = await checkPreset(id, preset);
      const characterPreviewUrl = (await getSavedPreview(check.characterId))?.url;
      const readLayerUrl = async match => {
        if (!match) return undefined;
        const stat = await fs.stat(match.path);
        if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return undefined;
        const data = await fs.readFile(match.path);
        const [, mime] = imageType(data);
        return `data:${mime};base64,${data.toString("base64")}`;
      };
      const [backgroundUrl, titleUrl] = await Promise.all([
        readLayerUrl(check.resolvedLayers.background),
        readLayerUrl(check.resolvedLayers.title)
      ]);
      return {
        id,
        kind: "compose",
        settings: {
          colors: preset.settings?.colors || { start: "#61dbe9", end: "#1041da" },
          dim: preset.settings?.dim ?? 20,
          titleText: preset.settings?.titleText ?? "BROWN DUST 2"
        },
        characterPreviewUrl,
        backgroundUrl,
        titleUrl
      };
    });
    writes = run;
    return run;
  },
  async savePreset({ name, settings, thumbnail }) {
    name = String(name || "").trim().slice(0, 80);
    if (!name) throw new Error("请输入预设名称");
    const characterId = settings?.character?.characterId || "";
    if (!/^\d{6}$/.test(characterId)) throw new Error("人物设置无效");
    const parsedThumb = parsePresetThumbnail(thumbnail);
    await initializeLibrary();
    const update = writes.catch(() => {}).then(async () => {
      const snapshot = await librarySnapshot();
      if (!snapshot.characters.has(characterId)) throw new Error("当前人物未安装在本地库中，无法保存预设");
      const currentLayers = await readLayers();
      const savedLayers = {};
      const layerDependencies = {};
      for (const kind of layerKeys) {
        if (!currentLayers[kind]) continue;
        const resolved = resolveLayerDependency(null, currentLayers[kind], snapshot.layers[kind]);
        if (!resolved.match) throw new Error(`当前使用的${kind === "title" ? "文字" : kind === "background" ? "背景" : "装饰"}图片不在本地素材库中，无法保存预设`);
        savedLayers[kind] = {
          path: resolved.match.path,
          name: currentLayers[kind].name || resolved.match.id,
          mime: resolved.match.mime,
          sha256: resolved.match.sha256,
          libraryId: resolved.match.id
        };
        layerDependencies[kind] = { libraryId: resolved.match.id, sha256: resolved.match.sha256 };
      }
      const id = crypto.randomUUID();
      await fs.mkdir(presetsRoot, { recursive: true });
      let thumbnailMeta;
      let thumbPath;
      if (parsedThumb) {
        const thumbFile = `${id}.${parsedThumb.ext}`;
        thumbPath = path.join(presetsRoot, thumbFile);
        const tempThumb = `${thumbPath}.${crypto.randomUUID()}.tmp`;
        await fs.writeFile(tempThumb, parsedThumb.data);
        await fs.rename(tempThumb, thumbPath);
        thumbnailMeta = { file: thumbFile, mime: parsedThumb.mime };
      }
      const preset = {
        id,
        name,
        settings,
        layers: savedLayers,
        dependencies: { characterId, layers: layerDependencies },
        ...(thumbnailMeta ? { thumbnail: thumbnailMeta } : {})
      };
      try {
        await fs.writeFile(path.join(presetsRoot, `${id}.json`), JSON.stringify(preset, null, 2), { flag: "wx" });
      } catch (error) {
        if (thumbPath) await fs.rm(thumbPath, { force: true }).catch(() => {});
        throw error;
      }
      emit?.("presetsChanged", { reason: "save", id });
      return { id, name, hasThumbnail: Boolean(thumbnailMeta) };
    });
    writes = update;
    return update;
  },
  async deletePreset({ id }) {
    ensurePresetId(id);
    const update = writes.catch(() => {}).then(async () => {
      if (!await resolvePresetFile(`${id}.json`)) throw new Error("预设不存在");
      await deletePresetFiles(id);
      emit?.("presetsChanged", { reason: "delete", deletedIds: [id] });
      return { id };
    });
    writes = update;
    return update;
  },
  async applyPreset({ id }) {
    ensurePresetId(id);
    await initializeLibrary();
    const update = writes.catch(() => {}).then(async () => {
      const preset = await readPreset(id);
      const check = await checkPreset(id, preset);
      const nextLayers = {};
      for (const kind of layerKeys) {
        const match = check.resolvedLayers[kind];
        if (!match) continue;
        nextLayers[kind] = {
          path: match.path,
          name: preset.layers?.[kind]?.name || match.id,
          mime: match.mime,
          sha256: match.sha256,
          libraryId: match.id
        };
      }
      await atomicJson(layerStatePath, nextLayers);
      emit?.("layersChanged", {});
      return preset.settings;
    });
    writes = update;
    return update;
  },
  async importLayer({ layer, path: source }) {
    if (typeof source !== "string" || !path.isAbsolute(source)) throw new Error("请提供图片的本地绝对路径");
    const stat = await fs.stat(source);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("请选择 16 MB 以内的图片文件");
    return importData({ layer, name: source, data: await fs.readFile(source) });
  },
  async importLayerData({ layer, name, base64 }) {
    if (typeof base64 !== "string" || base64.length > 23 * 1024 * 1024) throw new Error("图片过大");
    return importData({ layer, name, data: Buffer.from(base64, "base64") });
  },
  async getLayers({ metadataOnly = false } = {}) {
    const state = await readLayers();
    if (metadataOnly) return state;
    const result = {};
    for (const layer of layerKeys) if (state[layer]) {
      let data;
      try { data = await fs.readFile(state[layer].path); }
      catch (error) { if (error.code === "ENOENT") continue; throw error; }
      result[layer] = { ...state[layer], url: `data:${state[layer].mime};base64,${data.toString("base64")}` };
    }
    return result;
  },
  async clearLayer({ layer }) {
    if (!layerKeys.includes(layer)) throw new Error("Unknown layer");
    const update = writes.catch(() => {}).then(async () => {
      const state = await readLayers();
      delete state[layer];
      await fs.mkdir(path.dirname(layerStatePath), { recursive: true });
      await fs.writeFile(layerStatePath + ".tmp", JSON.stringify(state, null, 2));
      await fs.rename(layerStatePath + ".tmp", layerStatePath);
      emit?.("layersChanged", { layer });
      return true;
    });
    writes = update;
    return update;
  },
  async listHiddenOnlineCharacters() {
    await initializeLibrary();
    if (!installedHiddenReconciliation) {
      installedHiddenReconciliation = (async () => {
        const installed = await scanInstalledCharacters();
        if (installed.size) await mutateHiddenOnlineIds([...installed.keys()], []);
      })().catch(error => { installedHiddenReconciliation = null; throw error; });
    }
    await installedHiddenReconciliation;
    return { ids: [...(await readHiddenOnlineSnapshot())].sort() };
  },
  async hideOnlineCharacters({ ids } = {}) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new Error("请选择要隐藏的服装");
    await initializeLibrary();
    return { ids: await mutateHiddenOnlineIds(ids, []) };
  },
  async restoreOnlineCharacters({ ids } = {}) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw new Error("请选择要恢复的服装");
    await initializeLibrary();
    return { ids: await mutateHiddenOnlineIds([], ids) };
  },
  async listBd2Characters() {
    requireViewer();
    const [entries, portraits, local, hidden] = await Promise.all([catalog(), icons().catch(() => []), api.listLibrary({ kind: "characters" }), readHiddenOnlineSnapshot()]);
    const installed = new Set(local.map(item => item.id));
    const byId = new Map(portraits.map(item => [item.id, item.file]));
    return entries.map(item => ({ ...item, version: "r18", installed: installed.has(item.id), hidden: hidden.has(item.id), iconUrl: byId.has(item.id) ? trustedPath(byId.get(item.id).url) : undefined }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  async loadBd2Assets(input = {}) {
    const characterId = String(input.characterId || "");
    const version = "r18";
    ensureCharacterId(characterId);
    await initializeLibrary();
    const directory = path.join(characterRoot, characterId);
    const installed = await readInstalledCharacter(characterId);
    if (installed) {
      if (input.installOnly === true) return { installed: characterId };
      const read = name => fs.readFile(path.join(directory, name));
      const [skeleton, atlas, texture] = await Promise.all([read("skeleton.skel"), read("model.atlas"), read("texture.png")]);
      return { skeleton: skeleton.toString("base64"), atlas: atlas.toString("utf8"), texture: texture.toString("base64"), parseScale: installed.parseScale || .01, name: installed.name, version, animationAliases: installed.animationAliases || {}, animations: installed.animations || [] };
    }

    if (!standingVersions) standingVersions = json("data/character-version-options.json").catch(error => {
      standingVersions = null;
      throw error;
    });
    const versions = await standingVersions;
    const character = versions.items?.find(item => item.id === characterId);
    const catalogPath = character?.standing?.[version]?.catalogUrl;
    const modelCatalog = await json(catalogPath);
    const option = modelCatalog.items?.find(item => item.id === characterId)?.options?.find(item => item.id === "standing");
    const scene = await json(option?.sceneUrl);
    const component = scene.nodes?.flatMap(node => node.components || []).find(item => item.kind === "spine");
    const media = scene.media?.[component?.mediaId];
    if (!media?.skeleton || !media.atlas || !media.pages) throw new Error("This character has no supported standing model");
    if (Object.keys(media.pages).length !== 1) throw new Error("This character uses multiple texture pages, which are not supported yet");
    const [skeleton, atlas, pages] = await Promise.all([
      asset(media.skeleton),
      asset(media.atlas),
      Promise.all(Object.entries(media.pages).map(async ([name, file]) => [name, await asset(file)]))
    ]);
    const names = await catalog().catch(() => []);
    const name = names.find(item => item.id === characterId)?.name || characterId;
    const animationAliases = character?.standing?.[version]?.animations || {};
    if (input.previewOnly === true) {
      return { skeleton: skeleton.toString("base64"), atlas: atlas.toString("utf8"), texture: pages[0][1].toString("base64"), parseScale: media.parseScale || .01, name, version, animationAliases };
    }
    const entry = await installCharacter(characterId, name, { skeleton, atlas, texture: pages[0][1], parseScale: media.parseScale || .01, animationAliases });
    if (input.keepVisible !== true) await mutateHiddenOnlineIds([characterId], []);
    emit?.("libraryChanged", { kind: "characters" });
    if (input.installOnly === true) return { installed: characterId };
    return { skeleton: skeleton.toString("base64"), atlas: atlas.toString("utf8"), texture: pages[0][1].toString("base64"), parseScale: entry.parseScale || .01, name, version, animationAliases, animations: entry.animations || [] };
  }
  };
  libraryWindow = createLibraryWindowServer({
    api, emit: hostEmit, root: task,
    assets: () => path.dirname(fileURLToPath(import.meta.url))
  });
  api.openLibraryWindow = input => libraryWindow.open(input);
  api.publishLibraryState = input => libraryWindow.publishState(input);
  api.settleLibraryAction = input => libraryWindow.settle(input);
  provide?.("bd2.community.wallpaper", { importLayer: api.importLayer, clearLayer: api.clearLayer });
  return api;
};
