// Pure, DOM-free trigger logic so it can be reviewed / tested without the wallpaper runtime.

const REASONING = /(?:^|[/_.:-])(?:reasoning|thinking)(?:$|[/_.:-])/i;
const TURN_START = /^turn[/_.:-](?:start|started)$/i;
const TURN_END = /^turn[/_.:-](?:complete|completed|aborted|failed|cancelled|canceled|interrupted|end|ended)$/i;
const RUNNING = new Set(["running", "started", "in_progress", "inprogress", "busy", "thinking"]);

const text = value => {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value && typeof value === "object") return text(value.id ?? value.turnId ?? value.turn_id);
  return "";
};
export const turnIdOf = event => text(event?.data?.turn ?? event?.data?.turn_id ?? event?.data?.turnId ?? event?.turn ?? event?.turn_id ?? event?.turnId);

/**
 * Starts the thinking skill once per reasoning episode (one chat turn), with a GLOBAL cooldown.
 * - reasoning events (assistant/reasoning ...) are the primary trigger; streaming deltas are deduped
 * - turn/start and agent/status=running only open an episode; they trigger only while no reasoning event
 *   has been observed in that session (different providers can coexist)
 * - events during the cooldown are dropped, never queued
 */
export function createThinkingTracker({ onTrigger, now = () => Date.now(), cooldownMs = 3000, graceMs = 1500 }) {
  const sessions = new Map();
  const episodes = new Set();
  const startedAt = now();
  let lastAccepted = -Infinity;
  const state = id => {
    let value = sessions.get(id);
    if (!value) {
      value = { open: false, turn: "", sawStart: false, played: false, lastReasoning: 0, reasoningSeen: false };
      sessions.set(id, value);
      if (sessions.size > 128) sessions.delete(sessions.keys().next().value);
    }
    return value;
  };
  const accept = (sessionId, session, source) => {
    session.played = true;
    if (session.turn) {
      const key = `${sessionId}:${session.turn}`;
      if (episodes.has(key)) return false;
      episodes.add(key);
      if (episodes.size > 512) episodes.delete(episodes.values().next().value);
    }
    const time = now();
    if (time - startedAt < graceMs || time - lastAccepted < cooldownMs) return false;
    lastAccepted = time;
    onTrigger({ sessionId, turn: session.turn, source, time });
    return true;
  };
  const open = (session, turn) => {
    if (session.open && (!turn || !session.turn || session.turn === turn)) { if (turn && !session.turn) session.turn = turn; return false; }
    session.open = true; session.turn = turn || ""; session.played = false; session.sawStart = true;
    return true;
  };
  return {
    event(event, meta) {
      const sessionId = meta?.sessionId;
      const type = String(event?.type || "");
      if (!sessionId || !type || meta?.replay || meta?.replayed || meta?.catchup || event?.replay) return;
      const session = state(sessionId);
      const turn = turnIdOf(event);
      if (TURN_START.test(type)) {
        if (open(session, turn) && !session.reasoningSeen) accept(sessionId, session, "turn/start");
      } else if (TURN_END.test(type)) {
        session.open = false;
      } else if (REASONING.test(type)) {
        const time = now();
        session.reasoningSeen = true;
        if (turn && session.open && !session.turn) session.turn = turn;
        else if (turn && turn !== session.turn) { session.turn = turn; session.open = true; session.played = false; }
        else if (!session.open) {
          // Without any turn/start signal a long pause is the only episode boundary we have.
          if (session.sawStart || (session.lastReasoning && time - session.lastReasoning < 20000)) { session.lastReasoning = time; return; }
          session.open = true; session.played = false;
        }
        session.lastReasoning = time;
        if (!session.played) accept(sessionId, session, type);
      }
    },
    status({ sessionId, status, turn } = {}) {
      if (!sessionId) return;
      const session = state(sessionId);
      const value = String(status || "").toLowerCase();
      if (RUNNING.has(value)) {
        if (open(session, text(turn)) && !session.reasoningSeen) accept(sessionId, session, "agent/status");
      } else if (value) session.open = false;
    },
    reset() { sessions.clear(); episodes.clear(); }
  };
}

/**
 * Detects switching the CURRENT chat. Initial attachment never fires. `route(id)` (a conversation id read
 * from the URL) is authoritative when available; otherwise `observe(id)` (conversationId seen on rendered
 * messages) is used with settle + corroboration rules so cached messages of other threads do not switch.
 */
export function createChatSwitchTracker({ onSwitch, now = () => Date.now(), settleMs = 450, staleMs = 4000 }) {
  let current = null;
  let routeActive = false;
  let candidate = null;
  let signatureChangedAt = -Infinity;
  const seen = new Map();
  const valid = id => typeof id === "string" && id.length > 0 && id.length <= 200;
  const change = (id, source) => { current = id; candidate = null; onSwitch({ conversationId: id, source }); };
  return {
    route(id) {
      routeActive = valid(id);
      if (!routeActive) return;
      if (current === null) { current = id; return; }
      if (id !== current) change(id, "route");
    },
    signature() { signatureChangedAt = now(); },
    observe(id) {
      if (!valid(id)) return;
      const time = now();
      seen.set(id, time);
      if (seen.size > 64) seen.delete(seen.keys().next().value);
      if (routeActive) return;
      if (current === null) { current = id; return; }
      if (id === current) return;
      if (!candidate || candidate.id !== id) candidate = { id, first: time, renders: 0 };
      candidate.renders++;
    },
    scan() {
      if (routeActive || !candidate) return;
      const time = now();
      if (time - candidate.first < settleMs) return;
      const currentSeen = seen.get(current) ?? -Infinity;
      const candidateSeen = seen.get(candidate.id) ?? -Infinity;
      if (currentSeen >= candidate.first) { candidate = null; return; }
      if (time - candidateSeen > staleMs) { candidate = null; return; }
      const corroborated = Math.abs(signatureChangedAt - candidate.first) <= 2500 || candidate.renders >= 3;
      if (corroborated) change(candidate.id, "messages");
    },
    current: () => current
  };
}

export function conversationIdFromLocation(location) {
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const params = new URLSearchParams(location.search || "");
  for (const name of ["conversationId", "threadId", "thread", "chatId", "sessionId"]) {
    const value = params.get(name);
    if (value && uuid.test(value)) return value.match(uuid)[0].toLowerCase();
  }
  const match = `${location.pathname || ""}${location.hash || ""}`.match(uuid);
  return match ? match[0].toLowerCase() : null;
}
