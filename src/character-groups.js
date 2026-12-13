export function characterName(name) {
  return String(name || "").split(/[:：]/, 1)[0].trim();
}

export function costumeName(name) {
  return String(name || "").split(/[:：]/).slice(1).join(":").trim() || "默认外观";
}

export function hasPortrait(item) {
  return item.hasIcon ?? Boolean(item.iconUrl);
}

export function portraitsFirst(a, b) {
  return Number(hasPortrait(b)) - Number(hasPortrait(a)) || a.name.localeCompare(b.name);
}

export function groupCharacters(characters, hiddenIds) {
  const groups = new Map();
  for (const item of characters) {
    const name = characterName(item.name) || item.id;
    if (!groups.has(name)) groups.set(name, { name, items: [], hasIcon: false });
    const group = groups.get(name);
    group.items.push(item);
    if (!hiddenIds?.has(item.id) && hasPortrait(item)) group.hasIcon = true;
  }
  return [...groups.values()].sort(portraitsFirst);
}
