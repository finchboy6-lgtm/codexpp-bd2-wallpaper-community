import { Application, BaseTexture, ALPHA_MODES, BLEND_MODES, Container, MIPMAP_MODES, Sprite, Texture, TilingSprite, WRAP_MODES } from "pixi.js";
import { AtlasAttachmentLoader, SkeletonBinary, Spine, SpineTexture, TextureAtlas } from "@esotericsoftware/spine-pixi-v7";

// Lightweight player for the viewer's exported Ultimate-skill scenes: a tree of rect nodes carrying
// image / spine components, driven by one timeline (spine clips, property curves, activation ranges).
// Audio, particles, post-processing and 3D depth are intentionally not rendered (reported in `notes`).

const MAX_RESOURCE_BYTES = 32 * 1024 * 1024;
const MAX_PIXELS = 100_000_000;
const MAX_RENDER_SIDE = 1920;
const cancelled = () => Object.assign(new Error("技能加载已取消"), { name: "AbortError" });

function decodeInto(base64, target, offset) {
  const text = atob(base64);
  for (let index = 0; index < text.length; index++) target[offset + index] = text.charCodeAt(index);
  return text.length;
}

async function download(read, key, isCancelled) {
  let offset = 0;
  let total = Infinity;
  let output;
  while (offset < total) {
    if (isCancelled()) throw cancelled();
    const part = await read(key, offset);
    if (!output) {
      total = part.total;
      if (!Number.isSafeInteger(total) || total < 1 || total > MAX_RESOURCE_BYTES) throw new Error("技能资源大小无效");
      output = new Uint8Array(total);
    }
    if (!part.bytesRead || offset + part.bytesRead > total) throw new Error("技能资源读取中断");
    decodeInto(part.data, output, offset);
    offset += part.bytesRead;
  }
  return output;
}

function imageType(bytes) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57) return "image/webp";
  throw new Error("技能图片格式不受支持");
}

async function decodeImage(bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: imageType(bytes) }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

const channel = value => Math.max(0, Math.min(255, Math.round((Number.isFinite(value) ? value : 1) * 255)));
const tint = color => (channel(color.r) << 16) | (channel(color.g) << 8) | channel(color.b);
const alpha = color => Math.max(0, Math.min(1, Number.isFinite(color.a) ? color.a : 1));

export function evaluateKeys(keys, time) {
  if (!keys.length) return undefined;
  if (time <= keys[0].time) return keys[0].value;
  let low = 0;
  let high = keys.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (keys[middle].time <= time) low = middle; else high = middle - 1;
  }
  const key = keys[low];
  if (typeof key.value !== "number" || low === keys.length - 1) return key.value;
  const x = time - key.time;
  if (key.interpolation === "cubic" && Array.isArray(key.coefficients) && key.coefficients.length >= 3) {
    const [a, b, c] = key.coefficients;
    return ((a * x + b) * x + c) * x + key.value;
  }
  if (key.interpolation === "linear") {
    const next = keys[low + 1];
    const span = next.time - key.time;
    return span > 0 ? key.value + (next.value - key.value) * Math.min(1, x / span) : key.value;
  }
  return key.value;
}

const NODE_PATHS = new Set([
  "layout.scale.x", "layout.scale.y", "layout.anchoredPosition.x", "layout.anchoredPosition.y", "layout.sizeDelta.x", "layout.sizeDelta.y",
  "layout.pivot.x", "layout.pivot.y", "layout.anchorMin.x", "layout.anchorMin.y", "layout.anchorMax.x", "layout.anchorMax.y",
  "layout.rotationDegrees", "opacity", "active"
]);
const COMPONENT_PATHS = new Set(["color.r", "color.g", "color.b", "color.a", "enabled"]);
const setPath = (target, path, value) => {
  const parts = path.split(".");
  const last = parts.pop();
  let object = target;
  for (const part of parts) { object = object?.[part]; if (!object || typeof object !== "object") return; }
  object[last] = value;
};
const blendMode = name => name === "additive" ? BLEND_MODES.ADD : name === "multiply" ? BLEND_MODES.MULTIPLY : name === "screen" ? BLEND_MODES.SCREEN : BLEND_MODES.NORMAL;

/**
 * Builds a disposable runtime from a backend scene model. `read(key, offset)` must resolve
 * { data(base64), bytesRead, total }. Nothing is retained after dispose().
 */
