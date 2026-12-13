export const LAYOUT_DEFAULTS = Object.freeze({
  wallpaperBlur: 0, topbarBlur: 2, sidebarBlur: 2,
  characterX: 0, characterY: 0, titleX: 0, titleY: 0
});

export const TIMING_SLIDERS = [
  { key: "idleIntervalSeconds", label: "待机切换间隔", min: 1, max: 60, step: 1, unit: " 秒", value: 5 },
  { key: "skillFadeOutSeconds", label: "思考技能淡出时间", min: 0, max: 3, step: .1, unit: " 秒", value: .6 }
];
export const VISUAL_DEFAULTS = Object.freeze({
  ...LAYOUT_DEFAULTS, ...Object.fromEntries(TIMING_SLIDERS.map(spec => [spec.key, spec.value]))
});

export function normalizeVisualSettings(input = {}) {
  return Object.fromEntries(Object.entries(VISUAL_DEFAULTS).map(([key, fallback]) => {
    const number = Number(input?.[key] ?? fallback);
    const timing = TIMING_SLIDERS.find(spec => spec.key === key);
    if (timing && Number.isFinite(number)) {
      const bounded = Math.max(timing.min, Math.min(timing.max, number));
      return [key, Number((Math.round(bounded / timing.step) * timing.step).toFixed(1))];
    }
    const limit = key === "wallpaperBlur" ? 24 : key.endsWith("Blur") ? 32 : 50;
    const minimum = key.endsWith("Blur") ? 0 : -50;
    return [key, Number.isFinite(number) ? Math.max(minimum, Math.min(limit, number)) : fallback];
  }));
}
