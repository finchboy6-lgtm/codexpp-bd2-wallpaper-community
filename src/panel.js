import { isIdleAnimation, isMotionOption } from "./animation-options.js";
import { characterName, costumeName, groupCharacters, hasPortrait, portraitsFirst } from "./character-groups.js";
import { renderPortraitPreview } from "./portrait-preview.js";
import { LAYOUT_DEFAULTS, TIMING_SLIDERS, VISUAL_DEFAULTS as DEFAULT_VISUAL_SETTINGS } from "./visual-settings.js";
import {
  createElement as createLucideElement,
  Eye,
  EyeOff,
  FolderOpen,
  Library,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Download,
  Settings2,
  Trash2,
  X
} from "lucide";

const VISUAL_SLIDERS = [
  { key: "wallpaperBlur", label: "壁纸模糊", min: 0, max: 24, step: 1, unit: "px", group: "blur" },
  { key: "topbarBlur", label: "顶部玻璃模糊", min: 0, max: 32, step: 1, unit: "px", group: "blur" },
  { key: "sidebarBlur", label: "侧栏玻璃模糊", min: 0, max: 32, step: 1, unit: "px", group: "blur" },
  { key: "characterX", label: "人物水平位置", min: -50, max: 50, step: 1, unit: "%", group: "layout" },
  { key: "characterY", label: "人物垂直位置", min: -50, max: 50, step: 1, unit: "%", group: "layout" },
  { key: "titleX", label: "文字水平位置", min: -50, max: 50, step: 1, unit: "%", group: "layout" },
  { key: "titleY", label: "文字垂直位置", min: -50, max: 50, step: 1, unit: "%", group: "layout" }
];

function matchesActiveLayer(item, layer) {
  if (!item || !layer) return false;
  if (layer.libraryId) return item.id === layer.libraryId;
  const layerSha = typeof layer.sha256 === "string" ? layer.sha256.toLowerCase() : "";
  if (layerSha) {
    const itemSha = typeof item.sha256 === "string"
      ? item.sha256.toLowerCase()
      : /^([0-9a-f]{64})\.(?:png|jpe?g|webp)$/i.exec(item.id)?.[1]?.toLowerCase() || "";
    if (itemSha && itemSha === layerSha) return true;
  }
  if (typeof layer.path === "string" && layer.path) {
    const base = layer.path.split(/[\\/]/).pop();
    if (base && base === item.id) return true;
  }
  return false;
}

