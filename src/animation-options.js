export function isTalkAnimation(name) {
  if (typeof name !== "string" || !name) return false;
  const normalized = name.replace(/_v\d+$/i, "");
  return /(?:^|_)talk$/i.test(normalized);
}

export function isIdleAnimation(name) {
  if (typeof name !== "string" || !name) return false;
  const normalized = name.replace(/_v\d+$/i, "");
  if (isTalkAnimation(normalized)) return false;
  return /(?:^|_)idle\d*$/i.test(normalized) || /^idle(?:$|[_\d])/i.test(normalized);
}

export function isMotionOption(name) {
  if (typeof name !== "string" || !name) return false;
  return !isIdleAnimation(name) && !isTalkAnimation(name) && !/^_?face/i.test(name);
}

export function nextIdle(selected, current, random = Math.random) {
  const alternatives = selected.filter(name => name !== current);
  const choices = alternatives.length ? alternatives : selected;
  return choices[Math.min(choices.length - 1, Math.floor(random() * choices.length))] || current;
}

// Keep fractional time across refreshes, but never replay missed frames.
export function createFrameGate(fps) {
  const interval = 1000 / fps;
  let next = 0;
  return (now, reset = false) => {
    if (reset || now - next >= interval) next = now;
    if (now + .5 < next) return false;
    next += interval;
    return true;
  };
}
