import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

// Costume Ultimate-skill (cutscene) catalogue + verified resource service.
// Dependencies are injected by bd2-backend.mjs so the same trustedPath / checksum rules are reused:
//   json(relative, {timeout, signal})  -> parsed JSON from the trusted viewer origin
//   raw(relative, {timeout, signal})   -> Buffer from the trusted viewer origin
//   asset(file, {timeout, signal})     -> sha256 + size verified Buffer (disk cached)
const MAX_NODES = 500;
const MAX_TRACKS = 900;
const MAX_MEDIA = 64;
const MAX_TOTAL_BYTES = 96 * 1024 * 1024;
const MAX_TOTAL_PIXELS = 96_000_000;
const MAX_SCENE_SECONDS = 90;
const CHUNK = 1536 * 1024;
const JOB_LIMIT = 4;
const JOB_DEADLINE_MS = 170000;
const SUPPORTED_COMPONENTS = new Set(["image", "spine"]);

const hex64 = value => typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
const safeId = value => typeof value === "string" && /^[A-Za-z0-9_.-]{1,96}$/.test(value);
const fileMeta = file => file && typeof file.url === "string" && hex64(file.sha256) && Number.isSafeInteger(file.bytes) && file.bytes > 0 && file.bytes <= 32 * 1024 * 1024;
const finite = value => typeof value === "number" && Number.isFinite(value);

export function describeScene(scene) {
  const tracks = new Map();
  for (const track of scene.timeline?.spineTracks || []) for (const clip of track.clips || []) {
    if (typeof clip.animation !== "string") continue;
    tracks.set(clip.animation, { name: clip.animation, start: clip.start, duration: clip.duration, ...(tracks.get(clip.animation) ? { repeated: true } : {}) });
  }
  return { duration: scene.timeline.durationSeconds, animations: [...tracks.values()].map(item => ({ name: item.name.slice(0, 120), start: Number(item.start) || 0, duration: Number(item.duration) || 0 })) };
}

// Returns { ok:false, reason } for a scene this player cannot render faithfully; warnings list ignored features.
export function validateScene(scene) {
  const warnings = [];
  if (!scene || typeof scene !== "object") return { ok: false, reason: "技能数据格式无效" };
  if (scene.schemaVersion !== 1) return { ok: false, reason: `不支持的技能场景版本 ${scene.schemaVersion}` };
  if (scene.layout?.rootMode !== "stretch-to-host" || scene.layout?.scaleMode !== "scale-with-screen-size") return { ok: false, reason: "不支持的技能画布布局" };
  const reference = scene.layout.referenceSize;
  if (!finite(reference?.x) || !finite(reference?.y) || reference.x <= 0 || reference.y <= 0) return { ok: false, reason: "技能画布尺寸无效" };
  if (!Array.isArray(scene.nodes) || !scene.nodes.length || scene.nodes.length > MAX_NODES) return { ok: false, reason: "技能节点数量超出限制" };
  const timeline = scene.timeline;
  if (!timeline || !finite(timeline.durationSeconds) || timeline.durationSeconds <= 0 || timeline.durationSeconds > MAX_SCENE_SECONDS) return { ok: false, reason: "技能时间轴无效或过长" };
  const trackCount = (timeline.spineTracks?.length || 0) + (timeline.propertyTracks?.length || 0) + (timeline.activationTracks?.length || 0);
  if (trackCount > MAX_TRACKS) return { ok: false, reason: "技能时间轴轨道过多" };
  const ids = new Set();
  let spines = 0;
  for (const node of scene.nodes) {
    if (typeof node?.id !== "string" || ids.has(node.id)) return { ok: false, reason: "技能节点编号无效" };
    ids.add(node.id);
    if (node.layout?.kind !== "rect") return { ok: false, reason: `不支持的节点布局 ${node.layout?.kind}` };
    for (const component of node.components || []) {
      if (!SUPPORTED_COMPONENTS.has(component.kind)) { warnings.push(`未渲染组件：${component.kind}`); continue; }
      if (!scene.media?.[component.mediaId]) return { ok: false, reason: "技能引用了缺失的资源" };
      if (component.kind === "spine") {
        spines++;
        if (scene.media[component.mediaId].kind !== "spine") return { ok: false, reason: "技能骨骼资源类型不匹配" };
      }
    }
  }
  for (const node of scene.nodes) if (node.parentId && !ids.has(node.parentId)) return { ok: false, reason: "技能节点父级缺失" };
  if (!spines) return { ok: false, reason: "技能场景没有骨骼动画" };
  if (!(timeline.spineTracks || []).some(track => track.clips?.length)) return { ok: false, reason: "技能场景没有骨骼动画片段" };
  return { ok: true, warnings: [...new Set(warnings)], spines };
}