export function installWallpaperPanel(ctx, player, options = {}) {
  const libraryWindowMode = options.mode === "library-window";
  const tagTree = node => {
    if (node?.nodeType === 1) {
      node.setAttribute("data-codex-plus-ext", player.id);
      for (const child of node.children) tagTree(child);
    }
    return node;
  };
  const make = (tag, text, className) => {
    const node = document.createElement(tag);
    node.setAttribute("data-codex-plus-ext", player.id);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const makeIcon = (iconNode, size = 15) => tagTree(createLucideElement(iconNode, {
    width: size,
    height: size,
    "stroke-width": 1.85,
    "aria-hidden": "true",
    class: "bd2-icon"
  }));
  const setButtonLabel = (node, label) => {
    const span = node.querySelector(".bd2-btn-label");
    if (span) span.textContent = label;
    else node.textContent = label;
  };

  ctx.effect(() => {
    const style = make("style");
    style.id = "bd2-wallpaper-panel-style";
    style.textContent = `
      .bd2-panel,.bd2-dialog{color:var(--codex-plus-text,#eee);background:var(--codex-plus-bg-elevated,#202020);box-sizing:border-box;font:13px/1.5 system-ui;letter-spacing:0}
      .bd2-panel{padding:16px;min-height:100%}
      .bd2-panel *,.bd2-dialog *{box-sizing:border-box}
      .bd2-panel h3,.bd2-dialog h3{font-size:14px;margin:16px 0 8px}
      .bd2-panel input,.bd2-panel select,.bd2-panel button,.bd2-dialog input,.bd2-dialog select,.bd2-dialog button{font:inherit;color:inherit;min-width:0;max-width:100%;background:var(--codex-plus-bg,#292929);border:1px solid var(--codex-plus-border,#555);border-radius:5px;padding:7px}
      .bd2-panel button,.bd2-dialog button{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px}
      .bd2-panel button:disabled,.bd2-dialog button:disabled{opacity:.5;cursor:not-allowed}
      .bd2-panel input[type=search],.bd2-panel input[type=text],.bd2-panel select,.bd2-dialog input[type=search],.bd2-dialog input[type=text],.bd2-dialog select{width:100%}
      .bd2-panel input[type=range],.bd2-dialog input[type=range]{width:100%;padding:0;accent-color:#83cbe5}
      .bd2-panel input[type=color],.bd2-dialog input[type=color]{width:46px;height:32px;padding:2px;cursor:pointer}
      .bd2-icon{flex:0 0 auto;display:block;pointer-events:none}
      .bd2-topbar{display:flex;align-items:center;gap:8px;margin-bottom:12px}
      .bd2-tabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;flex:1 1 auto;min-width:0}
      .bd2-subtabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin:0 0 10px}
      .bd2-tabs button,.bd2-subtabs button{background:transparent}
      .bd2-tabs button[aria-selected=true],.bd2-subtabs button[aria-selected=true]{background:#377cbb33;border-color:#79bee0}
      .bd2-topbar-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto}
      .bd2-icon-btn{width:34px;height:34px;padding:0!important;flex:0 0 auto}
      .bd2-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:10px 0}
      .bd2-toolbar>input[type=search]{flex:1 1 130px;width:auto}
      .bd2-toolbar>select{flex:1 1 120px;width:auto}
      .bd2-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:10px 0}
      .bd2-dialog-library .bd2-grid{grid-template-columns:repeat(auto-fill,minmax(132px,1fr))}
      .bd2-card{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:0;overflow:hidden;padding:0!important;text-align:left;min-width:0;width:100%;height:100%}
      .bd2-card-shell{position:relative;min-width:0}
      .bd2-idles{display:grid;gap:5px;margin:10px 0}
      .bd2-idles label,.bd2-check-row{display:flex;gap:8px;align-items:center;overflow-wrap:anywhere}
      .bd2-panel input[type=checkbox],.bd2-dialog input[type=checkbox]{-webkit-appearance:none!important;appearance:none!important;box-sizing:border-box!important;display:inline-grid!important;place-content:center!important;flex:0 0 16px!important;width:16px!important;height:16px!important;min-width:16px!important;max-width:16px!important;min-height:16px!important;max-height:16px!important;margin:0!important;padding:0!important;border:1.5px solid #a9bcc4!important;border-radius:4px!important;background:#1d2225 none!important;color:#07222c!important;cursor:pointer;position:relative;accent-color:#83cbe5;opacity:1}
      .bd2-panel input[type=checkbox]:checked,.bd2-dialog input[type=checkbox]:checked{background:#83cbe5 none!important;border-color:#83cbe5!important}
      .bd2-panel input[type=checkbox]:checked::after,.bd2-dialog input[type=checkbox]:checked::after{content:""!important;display:block!important;box-sizing:border-box;width:9px;height:5px;border-left:2px solid #07222c;border-bottom:2px solid #07222c;transform:translateY(-1px) rotate(-45deg)}
      .bd2-panel input[type=checkbox]:indeterminate,.bd2-dialog input[type=checkbox]:indeterminate{background:#83cbe5 none!important;border-color:#83cbe5!important}
      .bd2-panel input[type=checkbox]:indeterminate::after,.bd2-dialog input[type=checkbox]:indeterminate::after{content:""!important;display:block!important;width:8px;height:2px;background:#07222c}
      .bd2-panel input[type=checkbox]:focus-visible,.bd2-dialog input[type=checkbox]:focus-visible,.bd2-panel button:focus-visible,.bd2-dialog button:focus-visible{outline:2px solid #bfe9f7;outline-offset:2px}
      .bd2-panel input[type=checkbox]:disabled,.bd2-dialog input[type=checkbox]:disabled{opacity:.5;cursor:not-allowed}
      .bd2-card-media[data-missing=true] img{visibility:hidden}
      .bd2-card-media[data-missing=true]::after{content:"无头像";position:absolute;inset:0;display:grid;place-items:center;font-size:12px;color:var(--codex-plus-text-muted,#aab)}
      .bd2-card-media[data-appearance=true][data-missing=true]::after{content:"外观预览暂不可用"}
      .bd2-card-media[data-loading=true]::after{content:"加载预览…";position:absolute;inset:0;display:grid;place-items:center;font-size:12px;color:var(--codex-plus-text-muted,#aab)}
      .bd2-skill-info{margin:4px 0 10px}
      .bd2-card[aria-pressed=true],.bd2-card[aria-expanded=true]{border-color:#89cde8;outline:2px solid #89cde8;outline-offset:-1px}
      .bd2-card-action{position:absolute;top:6px;right:6px;z-index:2;width:26px!important;height:26px!important;padding:0!important;border-radius:999px!important;background:rgba(20,24,30,.82)!important;border:1px solid rgba(180,210,230,.35)!important}
      .bd2-card-action:hover{background:rgba(36,48,62,.95)!important;border-color:#89cde8!important}
      .bd2-card-action[data-family-download]{right:38px!important}
      .bd2-panel .bd2-preset-remove{color:#fff}
      .bd2-preset-remove:is(:hover,:focus-visible){background:#a62b30!important;border-color:#ffb7b7!important}
      .bd2-dialog-delete{width:min(92vw,350px);overflow-wrap:anywhere}
      .bd2-dialog-delete .bd2-toolbar{justify-content:flex-end;margin:16px 0 0}
      .bd2-dialog-delete .bd2-confirm-delete{background:#b4232b;color:#fff;border-color:#ca454b}
      .bd2-inline-drawer{grid-column:1/-1;overflow:hidden;max-width:100%;background:var(--codex-plus-bg,#262930);border:1px solid #5294b8;border-radius:8px;padding:10px 12px;animation:bd2-drawer-slide-in 200ms cubic-bezier(.22,1,.36,1) both}
      @keyframes bd2-drawer-slide-in{from{opacity:0;transform:translateX(-18px)}to{opacity:1;transform:translateX(0)}}
      @media (prefers-reduced-motion:reduce){.bd2-inline-drawer{animation:none}}
      .bd2-drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-size:12px;color:var(--codex-plus-text-muted,#cdd)}
      .bd2-drawer-strip{display:flex;gap:10px;overflow-x:auto;overflow-y:hidden;padding-bottom:4px;scroll-snap-type:x proximity;max-width:100%}
      .bd2-drawer-strip .bd2-card-shell{flex:0 0 132px;width:132px;scroll-snap-align:start}
      .bd2-drawer-empty{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--codex-plus-text-muted,#bcc);padding:6px 2px}
      .bd2-drawer-empty-actions{display:flex;gap:6px;flex-wrap:wrap}
      .bd2-hidden-toggle[aria-pressed=true]{background:#377cbb33;border-color:#79bee0}
      .bd2-card-media{width:100%;aspect-ratio:4/5;background:repeating-conic-gradient(#353535 0% 25%,#2c2c2c 0% 50%) 0/18px 18px;position:relative;overflow:hidden}
      .bd2-card[data-kind=background] .bd2-card-media,.bd2-card[data-kind=title] .bd2-card-media,.bd2-card[data-kind=presets] .bd2-card-media{aspect-ratio:16/10}
      .bd2-card-media img{display:block;width:100%;height:100%;object-fit:contain}
      .bd2-card[data-kind=background] img{object-fit:cover}
      .bd2-card-name{display:block;font-weight:550;overflow-wrap:anywhere;padding:7px 8px 1px}
      .bd2-card-meta{display:block;font-size:11px;color:var(--codex-plus-text-muted,#bbb);padding:1px 8px 8px}
      .bd2-card[data-installed=true] .bd2-card-meta{color:#89cde8}
      .bd2-scroll-sentinel{height:1px;width:100%;pointer-events:none}
      .bd2-status,.bd2-empty{font-size:12px;color:var(--codex-plus-text-muted,#bcc);overflow-wrap:anywhere}
      .bd2-status{min-height:18px;margin:8px 0}
      .bd2-empty{padding:16px 0;grid-column:1/-1}
      .bd2-preview{width:100%;height:236px;display:block;background:repeating-conic-gradient(#353535 0% 25%,#2c2c2c 0% 50%) 0/18px 18px;object-fit:contain;border-radius:6px}
      .bd2-colors{display:flex;gap:12px;align-items:center;margin:8px 0}
      .bd2-color-item{display:flex;align-items:center;gap:6px;font-size:12px}
      .bd2-dialog{padding:0;margin:auto;border:1px solid var(--codex-plus-border,#555);border-radius:10px;max-width:calc(100vw - 16px);max-height:calc(100vh - 24px);overflow:hidden;box-shadow:0 18px 48px rgba(0,0,0,.55)}
      .bd2-dialog::backdrop{background:rgba(0,0,0,.58);backdrop-filter:blur(2px)}
      .bd2-dialog:not([open]){display:none!important}
      .bd2-detached-library{width:100%;height:100vh;display:flex;flex-direction:column;overflow:hidden}
      .bd2-detached-library .bd2-dialog-shell{max-height:none;height:100%;flex:1}
      .bd2-detached-library .bd2-grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
      .bd2-dialog-library{width:min(92vw,720px)}
      .bd2-dialog-settings{width:min(92vw,390px)}
      .bd2-dialog-shell{display:flex;flex-direction:column;max-height:calc(100vh - 26px);min-height:0;width:100%}
      .bd2-dialog-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;border-bottom:1px solid var(--codex-plus-border,#444);flex:0 0 auto}
      .bd2-dialog-title{font-size:15px;font-weight:600;margin:0}
      .bd2-dialog-tabs{padding:10px 14px 0;flex:0 0 auto}
      .bd2-dialog-status{padding:0 14px;flex:0 0 auto}
      .bd2-dialog-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:10px 14px 16px}
      .bd2-setting-group{margin:0 0 14px}
      .bd2-setting-group h3{margin:4px 0 8px}
      .bd2-slider-row{display:grid;gap:4px;margin:0 0 10px}
      .bd2-slider-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px}
      .bd2-slider-value{color:var(--codex-plus-text-muted,#bcc);font-variant-numeric:tabular-nums}
      .bd2-settings-footer{display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--codex-plus-border,#444)}
      .bd2-panel [hidden],.bd2-dialog [hidden]{display:none!important}
      @media (max-width:400px){
        .bd2-panel{padding:12px}
        .bd2-topbar{flex-wrap:wrap}
        .bd2-dialog-library .bd2-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
        .bd2-drawer-strip .bd2-card-shell{flex:0 0 116px;width:116px}
        .bd2-dialog-header,.bd2-dialog-tabs,.bd2-dialog-status,.bd2-dialog-body{padding-left:10px;padding-right:10px}
      }
    `;
    document.head.appendChild(style);
    return () => style.remove();
  });

  const panel = ctx.registerSidePanel({
    title: "BD2 互动壁纸", icon: "▧", width: 420,
    render({ container }) {
      const ui = make("div", undefined, "bd2-panel");
      container.appendChild(ui);
      const status = make("div", "", "bd2-status");
      status.setAttribute("role", "status");
      const dialogStatus = make("div", "", "bd2-status");
      dialogStatus.setAttribute("role", "status");

      let activeTab = "current";
      let libraryTab = "local";
      let localTab = "characters";
      let closed = false;
      let catalog = [];
      let localCharacters = [];
      let activeLayers = {};
      const REMOTE_BATCH_SIZE = 20;
      let expandedLocalFamily = null;
      let expandedRemoteFamily = null;
      let localDrawerEl = null;
      let remoteDrawerEl = null;
      let showHiddenOnline = false;
      let hiddenOnlineIds = new Set();
      let hiddenOnlineLoaded = false;
      let remoteEntries = [];
      let remoteRenderedCount = 0;
      let remoteRenderedKey = "";
      let remoteAppending = false;
      let lastDrawnCharacterId = "";
      let lastLocalCharactersSig = "";
      let charactersRefreshPromise = null;
      let charactersRefreshQueued = false;
      let charactersRefreshTimer = 0;
      const busyCharacterIds = new Set();
      let charactersRevision = 0;
      let presetsRevision = 0;
      let presetApplyRevision = 0;
      let appliedPresetId = "";
      const imageRevisions = new Map();
      const thumbnailCache = new Map();
      let thumbnailQueue = [];
      let thumbnailWorkers = 0;
      const disposers = [];
      const deletionSelections = new Map(["characters", "title", "background"].map(kind => [kind, new Set()]));
      const deleteButtons = new Map();

      const notify = message => {
        if (closed || !ui.isConnected) return;
        status.textContent = message;
        if (dialogStatus.isConnected) dialogStatus.textContent = message;
      };

      const readVisualSettings = () => {
        const current = typeof player.visualSettings === "function" ? player.visualSettings() : null;
        return { ...DEFAULT_VISUAL_SETTINGS, ...(current && typeof current === "object" ? current : {}) };
      };
      const savedColors = () => ctx.storage.get("colors", { start: ctx.config.backgroundStart || "#61dbe9", end: ctx.config.backgroundEnd || "#1041da" });
      const activeCharacterId = () => {
        const state = player.animationState();
        if (!state.loading && !state.available?.length) return "";
        return player.selection()?.characterId || "";
      };

      const button = (label, task, parent, ariaLabel, iconNode) => {
        const node = make("button");
        node.type = "button";
        if (iconNode) node.appendChild(makeIcon(iconNode, 14));
        if (label) node.appendChild(make("span", label, "bd2-btn-label"));
        if (ariaLabel) node.setAttribute("aria-label", ariaLabel);
        node.onclick = async () => {
          node.disabled = true;
          notify("正在应用…");
          try {
            const result = await task();
            notify(typeof result?.message === "string" ? result.message : "已应用");
          } catch (error) {
            notify(error.message);
          } finally {
            node.disabled = node.dataset.empty === "true";
          }
        };
        parent?.appendChild(node);
        return node;
      };

      const iconButton = (ariaLabel, iconNode, onClick, parent) => {
        const node = make("button", undefined, "bd2-icon-btn");
        node.type = "button";
        node.setAttribute("aria-label", ariaLabel);
        node.title = ariaLabel;
        node.appendChild(makeIcon(iconNode, 16));
        node.onclick = onClick;
        parent?.appendChild(node);
        return node;
      };

      const heading = (parent, label) => parent.appendChild(make("h3", label));
      const toolbar = parent => { const node = make("div", undefined, "bd2-toolbar"); parent.appendChild(node); return node; };
      const openFolder = (kind, parent) => button("打开文件夹", () => ctx.backend.call("openLibraryFolder", { kind }), parent, undefined, FolderOpen);

      function updateDeleteButton(kind) {
        const node = deleteButtons.get(kind);
        if (!node) return;
        const count = deletionSelections.get(kind)?.size || 0;
        setButtonLabel(node, count ? `删除所选 (${count})` : "删除所选");
        node.dataset.empty = String(!count);
        node.disabled = !count;
      }

      function addDeleteButton(kind, parent) {
        const node = button("删除所选", async () => {
          const ids = [...(deletionSelections.get(kind) || [])];
          if (!ids.length) return { message: "请先选择要删除的素材" };
          await ctx.backend.call("deleteLibraryItems", { kind, ids });
          deletionSelections.get(kind).clear();
          thumbnailCache.clear();
          if (kind === "characters") {
            if (ids.includes(player.selection().characterId)) player.clearCharacter();
            await refreshCharacters();
          } else {
            const layers = await player.applyLayers();
            if (layers) activeLayers = layers;
            await refreshImages(kind, layers);
          }
          updateDeleteButton(kind);
          return { message: "已删除所选素材" };
        }, parent, `删除所选${kind === "characters" ? "人物" : kind === "title" ? "文字图片" : "背景图片"}`, Trash2);
        deleteButtons.set(kind, node);
        updateDeleteButton(kind);
      }

      const thumbnailObserver = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          const image = entry.target;
          thumbnailObserver.unobserve(image);
          const get = image._bd2Thumbnail;
          if (get) { thumbnailQueue.push({ image, get }); pumpThumbnails(); }
        }
      }, { rootMargin: "160px" });

      function pumpThumbnails() {
        while (!closed && thumbnailWorkers < 2 && thumbnailQueue.length) {
          const { image, get } = thumbnailQueue.shift();
          if (!image.isConnected) continue;
          if (image.closest(".bd2-card")?.dataset.kind === "characters") image.closest(".bd2-card-media").dataset.loading = "true";
          thumbnailWorkers++;
          get().then(url => {
            if (image.isConnected && !closed) {
              image.src = url;
              image.closest(".bd2-card-media")?.removeAttribute("data-missing");
            }
          })
            .catch(() => { if (image.isConnected) { image.alt = "预览暂不可用"; image.closest(".bd2-card-media")?.setAttribute("data-missing", "true"); } })
            .finally(() => { image.closest(".bd2-card-media")?.removeAttribute("data-loading"); thumbnailWorkers--; pumpThumbnails(); });
        }
      }

      function thumbnail(image, key, load) {
        image._bd2ThumbnailKey = key;
        image._bd2Thumbnail = () => {
          if (!thumbnailCache.has(key)) {
            if (thumbnailCache.size >= 80) thumbnailCache.delete(thumbnailCache.keys().next().value);
            thumbnailCache.set(key, load().then(smallThumbnail).catch(error => { thumbnailCache.delete(key); throw error; }));
          }
          return thumbnailCache.get(key);
        };
        thumbnailObserver.observe(image);
      }

      async function smallThumbnail(url) {
        const source = new Image();
        source.src = url;
        await source.decode();
        if (Math.max(source.naturalWidth, source.naturalHeight) <= 320) return url;
        const canvas = make("canvas");
        const scale = 320 / Math.max(source.naturalWidth, source.naturalHeight);
        canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
        canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/webp", .8);
      }

      async function loadCostumePreview(characterId) {
        const result = await ctx.backend.call("getOnlineCharacterPreview", { characterId }, { timeout: 24000 });
        if (result.url) return result.url;
        if (!result.assets) throw new Error("没有可预览的外观");
        const url = await renderPortraitPreview(result.assets);
        await ctx.backend.call("saveOnlineCharacterPreview", { characterId, base64: url.split(",")[1] }).catch(() => {});
        return url;
      }

      function card(parent, { id, name, displayName = name, kind, meta, load, action, selected, actionLabel }) {
        const label = kind === "characters" ? "应用人物" : kind === "title" ? "应用文字图片" : kind === "presets" ? "应用预设" : "应用背景图片";
        const shell = make("div", undefined, "bd2-card-shell");
        parent.appendChild(shell);
        const node = button("", action, shell, actionLabel || `${label}：${name}`);
        node.className = "bd2-card";
        node.dataset.kind = kind;
        node.dataset.itemId = id;
        node.setAttribute("aria-pressed", String(!!selected));
        const media = make("div", undefined, "bd2-card-media");
        if (kind === "characters" && /^\d{6}$/.test(id)) media.dataset.appearance = "true";
        const image = make("img");
        image.alt = name;
        image.loading = "lazy";
        media.appendChild(image);
        node.append(media, make("span", displayName, "bd2-card-name"), make("span", meta, "bd2-card-meta"));
        if (load) thumbnail(image, `${kind}:${id}`, load);
        return node;
      }

      // Dialog management (native <dialog> with Escape, backdrop click, focus return, cleanup)
      const managedDialogs = [];
      function createDialog(className, titleId, titleText, closeLabel) {
        const dialog = make("dialog", undefined, `bd2-dialog ${className}`);
        dialog.setAttribute("aria-labelledby", titleId);
        dialog.setAttribute("aria-modal", "true");
        const shell = make("div", undefined, "bd2-dialog-shell");
        const header = make("div", undefined, "bd2-dialog-header");
        const title = make("h2", titleText, "bd2-dialog-title");
        title.id = titleId;
        const closeBtn = iconButton(closeLabel, X, () => closeDialog(dialog), header);
        header.prepend(title);
        shell.appendChild(header);
        dialog.appendChild(shell);
        dialog.addEventListener("click", event => {
          if (event.target === dialog) closeDialog(dialog);
        });
        dialog.addEventListener("close", () => {
          if (dialog.open) return;
          const returnTo = dialog._bd2ReturnFocus;
          dialog._bd2ReturnFocus = null;
          if (!closed && !managedDialogs.some(other => other.open) && returnTo?.isConnected && typeof returnTo.focus === "function") returnTo.focus();
        });
        document.body.appendChild(dialog);
        managedDialogs.push(dialog);
        return { dialog, shell, header, closeBtn };
      }

      function closeDialog(dialog) {
        if (!dialog?.open) return;
        if (typeof dialog.close === "function") dialog.close();
        else {
          dialog.removeAttribute("open");
          dialog.dispatchEvent(new Event("close"));
        }
      }

      function openDialog(dialog, trigger, focusTarget) {
        if (closed || !ui.isConnected) return;
        for (const other of managedDialogs) if (other !== dialog && other.open) closeDialog(other);
        dialog._bd2ReturnFocus = trigger instanceof HTMLElement ? trigger : (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        if (!dialog.open) {
          if (typeof dialog.showModal === "function") dialog.showModal();
          else dialog.setAttribute("open", "");
        }
        const target = focusTarget || dialog.querySelector("button:not(:disabled), [tabindex]:not([tabindex='-1'])") || dialog;
        if (typeof target?.focus === "function") target.focus();
      }

      // Main Sidepanel Topbar: 2 main views (当前人物, 预设) + top icon buttons (素材库, 壁纸设置)
      const topbar = make("div", undefined, "bd2-topbar");
      const mainTabs = make("div", undefined, "bd2-tabs");
      mainTabs.setAttribute("role", "tablist");
      mainTabs.setAttribute("aria-label", "壁纸视图");
      const topActions = make("div", undefined, "bd2-topbar-actions");
      iconButton("素材库", Library, () => {
        ctx.backend.call("openLibraryWindow", { tab: "local" }).catch(error => notify(error.message));
      }, topActions);
      const openSettingsBtn = iconButton("壁纸设置", Settings2, () => openSettingsDialog(openSettingsBtn), topActions);
      topbar.append(mainTabs, topActions);

      const mainPages = new Map();
      const mainTabButtons = new Map();
      ui.append(topbar, status);
      for (const [kind, label] of [["current", "当前人物"], ["presets", "预设"]]) {
        const page = make("section");
        page.setAttribute("role", "tabpanel");
        page.setAttribute("aria-label", label);
        page.id = `bd2-panel-${kind}`;
        const tab = button(label, () => showMainTab(kind), mainTabs);
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", page.id);
        mainPages.set(kind, page);
        mainTabButtons.set(kind, tab);
        ui.appendChild(page);
      }

      // Main View 1: 当前人物 (controls + 8fps preview)
      const currentPage = mainPages.get("current");
      const currentName = make("h3", "当前人物");
      const currentInfo = make("div", "", "bd2-status");
      currentInfo.setAttribute("aria-label", "人物动画状态");
      const preview = make("canvas", undefined, "bd2-preview");
      preview.width = 280; preview.height = 236; preview.setAttribute("aria-label", "当前人物预览");
      const quickBar = make("div", undefined, "bd2-toolbar");
      const addCharactersBtn = button("添加人物", () => ctx.backend.call("openLibraryWindow", { tab: "online" }), quickBar, "添加人物", Plus);
      currentPage.append(currentName, currentInfo, preview, quickBar);

      heading(currentPage, "切换聊天动作");
      const actions = toolbar(currentPage);
      const motion = make("select");
      motion.setAttribute("aria-label", "切换聊天动作");
      actions.appendChild(motion);
      const testMotion = button("试播动作", () => player.previewMotion(motion.value), actions, undefined, Play);

      heading(currentPage, "思考技能 · 冷却 3 秒");
      const skillBar = toolbar(currentPage);
      const skillSelect = make("select");
      skillSelect.setAttribute("aria-label", "思考技能");
      skillBar.appendChild(skillSelect);
      const testSkill = button("试播技能", () => player.previewSkill(), skillBar, undefined, Play);
      const skillInfo = make("div", "", "bd2-status bd2-skill-info");
      skillInfo.setAttribute("aria-label", "技能动画信息");
      currentPage.appendChild(skillInfo);
      skillSelect.onchange = async () => {
        try { await player.setSkill(skillSelect.value); }
        catch (error) { notify(error.message); }
        updateAnimation();
      };

      heading(currentPage, "待机动画");
      const idleList = make("div", undefined, "bd2-idles");
      const randomLabel = make("label", undefined, "bd2-check-row");
      const randomCheck = make("input"); randomCheck.type = "checkbox"; randomCheck.setAttribute("aria-label", "随机待机动画");
      randomLabel.append(randomCheck, make("span", "随机待机"));
      const idleHint = make("div", "", "bd2-status");
      currentPage.append(idleList, randomLabel, idleHint);

      const applyIdleChecks = () => {
        try {
          player.setIdleOptions({ selected: [...idleList.querySelectorAll("input:checked")].map(input => input.value), random: randomCheck.checked });
        } catch (error) { notify(error.message); updateAnimation(); }
      };
      randomCheck.onchange = applyIdleChecks;
      motion.onchange = () => {
        try { player.setInteractionAnimation(motion.value); updateAnimation(); }
        catch (error) { notify(error.message); }
      };

      // Main View 2: 预设
      const presetsPage = mainPages.get("presets");
      const presetName = make("input");
      presetName.type = "text"; presetName.placeholder = "预设名称"; presetName.setAttribute("aria-label", "预设名称");
      presetName.maxLength = 80;
      presetsPage.appendChild(presetName);
      const presetBar = toolbar(presetsPage);
      const presetList = make("div", undefined, "bd2-grid");
      presetList.setAttribute("aria-label", "本地壁纸预设");
      button("保存当前壁纸", async () => {
        if (!presetName.value.trim()) throw new Error("请输入预设名称");
        const thumbnailData = await player.capturePresetThumbnail();
        const saved = await ctx.backend.call("savePreset", { name: presetName.value, thumbnail: thumbnailData, settings: {
          character: { ...player.selection(), version: "r18" },
          titleText: player.title(),
          colors: savedColors(),
          dim: ctx.storage.get("dim", ctx.config.dim ?? 20),
          motion: player.animationState().motion,
          idleOptions: player.animationState().idleOptions,
          skill: player.skillState?.().selected || "off",
          visual: readVisualSettings()
        } });
        appliedPresetId = saved.id;
        await refreshPresets();
        presetName.value = "";
        return { message: "预设已保存" };
      }, presetBar, undefined, Save);
      button("刷新", () => refreshPresets(), presetBar, "刷新预设", RefreshCw);
      presetsPage.appendChild(presetList);

      let deletePrompt;
      function confirmPresetDeletion(preset, trigger) {
        if (!deletePrompt) {
          deletePrompt = createDialog("bd2-dialog-delete", "bd2-delete-title", "删除预设", "关闭删除确认");
          const { dialog, shell } = deletePrompt;
          const body = make("div", undefined, "bd2-dialog-body");
          shell.appendChild(body);
          deletePrompt.question = make("p");
          body.append(deletePrompt.question, make("span", "当前壁纸和原始素材都会保留。"));
          const actions = toolbar(body);
          deletePrompt.cancel = make("button", "取消");
          deletePrompt.cancel.type = "button";
          deletePrompt.cancel.onclick = () => closeDialog(dialog);
          actions.appendChild(deletePrompt.cancel);
          const confirm = button("删除", async () => {
            const id = deletePrompt.id;
            closeDialog(dialog);
            const { id: deletedId } = await ctx.backend.call("deletePreset", { id });
            removePresetCards([deletedId]);
            return { message: "预设已删除" };
          }, actions, "确认删除预设", Trash2);
          confirm.classList.add("bd2-confirm-delete");
        }
        deletePrompt.id = preset.id;
        deletePrompt.question.textContent = `确定删除预设「${preset.name}」及其缩略图吗？`;
        openDialog(deletePrompt.dialog, trigger, deletePrompt.cancel);
      }

      // Independent Dialog 1: 素材库 (EXACT TWO top-level tabs: 本地素材, 在线人物)
      const { dialog: libraryDialog, shell: libraryShell } = createDialog("bd2-dialog-library", "bd2-library-title", "素材库", "关闭素材库");
      const libraryTabsWrap = make("div", undefined, "bd2-dialog-tabs");
      const libraryTabs = make("div", undefined, "bd2-tabs");
      libraryTabs.setAttribute("role", "tablist");
      libraryTabs.setAttribute("aria-label", "素材库分类");
      libraryTabsWrap.appendChild(libraryTabs);
      const libraryStatusWrap = make("div", undefined, "bd2-dialog-status");
      libraryStatusWrap.appendChild(dialogStatus);
      const libraryBody = make("div", undefined, "bd2-dialog-body");
      libraryShell.append(libraryTabsWrap, libraryStatusWrap, libraryBody);

      const libraryPages = new Map();
      const libraryTabButtons = new Map();
      for (const [key, label] of [["local", "本地素材"], ["online", "在线人物"]]) {
        const page = make("section");
        page.setAttribute("role", "tabpanel");
        page.setAttribute("aria-label", label);
        page.id = `bd2-library-${key}`;
        const tab = button(label, () => showLibraryTab(key), libraryTabs);
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", page.id);
        libraryPages.set(key, page);
        libraryTabButtons.set(key, tab);
        libraryBody.appendChild(page);
      }

      // 本地素材 subtabs: 人物 / 文字 / 背景
      const localRoot = libraryPages.get("local");
      const localSubtabs = make("div", undefined, "bd2-subtabs");
      localSubtabs.setAttribute("role", "tablist");
      localSubtabs.setAttribute("aria-label", "本地素材类型");
      localRoot.appendChild(localSubtabs);

      const localPages = new Map();
      const localTabButtons = new Map();
      for (const [kind, label] of [["characters", "人物"], ["title", "文字"], ["background", "背景"]]) {
        const page = make("section");
        page.setAttribute("role", "tabpanel");
        page.setAttribute("aria-label", label);
        page.id = `bd2-local-${kind}`;
        const tab = button(label, () => showLocalSubtab(kind), localSubtabs);
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-controls", page.id);
        localPages.set(kind, page);
        localTabButtons.set(kind, tab);
        localRoot.appendChild(page);
      }

      // 本地素材 -> 人物
      const localCharPage = localPages.get("characters");
      const characterBar = toolbar(localCharPage);
      const search = make("input");
      search.type = "search"; search.placeholder = "搜索本地人物"; search.setAttribute("aria-label", "搜索人物");
      characterBar.appendChild(search);
      button("刷新", () => refreshCharacters(), characterBar, "刷新人物库", RefreshCw);
      openFolder("characters", characterBar);
      addDeleteButton("characters", characterBar);
      const characterGrid = make("div", undefined, "bd2-grid");
      characterGrid.setAttribute("aria-label", "本地人物库");
      localCharPage.appendChild(characterGrid);
      search.oninput = drawCharacters;

      // 本地素材 -> 文字 / 背景
      const imageGrids = new Map();
      function addImageLibrary(kind, parent, label) {
        const bar = toolbar(parent);
        const file = make("input");
        file.type = "file"; file.accept = "image/png,image/jpeg,image/webp"; file.multiple = true; file.hidden = true;
        file.setAttribute("aria-label", `添加${label}`);
        parent.appendChild(file);
        const add = button("添加图片", () => file.click(), bar, `添加${label}`, Plus);
        file.onchange = async () => {
          add.disabled = true;
          try {
            for (const image of file.files || []) {
              if (image.size > 16 * 1024 * 1024) throw new Error("图片大小需在 16 MB 以内");
              const base64 = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(",")[1]);
                reader.onerror = () => reject(new Error("读取图片失败"));
                reader.readAsDataURL(image);
              });
              await ctx.backend.call("importLayerData", { layer: kind, name: image.name, base64 }, { timeout: 24000 });
            }
            const layers = await player.applyLayers();
            if (layers) activeLayers = layers;
            await refreshImages(kind, layers);
            notify("图片已加入本地素材库");
          } catch (error) { notify(error.message); }
          finally { add.disabled = false; file.value = ""; }
        };
        button("刷新", () => refreshImages(kind), bar, `刷新${label}库`, RefreshCw);
        openFolder(kind, bar);
        addDeleteButton(kind, bar);
        button("恢复默认", async () => {
          await ctx.backend.call("clearLayer", { layer: kind });
          const layers = await player.applyLayers();
          if (layers) activeLayers = layers;
          else delete activeLayers[kind];
          deletionSelections.get(kind).clear();
          const entry = imageGrids.get(kind);
          if (entry) for (const node of entry.grid.querySelectorAll(".bd2-card")) node.setAttribute("aria-pressed", "false");
          updateDeleteButton(kind);
        }, bar, `恢复默认${label}`, RotateCcw);
        const grid = make("div", undefined, "bd2-grid");
        grid.setAttribute("aria-label", `${label}库`);
        imageGrids.set(kind, { grid, label });
        parent.appendChild(grid);
      }
      addImageLibrary("title", localPages.get("title"), "文字图片");
      addImageLibrary("background", localPages.get("background"), "背景图片");

      // 在线人物
      const onlinePage = libraryPages.get("online");
      const remoteBar = toolbar(onlinePage);
      const remoteSearch = make("input");
      remoteSearch.type = "search"; remoteSearch.placeholder = "搜索可添加人物"; remoteSearch.setAttribute("aria-label", "搜索可添加人物");
      remoteBar.appendChild(remoteSearch);
      const hiddenToggleBtn = button("隐藏人物", async () => {
        showHiddenOnline = !showHiddenOnline;
        if (showHiddenOnline) expandedRemoteFamily = null;
        updateHiddenToggleButton();
        drawRemote({ reset: true });
        return { message: showHiddenOnline ? "已打开隐藏人物列表" : "已返回在线人物" };
      }, remoteBar, "隐藏人物", EyeOff);
      hiddenToggleBtn.classList.add("bd2-hidden-toggle");
      hiddenToggleBtn.setAttribute("aria-pressed", "false");
      hiddenToggleBtn.setAttribute("aria-expanded", "false");
      const restoreAllHiddenBtn = button("全部恢复", async () => {
        const ids = [...hiddenOnlineIds];
        if (!ids.length) return { message: "隐藏列表为空" };
        await restoreOnlineCostumes(ids);
        return { message: `已恢复 ${ids.length} 套服装` };
      }, remoteBar, "恢复全部隐藏服装", Eye);
      restoreAllHiddenBtn.hidden = true;
      const remoteGrid = make("div", undefined, "bd2-grid");
      remoteGrid.setAttribute("aria-label", "在线人物目录");
      const remoteSentinel = make("div", "", "bd2-scroll-sentinel");
      remoteSentinel.setAttribute("aria-hidden", "true");
      remoteSentinel.hidden = true;
      onlinePage.append(remoteGrid, remoteSentinel);
      remoteSearch.oninput = () => drawRemote({ reset: true });

      const remoteObserver = new IntersectionObserver(entries => {
        if (closed || !ui.isConnected || !libraryDialog.open || libraryTab !== "online") return;
        if (remoteAppending || !entries.some(entry => entry.isIntersecting)) return;
        if (remoteRenderedCount >= remoteEntries.length) {
          stopRemoteObserver();
          return;
        }
        remoteAppending = true;
        try {
          appendRemoteBatch();
        } finally {
          remoteAppending = false;
        }
      }, { root: libraryBody, rootMargin: "120px 0px" });

      function stopRemoteObserver() {
        remoteObserver.unobserve(remoteSentinel);
        remoteSentinel.hidden = true;
      }
      libraryDialog.addEventListener("close", stopRemoteObserver);

      // Independent Dialog 2: 壁纸设置
      const { dialog: settingsDialog, shell: settingsShell } = createDialog("bd2-dialog-settings", "bd2-settings-title", "壁纸设置", "关闭壁纸设置");
      const settingsBody = make("div", undefined, "bd2-dialog-body");
      settingsShell.appendChild(settingsBody);

      const blurGroup = make("section", undefined, "bd2-setting-group");
      heading(blurGroup, "模糊效果");
      const layoutGroup = make("section", undefined, "bd2-setting-group");
      heading(layoutGroup, "位置布局");
      const timingGroup = make("section", undefined, "bd2-setting-group");
      heading(timingGroup, "动画播放");
      const visualInputs = new Map();
      for (const spec of [...VISUAL_SLIDERS, ...TIMING_SLIDERS]) {
        const row = make("div", undefined, "bd2-slider-row");
        const head = make("div", undefined, "bd2-slider-head");
        const label = make("label", spec.label);
        const inputId = `bd2-visual-${spec.key}`;
        label.htmlFor = inputId;
        const readout = make("span", "", "bd2-slider-value");
        head.append(label, readout);
        const range = make("input");
        range.id = inputId;
        range.type = "range";
        range.min = String(spec.min);
        range.max = String(spec.max);
        range.step = String(spec.step);
        range.setAttribute("aria-label", spec.label);
        range.oninput = () => {
          const updated = typeof player.setVisualSettings === "function"
            ? player.setVisualSettings({ [spec.key]: Number(range.value) })
            : { ...readVisualSettings(), [spec.key]: Number(range.value) };
          syncVisualControls(updated || readVisualSettings());
          if (spec.key === "idleIntervalSeconds") updateAnimation();
        };
        row.append(head, range);
        (spec.group === "blur" ? blurGroup : spec.group === "layout" ? layoutGroup : timingGroup).appendChild(row);
        visualInputs.set(spec.key, { range, readout, unit: spec.unit });
      }

      const appearanceGroup = make("section", undefined, "bd2-setting-group");
      heading(appearanceGroup, "背景颜色");
      const colorRow = make("div", undefined, "bd2-colors");
      const startWrap = make("label", undefined, "bd2-color-item");
      const start = make("input"); start.type = "color"; start.value = savedColors().start; start.setAttribute("aria-label", "起始颜色");
      startWrap.append(make("span", "起始"), start);
      const endWrap = make("label", undefined, "bd2-color-item");
      const end = make("input"); end.type = "color"; end.value = savedColors().end; end.setAttribute("aria-label", "结束颜色");
      endWrap.append(make("span", "结束"), end);
      start.oninput = end.oninput = () => player.setColors(start.value, end.value);
      colorRow.append(startWrap, endWrap);
      appearanceGroup.appendChild(colorRow);

      const dimRow = make("div", undefined, "bd2-slider-row");
      const dimHead = make("div", undefined, "bd2-slider-head");
      const dimLabel = make("label", "背景遮罩");
      dimLabel.htmlFor = "bd2-visual-dim";
      const dimReadout = make("span", "", "bd2-slider-value");
      dimHead.append(dimLabel, dimReadout);
      const dim = make("input");
      dim.id = "bd2-visual-dim";
      dim.type = "range"; dim.min = "0"; dim.max = "85"; dim.step = "1";
      dim.value = String(ctx.storage.get("dim", ctx.config.dim ?? 20));
      dim.setAttribute("aria-label", "背景遮罩");
      dim.oninput = () => {
        const value = Number(dim.value);
        dimReadout.textContent = `${value}%`;
        player.setDim(value);
      };
      dimRow.append(dimHead, dim);
      appearanceGroup.appendChild(dimRow);

      const settingsFooter = make("div", undefined, "bd2-settings-footer");
      button("重置布局", async () => {
        const normalized = typeof player.setVisualSettings === "function"
          ? player.setVisualSettings({ ...LAYOUT_DEFAULTS })
          : { ...DEFAULT_VISUAL_SETTINGS };
        syncVisualControls(normalized || DEFAULT_VISUAL_SETTINGS);
        return { message: "壁纸布局已重置" };
      }, settingsFooter, "重置布局", RotateCcw);

      settingsBody.append(blurGroup, layoutGroup, appearanceGroup, timingGroup, settingsFooter);

      function syncVisualControls(values = readVisualSettings()) {
        const normalized = { ...DEFAULT_VISUAL_SETTINGS, ...(values && typeof values === "object" ? values : {}) };
        for (const [key, { range, readout, unit }] of visualInputs) {
          const val = Number(normalized[key] ?? DEFAULT_VISUAL_SETTINGS[key]);
          range.value = String(val);
          readout.textContent = `${val}${unit}`;
        }
      }

      function syncSettingsControls() {
        syncVisualControls(readVisualSettings());
        const colors = savedColors();
        start.value = colors.start;
        end.value = colors.end;
        const dimValue = Number(ctx.storage.get("dim", ctx.config.dim ?? 20));
        dim.value = String(dimValue);
        dimReadout.textContent = `${dimValue}%`;
      }

      function openSettingsDialog(trigger) {
        syncSettingsControls();
        openDialog(settingsDialog, trigger, visualInputs.get("wallpaperBlur")?.range);
      }

      function updateAnimation() {
        if (closed || !ui.isConnected) return;
        const state = player.animationState();
        const selected = player.selection();
        const item = localCharacters.find(character => character.id === selected.characterId);
        currentName.textContent = !state.available.length && !state.loading ? "未选择人物" : item?.name || selected.characterId;
        if (!state.available.length && !state.loading) preview.getContext("2d").clearRect(0, 0, preview.width, preview.height);
        currentInfo.textContent = state.loading ? "人物加载中…" : state.error ? state.error : `${state.hasMotion ? "待机 + 交互动作" : "仅待机动作"} · ${state.current || state.idle || "静止"}${state.lastTrigger ? " · 已收到聊天触发" : ""}`;
        const idles = state.idles || state.available.filter(animation => isIdleAnimation(animation.name)).map(animation => animation.name);
        const idleSignature = `${selected.characterId}:${idles.join("|")}`;
        if (idleList.dataset.signature !== idleSignature) {
          idleList.dataset.signature = idleSignature;
          idleList.replaceChildren(...idles.map(name => {
            const row = make("label");
            const input = make("input"); input.type = "checkbox"; input.value = name; input.setAttribute("aria-label", `待机 ${name}`); input.onchange = applyIdleChecks;
            row.append(input, make("span", name)); return row;
          }));
        }
        for (const input of idleList.querySelectorAll("input")) {
          input.checked = (state.idleOptions?.selected || [state.idle]).includes(input.value);
          input.disabled = state.loading;
        }
        randomCheck.checked = state.idleOptions?.random !== false;
        const interval = readVisualSettings().idleIntervalSeconds;
        randomLabel.lastElementChild.textContent = `随机待机 · 每 ${interval} 秒切换 · ${randomCheck.checked ? "已开启" : "已关闭"}`;
        randomCheck.disabled = state.loading || !idles.length;
        idleHint.textContent = idles.length < 2 ? "当前人物只有一种待机动作，没有其他待机可切换。"
          : randomCheck.checked && state.idleOptions?.selected?.length < 2 ? "至少勾选两种待机动作才能轮换。" : "";
        const options = state.available.filter(animation => isMotionOption(animation.name) && !idles.includes(animation.name));
        const signature = options.map(animation => `${animation.name}:${animation.duration}`).join("|");
        if (motion.dataset.signature !== signature) {
          motion.dataset.signature = signature;
          motion.replaceChildren(...options.map(animation => {
            const option = make("option", `${animation.name} · ${Number(animation.duration).toFixed(1)}s`);
            option.value = animation.name;
            return option;
          }));
        }
        if (options.some(animation => animation.name === state.motion)) motion.value = state.motion;
        motion.disabled = state.loading || !options.length;
        testMotion.disabled = state.loading || !options.length;
        const skill = state.skill || player.skillState?.() || { status: "unavailable", options: [], reason: "此服装没有可用的大招动画" };
        const skillOptions = skill.options || [];
        const skillSignature = `${selected.characterId}:${skill.status}:${skillOptions.map(entry => `${entry.id}:${entry.available}`).join("|")}`;
        if (skillSelect.dataset.signature !== skillSignature) {
          skillSelect.dataset.signature = skillSignature;
          const off = make("option", "关闭思考技能"); off.value = "off";
          skillSelect.replaceChildren(off, ...skillOptions.map(entry => {
            const option = make("option", `${entry.title || entry.id}${entry.duration ? ` · ${Number(entry.duration).toFixed(1)}s` : ""}${entry.available ? "" : " · 不可用"}`);
            option.value = entry.id; option.disabled = !entry.available;
            return option;
          }));
        }
        skillSelect.value = skill.selected || "off";
        skillSelect.disabled = state.loading || skill.status === "loading" || !skillOptions.some(entry => entry.available);
        testSkill.disabled = skillSelect.disabled || skill.selected === "off" || !skill.selected || skill.loadingRuntime || skill.playing;
        testSkill.dataset.empty = String(testSkill.disabled);
        const chosenSkill = skillOptions.find(entry => entry.id === skill.selected);
        skillInfo.textContent = skill.error || (skill.status === "loading" ? "读取当前服装技能…" :
          skill.loadingRuntime ? `技能资源准备中 · ${Math.round((skill.progress || 0) * 100)}%` :
          skill.playing ? "技能播放中，结束后返回待机" :
          chosenSkill ? (chosenSkill.animations || []).map(entry => `${entry.name} · ${Number(entry.duration).toFixed(1)}s`).join(" → ") :
          skill.reason || "思考技能已关闭");
      }
      if (!libraryWindowMode) disposers.push(player.onAnimationChange(() => {
        updateAnimation();
      }));

      function updateHiddenToggleButton() {
        const count = hiddenOnlineIds.size;
        setButtonLabel(hiddenToggleBtn, count ? `隐藏人物 (${count})` : "隐藏人物");
        hiddenToggleBtn.setAttribute("aria-pressed", String(showHiddenOnline));
        hiddenToggleBtn.setAttribute("aria-expanded", String(showHiddenOnline));
        restoreAllHiddenBtn.hidden = !showHiddenOnline || !count;
      }

      async function ensureHiddenOnlineLoaded() {
        if (hiddenOnlineLoaded) return;
        const result = await ctx.backend.call("listHiddenOnlineCharacters");
        syncHiddenIds(result?.ids);
      }

      function syncHiddenIds(ids) {
        if (!Array.isArray(ids)) throw new Error("无法确认隐藏列表，请重试");
        const next = new Set(ids);
        const added = [...next].filter(id => !hiddenOnlineIds.has(id));
        const removed = [...hiddenOnlineIds].filter(id => !next.has(id));
        hiddenOnlineIds = next;
        hiddenOnlineLoaded = true;
        updateHiddenToggleButton();
        if (added.length || removed.length) syncRemoteHiddenInPlace(added, removed);
      }

      async function changeHidden(ids, hidden) {
        const changed = [...new Set(ids)].filter(id => hiddenOnlineIds.has(id) !== hidden);
        if (!changed.length) return;
        const before = hiddenOnlineIds;
        const result = await ctx.backend.call(hidden ? "hideOnlineCharacters" : "restoreOnlineCharacters", { ids: changed });
        // An SSE update can precede the response; never roll it back to an older snapshot.
        if (before === hiddenOnlineIds) syncHiddenIds(result?.ids);
      }
      const hideOnlineCostumes = ids => changeHidden(ids, true);
      const restoreOnlineCostumes = ids => changeHidden(ids, false);

      function addCardOverlayAction(cardNode, ariaLabel, iconNode, onClick, title = ariaLabel) {
        const shell = cardNode.parentElement;
        if (!shell) return;
        const actionBtn = make("button", undefined, "bd2-card-action");
        actionBtn.type = "button";
        actionBtn.setAttribute("aria-label", ariaLabel);
        actionBtn.title = title;
        actionBtn.appendChild(makeIcon(iconNode, 14));
        actionBtn.onclick = async event => {
          event.stopPropagation();
          event.preventDefault();
          actionBtn.disabled = true;
          try {
            const res = await onClick();
            if (typeof res?.message === "string" && res.message) notify(res.message);
          } catch (error) {
            notify(error.message);
          } finally {
            if (actionBtn.isConnected) actionBtn.disabled = false;
          }
        };
        shell.appendChild(actionBtn);
        return actionBtn;
      }

      function collapseLocalDrawer() {
        collapseLocalDrawerKeepName();
        for (const node of characterGrid.querySelectorAll('.bd2-card[aria-expanded="true"]')) {
          node.setAttribute("aria-expanded", "false");
          node.removeAttribute("aria-controls");
        }
        expandedLocalFamily = null;
      }

      function makeDrawer(scope, familyName, familyShell) {
        const familyBtn = familyShell.querySelector(".bd2-card");
        const drawerId = `bd2-${scope}-drawer-${encodeURIComponent(familyName).replace(/%/g, "_")}`;
        familyBtn?.setAttribute("aria-expanded", "true");
        familyBtn?.setAttribute("aria-controls", drawerId);

        const drawer = make("div", undefined, "bd2-inline-drawer");
        drawer.id = drawerId;
        drawer.setAttribute("role", "region");
        drawer.setAttribute("aria-label", `${familyName} 服装列表`);
        drawer.dataset.family = familyName;

        const head = make("div", undefined, "bd2-drawer-head");
        head.appendChild(make("span", `${familyName} · 选择服装`));
        const strip = make("div", undefined, "bd2-drawer-strip");
        drawer.append(head, strip);
        return { drawer, strip };
      }

      function openLocalDrawer(familyName, familyShell) {
        collapseLocalDrawer();
        expandedLocalFamily = familyName;
        const { drawer, strip } = makeDrawer("local", familyName, familyShell);
        const query = search.value.trim().toLowerCase();
        const selectedCharId = activeCharacterId();
        const costumes = localCharacters.filter(item => characterName(item.name) === familyName && (!query || `${item.name} ${item.id}`.toLowerCase().includes(query)));
        for (const item of costumes) {
          const isSelected = Boolean(selectedCharId && item.id === selectedCharId);
          card(strip, {
            ...item, displayName: costumeName(item.name), kind: "characters",
            meta: Array.isArray(item.animations) && item.animations.length ? (item.hasMotion ? "待机 + 交互" : "仅待机") : "动作待检测",
            load: () => loadCostumePreview(item.id),
            selected: isSelected,
            action: async () => {
              if (busyCharacterIds.has(item.id)) return { message: "人物加载中…" };
              const currentState = player.animationState();
              if (activeCharacterId() === item.id && !currentState.loading && !currentState.error) {
                return { message: "已是当前人物" };
              }
              busyCharacterIds.add(item.id);
              try {
                await player.loadCharacter({ characterId: item.id, version: "r18" });
                syncLocalCharacterCardsInPlace();
                await scheduleCharactersRefresh({ immediate: true });
              } finally {
                busyCharacterIds.delete(item.id);
              }
            }
          });
        }
        if (!costumes.length) strip.appendChild(make("div", "没有匹配的服装", "bd2-empty"));
        familyShell.insertAdjacentElement("afterend", drawer);
        localDrawerEl = drawer;
      }

      function syncLocalCharacterCardsInPlace() {
        const selectedCharId = activeCharacterId();
        lastDrawnCharacterId = selectedCharId;
        const selectedIds = deletionSelections.get("characters");
        selectedIds.clear();
        const groups = new Map(groupCharacters(localCharacters).map(group => [group.name, group]));
        let activeInExpandedDrawer = false;
        if (expandedLocalFamily && localDrawerEl?.isConnected) {
          for (const node of localDrawerEl.querySelectorAll(".bd2-card")) {
            const isSelected = Boolean(selectedCharId && node.dataset.itemId === selectedCharId);
            node.setAttribute("aria-pressed", String(isSelected));
            if (isSelected) {
              selectedIds.add(node.dataset.itemId);
              activeInExpandedDrawer = true;
            }
          }
        }
        for (const node of characterGrid.querySelectorAll(".bd2-card")) {
          const id = node.dataset.itemId || "";
          if (!id.startsWith("family:")) continue;
          const famName = id.slice("family:".length);
          const group = groups.get(famName);
          const isSelected = Boolean(group && selectedCharId && group.items.some(item => item.id === selectedCharId));
          node.setAttribute("aria-pressed", String(isSelected));
          node.setAttribute("aria-expanded", String(expandedLocalFamily === famName));
          if (isSelected && !activeInExpandedDrawer && !expandedLocalFamily) {
            for (const item of group.items) selectedIds.add(item.id);
          }
        }
        updateDeleteButton("characters");
      }

      function drawCharacters() {
        collapseLocalDrawerKeepName();
        characterGrid.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
        characterGrid.replaceChildren();
        const selectedCharId = activeCharacterId();
        lastDrawnCharacterId = selectedCharId;
        const query = search.value.trim().toLowerCase();
        const filtered = new Set(localCharacters.filter(item => `${item.name} ${item.id}`.toLowerCase().includes(query)));
        if (expandedLocalFamily && !localCharacters.some(item => characterName(item.name) === expandedLocalFamily)) expandedLocalFamily = null;
        let expandedShell = null;
        for (const group of groupCharacters(localCharacters).filter(group => group.items.some(item => filtered.has(item)))) {
          const representative = group.items.find(item => item.id === selectedCharId) || group.items[0];
          // Prefer a portrait, then generate a still for families without official icons.
          const ordered = [representative, ...group.items.filter(item => item !== representative)]
            .sort((a, b) => Number(hasPortrait(b)) - Number(hasPortrait(a)));
          const isSelected = Boolean(selectedCharId && group.items.some(item => item.id === selectedCharId));
          const node = card(characterGrid, {
            id: `family:${group.name}`, name: group.name, kind: "characters",
            actionLabel: `选择人物：${group.name}`,
            meta: `${group.items.length} 套服装`,
            load: async () => {
              for (const item of ordered) { try { return (await ctx.backend.call("getCharacterIcon", { characterId: item.id })).url; } catch { /* try the next costume */ } }
              return loadCostumePreview(representative.id);
            },
            selected: isSelected,
            action: async () => {
              const shell = node.parentElement;
              if (expandedLocalFamily === group.name) {
                collapseLocalDrawer();
                syncLocalCharacterCardsInPlace();
                return { message: `已收起 ${group.name}` };
              }
              openLocalDrawer(group.name, shell);
              syncLocalCharacterCardsInPlace();
              return { message: `已展开 ${group.name}` };
            }
          });
          node.setAttribute("aria-expanded", String(expandedLocalFamily === group.name));
          if (expandedLocalFamily === group.name) expandedShell = node.parentElement;
        }
        if (expandedLocalFamily && expandedShell) openLocalDrawer(expandedLocalFamily, expandedShell);
        else expandedLocalFamily = null;
        if (!filtered.size) characterGrid.appendChild(make("div", "没有匹配的本地人物或服装", "bd2-empty"));
        syncLocalCharacterCardsInPlace();
        updateAnimation();
      }

      function collapseLocalDrawerKeepName() {
        if (localDrawerEl) {
          localDrawerEl.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
          localDrawerEl.remove();
          localDrawerEl = null;
        }
      }

      const charactersListSignature = items => items.map(item => `${item.id}:${item.name}:${hasPortrait(item) ? 1 : 0}:${item.hasMotion ? 1 : 0}:${item.animationKnown ? 1 : 0}`).join("|");

      function refreshMissingCharacterThumbnails(characterId) {
        const item = characterId && [...catalog, ...localCharacters].find(entry => entry.id === characterId);
        const family = item && characterName(item.name);
        for (const image of libraryShell.querySelectorAll('.bd2-card[data-kind="characters"] .bd2-card-media[data-missing="true"] img')) {
          const id = image.closest(".bd2-card")?.dataset.itemId;
          if (characterId && id !== characterId && id !== `family:${family}` && id !== `online-family:${family}`) continue;
          if (!image._bd2Thumbnail) continue;
          thumbnailCache.delete(image._bd2ThumbnailKey);
          thumbnailObserver.observe(image);
        }
      }

      async function refreshCharacters({ forceDraw = false } = {}) {
        if (charactersRefreshPromise) {
          charactersRefreshQueued = true;
          return charactersRefreshPromise;
        }
        const run = (async () => {
          const revision = ++charactersRevision;
          const items = await ctx.backend.call("listLibrary", { kind: "characters" });
          if (closed || revision !== charactersRevision || !ui.isConnected) return;
          const nextSig = charactersListSignature(items);
          const changed = nextSig !== lastLocalCharactersSig;
          localCharacters = items;
          lastLocalCharactersSig = nextSig;
          if (!libraryWindowMode) { updateAnimation(); return; }
          if (changed || forceDraw || !characterGrid.childElementCount) drawCharacters();
          else {
            syncLocalCharacterCardsInPlace();
            updateAnimation();
          }
          if (libraryDialog.open && libraryTab === "online") syncRemoteCardsInPlace();
          refreshMissingCharacterThumbnails();
        })();
        charactersRefreshPromise = run;
        try {
          await run;
        } finally {
          if (charactersRefreshPromise === run) charactersRefreshPromise = null;
          if (charactersRefreshQueued && !closed && ui.isConnected) {
            charactersRefreshQueued = false;
            await refreshCharacters();
          }
        }
      }

      function scheduleCharactersRefresh({ immediate = false } = {}) {
        if (closed || !ui.isConnected) return Promise.resolve();
        clearTimeout(charactersRefreshTimer);
        charactersRefreshTimer = 0;
        if (immediate) return refreshCharacters();
        charactersRefreshTimer = setTimeout(() => {
          charactersRefreshTimer = 0;
          refreshCharacters().catch(error => notify(error.message));
        }, 60);
      }

      const installedCharacterIds = () => new Set(localCharacters.map(item => item.id));
      const remoteFamilyMeta = (group, installed) => {
        const visibleCount = group.items.filter(item => !hiddenOnlineIds.has(item.id)).length;
        const total = group.items.length;
        if (visibleCount === 0) return `已全部隐藏 (${total} 套)`;
        const installedVisible = group.items.filter(item => !hiddenOnlineIds.has(item.id) && installed.has(item.id)).length;
        if (installedVisible > 0) return `${visibleCount} 套服装 · 已下载 ${installedVisible}`;
        return visibleCount < total ? `${visibleCount} / ${total} 套服装` : `${total} 套服装`;
      };
      const familyDownloadState = new Map();
      function paintFamilyDownload(groupName, installed, cardNode) {
        const state = familyDownloadState.get(groupName);
        if (!state || !cardNode?.isConnected) return;
        const meta = cardNode.querySelector(".bd2-card-meta");
        const progress = state.total ? Math.min(state.total, state.done) : 0;
        if (meta) meta.textContent = state.running
          ? `正在获取全部套装 ${progress}/${state.total}`
          : state.failed.length
            ? `已获取 ${state.done}/${state.total} · 失败 ${state.failed.length}`
            : `已获取全部套装 ${state.done}`;
      }
      async function downloadFamily(group, familyCard) {
        const prior = familyDownloadState.get(group.name);
        if (prior?.running) return { message: `${group.name} 正在获取套装` };
        const installed = installedCharacterIds();
        const targets = group.items.filter(item => !installed.has(item.id));
        if (!targets.length) {
          await hideOnlineCostumes(group.items.map(item => item.id));
          if (expandedRemoteFamily === group.name) collapseRemoteDrawer();
          return { message: `${group.name} 的套装都已下载，已移入隐藏列表` };
        }
        const state = { running: true, done: 0, total: targets.length, failed: [] };
        familyDownloadState.set(group.name, state);
        const button = familyCard.parentElement?.querySelector(".bd2-card-action[data-family-download]");
        if (button) button.disabled = true;
        paintFamilyDownload(group.name, installed, familyCard);
        try {
          for (const item of targets) {
            try {
              await ctx.backend.call("loadBd2Assets", { characterId: item.id, keepVisible: true, installOnly: true }, { timeout: 24000 });
              state.done++;
            } catch (error) {
              state.failed.push({ id: item.id, message: error.message || String(error) });
            }
            paintFamilyDownload(group.name, installed, familyCard);
          }
          const acquired = group.items.filter(item => installed.has(item.id) || !state.failed.some(failed => failed.id === item.id));
          if (acquired.length) {
            await hideOnlineCostumes(acquired.map(item => item.id));
            if (!state.failed.length && expandedRemoteFamily === group.name) collapseRemoteDrawer();
            await scheduleCharactersRefresh({ immediate: true });
          }
          state.running = false;
          paintFamilyDownload(group.name, installedCharacterIds(), familyCard);
          return {
            message: state.failed.length
              ? `${group.name} 已获取 ${state.done}/${state.total} 套，有 ${state.failed.length} 套失败`
              : `已获取 ${group.name} 的全部 ${state.done} 套装`
          };
        } finally {
          state.running = false;
          if (button?.isConnected) button.disabled = false;
          paintFamilyDownload(group.name, installedCharacterIds(), familyCard);
        }
      }
      const remoteSkinMeta = (id, installed, isHiddenView = false) => {
        if (busyCharacterIds.has(id)) return "下载中…";
        if (isHiddenView) return installed.has(id) ? "已下载 · 已隐藏" : "已隐藏";
        if (installed.has(id)) return "已下载";
        return "下载后检测动作";
      };

      function collapseRemoteDrawer() {
        if (remoteDrawerEl) {
          remoteDrawerEl.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
          remoteDrawerEl.remove();
          remoteDrawerEl = null;
        }
        for (const node of remoteGrid.querySelectorAll('.bd2-card[aria-expanded="true"]')) {
          node.setAttribute("aria-expanded", "false");
          node.removeAttribute("aria-controls");
        }
        const prevFamily = expandedRemoteFamily;
        expandedRemoteFamily = null;
        // If the collapsed family now has 0 visible costumes, remove its card in place cleanly.
        if (prevFamily && !showHiddenOnline) {
          const familyGroup = groupCharacters(catalog).find(g => g.name === prevFamily);
          if (familyGroup && familyGroup.items.every(item => hiddenOnlineIds.has(item.id))) {
            const cardNode = remoteGrid.querySelector(`.bd2-card[data-item-id="online-family:${CSS.escape(prevFamily)}"]`);
            const shell = cardNode?.parentElement;
            if (shell) {
              shell.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
              shell.remove();
            }
          }
        }
      }

      function renderRemoteDrawerEmptyState(drawer, familyName) {
        const strip = drawer.querySelector(".bd2-drawer-strip");
        if (!strip) return;
        strip.replaceChildren();
        const emptyBox = make("div", undefined, "bd2-drawer-empty");
        emptyBox.appendChild(make("span", `${familyName} 的服装均已移至「隐藏人物」列表。`));
        const actions = make("div", undefined, "bd2-drawer-empty-actions");
        button("查看隐藏人物", async () => {
          showHiddenOnline = true;
          expandedRemoteFamily = null;
          updateHiddenToggleButton();
          drawRemote({ reset: true });
          return { message: "已打开隐藏人物列表" };
        }, actions, undefined, EyeOff);
        button("收起", async () => {
          collapseRemoteDrawer();
          return { message: `已收起 ${familyName}` };
        }, actions);
        emptyBox.appendChild(actions);
        strip.appendChild(emptyBox);
      }

      function openRemoteDrawer(familyName, familyShell) {
        collapseRemoteDrawer();
        expandedRemoteFamily = familyName;
        const { drawer, strip } = makeDrawer("online", familyName, familyShell);

        const installed = installedCharacterIds();
        const selectedCharId = activeCharacterId();
        const query = remoteSearch.value.trim().toLowerCase();
        const costumes = catalog.filter(item =>
          characterName(item.name) === familyName &&
          !hiddenOnlineIds.has(item.id) &&
          (!query || `${item.name} ${item.id}`.toLowerCase().includes(query) || familyName.toLowerCase().includes(query))
        );

        for (const item of costumes) {
          const isInstalled = installed.has(item.id);
          const isSelected = Boolean(selectedCharId && item.id === selectedCharId);
          const node = card(strip, {
            ...item, displayName: costumeName(item.name), kind: "characters",
            meta: remoteSkinMeta(item.id, installed, false),
            selected: isSelected,
            load: () => loadCostumePreview(item.id),
            action: async () => {
              if (busyCharacterIds.has(item.id)) return { message: "人物加载中…" };
              const wasInstalled = localCharacters.some(entry => entry.id === item.id);
              const currentState = player.animationState();
              if (activeCharacterId() === item.id && !currentState.loading && !currentState.error && wasInstalled) {
                return { message: "已是当前人物" };
              }
              busyCharacterIds.add(item.id);
              syncRemoteCardsInPlace();
              try {
                await player.loadCharacter({ characterId: item.id, version: "r18" });
                if (!wasInstalled) {
                  if (!localCharacters.some(entry => entry.id === item.id)) {
                    localCharacters = [...localCharacters, { id: item.id, name: item.name, version: "r18", animations: [], animationKnown: false, hasMotion: false }];
                  }
                  await hideOnlineCostumes([item.id]);
                } else {
                  syncRemoteCardsInPlace();
                }
                await scheduleCharactersRefresh({ immediate: true });
                return { message: wasInstalled ? "已应用本地人物" : "已下载并移至隐藏列表" };
              } finally {
                busyCharacterIds.delete(item.id);
                syncRemoteCardsInPlace();
              }
            }
          });
          node.dataset.installed = String(isInstalled);
          addCardOverlayAction(node, `隐藏服装：${item.name}`, EyeOff, async () => {
            await hideOnlineCostumes([item.id]);
            return { message: `已隐藏 ${costumeName(item.name)}` };
          });
        }
        if (!costumes.length) renderRemoteDrawerEmptyState(drawer, familyName);
        familyShell.insertAdjacentElement("afterend", drawer);
        remoteDrawerEl = drawer;
      }

      function syncRemoteHiddenInPlace(addedIds = [], removedIds = []) {
        if (!libraryDialog.open || libraryTab !== "online" || closed) return;
        const addedSet = new Set(addedIds);
        const removedSet = new Set(removedIds);
        if (showHiddenOnline) {
          for (const id of removedSet) {
            const node = remoteGrid.querySelector(`.bd2-card[data-item-id="${CSS.escape(id)}"]`);
            const shell = node?.parentElement;
            if (shell) {
              shell.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
              shell.remove();
            }
          }
          if (!remoteGrid.querySelector(".bd2-card") && !remoteGrid.querySelector(".bd2-empty")) {
            remoteGrid.appendChild(make("div", "隐藏列表为空", "bd2-empty"));
          }
          syncRemoteCardsInPlace();
          return;
        }
        // Default online view: update expanded inline drawer in place without rebuilding outer grid or resetting scroll.
        if (remoteDrawerEl?.isConnected && expandedRemoteFamily) {
          const strip = remoteDrawerEl.querySelector(".bd2-drawer-strip");
          if (strip) {
            for (const id of addedSet) {
              const node = strip.querySelector(`.bd2-card[data-item-id="${CSS.escape(id)}"]`);
              const shell = node?.parentElement;
              if (shell) {
                shell.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
                shell.remove();
              }
            }
            if (!strip.querySelector(".bd2-card") && !strip.querySelector(".bd2-drawer-empty")) {
              renderRemoteDrawerEmptyState(remoteDrawerEl, expandedRemoteFamily);
            }
          }
        }
        syncRemoteCardsInPlace();
      }

      function syncRemoteCardsInPlace() {
        if (!libraryDialog.open || libraryTab !== "online" || closed) return;
        updateHiddenToggleButton();
        const installed = installedCharacterIds();
        const selectedCharId = activeCharacterId();
        if (showHiddenOnline) {
          for (const node of remoteGrid.querySelectorAll(".bd2-card")) {
            const id = node.dataset.itemId || "";
            if (!id) continue;
            const isInstalled = installed.has(id);
            const isSelected = Boolean(selectedCharId && id === selectedCharId);
            node.dataset.installed = String(isInstalled);
            node.setAttribute("aria-pressed", String(isSelected));
            const metaText = remoteSkinMeta(id, installed, true);
            const metaNode = node.querySelector(".bd2-card-meta");
            if (metaNode && metaNode.textContent !== metaText) metaNode.textContent = metaText;
          }
          return;
        }
        const familyByName = new Map(groupCharacters(catalog).map(group => [group.name, group]));
        for (const node of remoteGrid.querySelectorAll(".bd2-card")) {
          const id = node.dataset.itemId || "";
          if (id.startsWith("online-family:")) {
            const famName = id.slice("online-family:".length);
            const group = familyByName.get(famName);
            if (!group) continue;
            if (expandedRemoteFamily !== famName && group.items.every(item => hiddenOnlineIds.has(item.id))) {
              const shell = node.parentElement;
              shell.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
              shell.remove();
              continue;
            }
            const metaText = remoteFamilyMeta(group, installed);
            const metaNode = node.querySelector(".bd2-card-meta");
            if (metaNode && metaNode.textContent !== metaText) metaNode.textContent = metaText;
            const isSelected = Boolean(selectedCharId && group.items.some(item => item.id === selectedCharId));
            node.setAttribute("aria-pressed", String(isSelected));
            node.setAttribute("aria-expanded", String(expandedRemoteFamily === famName));
          } else if (id) {
            const isInstalled = installed.has(id);
            const isSelected = Boolean(selectedCharId && id === selectedCharId);
            node.dataset.installed = String(isInstalled);
            node.setAttribute("aria-pressed", String(isSelected));
            const metaText = remoteSkinMeta(id, installed, false);
            const metaNode = node.querySelector(".bd2-card-meta");
            if (metaNode && metaNode.textContent !== metaText) metaNode.textContent = metaText;
          }
        }
      }

      function appendRemoteBatch() {
        const batch = remoteEntries.slice(remoteRenderedCount, remoteRenderedCount + REMOTE_BATCH_SIZE);
        if (!batch.length) {
          stopRemoteObserver();
          return;
        }
        const installed = installedCharacterIds();
        const selectedCharId = activeCharacterId();
        if (!showHiddenOnline) {
          for (const group of batch) {
            const visibleItems = group.items.filter(item => !hiddenOnlineIds.has(item.id));
            const representative = visibleItems.find(hasPortrait) || visibleItems[0] || group.items[0];
            const isSelected = Boolean(selectedCharId && group.items.some(item => item.id === selectedCharId));
            const node = card(remoteGrid, {
              id: `online-family:${group.name}`, name: group.name, kind: "characters",
              actionLabel: `查看可添加人物：${group.name}`,
              meta: remoteFamilyMeta(group, installed),
              selected: isSelected,
              load: () => ctx.backend.call("getCharacterIcon", { characterId: representative.id }).then(result => result.url)
                .catch(() => loadCostumePreview(representative.id)),
              action: async () => {
                const shell = node.parentElement;
                if (expandedRemoteFamily === group.name) {
                  collapseRemoteDrawer();
                  return { message: `已收起 ${group.name}` };
                }
                openRemoteDrawer(group.name, shell);
                return { message: `已展开 ${group.name}` };
              }
            });
            node.setAttribute("aria-expanded", String(expandedRemoteFamily === group.name));
            addCardOverlayAction(node, `隐藏人物：${group.name}`, EyeOff, async () => {
              await hideOnlineCostumes(group.items.map(item => item.id));
              return { message: `已隐藏 ${group.name} 的全部服装` };
            });
            addCardOverlayAction(node, `获取人物全部套装：${group.name}`, Download, () => downloadFamily(group, node), "获取全部套装").dataset.familyDownload = "true";
            if (expandedRemoteFamily === group.name) openRemoteDrawer(group.name, node.parentElement);
          }
        } else {
          for (const item of batch) {
            const isInstalled = installed.has(item.id);
            const isSelected = Boolean(selectedCharId && item.id === selectedCharId);
            const node = card(remoteGrid, {
              ...item, displayName: item.name, kind: "characters",
              meta: remoteSkinMeta(item.id, installed, true),
              selected: isSelected,
              load: () => loadCostumePreview(item.id),
              action: async () => {
                if (!localCharacters.some(entry => entry.id === item.id)) {
                  return { message: "该服装已隐藏，请点击右上角图标恢复显示后再下载" };
                }
                if (busyCharacterIds.has(item.id)) return { message: "人物加载中…" };
                const currentState = player.animationState();
                if (activeCharacterId() === item.id && !currentState.loading && !currentState.error) {
                  return { message: "已是当前人物" };
                }
                busyCharacterIds.add(item.id);
                syncRemoteCardsInPlace();
                try {
                  await player.loadCharacter({ characterId: item.id, version: "r18" });
                  syncRemoteCardsInPlace();
                  return { message: "已应用本地人物" };
                } finally {
                  busyCharacterIds.delete(item.id);
                  syncRemoteCardsInPlace();
                }
              }
            });
            node.dataset.installed = String(isInstalled);
            node.dataset.hiddenItem = "true";
            addCardOverlayAction(node, `恢复显示：${item.name}`, Eye, async () => {
              await restoreOnlineCostumes([item.id]);
              return { message: `已恢复显示 ${item.name}` };
            });
          }
        }
        remoteRenderedCount += batch.length;
        remoteObserver.unobserve(remoteSentinel);
        if (remoteRenderedCount < remoteEntries.length) {
          remoteSentinel.hidden = false;
          remoteObserver.observe(remoteSentinel);
        } else {
          remoteSentinel.hidden = true;
        }
      }

      function drawRemote({ reset = false } = {}) {
        if (!libraryDialog.open || libraryTab !== "online" || closed) {
          stopRemoteObserver();
          return;
        }
        updateHiddenToggleButton();
        remoteSearch.placeholder = showHiddenOnline ? "搜索隐藏人物" : "搜索可添加人物";
        const query = remoteSearch.value.trim().toLowerCase();
        const nextKey = `${showHiddenOnline ? "hidden" : "online"}\0${query}\0${catalog.map(item => item.id).join(",")}`;
        if (!reset && nextKey === remoteRenderedKey && (remoteGrid.childElementCount > 0 || remoteEntries.length === 0)) {
          syncRemoteCardsInPlace();
          if (remoteRenderedCount < remoteEntries.length) {
            remoteSentinel.hidden = false;
            remoteObserver.observe(remoteSentinel);
          } else {
            stopRemoteObserver();
          }
          return;
        }
        stopRemoteObserver();
        if (remoteDrawerEl) {
          remoteDrawerEl.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
          remoteDrawerEl.remove();
          remoteDrawerEl = null;
        }
        remoteGrid.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
        remoteGrid.replaceChildren();
        remoteRenderedKey = nextKey;
        remoteRenderedCount = 0;
        if (showHiddenOnline) {
          remoteEntries = catalog.filter(item => hiddenOnlineIds.has(item.id) && (!query || `${item.name} ${item.id}`.toLowerCase().includes(query))).sort(portraitsFirst);
        } else {
          const allGroups = groupCharacters(catalog, hiddenOnlineIds);
          remoteEntries = allGroups.filter(group => {
            const visibleItems = group.items.filter(item => !hiddenOnlineIds.has(item.id));
            const matchesQuery = !query || group.name.toLowerCase().includes(query) || visibleItems.some(item => `${item.name} ${item.id}`.toLowerCase().includes(query));
            if (!matchesQuery) return false;
            return visibleItems.length > 0 || group.name === expandedRemoteFamily;
          });
        }
        if (reset) libraryBody.scrollTop = 0;
        if (!remoteEntries.length) {
          remoteGrid.appendChild(make("div", showHiddenOnline ? "隐藏列表为空" : "没有匹配人物", "bd2-empty"));
          return;
        }
        appendRemoteBatch();
      }

      let imageRefreshTimer;
      disposers.push(() => clearTimeout(imageRefreshTimer));
      function scheduleImageRefresh(kind) {
        if (!libraryDialog.open || libraryTab !== "local" || localTab !== kind || !imageGrids.has(kind)) return;
        clearTimeout(imageRefreshTimer);
        imageRefreshTimer = setTimeout(() => {
          if (!closed && ui.isConnected && localTab === kind && libraryTab === "local") refreshImages(kind).catch(error => notify(error.message));
        }, 75);
      }
      async function refreshImages(kind, knownLayers) {
        clearTimeout(imageRefreshTimer);
        const revision = (imageRevisions.get(kind) || 0) + 1;
        imageRevisions.set(kind, revision);
        const [items, layers] = await Promise.all([
          ctx.backend.call("listLibrary", { kind }),
          knownLayers ? Promise.resolve(knownLayers) : ctx.backend.call("getLayers", { metadataOnly: true }).catch(() => activeLayers)
        ]);
        if (closed || revision !== imageRevisions.get(kind) || !ui.isConnected) return;
        if (layers) activeLayers = layers;
        const activeLayer = activeLayers?.[kind] || null;
        const { grid, label } = imageGrids.get(kind);
        grid.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
        grid.replaceChildren();
        const selectedIds = deletionSelections.get(kind);
        selectedIds.clear();
        for (const item of items) {
          const isSelected = matchesActiveLayer(item, activeLayer);
          if (isSelected) selectedIds.add(item.id);
          card(grid, {
            ...item, kind, meta: "本地图片",
            selected: isSelected,
            load: () => ctx.backend.call("getLibraryImage", { kind, id: item.id }).then(result => result.url),
            action: async () => {
              await ctx.backend.call("applyLibraryImage", { kind, id: item.id });
              const nextLayers = await player.applyLayers();
              if (nextLayers) activeLayers = nextLayers;
              selectedIds.clear();
              selectedIds.add(item.id);
              for (const node of grid.querySelectorAll(".bd2-card")) node.setAttribute("aria-pressed", String(node.dataset.itemId === item.id));
              updateDeleteButton(kind);
            }
          });
        }
        if (!items.length) grid.appendChild(make("div", `还没有${label}`, "bd2-empty"));
        updateDeleteButton(kind);
      }

      const previewContext = preview.getContext("2d");
      let previewFailed = false;
      disposers.push(player.onPreviewFrame(source => {
        if (!ui.isConnected) { cleanup(); return; }
        if (document.hidden || activeTab !== "current" || previewFailed) return;
        if (!source?.width || !source?.height) return;
        try {
          previewContext.clearRect(0, 0, preview.width, preview.height);
          const fit = Math.min(preview.width / source.width, preview.height / source.height);
          previewContext.drawImage(source, (preview.width - source.width * fit) / 2, (preview.height - source.height * fit) / 2, source.width * fit, source.height * fit);
        } catch { previewFailed = true; }
      }));
      disposers.push(ctx.setInterval(() => { if (!ui.isConnected) cleanup(); }, 1000));

      async function presetThumbnail(id) {
        const result = await ctx.backend.call("getPresetThumbnail", { id });
        if (result.url) return result.url;
        const canvas = make("canvas");
        canvas.width = 480; canvas.height = 270;
        const context = canvas.getContext("2d");
        const gradient = context.createLinearGradient(0, 0, 480, 270);
        gradient.addColorStop(0, result.settings?.colors?.start || "#61dbe9");
        gradient.addColorStop(1, result.settings?.colors?.end || "#1041da");
        context.fillStyle = gradient; context.fillRect(0, 0, 480, 270);
        async function draw(url, cover = true) {
          if (!url) return;
          const image = new Image(); image.src = url; await image.decode();
          const scale = cover ? Math.max(480 / image.naturalWidth, 270 / image.naturalHeight) : Math.min(240 / image.naturalWidth, 245 / image.naturalHeight);
          const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
          context.drawImage(image, (480 - width) / 2, cover ? (270 - height) / 2 : 257 - height, width, height);
        }
        await draw(result.backgroundUrl);
        if (result.titleUrl) await draw(result.titleUrl);
        else {
          context.font = "bold 72px Impact, sans-serif"; context.fillStyle = "#fff";
          context.textAlign = "center"; context.fillText(result.settings?.titleText || "BROWN DUST 2", 240, 162, 430);
        }
        await draw(result.characterPreviewUrl, false);
        context.fillStyle = `rgba(0,0,0,${Number(result.settings?.dim ?? 20) / 100})`;
        context.fillRect(0, 0, 480, 270);
        const url = canvas.toDataURL("image/webp", .8);
        canvas.width = canvas.height = 0;
        return url;
      }

      function removePresetCards(ids) {
        for (const id of ids) {
          thumbnailCache.delete(`presets:${id}`);
          if (appliedPresetId === id) appliedPresetId = "";
        }
        for (const node of presetList.querySelectorAll(".bd2-card")) {
          if (!ids.includes(node.dataset.itemId)) continue;
          thumbnailObserver.unobserve(node.querySelector("img"));
          node.parentElement.remove();
        }
        if (!presetList.childElementCount) presetList.appendChild(make("div", "还没有保存的预设", "bd2-empty"));
      }

      async function refreshPresets() {
        const revision = ++presetsRevision;
        const items = await ctx.backend.call("listPresets");
        if (closed || !ui.isConnected || revision !== presetsRevision) return;
        if (!items.some(item => item.id === appliedPresetId)) appliedPresetId = "";
        presetList.querySelectorAll("img").forEach(image => thumbnailObserver.unobserve(image));
        presetList.replaceChildren();
        for (const preset of items) addPresetCard(preset);
        if (!items.length) presetList.appendChild(make("div", "还没有保存的预设", "bd2-empty"));
      }

      function addPresetCard(preset) {
        const node = card(presetList, {
          ...preset, kind: "presets", meta: preset.characterName || "本地预设",
          selected: appliedPresetId === preset.id,
          load: () => presetThumbnail(preset.id),
          action: async () => {
            const revision = ++presetApplyRevision;
            const saved = await ctx.backend.call("applyPreset", { id: preset.id });
            if (revision !== presetApplyRevision) return;
            if (saved.colors) player.setColors(saved.colors.start, saved.colors.end);
            if (saved.dim !== undefined) player.setDim(saved.dim);
            player.setTitle(saved.titleText ?? ctx.config.titleText ?? "BROWN DUST 2");
            // Older presets may lack layout or timing fields. Keep their current values.
            if (saved.visual && typeof saved.visual === "object") player.setVisualSettings?.(saved.visual);
            syncSettingsControls();
            const layers = await player.applyLayers();
            if (revision !== presetApplyRevision) return;
            if (layers) activeLayers = layers;
            await player.loadCharacter({ ...saved.character, version: "r18" });
            if (revision !== presetApplyRevision || activeCharacterId() !== saved.character.characterId) return;
            const idles = player.animationState().idles || [];
            if (saved.idleOptions && idles.length) {
              const selected = idles.filter(name => saved.idleOptions.selected?.includes(name));
              player.setIdleOptions({ selected: selected.length ? selected : idles, random: saved.idleOptions.random !== false });
            }
            if (saved.motion === "" || (isMotionOption(saved.motion) && player.animations().some(animation => animation.name === saved.motion))) player.setInteractionAnimation(saved.motion);
            if (saved.skill) {
              await player.skillsReady?.();
              if (revision !== presetApplyRevision || activeCharacterId() !== saved.character.characterId) return;
              const skills = player.skillState?.();
              if (saved.skill === "off" || skills?.options.some(item => item.id === saved.skill && item.available)) await player.setSkill?.(saved.skill);
            }
            if (revision !== presetApplyRevision) return;
            await refreshCharacters();
            if (revision !== presetApplyRevision) return;
            appliedPresetId = preset.id;
            for (const node of presetList.querySelectorAll(".bd2-card")) node.setAttribute("aria-pressed", String(node.dataset.itemId === preset.id));
            return { message: "预设已应用" };
          }
        });
        const remove = iconButton(`删除预设：${preset.name}`, Trash2,
          event => confirmPresetDeletion(preset, event.currentTarget), node.parentElement);
        remove.classList.add("bd2-card-action", "bd2-preset-remove");
      }

      function showMainTab(kind) {
        activeTab = kind;
        for (const [key, page] of mainPages) {
          page.hidden = key !== kind;
          mainTabButtons.get(key).setAttribute("aria-selected", String(key === kind));
        }
        return kind === "presets" ? refreshPresets() : refreshCharacters();
      }

      async function showLibraryTab(tab) {
        const tabChanged = libraryTab !== tab;
        libraryTab = tab;
        for (const [key, page] of libraryPages) {
          page.hidden = key !== tab;
          libraryTabButtons.get(key).setAttribute("aria-selected", String(key === tab));
        }
        if (tab === "online") {
          if (!catalog.length) catalog = await ctx.backend.call("listBd2Characters");
          await ensureHiddenOnlineLoaded();
          drawRemote({ reset: tabChanged || !remoteRenderedKey });
          return;
        }
        stopRemoteObserver();
        return showLocalSubtab(localTab);
      }

      function showLocalSubtab(kind) {
        localTab = kind;
        for (const [key, page] of localPages) {
          page.hidden = key !== kind;
          localTabButtons.get(key).setAttribute("aria-selected", String(key === kind));
        }
        return kind === "characters" ? refreshCharacters() : refreshImages(kind);
      }

      function cleanup() {
        if (closed) return;
        closed = true;
        clearTimeout(charactersRefreshTimer);
        remoteObserver.disconnect();
        thumbnailObserver.disconnect();
        thumbnailQueue = [];
        for (const dialog of managedDialogs) {
          closeDialog(dialog);
          dialog.remove();
        }
        for (const dispose of disposers) dispose?.();
      }

      const stopLibrary = ctx.backend.on?.("libraryChanged", ({ kind }) => {
        if (closed || !ui.isConnected) return;
        if (kind === "characters") {
          scheduleCharactersRefresh();
        } else scheduleImageRefresh(kind);
      });
      if (typeof stopLibrary === "function") disposers.push(stopLibrary);

      const stopLayers = ctx.backend.on?.("layersChanged", ({ layer } = {}) => {
        if (closed || !ui.isConnected) return;
        scheduleImageRefresh(layer || localTab);
      });
      if (typeof stopLayers === "function") disposers.push(stopLayers);

      const stopPreview = ctx.backend.on?.("characterPreviewReady", ({ characterId } = {}) => {
        if (!closed && ui.isConnected && characterId) refreshMissingCharacterThumbnails(characterId);
      });
      if (typeof stopPreview === "function") disposers.push(stopPreview);

      const stopPresets = ctx.backend.on?.("presetsChanged", ({ reason, deletedIds } = {}) => {
        if (reason === "delete" && deletedIds?.length) return removePresetCards(deletedIds);
        if (!closed && ui.isConnected && activeTab === "presets") refreshPresets().catch(error => notify(error.message));
      });
      if (typeof stopPresets === "function") disposers.push(stopPresets);

      const stopOnlineHidden = ctx.backend.on?.("onlineHiddenChanged", ({ ids } = {}) => {
        if (closed || !ui.isConnected || !Array.isArray(ids)) return;
        syncHiddenIds(ids);
      });
      if (typeof stopOnlineHidden === "function") disposers.push(stopOnlineHidden);

      ctx.effect(() => cleanup);
      syncSettingsControls();
      if (libraryWindowMode) {
        topbar.hidden = true;
        status.hidden = true;
        for (const page of mainPages.values()) page.hidden = true;
        ui.classList.add("bd2-detached-library");
        libraryDialog.setAttribute("open", "");
        libraryDialog.remove();
        libraryShell.querySelector(".bd2-dialog-header").remove();
        ui.appendChild(libraryShell);
        options.onReady?.({
          show(tab) {
            const nextTab = tab === "online" ? "online" : "local";
            if (nextTab === libraryTab && (nextTab !== "online" || remoteRenderedKey)) {
              if (nextTab === "online") syncRemoteCardsInPlace();
              else if (localTab === "characters") syncLocalCharacterCardsInPlace();
              return;
            }
            showLibraryTab(nextTab).catch(error => notify(error.message));
          },
          syncState() {
            if (activeCharacterId() === lastDrawnCharacterId) return;
            lastDrawnCharacterId = activeCharacterId();
            if (libraryTab === "online") syncRemoteCardsInPlace();
            else if (localTab === "characters") syncLocalCharacterCardsInPlace();
          },
          refresh() {
            scheduleCharactersRefresh({ immediate: true }).then(() => {
              if (libraryTab === "online") syncRemoteCardsInPlace();
              else if (imageGrids.has(localTab)) return refreshImages(localTab);
            }).catch(error => notify(error.message));
          }
        });
        const initial = options.tab === "online" ? refreshCharacters().then(() => showLibraryTab("online")) : showLibraryTab("local");
        initial.catch(error => notify(error.message));
      } else {
        libraryDialog.remove();
        showMainTab("current").catch(error => notify(error.message));
      }
    }
  });
  ctx.registerNavEntry({ label: "互动壁纸", icon: "▧", onActivate: () => panel.open() });
  ctx.registerCommand({ name: "bd2community", description: "打开 BD2 互动壁纸社区版", run: () => panel.open() });
}

