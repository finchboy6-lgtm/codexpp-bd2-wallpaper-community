import "@pixi/unsafe-eval";
import { Application, BaseTexture, ALPHA_MODES } from "pixi.js";
import { AtlasAttachmentLoader, SkeletonBinary, Spine, SpineTexture, TextureAtlas } from "@esotericsoftware/spine-pixi-v7";
import { isIdleAnimation } from "./animation-options.js";

let pending = Promise.resolve();

// Render one still at a time; the gallery never retains a live Spine player.
export function renderPortraitPreview(assets) {
  const task = pending.catch(() => {}).then(async () => {
    let app, atlas, texture;
    try {
      const image = new Image();
      image.src = ["data:", "image/png", ";base64,", assets.texture].join("");
      await image.decode();
      if (image.naturalWidth * image.naturalHeight > 32000000) throw new Error("预览贴图过大");
      atlas = new TextureAtlas(assets.atlas);
      texture = new BaseTexture(image, { alphaMode: atlas.pages[0]?.pma ? ALPHA_MODES.PMA : ALPHA_MODES.UNPACK });
      for (const page of atlas.pages) {
        const pageTexture = SpineTexture.from(texture);
        const size = new Image(page.width, page.height);
        pageTexture.getImage = () => size;
        page.setTexture(pageTexture);
      }
      const parser = new SkeletonBinary(new AtlasAttachmentLoader(atlas));
      parser.scale = assets.parseScale || .01;
      const data = parser.readSkeletonData(Uint8Array.from(atob(assets.skeleton), char => char.charCodeAt(0)));
      app = new Application({ width: 240, height: 320, resolution: 1, backgroundAlpha: 0, autoStart: false, sharedTicker: false, antialias: false, powerPreference: "low-power" });
      app.ticker.stop();
      const spine = new Spine(data, { autoUpdate: false });
      app.stage.addChild(spine);
      if (data.findSkin("default")) spine.skeleton.setSkinByName("default");
      const idle = assets.animationAliases?.idle || data.animations.find(animation => animation.name === "idle")?.name
        || data.animations.find(animation => isIdleAnimation(animation.name))?.name;
      if (idle && data.findAnimation(idle)) spine.state.setAnimation(0, idle, true);
      spine.update(.01);
      const bounds = spine.getLocalBounds();
      if (!(bounds.width > 0 && bounds.height > 0)) throw new Error("此服装没有可显示的外观");
      const scale = Math.min(224 / bounds.width, 304 / bounds.height);
      spine.scale.set(scale);
      spine.position.set(120 - (bounds.x + bounds.width / 2) * scale, 160 - (bounds.y + bounds.height / 2) * scale);
      app.renderer.render(app.stage);
      return app.view.toDataURL("image/png");
    } finally {
      app?.destroy(true, { children: true, texture: false, baseTexture: false });
      atlas?.dispose();
      texture?.destroy();
    }
  });
  pending = task.then(() => {}, () => {});
  return task;
}