export function createSkillService({ json, raw, asset, cacheDir }) {
  let versions;
  const listings = new Map();
  const scenes = new Map();
  const jobs = new Map();
  let lastRead;
  async function saveJson(file, value) {
    await fs.mkdir(cacheDir, { recursive: true });
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(value));
    await fs.rename(temporary, file);
  }

  async function ultimates(characterId, signal) {
    const catalogFile = path.join(cacheDir, "ultimate-catalog.json");
    if (!versions) {
      try {
        const cached = JSON.parse(await fs.readFile(catalogFile, "utf8"));
        if (Array.isArray(cached.entries)) versions = { time: Date.now(), map: new Map(cached.entries) };
      } catch { /* first download below */ }
    }
    if (!versions || Date.now() - versions.time > 10 * 60000) {
      try {
        const data = await json("data/character-version-options.json", { timeout: 8000, signal });
        const map = new Map();
        for (const item of data.items || []) {
          if (!/^\d{6}$/.test(item?.id)) continue;
          map.set(item.id, (Array.isArray(item.ultimate?.r18) ? item.ultimate.r18 : [])
            .filter(entry => safeId(entry?.id) && typeof entry.catalogUrl === "string" && ["cutscene", "loop"].includes(entry.variant))
            .map(entry => ({ id: entry.id, label: String(entry.label || "").slice(0, 120), variant: entry.variant, catalogUrl: entry.catalogUrl })));
        }
        versions = { time: Date.now(), map };
        await saveJson(catalogFile, { entries: [...map] });
      } catch (error) {
        if (!versions) throw error;
      }
    }
    return versions.map.get(characterId) || [];
  }

  async function verifiedScene(url, sha256, options) {
    const key = sha256.toLowerCase();
    if (scenes.has(key)) return scenes.get(key);
    await fs.mkdir(cacheDir, { recursive: true });
    const file = path.join(cacheDir, `scene-${key}.json`);
    const matches = data => crypto.createHash("sha256").update(data).digest("hex") === key;
    let data;
    try { data = await fs.readFile(file); } catch { /* download below */ }
    if (!data || !matches(data)) {
      data = await raw(url, { ...options, limit: 4 * 1024 * 1024 });
      if (!matches(data)) throw new Error("技能数据校验失败");
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      await fs.writeFile(temporary, data);
      await fs.rename(temporary, file);
    }
    const scene = JSON.parse(data.toString("utf8"));
    if (scenes.size >= 8) scenes.delete(scenes.keys().next().value);
    scenes.set(key, scene);
    return scene;
  }

  async function resolveOption(option, options) {
    const index = path.join(cacheDir, `option-${crypto.createHash("sha256").update(option.catalogUrl).digest("hex")}.json`);
    let picked;
    try {
      const cached = JSON.parse(await fs.readFile(index, "utf8"));
      if (typeof cached.sceneUrl === "string" && hex64(cached.sceneSha256)) picked = cached;
    } catch { /* first download below */ }
    if (!picked) {
      const catalog = await json(option.catalogUrl, { timeout: 6000, ...options });
      const entry = (catalog.items || []).find(item => item.id === option.id);
      picked = entry?.options?.find(candidate => typeof candidate?.sceneUrl === "string" && hex64(candidate.sceneSha256));
      if (picked) await saveJson(index, { sceneUrl: picked.sceneUrl, sceneSha256: picked.sceneSha256 });
    }
    if (!picked) throw new Error("技能目录没有可校验的场景");
    const scene = await verifiedScene(picked.sceneUrl, picked.sceneSha256, { timeout: 6000, ...options });
    const verdict = validateScene(scene);
    if (!verdict.ok) throw new Error(verdict.reason);
    return { scene, verdict };
  }

  function entryTitle(option, loopIndex) {
    return option.variant === "cutscene" ? "Full cutscene" : `Loop ${loopIndex}`;
  }

  async function listSkills({ characterId }) {
    if (!/^\d{6}$/.test(characterId || "")) throw new Error("人物编号无效");
    const cached = listings.get(characterId);
    if (cached && Date.now() - cached.time < 10 * 60000) return cached.value;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 19000);
    try {
      const entries = (await ultimates(characterId, controller.signal)).sort((a, b) => (a.variant === "cutscene" ? 0 : 1) - (b.variant === "cutscene" ? 0 : 1) || a.id.localeCompare(b.id, "en", { numeric: true })).slice(0, 8);
      if (!entries.length) return { characterId, available: false, reason: "此服装没有可用的 R18 大招动画源", options: [] };
      let loopIndex = 0;
      const options = await Promise.all(entries.map(async option => {
        const base = { id: option.id, variant: option.variant, kind: option.variant, sourceLabel: option.label };
        const index = option.variant === "loop" ? ++loopIndex : 0;
        const title = entryTitle(option, index);
        try {
          const { scene, verdict } = await resolveOption(option, { signal: controller.signal });
          return { ...base, title, index, available: true, ...describeScene(scene), warnings: verdict.warnings };
        } catch (error) {
          return { ...base, title, index, available: false, reason: error.name === "AbortError" ? "读取技能信息超时" : error.message, animations: [], duration: 0 };
        }
      }));
      const value = { characterId, available: options.some(item => item.available), reason: options.some(item => item.available) ? "" : options[0]?.reason || "技能不可用", options };
      if (value.available) {
        if (listings.size >= 40) listings.delete(listings.keys().next().value);
        listings.set(characterId, { time: Date.now(), value });
      }
      return value;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("读取技能列表超时，请稍后重试");
      throw error;
    } finally { clearTimeout(deadline); }
  }

  function buildJobModel(scene) {
    const resources = new Map();
    const media = {};
    let counter = 0;
    let bytes = 0;
    let pixels = 0;
    const add = (role, file) => {
      if (!fileMeta(file)) throw new Error("技能资源信息无效");
      bytes += file.bytes;
      if (bytes > MAX_TOTAL_BYTES) throw new Error("技能资源过大，已拒绝加载");
      const key = `r${counter++}`;
      resources.set(key, { role, file });
      return key;
    };
    const used = new Set();
    for (const node of scene.nodes) for (const component of node.components || []) if (SUPPORTED_COMPONENTS.has(component.kind)) used.add(component.mediaId);
    if (used.size > MAX_MEDIA) throw new Error("技能资源数量过多");
    for (const id of used) {
      const item = scene.media[id];
      if (item.kind === "image") {
        if (!Number.isSafeInteger(item.width) || !Number.isSafeInteger(item.height) || item.width < 1 || item.height < 1 || item.width > 4096 || item.height > 4096) throw new Error("技能图片尺寸无效");
        pixels += item.width * item.height;
        media[id] = { kind: "image", key: add("image", item.file), width: item.width, height: item.height, wrapMode: item.wrapMode === "repeat" ? "repeat" : "clamp" };
      } else if (item.kind === "spine") {
        const pages = Object.entries(item.pages || {});
        if (!pages.length || pages.length > 8) throw new Error("技能骨骼贴图页数量不受支持");
        media[id] = {
          kind: "spine", version: String(item.version || ""), skeleton: add("skeleton", item.skeleton), atlas: add("atlas", item.atlas),
          pages: Object.fromEntries(pages.map(([name, file]) => { if (typeof name !== "string" || name.length > 160) throw new Error("贴图页名称无效"); return [name, add("page", file)]; })),
          parseScale: finite(item.parseScale) && item.parseScale > 0 ? item.parseScale : .01,
          defaultMixSeconds: finite(item.defaultMixSeconds) ? Math.max(0, Math.min(2, item.defaultMixSeconds)) : 0,
          mixes: Array.isArray(item.mixes) ? item.mixes.filter(mix => typeof mix?.from === "string" && typeof mix?.to === "string" && finite(mix.seconds)).slice(0, 64) : []
        };
      }
    }
    if (pixels > MAX_TOTAL_PIXELS) throw new Error("技能图片总像素过大，已拒绝加载");
    const client = {
      layout: scene.layout, nodes: scene.nodes, media,
      timeline: { durationSeconds: scene.timeline.durationSeconds, spineTracks: scene.timeline.spineTracks || [], activationTracks: scene.timeline.activationTracks || [], propertyTracks: scene.timeline.propertyTracks || [] }
    };
    return { resources, client, pixels };
  }

  async function run(job, option) {
    try {
      const { signal } = job.controller;
      const { scene, verdict } = await resolveOption(option, { timeout: 12000, signal });
      signal.throwIfAborted();
      const model = buildJobModel(scene);
      job.resources = model.resources;
      job.client = model.client;
      job.warnings = verdict.warnings;
      job.total = model.resources.size;
      let pixels = model.pixels;
      const queue = [...model.resources.entries()];
      const deadline = Date.now() + JOB_DEADLINE_MS;
      const workers = Array.from({ length: 3 }, async () => {
        while (queue.length && job.state === "loading") {
          if (Date.now() > deadline) throw new Error("技能资源下载超时");
          const [key, resource] = queue.shift();
          const data = await asset(resource.file, { timeout: 20000, signal });
          signal.throwIfAborted();
          if (resource.role === "atlas") {
            for (const match of data.toString("utf8").matchAll(/^\s*size\s*:\s*(\d+)\s*,\s*(\d+)/gim)) pixels += Number(match[1]) * Number(match[2]);
            if (pixels > MAX_TOTAL_PIXELS) throw new Error("技能图集总像素过大，已拒绝加载");
          }
          job.done++;
        }
      });
      await Promise.all(workers);
      if (job.state === "loading") job.state = "ready";
    } catch (error) {
      job.controller.abort();
      job.state = "failed";
      job.error = error.name === "AbortError" ? "技能资源下载超时" : error.message || String(error);
    }
  }

  function release({ jobId }) {
    const job = jobs.get(jobId);
    if (job) {
      job.state = "cancelled";
      job.controller.abort();
      jobs.delete(jobId);
    }
    if (lastRead?.jobId === jobId) lastRead = undefined;
    return true;
  }

  function status(job) {
    return { jobId: job.id, state: job.state, done: job.done, total: job.total, error: job.error || "", warnings: job.warnings || [], ...(job.state === "ready" ? { scene: job.client } : {}) };
  }

  async function prepare({ characterId, optionId }) {
    if (!/^\d{6}$/.test(characterId || "") || !safeId(optionId)) throw new Error("技能参数无效");
    const option = (await ultimates(characterId)).find(item => item.id === optionId);
    if (!option) throw new Error("此服装没有所选技能");
    // The renderer shares its warm-up promise. Separate callers need independent release handles.
    while (jobs.size >= JOB_LIMIT) release({ jobId: [...jobs.values()].sort((a, b) => a.touched - b.touched)[0].id });
    const job = { id: crypto.randomBytes(12).toString("hex"), controller: new AbortController(), characterId, optionId, state: "loading", done: 0, total: 0, touched: Date.now(), resources: new Map() };
    jobs.set(job.id, job);
    run(job, option);
    return status(job);
  }

  const jobById = jobId => { const job = typeof jobId === "string" ? jobs.get(jobId) : undefined; if (!job) throw new Error("技能任务已失效，请重新加载"); job.touched = Date.now(); return job; };

  return {
    listSkills,
    prepare,
    status: ({ jobId }) => status(jobById(jobId)),
    async read({ jobId, key, offset = 0 }) {
      const job = jobById(jobId);
      if (job.state !== "ready") throw new Error("技能资源尚未准备好");
      const resource = job.resources.get(key);
      if (!resource || !Number.isSafeInteger(offset) || offset < 0) throw new Error("技能资源参数无效");
      if (lastRead?.jobId !== job.id || lastRead.key !== key) {
        const data = await asset(resource.file, { timeout: 20000, signal: job.controller.signal });
        job.controller.signal.throwIfAborted();
        lastRead = { jobId: job.id, key, data };
      }
      const slice = lastRead.data.subarray(offset, offset + CHUNK);
      return { data: slice.toString("base64"), bytesRead: slice.length, total: lastRead.data.length, role: resource.role };
    },
    release
  };
}
