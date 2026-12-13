import "@pixi/unsafe-eval";
import { installWallpaperPanel } from "./panel.js";
import { createFrameGate, isIdleAnimation, nextIdle } from "./animation-options.js";
import { createSceneRuntime } from "./scene-player.js";
import { conversationIdFromLocation, createChatSwitchTracker, createThinkingTracker } from "./skill-triggers.js";
import { normalizeVisualSettings } from "./visual-settings.js";
import { Application, BaseTexture, ALPHA_MODES } from "pixi.js";
import {
  AtlasAttachmentLoader, SkeletonBinary, Spine, SpineTexture, TextureAtlas
} from "@esotericsoftware/spine-pixi-v7";

codexPlus.extension((ctx) => {
  const id = "bd2-wallpaper-community";
  const config = ctx.config || {};
  let selection = { ...(ctx.storage?.get("character", null) || { characterId: "" }), version: "r18" };
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback;
  const colorStart = color(config.backgroundStart, "#61dbe9");
  const colorEnd = color(config.backgroundEnd, "#1041da");
  let title = String(ctx.storage?.get("titleText", config.titleText ?? "BROWN DUST 2")).slice(0, 40);
  const opacity = Math.min(85, Math.max(0, Number(config.dim ?? 20))) / 100;
  const frameDue = createFrameGate(60);
  let visual = normalizeVisualSettings(ctx.storage?.get("visualSettings", {}));
  let disposed = false;
  let app;
  let spine;
  let texture;
  let atlas;
  let frame = 0;
  let last = 0;
  const queue = [];
  let moving = false;
  const SKILL_COOLDOWN_MS = 3000;
  const SKILL_IDLE_DISPOSE_MS = 90000;
  const IDLE_MIX_SECONDS = .55;
  const skill = {
    characterId: "", status: "idle", error: "", reason: "", options: [], selected: "", listing: null,
    runtime: null, runtimeKey: "", loading: null, loadingKey: "", progress: 0, playing: false, fadingOut: false,
    notes: [], idleTimer: 0, fadeTimer: 0, fadeToken: 0
  };
  let skillRevision = 0;
  let runtimeRevision = 0;
  let lastSwitch = null;
  const animationListeners = new Set();
  const previewListeners = new Set();
  let publishWindowState = () => {};
  let lastPreviewFrame = 0;
  let availableAnimations = [];
  let idleAnimation = "";
  let idleChoices = [];
  let selectedIdles = [];
  let randomIdle = true;
  let idleDeadline = 0;
  function scheduleIdle() {
    idleDeadline = performance.now() + visual.idleIntervalSeconds * 1000;
  }
  let interactionAnimation = "";
  let currentEntry;
  let loadRevision = 0;
  let loading = false;
  let loadedCharacterKey = "";
  let inFlightLoad = null;
  let characterEnabled = !!selection.characterId && ctx.storage?.get("characterHidden", false) !== true;
  let loadError = "";
  let lastTrigger = null;
  const animationState = () => ({
    loading, current: character.dataset.animation || "",
    idle: idleAnimation, motion: interactionAnimation,
    idles: [...idleChoices], idleOptions: { selected: [...selectedIdles], random: randomIdle },
    hasMotion: Boolean(interactionAnimation),
    available: availableAnimations.map(item => ({ ...item })),
    lastTrigger, lastSwitch, error: loadError, queueLength: queue.length,
    skill: skillState()
  });
  function skillState() {
    return {
      status: skill.status, error: skill.error, reason: skill.reason, selected: skill.selected,
      options: skill.options.map(item => ({ ...item, animations: (item.animations || []).map(animation => ({ ...animation })) })),
      playing: skill.playing, loadingRuntime: Boolean(skill.loading), progress: skill.progress,
      notes: [...skill.notes], cooldownMs: SKILL_COOLDOWN_MS
    };
  }
  function notifyAnimation() {
    const state = animationState();
    for (const listener of animationListeners) {
      try { listener(state); } catch (error) { ctx.fail?.(error); }
    }
    publishWindowState();
  }
  function renderFrame(forcePreview = false) {
    if (!app) return;
    const scene = skill.playing ? skill.runtime : null;
    if (scene) scene.render(); else app.render();
    if (document.hidden || !previewListeners.size) return;
    const now = performance.now();
    if (!forcePreview && now - lastPreviewFrame < 1000 / 8) return;
    lastPreviewFrame = now;
    for (const listener of previewListeners) {
      try { listener(scene ? scene.view : app.view); }
      catch (error) {
        previewListeners.delete(listener);
        ctx.fail?.(error);
      }
    }
  }
  const layer = document.createElement("div");
  const wallpaperContent = document.createElement("div");
  wallpaperContent.setAttribute("data-codex-plus-ext", id);
  wallpaperContent.id = "bd2-wallpaper-content";
  const character = document.createElement("div");
  const sceneHost = document.createElement("div");
  sceneHost.setAttribute("data-codex-plus-ext", id);
  sceneHost.id = "bd2-liberta-scene";
  const style = document.createElement("style");
  layer.setAttribute("data-codex-plus-ext", id);
  character.setAttribute("data-codex-plus-ext", id);
  style.setAttribute("data-codex-plus-ext", id);
  layer.id = "bd2-liberta-wallpaper";
  character.id = "bd2-liberta-character";
  style.id = "codex-plus-ext-bd2-liberta-style";
  style.textContent = `
    #bd2-liberta-wallpaper{position:fixed;inset:0;z-index:0;overflow:hidden;pointer-events:none}
    #bd2-wallpaper-content{position:absolute;inset:0;z-index:1;pointer-events:none}
    #bd2-liberta-wallpaper .bd2-layer{position:absolute;inset:0;width:100%;height:100%}
    #bd2-liberta-wallpaper img.bd2-layer{object-fit:cover}
    #bd2-liberta-color{background:linear-gradient(130deg,${colorStart},${colorEnd})}
    #bd2-liberta-dim{position:absolute;inset:0;z-index:3;background:rgba(0,0,0,${opacity})}
    #bd2-liberta-character{position:absolute;top:0;bottom:0;left:50%;width:min(100%,80vh);transform:translateX(-50%);z-index:2;opacity:1;transition:opacity var(--bd2-skill-out,0ms) ease-in-out}
    #bd2-liberta-character[data-skill-dimmed="true"]{opacity:0;transition-duration:220ms}
    #bd2-liberta-character canvas{width:100%;height:100%;display:block}
    #bd2-liberta-scene{position:absolute;inset:0;z-index:2;pointer-events:none;overflow:hidden;opacity:0;transition:opacity 220ms ease}
    #bd2-liberta-scene[data-phase="visible"]{opacity:1}
    #bd2-liberta-scene[data-phase="fading-out"]{opacity:0;transition:opacity var(--bd2-skill-out,0ms) ease-in-out}
    #bd2-liberta-scene canvas{width:100%;height:100%;display:block}
    @media (prefers-reduced-motion:reduce){
      #bd2-liberta-character,#bd2-liberta-scene{transition:none!important}
    }
    html[data-bd2-liberta="on"] body{isolation:isolate}
    @layer properties {
      html[data-bd2-liberta="on"] #root aside[data-app-shell-left-panel-appearance],
      html[data-bd2-liberta="on"] #root header[data-app-shell-titlebar],
      html[data-bd2-liberta="on"] #root [data-app-shell-frame] > div:has(+ [data-app-shell-workspace-row]) {
        background:color-mix(in srgb,var(--color-surface,#20242c) 28%,transparent)!important;
        backdrop-filter:blur(var(--bd2-topbar-blur,2px))!important;
        -webkit-backdrop-filter:blur(var(--bd2-topbar-blur,2px))!important;
      }
      html[data-bd2-liberta="on"] #root aside[data-app-shell-left-panel-appearance] {
        backdrop-filter:blur(var(--bd2-sidebar-blur,2px))!important;
        -webkit-backdrop-filter:blur(var(--bd2-sidebar-blur,2px))!important;
      }
    }
    html[data-bd2-liberta="on"] [data-app-shell-fade="true"]{background:none!important;background-image:none!important;box-shadow:none!important}
    @layer properties {
      html[data-bd2-liberta="on"] body #root :is([data-thread-scroll-footer],[data-thread-composer-backdrop],div:has(>[data-thread-scroll-footer])),
      html[data-bd2-liberta="on"] body #root :is([data-thread-scroll-footer],[data-thread-composer-backdrop],div:has(>[data-thread-scroll-footer]))::before,
      html[data-bd2-liberta="on"] body #root :is([data-thread-scroll-footer],[data-thread-composer-backdrop],div:has(>[data-thread-scroll-footer]))::after {
        background:transparent!important;background-image:none!important;box-shadow:none!important;backdrop-filter:none!important;
      }
    }
    html[data-bd2-liberta="on"] [data-pip-anchor-host="codex-main-thread"]{--app-shell-content-fade:none;--thread-composer-background:transparent}
    html[data-bd2-liberta="on"] :is([data-thread-scroll-footer=true],[data-thread-composer-backdrop=true],[data-pip-anchor-host=codex-main-thread]>div:has(>[data-thread-scroll-footer=true])),
    html[data-bd2-liberta="on"] :is([data-thread-scroll-footer=true],[data-thread-composer-backdrop=true],[data-pip-anchor-host=codex-main-thread]>div:has(>[data-thread-scroll-footer=true]))::before,
    html[data-bd2-liberta="on"] :is([data-thread-scroll-footer=true],[data-thread-composer-backdrop=true],[data-pip-anchor-host=codex-main-thread]>div:has(>[data-thread-scroll-footer=true]))::after{background:none!important;box-shadow:none!important;backdrop-filter:none!important}
    html[data-bd2-liberta="on"] [data-app-shell-main-content-layout=thread-edge-scroll] [aria-hidden=true][class*='app-shell-content-fade']{background:none!important}
    html[data-bd2-liberta="on"] #root :is([data-codex-composer-root] [data-composer-surface-variant],[data-summary-panel-variant=summary],[data-user-message-bubble=true]){background:rgba(24,28,34,.45)!important;backdrop-filter:none!important}
    html[data-bd2-liberta="on"] #root{position:relative;z-index:1;background:transparent!important}
    html[data-bd2-liberta="on"] [data-app-shell-frame="true"],
    html[data-bd2-liberta="on"] [data-app-shell-page-surface],
    html[data-bd2-liberta="on"] [data-app-shell-active-page],
    html[data-bd2-liberta="on"] [data-app-shell-surface-backing],
    html[data-bd2-liberta="on"] [data-app-shell-workspace-row="true"],
    html[data-bd2-liberta="on"] [data-app-shell-main-surface],
    html[data-bd2-liberta="on"] [data-app-shell-main-content-layout],
    html[data-bd2-liberta="on"] [data-ds-part="thread"]{background:transparent!important;background-image:none!important}
  `;
  const base = document.createElement("div");
  base.id = "bd2-liberta-color";
  base.className = "bd2-layer";
  base.setAttribute("data-codex-plus-ext", id);
  const ns = "http://www.w3.org/2000/svg";
  const titleLayer = document.createElementNS(ns, "svg");
  titleLayer.setAttribute("data-codex-plus-ext", id);
  titleLayer.setAttribute("class", "bd2-layer");
  titleLayer.setAttribute("viewBox", "0 0 1672 941");
  titleLayer.setAttribute("preserveAspectRatio", "xMidYMid slice");
  const label = document.createElementNS(ns, "text");
  label.setAttribute("data-codex-plus-ext", id);
  for (const [key, value] of Object.entries({x: "836", y: "558", "text-anchor": "middle", textLength: "1330", lengthAdjust: "spacingAndGlyphs", "font-family": "Impact, Arial Narrow, sans-serif", "font-size": "390", "font-weight": "bold", fill: "#fff"})) label.setAttribute(key, value);
  label.textContent = title;
  titleLayer.appendChild(label);
  const dim = document.createElement("div");
  dim.id = "bd2-liberta-dim";
  dim.setAttribute("data-codex-plus-ext", id);
  layer.appendChild(wallpaperContent);
  wallpaperContent.append(base, titleLayer, character);
  layer.appendChild(sceneHost);
  layer.appendChild(dim);

  const titleImage = document.createElement("img");
  titleImage.setAttribute("data-codex-plus-ext", id);
  titleImage.className = "bd2-layer";
  titleImage.id = "bd2-title-image";
  titleImage.hidden = true;
  wallpaperContent.insertBefore(titleImage, character);
  const backgroundImage = document.createElement("img");
  backgroundImage.setAttribute("data-codex-plus-ext", id);
  backgroundImage.className = "bd2-layer";
  backgroundImage.id = "bd2-background-image";
  backgroundImage.hidden = true;
  wallpaperContent.insertBefore(backgroundImage, titleLayer);
  function applyVisualSettings() {
    wallpaperContent.style.filter = visual.wallpaperBlur ? `blur(${visual.wallpaperBlur}px)` : "none";
    character.style.transform = `translate(calc(-50% + ${visual.characterX}vw), ${visual.characterY}vh)`;
    const titleTransform = `translate(${visual.titleX}vw, ${visual.titleY}vh)`;
    titleImage.style.transform = titleTransform;
    titleLayer.style.transform = titleTransform;
    document.documentElement.style.setProperty("--bd2-topbar-blur", `${visual.topbarBlur}px`);
    document.documentElement.style.setProperty("--bd2-sidebar-blur", `${visual.sidebarBlur}px`);
    layer.style.background = base.style.background || `linear-gradient(130deg,${colorStart},${colorEnd})`;
  }
  function setVisualSettings(patch) {
    const previousInterval = visual.idleIntervalSeconds;
    visual = normalizeVisualSettings({ ...visual, ...patch });
    if (previousInterval !== visual.idleIntervalSeconds) scheduleIdle();
    applyVisualSettings();
    ctx.storage?.set("visualSettings", { ...visual });
    publishWindowState();
    return { ...visual };
  }
  applyVisualSettings();
  let layersRevision = 0;
  let layerUpdate;
  function applyLayers() {
    if (layerUpdate) return layerUpdate;
    const update = renderLayers().finally(() => { if (layerUpdate === update) layerUpdate = null; });
    layerUpdate = update;
    return update;
  }
  async function renderLayers() {
    const revision = ++layersRevision;
    const layers = await ctx.backend.call("getLayers");
    if (disposed || revision !== layersRevision) return;
    for (const [key, node] of [["title", titleImage], ["background", backgroundImage]]) {
      if (layers[key]) {
        const image = new Image();
        image.src = layers[key].url;
        await image.decode();
        if (disposed || revision !== layersRevision) return;
        node.src = image.src;
      }
      node.hidden = !layers[key];
    }
    titleLayer.style.display = layers.title ? "none" : "";
    return layers;
  }
  ctx.backend.on?.("layersChanged", () => {
    layerUpdate = null;
    applyLayers().catch(error => ctx.toast?.(error.message, { type: "error" }));
  });

  function bytes(base64) {
    const s = atob(base64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function resize() {
    if (!app || !spine) return;
    const width = Math.max(1, character.clientWidth);
    const height = Math.max(1, innerHeight);
    app.renderer.resize(width, height);
    spine.scale.set(1);
    spine.position.set(0, 0);
    const bounds = spine.getLocalBounds();
    const scale = Math.min(height * .9 / Math.max(1, bounds.height), width * .95 / Math.max(1, bounds.width));
    spine.scale.set(scale);
    spine.position.set(width / 2 - (bounds.x + bounds.width / 2) * scale, height * .95 - (bounds.y + bounds.height) * scale);
    renderFrame();
  }

  function startMotion() {
    if (disposed || !spine || moving || loading || skill.playing || !queue.length) return;
    const request = queue.shift();
    const name = request.name || interactionAnimation;
    if (!name || !availableAnimations.some(item => item.name === name)) {
      queue.length = 0;
      notifyAnimation();
      return;
    }
    moving = true;
    character.dataset.animation = name;
    character.dataset.plays = String(Number(character.dataset.plays || 0) + 1);
    currentEntry = spine.state.setAnimation(0, name, false);
    if (randomIdle && selectedIdles.length > 1) idleAnimation = nextIdle(selectedIdles, idleAnimation);
    spine.state.addAnimation(0, idleAnimation, true, 0);
    notifyAnimation();
  }

  function previewMotion(name = interactionAnimation) {
    if (!spine || loading) throw new Error("人物尚未加载完成");
    if (!name || !availableAnimations.some(item => item.name === name)) throw new Error("当前人物没有这个动画");
    if (queue.length >= 4) throw new Error("动作队列已满，请稍后重试");
    queue.push({ name, source: "preview" });
    startMotion();
    return animationState();
  }

  function setInteractionAnimation(name) {
    if (name && !availableAnimations.some(item => item.name === name && item.name !== idleAnimation)) {
      throw new Error("请选择当前人物的交互动画");
    }
    interactionAnimation = name;
    ctx.storage?.set(`interactionAnimation:${selection.characterId}`, name);
    notifyAnimation();
  }

  function transitionToIdle(name) {
    const previous = spine.state.getCurrent(0);
    if (previous?.loop && previous.animation.name === name) return;
    const fromIdle = previous?.loop && idleChoices.includes(previous.animation.name);
    // Match the breathing phase across idle loops instead of restarting each pose at zero.
    const phase = fromIdle && previous.animation.duration > 0
      ? previous.getAnimationTime() / previous.animation.duration : 0;
    const entry = spine.state.setAnimation(0, name, true);
    if (fromIdle) {
      entry.trackTime = phase * entry.animation.duration;
      entry.mixDuration = IDLE_MIX_SECONDS;
      entry.shortestRotation = true;
      entry.alphaAttachmentThreshold = .5;
      previous.mixAttachmentThreshold = .5;
      previous.mixDrawOrderThreshold = .5;
    }
  }

  function applyIdle(name) {
    if (!spine || !name) return;
    idleAnimation = name;
    transitionToIdle(name);
    character.dataset.animation = name;
    scheduleIdle();
    notifyAnimation();
  }

  function setIdleOptions(options) {
    const selected = [...new Set(options.selected || [])];
    if (!selected.length || selected.some(name => !idleChoices.includes(name))) throw new Error("请至少勾选一个有效的待机动画");
    selectedIdles = selected;
    randomIdle = options.random !== false;
    ctx.storage?.set(`idleOptions:${selection.characterId}`, { selected, random: randomIdle });
    scheduleIdle();
    if (!moving && !selected.includes(idleAnimation)) applyIdle(selected[0]);
    notifyAnimation();
    return animationState();
  }

  const hostSize = () => ({ width: Math.max(1, window.innerWidth), height: Math.max(1, window.innerHeight) });
  const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  const selectedOption = () => skill.options.find(item => item.id === skill.selected && item.available);
  const skillUnavailable = () => skill.status === "loading" ? "技能列表读取中，请稍后" : skill.error || skill.reason || "此服装没有可用的大招动画";

  const prefersReducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

  function cancelSkillFade({ clearScene = false } = {}) {
    ++skill.fadeToken;
    clearTimeout(skill.fadeTimer);
    skill.fadeTimer = 0;
    skill.fadingOut = false;
    delete character.dataset.skillDimmed;
    if (app) app.view.style.visibility = "";
    if (clearScene) {
      delete sceneHost.dataset.phase;
      sceneHost.replaceChildren();
    }
  }

  let skillJob = null;
  function releaseJob(job) {
    if (!job || job.released) return;
    job.released = true;
    if (skillJob === job) skillJob = null;
    job.ready.then(({ jobId }) => ctx.backend.call("releaseCharacterSkill", { jobId })).catch(() => {});
  }
  function prepareJob(characterId, optionId) {
    const key = `${characterId}:${optionId}`;
    if (skillJob?.key === key) return skillJob;
    releaseJob(skillJob);
    const job = { key, ready: ctx.backend.call("prepareCharacterSkill", { characterId, optionId }, { timeout: 24000 }) };
    skillJob = job;
    job.ready.catch(() => { if (skillJob === job) skillJob = null; });
    return job;
  }
  function disposeRuntime({ keepJob = false } = {}) {
    ++runtimeRevision;
    if (!keepJob) releaseJob(skillJob);
    if (skill.playing || skill.fadingOut) endScene({ immediate: true });
    cancelSkillFade({ clearScene: true });
    clearTimeout(skill.idleTimer);
    skill.runtime?.dispose();
    skill.runtime = null;
    skill.runtimeKey = "";
    skill.loading = null;
    skill.loadingKey = "";
    skill.progress = 0;
    skill.notes = [];
  }

  function scheduleRuntimeDispose() {
    clearTimeout(skill.idleTimer);
    skill.idleTimer = setTimeout(() => { if (!skill.playing && !skill.loading) { disposeRuntime(); notifyAnimation(); } }, SKILL_IDLE_DISPOSE_MS);
  }

  function resetSkills() {
    ++skillRevision;
    disposeRuntime();
    Object.assign(skill, { characterId: "", status: "idle", error: "", reason: "", options: [], selected: "", listing: null });
  }

  function refreshSkills(characterId) {
    resetSkills();
    const revision = skillRevision;
    skill.characterId = characterId;
    skill.status = "loading";
    notifyAnimation();
    skill.listing = (async () => {
      try {
        const result = await ctx.backend.call("listCharacterSkills", { characterId }, { timeout: 24000 });
        if (disposed || revision !== skillRevision) return;
        skill.options = Array.isArray(result.options) ? result.options : [];
        skill.reason = result.reason || "";
        const usable = skill.options.filter(item => item.available);
        const saved = ctx.storage?.get(`skill:${characterId}`, null);
        if (!usable.length) { skill.status = "unavailable"; skill.selected = ""; skill.reason = skill.reason || skill.options.find(item => item.reason)?.reason || "此服装没有可用的大招动画"; }
        else {
          skill.status = "ready";
          skill.selected = saved === "off" ? "off" : usable.find(item => item.id === saved)?.id || (usable.find(item => item.kind === "cutscene") || usable[0]).id;
          // Warm the backend download cache only (no GPU resources) so the first thinking play is quick.
          if (!document.hidden && skill.selected !== "off") prepareJob(characterId, skill.selected);
        }
      } catch (error) {
        if (revision === skillRevision) { skill.status = "error"; skill.error = error.message || String(error); }
      } finally { if (revision === skillRevision) notifyAnimation(); }
    })();
    return skill.listing;
  }

  function ensureRuntime() {
    const option = selectedOption();
    if (!option) return Promise.reject(new Error(skill.selected === "off" ? "思考技能已关闭" : skillUnavailable()));
    const key = `${skill.characterId}:${option.id}`;
    if (skill.runtime && skill.runtimeKey === key) return Promise.resolve(skill.runtime);
    if (skill.loading && skill.loadingKey === key) return skill.loading;
    disposeRuntime({ keepJob: true });
    const revision = runtimeRevision;
    const characterId = skill.characterId;
    const stale = () => disposed || revision !== runtimeRevision;
    skill.loadingKey = key;
    skill.progress = 0;
    skill.error = "";
    const task = (async () => {
      const job = prepareJob(characterId, option.id);
      try {
        let status = await job.ready;
        const { jobId } = status;
        const deadline = Date.now() + 150000;
        while (status.state === "loading") {
          if (stale()) throw Object.assign(new Error("技能加载已取消"), { name: "AbortError" });
          if (Date.now() > deadline) throw new Error("技能资源下载超时");
          status = await ctx.backend.call("characterSkillStatus", { jobId }, { timeout: 24000 });
          if (stale()) throw Object.assign(new Error("技能加载已取消"), { name: "AbortError" });
          skill.progress = status.total ? status.done / status.total * .5 : 0;
          notifyAnimation();
          if (status.state === "loading") await sleep(350);
        }
        if (status.state !== "ready") throw new Error(status.error || "技能资源不可用");
        const runtime = await createSceneRuntime({
          model: status.scene, size: hostSize(), isCancelled: stale,
          read: (resource, offset) => ctx.backend.call("readCharacterSkillResource", { jobId, key: resource, offset }, { timeout: 24000 }),
          onProgress: fraction => { skill.progress = .5 + fraction * .5; notifyAnimation(); }
        });
        runtime.view.setAttribute("data-codex-plus-ext", id);
        if (stale()) { runtime.dispose(); throw Object.assign(new Error("技能加载已取消"), { name: "AbortError" }); }
        skill.runtime = runtime;
        skill.runtimeKey = key;
        skill.notes = [...runtime.notes, ...(status.warnings || [])];
        scheduleRuntimeDispose();
        return runtime;
      } catch (error) {
        if (stale()) throw Object.assign(new Error("技能加载已取消"), { name: "AbortError" });
        throw error;
      } finally {
        releaseJob(job);
        if (revision === runtimeRevision) { skill.loading = null; skill.loadingKey = ""; }
        notifyAnimation();
      }
    })();
    skill.loading = task;
    notifyAnimation();
    return task;
  }

  function beginScene(runtime, source) {
    cancelSkillFade({ clearScene: false });
    skill.playing = true;
    clearTimeout(skill.idleTimer);
    queue.length = 0;
    moving = false;
    currentEntry = null;
    if (randomIdle && selectedIdles.length > 1) idleAnimation = nextIdle(selectedIdles, idleAnimation);
    transitionToIdle(idleAnimation);
    character.dataset.animation = idleAnimation;
    if (app) app.view.style.visibility = "";
    character.dataset.skillDimmed = "true";
    sceneHost.dataset.phase = "entering";
    sceneHost.replaceChildren(runtime.view);
    runtime.resize(window.innerWidth, window.innerHeight);
    runtime.reset();
    sceneHost.dataset.plays = String(Number(sceneHost.dataset.plays || 0) + 1);
    sceneHost.dataset.option = skill.selected;
    last = 0;
    lastTrigger = { ...(lastTrigger || {}), skillSource: source, skillStarted: Date.now() };
    renderFrame(true);
    if (!prefersReducedMotion()) void sceneHost.offsetWidth;
    sceneHost.dataset.phase = "visible";
    notifyAnimation();
  }

  function endScene({ immediate = false } = {}) {
    if (!skill.playing && !skill.fadingOut) return;
    const fadeMs = immediate || prefersReducedMotion() || !sceneHost.firstChild
      ? 0 : Math.round(visual.skillFadeOutSeconds * 1000);
    layer.style.setProperty("--bd2-skill-out", `${fadeMs}ms`);
    skill.playing = false;
    delete character.dataset.skillDimmed;
    if (app) app.view.style.visibility = "";
    last = 0;
    scheduleRuntimeDispose();
    scheduleIdle();
    startMotion();
    if (!fadeMs) {
      cancelSkillFade({ clearScene: true });
      notifyAnimation();
      return;
    }
    const token = ++skill.fadeToken;
    skill.fadingOut = true;
    sceneHost.dataset.phase = "fading-out";
    clearTimeout(skill.fadeTimer);
    skill.fadeTimer = setTimeout(() => {
      if (disposed || token !== skill.fadeToken) return;
      skill.fadeTimer = 0;
      skill.fadingOut = false;
      delete sceneHost.dataset.phase;
      sceneHost.replaceChildren();
      notifyAnimation();
    }, fadeMs + 30);
    notifyAnimation();
  }

  async function playSkill(source, requestedAt = Date.now()) {
    if (disposed || !characterEnabled || loading || !spine) throw new Error("人物尚未加载完成");
    if (document.hidden) throw new Error("页面在后台，技能未播放");
    if (skill.status === "loading") await skill.listing;
    if (skill.selected === "off") throw new Error("思考技能已关闭");
    if (skill.playing) return skillState();
    const runtime = await ensureRuntime();
    if (disposed || skill.playing || document.hidden || runtime !== skill.runtime) return skillState();
    if (source === "thinking" && Date.now() - requestedAt > 20000) return skillState();
    beginScene(runtime, source);
    return skillState();
  }

  async function setSkill(optionId) {
    await skill.listing;
    if (optionId !== "off" && !skill.options.some(item => item.id === optionId && item.available)) throw new Error("请选择当前服装可用的技能动画");
    ctx.storage?.set(`skill:${skill.characterId}`, optionId);
    if (skill.selected !== optionId) { disposeRuntime(); skill.selected = optionId; skill.error = ""; }
    notifyAnimation();
    if (optionId !== "off") ensureRuntime().catch(error => { if (error.name !== "AbortError") { skill.error = error.message; notifyAnimation(); } });
    return skillState();
  }

  function thinkingTriggered(info) {
    lastTrigger = { ...info };
    notifyAnimation();
    if (disposed || !characterEnabled || loading || !spine || skill.playing || skill.loading || !skill.selected || skill.selected === "off") return;
    playSkill("thinking", info.time).catch(error => { if (error.name !== "AbortError") { skill.error = error.message || String(error); notifyAnimation(); } });
  }

  function chatSwitched(info) {
    lastSwitch = { ...info, time: Date.now() };
    notifyAnimation();
    if (disposed || !characterEnabled || loading || !spine || !interactionAnimation) return;
    queue.length = 0;
    queue.push({ source: "chat-switch" });
    startMotion();
  }

  const thinking = createThinkingTracker({ onTrigger: thinkingTriggered, cooldownMs: SKILL_COOLDOWN_MS });
  const chatSwitch = createChatSwitchTracker({ onSwitch: chatSwitched });
  let scanTimer = 0;
  let lastSignature = null;
  function scanChat() {
    const signature = `${location.pathname}${location.search}${location.hash}|${document.title}`;
    if (lastSignature !== null && signature !== lastSignature) chatSwitch.signature();
    lastSignature = signature;
    const currentId = typeof codexPlus.currentSessionId === "function" ? codexPlus.currentSessionId() : conversationIdFromLocation(location);
    chatSwitch.route(currentId);
    chatSwitch.scan();
  }

  function tick(now) {
    frame = 0;
    if (disposed || document.hidden || !app || !spine) return;
    if (!frameDue(now, !last)) { frame = requestAnimationFrame(tick); return; }
    const dt = last ? Math.min((now - last) / 1000, .1) : 0;
    if (skill.playing && skill.runtime) {
      let done = false;
      try { done = skill.runtime.update(dt); renderFrame(); }
      catch (error) { skill.error = error.message || String(error); ctx.fail?.(error); done = true; }
      if (done) endScene();
    } else {
      spine.update(dt);
      if (!moving && !loading && randomIdle && selectedIdles.length > 1 && now >= idleDeadline) applyIdle(nextIdle(selectedIdles, idleAnimation));
      renderFrame();
    }
    last = now;
    frame = requestAnimationFrame(tick);
  }

  function visibility() {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      disposeRuntime();
      notifyAnimation();
    } else if (!frame && app) frame = requestAnimationFrame(tick);
  }

  ctx.on("session/event", (event, meta) => thinking.event(event, meta));
  ctx.on("agent/status", payload => thinking.status(payload));
  if (typeof codexPlus.currentSessionId !== "function") ctx.registerMessageDecoration?.({
    roles: ["assistant"],
    render({ message }) {
      // Only the conversation id is read; message content is never touched.
      chatSwitch.observe(message?.conversationId);
      clearTimeout(scanTimer);
      scanTimer = setTimeout(scanChat, 650);
    }
  });
  if (typeof ctx.onScan === "function") ctx.onScan(scanChat);
  else ctx.setInterval?.(scanChat, 1000);
  scanChat();
  ctx.listen(window, "resize", () => { resize(); skill.runtime?.resize(window.innerWidth, window.innerHeight); });
  ctx.listen(document, "visibilitychange", visibility);
  ctx.effect(() => {
    document.head.appendChild(style);
    document.body.prepend(layer);
    document.documentElement.setAttribute("data-bd2-liberta", "on");
    return () => {
      disposed = true;
      ++loadRevision;
      loadedCharacterKey = "";
      inFlightLoad = null;
      clearTimeout(scanTimer);
      disposeRuntime();
      ++skillRevision;
      thinking.reset();
      animationListeners.clear();
      previewListeners.clear();
      cancelAnimationFrame(frame);
      app?.destroy(true, { children: true, texture: false, baseTexture: false });
      atlas?.dispose();
      texture?.destroy();
      style.remove();
      layer.remove();
      document.documentElement.removeAttribute("data-bd2-liberta");
      document.documentElement.style.removeProperty("--bd2-topbar-blur");
      document.documentElement.style.removeProperty("--bd2-sidebar-blur");
    };
  });

  function loadCharacter(next = selection, options = {}) {
    const characterId = next?.characterId || selection.characterId;
    const version = "r18";
    const force = Boolean(next?.force || options?.force);
    const key = `${characterId}:${version}`;
    if (!force) {
      if (characterEnabled && !loading && spine && !loadError && loadedCharacterKey === key && selection.characterId === characterId && selection.version === version) {
        return Promise.resolve(animationState());
      }
      if (inFlightLoad && inFlightLoad.key === key) {
        return inFlightLoad.promise;
      }
    }
    const revision = ++loadRevision;
    next = { characterId, version };
    const task = (async () => {
    loading = true;
    characterEnabled = true;
    loadError = "";
    resetSkills();
    notifyAnimation();
    let pendingAtlas;
    let pendingTexture;
    let pendingApp;
    try {
    const assets = await ctx.backend.call("loadBd2Assets", {
      characterId: next.characterId,
      version: "r18"
    }, { timeout: 24000 });
    if (disposed || revision !== loadRevision) return;
    const image = new Image();
    image.src = `data:image/png;base64,${assets.texture}`;
    await image.decode();
    if (disposed || revision !== loadRevision) return;
    const nextAtlas = pendingAtlas = new TextureAtlas(assets.atlas);
    const nextTexture = pendingTexture = new BaseTexture(image, { alphaMode: nextAtlas.pages[0]?.pma ? ALPHA_MODES.PMA : ALPHA_MODES.UNPACK });
    for (const page of nextAtlas.pages) {
      const spineTexture = SpineTexture.from(nextTexture);
      const uvSize = new Image(page.width, page.height);
      spineTexture.getImage = () => uvSize;
      page.setTexture(spineTexture);
    }
    const parser = new SkeletonBinary(new AtlasAttachmentLoader(nextAtlas));
    parser.scale = assets.parseScale || .01;
    const data = parser.readSkeletonData(bytes(assets.skeleton));
    const aliases = assets.animationAliases || {};
    const canonicalNames = new Set(Object.keys(aliases));
    const versionedNames = new Set(Object.values(aliases));
    const animations = data.animations.filter(animation => !Object.keys(aliases).length || versionedNames.has(animation.name) || (!canonicalNames.has(animation.name) && !/_v\d+$/.test(animation.name))).map(animation => ({ name: animation.name, duration: animation.duration }));
    const detectedIdles = animations.filter(animation => isIdleAnimation(animation.name)).map(animation => animation.name);
    const savedIdles = ctx.storage?.get(`idleOptions:${next.characterId}`, null);
    const validIdles = savedIdles?.selected?.filter(name => detectedIdles.includes(name)) || [];
    const idle = validIdles[0] || animations.find(animation => animation.name === aliases.idle)?.name || animations.find(animation => animation.name === "idle")?.name
      || detectedIdles[0]
      || animations[0]?.name;
    if (!idle) {
      throw new Error("当前人物没有可播放的动画");
    }
    const nextApp = pendingApp = new Application({ autoStart: false, sharedTicker: false, backgroundAlpha: 0, antialias: false, resolution: 1, autoDensity: true, powerPreference: "low-power" });
    nextApp.ticker.stop();
    nextApp.view.setAttribute("data-codex-plus-ext", id);
    const nextSpine = new Spine(data, { autoUpdate: false });
    nextSpine.state.data.defaultMix = .2;
    if (data.findSkin("default")) nextSpine.skeleton.setSkinByName("default");
    nextSpine.state.setAnimation(0, idle, true);
    nextApp.stage.addChild(nextSpine);
    nextSpine.update(0);
    cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
    moving = false;
    currentEntry = null;
    app?.destroy(true, { children: true, texture: false, baseTexture: false });
    atlas?.dispose();
    texture?.destroy();
    atlas = nextAtlas;
    texture = nextTexture;
    app = nextApp;
    spine = nextSpine;
    pendingApp = pendingAtlas = pendingTexture = undefined;
    character.appendChild(app.view);
    availableAnimations = animations;
    idleAnimation = idle;
    idleChoices = detectedIdles.length ? detectedIdles : [idle];
    selectedIdles = validIdles.length ? validIdles : [...idleChoices];
    randomIdle = savedIdles?.random !== false;
    scheduleIdle();
    selection = next;
    loadedCharacterKey = key;
    const savedMotion = ctx.storage?.get(`interactionAnimation:${next.characterId}`, null);
    interactionAnimation = savedMotion === "" ? "" : animations.find(animation => animation.name === savedMotion && animation.name !== idle)?.name
      || animations.find(animation => animation.name === aliases.motion && animation.name !== idle)?.name
      || animations.find(animation => animation.name === "motion" && animation.name !== idle)?.name
      || animations.find(animation => /^motion/i.test(animation.name) && animation.name !== idle)?.name
      || "";
    character.dataset.animation = idle;
    spine.state.addListener({
      complete(entry) {
        if (entry === currentEntry) {
          currentEntry = null;
          moving = false;
          character.dataset.animation = idleAnimation;
          scheduleIdle();
          notifyAnimation();
          if (queue.length || !selectedIdles.includes(idleAnimation)) ctx.setTimeout(() => {
            if (disposed || moving) return;
            if (!selectedIdles.includes(idleAnimation)) applyIdle(randomIdle ? nextIdle(selectedIdles, idleAnimation) : selectedIdles[0]);
            if (queue.length) startMotion();
          }, 0);
        }
      }
    });
    resize();
    loading = false;
    notifyAnimation();
    saveCharacterPreview(assets.name);
    startMotion();
    visibility();
    ctx.storage?.set("character", next);
    ctx.storage?.set("characterHidden", false);
    refreshSkills(next.characterId);
    return animationState();
    } catch (error) {
      if (!disposed && revision === loadRevision) {
        loading = false;
        loadError = error.message || String(error);
        notifyAnimation();
      }
      throw error;
    } finally {
      if (inFlightLoad?.revision === revision) inFlightLoad = null;
      pendingApp?.destroy(true, { children: true, texture: false, baseTexture: false });
      pendingAtlas?.dispose();
      pendingTexture?.destroy();
    }
    })();
    inFlightLoad = { key, revision, promise: task };
    return task;
  }
  function clearCharacter() {
    ++loadRevision;
    loadedCharacterKey = "";
    inFlightLoad = null;
    resetSkills();
    characterEnabled = false;
    cancelAnimationFrame(frame);
    frame = 0;
    app?.destroy(true, { children: true, texture: false, baseTexture: false });
    atlas?.dispose();
    texture?.destroy();
    app = spine = atlas = texture = undefined;
    availableAnimations = [];
    idleChoices = [];
    selectedIdles = [];
    idleAnimation = interactionAnimation = "";
    queue.length = 0;
    moving = loading = false;
    loadError = "";
    character.dataset.animation = "";
    ctx.storage?.set("characterHidden", true);
    notifyAnimation();
  }
  function saveCharacterPreview(name) {
    try {
      const source = app.renderer.extract.canvas(app.stage);
      const preview = document.createElement("canvas");
      preview.setAttribute("data-codex-plus-ext", id);
      const scale = Math.min(1, 480 / Math.max(1, source.height), 360 / Math.max(1, source.width));
      preview.width = Math.max(1, Math.round(source.width * scale));
      preview.height = Math.max(1, Math.round(source.height * scale));
      preview.getContext("2d").drawImage(source, 0, 0, preview.width, preview.height);
      const base64 = preview.toDataURL("image/png").split(",")[1];
      source.width = source.height = 0;
      ctx.backend.call("saveCharacterPreview", { characterId: selection.characterId, name, base64, animations: availableAnimations }).catch(() => {});
    } catch {
      // A missing preview does not interrupt wallpaper playback.
    }
  }
  async function capturePresetThumbnail() {
    if (loading || !app || !spine || !characterEnabled) throw new Error("请先选择并加载一个人物");
    const revision = loadRevision;
    await applyLayers();
    await Promise.all([backgroundImage, titleImage].filter(image => !image.hidden).map(image => image.decode()));
    if (disposed || loading || revision !== loadRevision) throw new Error("人物已改变，请重新保存");
    const canvas = document.createElement("canvas");
    canvas.setAttribute("data-codex-plus-ext", id);
    const scale = Math.min(480 / Math.max(1, innerWidth), 480 / Math.max(1, innerHeight));
    canvas.width = Math.max(1, Math.round(innerWidth * scale));
    canvas.height = Math.max(1, Math.round(innerHeight * scale));
    const context = canvas.getContext("2d");
    const colors = ctx.storage?.get("colors", { start: colorStart, end: colorEnd }) || { start: colorStart, end: colorEnd };
    const dx = Math.sin(130 * Math.PI / 180), dy = -Math.cos(130 * Math.PI / 180);
    const extent = (Math.abs(canvas.width * dx) + Math.abs(canvas.height * dy)) / 2;
    const gradient = context.createLinearGradient(canvas.width / 2 - dx * extent, canvas.height / 2 - dy * extent, canvas.width / 2 + dx * extent, canvas.height / 2 + dy * extent);
    gradient.addColorStop(0, colors.start); gradient.addColorStop(1, colors.end);
    context.fillStyle = gradient;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const cover = image => {
      const fit = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      context.drawImage(image, (canvas.width - image.naturalWidth * fit) / 2, (canvas.height - image.naturalHeight * fit) / 2, image.naturalWidth * fit, image.naturalHeight * fit);
    };
    if (!backgroundImage.hidden && backgroundImage.naturalWidth) cover(backgroundImage);
    context.save();
    context.translate(visual.titleX * canvas.width / 100, visual.titleY * canvas.height / 100);
    if (!titleImage.hidden && titleImage.naturalWidth) cover(titleImage);
    else {
      const svgScale = Math.max(canvas.width / 1672, canvas.height / 941);
      context.save();
      context.translate(canvas.width / 2, (canvas.height - 941 * svgScale) / 2 + 558 * svgScale);
      context.font = `bold ${390 * svgScale}px Impact, Arial Narrow, sans-serif`;
      const measured = Math.max(1, context.measureText(title).width);
      context.scale(1330 * svgScale / measured, 1);
      context.textAlign = "center"; context.fillStyle = "#fff";
      context.fillText(title, 0, 0);
      context.restore();
    }
    context.restore();
    // Capture the standing renderer directly, excluding chat UI and any active skill scene.
    spine.update(0);
    app.render();
    const rect = character.getBoundingClientRect();
    context.drawImage(app.view, rect.left * scale, rect.top * scale, rect.width * scale, rect.height * scale);
    let output = canvas;
    if (visual.wallpaperBlur > 0) {
      output = document.createElement("canvas");
      output.setAttribute("data-codex-plus-ext", id);
      output.width = canvas.width; output.height = canvas.height;
      const blurred = output.getContext("2d");
      blurred.fillStyle = gradient; blurred.fillRect(0, 0, output.width, output.height);
      blurred.filter = `blur(${visual.wallpaperBlur * scale}px)`;
      blurred.drawImage(canvas, 0, 0);
    }
    const outputContext = output.getContext("2d");
    outputContext.filter = "none";
    outputContext.fillStyle = `rgba(0,0,0,${Number(ctx.storage?.get("dim", config.dim ?? 20) ?? 20) / 100})`;
    outputContext.fillRect(0, 0, output.width, output.height);
    const image = output.toDataURL("image/webp", .82);
    if (output !== canvas) output.width = output.height = 0;
    canvas.width = canvas.height = 0;
    return image;
  }
  const panelPlayer = { id, clearCharacter, setIdleOptions, selection: () => selection, animations: () => availableAnimations.map(item => ({ ...item })), animationState, onAnimationChange(listener) { animationListeners.add(listener); listener(animationState()); return () => animationListeners.delete(listener); }, onPreviewFrame(listener) { previewListeners.add(listener); if (!document.hidden) renderFrame(true); return () => previewListeners.delete(listener); }, previewMotion, setInteractionAnimation,
    visualSettings: () => ({ ...visual }), setVisualSettings,
    capturePresetThumbnail, skillState, skillsReady: () => skill.listing || Promise.resolve(), setSkill, previewSkill: async () => { await playSkill("preview"); return { message: "技能开始播放" }; }, title: () => title, setTitle(value) { title = String(value).slice(0, 40); label.textContent = title; ctx.storage?.set("titleText", title); }, loadCharacter, applyLayers, setDim(value) { dim.style.background = `rgba(0,0,0,${value / 100})`; ctx.storage?.set("dim", value); }, setColors(start, end) { base.style.background = `linear-gradient(130deg,${start},${end})`; layer.style.background = base.style.background; ctx.storage?.set("colors", { start, end }); } };
  installWallpaperPanel(ctx, panelPlayer);
  if (typeof ctx.backend.on === "function") {
    let previousSnapshot = "";
    publishWindowState = (force = false) => {
      if (disposed) return Promise.resolve();
      const state = animationState();
      const snapshot = {
        selection: { characterId: selection.characterId, version: "r18" },
        animation: {
          loading: state.loading, current: state.current, idle: state.idle,
          motion: state.motion, idles: state.idles, idleOptions: state.idleOptions,
          available: state.available, hasMotion: state.hasMotion, error: state.error
        },
        visual: { ...visual }
      };
      const serialized = JSON.stringify(snapshot);
      if (!force && serialized === previousSnapshot) return Promise.resolve();
      previousSnapshot = serialized;
      return ctx.backend.call("publishLibraryState", snapshot).catch(() => {});
    };
    const stopRequest = ctx.backend.on("libraryWindowStateRequested", () => publishWindowState(true));
    const stopAction = ctx.backend.on("libraryWindowAction", async ({ requestId, kind, args }) => {
      try {
        if (!["loadCharacter", "clearCharacter", "applyLayers"].includes(kind)) throw new Error("Unsupported library action");
        await panelPlayer[kind](args);
        await publishWindowState(true);
        await ctx.backend.call("settleLibraryAction", { requestId, value: true });
      } catch (error) {
        await ctx.backend.call("settleLibraryAction", { requestId, error: error.message }).catch(() => {});
      }
    });
    ctx.effect(() => () => { stopRequest?.(); stopAction?.(); });
    publishWindowState(true);
  }
  const savedDim = ctx.storage?.get("dim", null);
  if (savedDim !== null && savedDim !== undefined) dim.style.background = `rgba(0,0,0,${savedDim / 100})`;
  const savedColors = ctx.storage?.get("colors", null);
  if (savedColors) { base.style.background = `linear-gradient(130deg,${savedColors.start},${savedColors.end})`; layer.style.background = base.style.background; }
  applyLayers().catch(error => ctx.toast?.(error.message, { type: "error" }));
  if (characterEnabled) ctx.backend.call("listLibrary", { kind: "characters", characterId: selection.characterId }).then(items => {
    if (disposed || loadRevision) return;
    if (items.some(item => item.id === selection.characterId)) return loadCharacter();
    clearCharacter();
  }).catch(error => ctx.fail(error));
});