export async function createSceneRuntime({ model, read, size, isCancelled = () => false, onProgress }) {
  const disposers = [];
  const notes = new Set();
  const dispose = () => { for (const item of disposers.splice(0).reverse()) { try { item(); } catch { /* best effort */ } } };
  let pixels = 0;
  try {
    const ppu = Number.isFinite(model.layout.referencePixelsPerUnit) && model.layout.referencePixelsPerUnit > 0 ? model.layout.referencePixelsPerUnit : 100;
    const images = new Map();
    const spines = new Map();
    const used = new Set();
    for (const node of model.nodes) for (const component of node.components || []) if (component.kind === "image" || component.kind === "spine") used.add(component.mediaId);
    let loaded = 0;
    for (const id of used) {
      const media = model.media[id];
      if (!media) throw new Error("技能引用了缺失的资源");
      if (media.kind === "image") {
        const image = await decodeImage(await download(read, media.key, isCancelled));
        pixels += image.naturalWidth * image.naturalHeight;
        if (pixels > MAX_PIXELS) throw new Error("技能贴图总像素过大，已停止加载");
        const base = new BaseTexture(image, { mipmap: MIPMAP_MODES.OFF, wrapMode: media.wrapMode === "repeat" ? WRAP_MODES.REPEAT : WRAP_MODES.CLAMP, alphaMode: ALPHA_MODES.UNPACK });
        disposers.push(() => base.destroy());
        images.set(id, { base, width: media.width, height: media.height });
      } else if (media.kind === "spine") {
        const atlas = new TextureAtlas(new TextDecoder().decode(await download(read, media.atlas, isCancelled)));
        disposers.push(() => atlas.dispose());
        for (const page of atlas.pages) {
          const key = media.pages[page.name];
          if (!key) throw new Error(`技能图集缺少贴图页 ${page.name}`);
          const image = await decodeImage(await download(read, key, isCancelled));
          pixels += image.naturalWidth * image.naturalHeight;
          if (pixels > MAX_PIXELS) throw new Error("技能贴图总像素过大，已停止加载");
          const base = new BaseTexture(image, { mipmap: MIPMAP_MODES.OFF, alphaMode: page.pma ? ALPHA_MODES.PMA : ALPHA_MODES.UNPACK });
          disposers.push(() => base.destroy());
          const spineTexture = SpineTexture.from(base);
          const uvSize = new Image(page.width, page.height);
          spineTexture.getImage = () => uvSize;
          page.setTexture(spineTexture);
          if (isCancelled()) throw cancelled();
        }
        const parser = new SkeletonBinary(new AtlasAttachmentLoader(atlas));
        parser.scale = media.parseScale * ppu;
        const data = parser.readSkeletonData(await download(read, media.skeleton, isCancelled));
        data.defaultMix = media.defaultMixSeconds || 0;
        for (const mix of media.mixes || []) { try { data.setMix?.(mix.from, mix.to, mix.seconds); } catch { /* skeleton lacks the pair */ } }
        spines.set(id, data);
      }
      onProgress?.(++loaded / used.size);
      if (isCancelled()) throw cancelled();
    }

    const app = new Application({ autoStart: false, sharedTicker: false, backgroundAlpha: 0, antialias: false, resolution: 1, powerPreference: "low-power", width: 16, height: 16 });
    app.ticker.stop();
    disposers.push(() => app.destroy(true, { children: true, texture: false, baseTexture: false }));
    const root = new Container();
    app.stage.addChild(root);

    const nodes = new Map();
    const components = new Map();
    model.nodes.forEach((definition, index) => {
      const node = {
        definition, index, container: new Container(), children: [], comps: [], ranges: null,
        state: { layout: structuredClone(definition.layout), opacity: Number.isFinite(definition.opacity) ? definition.opacity : 1, active: definition.active !== false },
        rect: { w: 0, h: 0, px: .5, py: .5 }
      };
      for (const definitionComponent of definition.components || []) {
        const component = { definition: definitionComponent, node, kind: definitionComponent.kind, state: { color: { r: 1, g: 1, b: 1, a: 1, ...definitionComponent.color }, enabled: definitionComponent.enabled !== false } };
        if (component.kind === "image") {
          const media = model.media[definitionComponent.mediaId];
          const image = images.get(definitionComponent.mediaId);
          const uv = definitionComponent.uvRect;
          const full = !uv || (uv.x === 0 && uv.y === 0 && uv.width === 1 && uv.height === 1);
          component.display = full ? new Sprite(new Texture(image.base)) : new TilingSprite(new Texture(image.base), 1, 1);
          component.display.blendMode = blendMode(definitionComponent.blendMode);
          component.full = full;
          component.media = media;
        } else if (component.kind === "spine") {
          const data = spines.get(definitionComponent.mediaId);
          const spine = new Spine(data, { autoUpdate: false });
          if (definitionComponent.skin && data.findSkin(definitionComponent.skin)) spine.skeleton.setSkinByName(definitionComponent.skin);
          else if (data.findSkin("default")) spine.skeleton.setSkinByName("default");
          spine.scale.set((definitionComponent.renderScale || 1) * (definitionComponent.flipX ? -1 : 1), (definitionComponent.renderScale || 1) * (definitionComponent.flipY ? -1 : 1));
          component.display = spine;
          component.spine = spine;
        } else { notes.add(`未渲染组件：${component.kind}`); continue; }
        node.comps.push(component);
        node.container.addChild(component.display);
        components.set(definitionComponent.id, component);
      }
      nodes.set(definition.id, node);
    });
    const roots = [];
    for (const node of nodes.values()) {
      const parent = node.definition.parentId ? nodes.get(node.definition.parentId) : null;
      if (node.definition.parentId && !parent) { notes.add("部分节点缺少父级，已忽略"); continue; }
      (parent ? parent.children : roots).push(node);
    }
    const reached = new Set();
    const attach = (node, parentContainer) => {
      if (reached.has(node)) return;
      reached.add(node);
      parentContainer.addChild(node.container);
      node.children.sort((a, b) => (a.definition.order - b.definition.order) || (a.index - b.index));
      for (const child of node.children) attach(child, node.container);
    };
    roots.sort((a, b) => (a.definition.order - b.definition.order) || (a.index - b.index));
    for (const node of roots) attach(node, root);
    if (reached.size < nodes.size) notes.add("部分节点存在循环引用，已忽略");

    for (const track of model.timeline.activationTracks) {
      const node = nodes.get(track.targetNodeId);
      if (node && Array.isArray(track.ranges)) node.ranges = [...(node.ranges || []), ...track.ranges.filter(range => Number.isFinite(range.start) && Number.isFinite(range.duration))];
    }
    const propertyTracks = [];
    for (const track of model.timeline.propertyTracks) {
      const keys = (track.keys || []).filter(key => Number.isFinite(key.time)).sort((a, b) => a.time - b.time);
      const property = track.target?.property;
      let apply;
      if (track.target?.kind === "node") {
        const node = nodes.get(track.target.id);
        if (node && NODE_PATHS.has(property)) apply = value => setPath(node.state, property, value);
      } else if (track.target?.kind === "component") {
        const component = components.get(track.target.id);
        if (component && COMPONENT_PATHS.has(property)) apply = value => setPath(component.state, property, value);
      }
      if (apply && keys.length) propertyTracks.push({ keys, apply });
      else if (!apply) notes.add(`未渲染动画轨道：${property}`);
    }
    const spineTracks = [];
    for (const track of model.timeline.spineTracks) {
      const component = components.get(track.targetComponentId);
      if (!component?.spine) { notes.add("部分骨骼轨道没有目标，已忽略"); continue; }
      spineTracks.push({ component, index: Number.isInteger(track.trackIndex) ? track.trackIndex : 0, clips: [...track.clips].sort((a, b) => a.start - b.start), active: null });
    }

    const duration = model.timeline.durationSeconds;
    let time = 0;
    let scale = 1;
    let renderScale = 1;
    let host = { w: 1, h: 1, px: .5, py: .5 };

    function resetSpines() {
      for (const track of spineTracks) { track.active = null; }
      for (const node of nodes.values()) for (const component of node.comps) if (component.spine) {
        const spine = component.spine;
        spine.state.clearTracks();
        spine.skeleton.setToSetupPose();
        const initial = component.definition.initialAnimation;
        const has = initial && spine.skeleton.data.findAnimation(initial);
        if (has) spine.state.setAnimation(0, initial, component.definition.initialLoop !== false);
        component.shown = Boolean(has);
        spine.update(0);
      }
    }

    function updateSpineTracks(dt) {
      for (const track of spineTracks) {
        const clip = track.clips.find(item => time >= item.start && (time < item.start + item.duration || (time >= duration && item.start + item.duration >= duration - 1e-6)));
        if (!clip || clip === track.active) continue;
        track.active = clip;
        const spine = track.component.spine;
        const name = clip.animation;
        if (!spine.skeleton.data.findAnimation(name)) { notes.add(`技能缺少动画 ${name}`); continue; }
        const entry = spine.state.setAnimation(track.index, name, clip.loop === true);
        const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
        entry.timeScale = speed;
        entry.alpha = Number.isFinite(clip.alpha) ? clip.alpha : 1;
        if (clip.mix?.mode === "explicit" && Number.isFinite(clip.mix.seconds)) entry.mixDuration = Math.max(0, clip.mix.seconds);
        if (clip.loop !== true) entry.trackEnd = Number.MAX_VALUE;
        entry.trackTime = (clip.clipIn || 0) + Math.max(0, time - clip.start - dt) * speed;
        track.component.shown = true;
      }
    }

    function place(node, parent) {
      const layout = node.state.layout;
      const min = layout.anchorMin;
      const max = layout.anchorMax;
      const pivot = layout.pivot;
      const width = (max.x - min.x) * parent.w + layout.sizeDelta.x;
      const height = (max.y - min.y) * parent.h + layout.sizeDelta.y;
      const x = -parent.px * parent.w + (min.x + (max.x - min.x) * pivot.x) * parent.w + layout.anchoredPosition.x;
      const y = -parent.py * parent.h + (min.y + (max.y - min.y) * pivot.y) * parent.h + layout.anchoredPosition.y;
      node.rect = { w: width, h: height, px: pivot.x, py: pivot.y };
      const container = node.container;
      container.position.set(x, -y);
      container.rotation = -(layout.rotationDegrees || 0) * Math.PI / 180;
      container.scale.set(layout.scale.x, layout.scale.y);
      container.alpha = Math.max(0, Math.min(1, node.state.opacity));
      container.visible = node.state.active && (!node.ranges || node.ranges.some(range => time >= range.start - 1e-6 && time <= range.start + range.duration + 1e-6));
      if (container.visible) {
        for (const component of node.comps) {
          const display = component.display;
          const color = component.state.color;
          display.visible = component.state.enabled && (component.kind !== "spine" || component.shown === true);
          if (component.kind === "image") {
            display.tint = tint(color);
            display.alpha = alpha(color);
            display.anchor.set(pivot.x, 1 - pivot.y);
            display.width = Math.abs(width);
            display.height = Math.abs(height);
            if (!component.full) {
              const uv = component.definition.uvRect;
              display.tileScale.set(Math.abs(width) / (uv.width * component.media.width), Math.abs(height) / (uv.height * component.media.height));
              display.tilePosition.set(-uv.x * component.media.width * display.tileScale.x, -(1 - uv.y - uv.height) * component.media.height * display.tileScale.y);
            }
          } else display.skeleton.color.set(color.r, color.g, color.b, alpha(color));
        }
        for (const child of node.children) if (reached.has(child)) place(child, node.rect);
      }
    }

    const layoutAll = () => { for (const node of roots) if (reached.has(node)) place(node, host); };
    function step(dt) {
      time = Math.min(duration, time + Math.max(0, dt));
      for (const track of propertyTracks) { const value = evaluateKeys(track.keys, time); if (value !== undefined) track.apply(value); }
      updateSpineTracks(dt);
      layoutAll();
      for (const track of spineTracks) track.component.spine.update(dt);
      return time >= duration;
    }

    const runtime = {
      view: app.view, duration, notes: [...notes],
      get time() { return time; },
      resize(width, height) {
        const w = Math.max(1, width);
        const h = Math.max(1, height);
        renderScale = Math.min(1, MAX_RENDER_SIDE / Math.max(w, h));
        const rw = Math.max(1, Math.round(w * renderScale));
        const rh = Math.max(1, Math.round(h * renderScale));
        app.renderer.resize(rw, rh);
        app.view.style.width = "100%";
        app.view.style.height = "100%";
        const reference = w >= h && model.layout.landscapeReferenceSize ? model.layout.landscapeReferenceSize : model.layout.referenceSize;
        scale = Math.min(w / reference.x, h / reference.y);
        host = { w: w / scale, h: h / scale, px: .5, py: .5 };
        root.position.set(rw / 2, rh / 2);
        root.scale.set(scale * renderScale);
        layoutAll();
      },
      reset() { time = 0; resetSpines(); step(0); },
      update: step,
      render() { app.render(); },
      dispose
    };
    runtime.resize(size.width, size.height);
    runtime.reset();
    runtime.render();
    runtime.notes = [...notes];
    return runtime;
  } catch (error) {
    dispose();
    throw error;
  }
}
