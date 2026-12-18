// 全流程引擎：开图关（自适应摸底）→ 学习 → …（按工单逐步长出来）
// 与 legacy 简单流（content 无 placement 配置时）共用同一个 step 签名。

const itemById = (content, id) => content.items.find((i) => i.id === id);
const nodeById = (content, id) => content.nodes.find((n) => n.id === id);
const titleOf = (content, id) => nodeById(content, id)?.title || id;

function newEvent(newId, type, now, payload) {
  return { eventId: newId(), type, at: now, ...payload };
}

function prereqMap(content) {
  const m = new Map();
  for (const e of content.edges || []) {
    if (!m.has(e.to)) m.set(e.to, []);
    m.get(e.to).push(e.from);
  }
  return m;
}

export function computeFrontier(content, nodes) {
  const pre = prereqMap(content);
  return content.nodes
    .filter((n) => (nodes[n.id]?.status || "未接触") !== "已会")
    .filter((n) => (pre.get(n.id) || []).every((p) => nodes[p]?.status === "已会"))
    .map((n) => n.id);
}

export function stepFull({ content, state, action, now, newId }) {
  const s = structuredClone(state);
  const ev = [];
  const push = (type, payload) => ev.push(newEvent(newId, type, now, payload));

  switch (action.type) {
    case "start": {
      if (s.phase !== "idle") throw new Error("invalid_action");
      if (!content.placement) throw new Error("no_placement");
      const sid = newId();
      s.phase = "placement";
      s.placement = { done: false, sessionId: sid, stage: "gate", gateBand: 1, probeBand: null, asked: 0, results: [], queue: [], pos: 0 };
      push("session_start", { sessionId: sid, kind: "placement" });
      const screen = presentPlacement(s, content, content.placement.gates[content.bands[1]], 1, now, ev, newId);
      return { state: s, events: ev, screen };
    }

    case "answer": {
      if (!s.current || s.current.kind !== "placement") throw new Error("invalid_action");
      const item = itemById(content, s.current.itemId);
      const value = String(action.value ?? "").trim();
      const correct = value !== "" && Number.isFinite(Number(value)) && Number(value) === Number(item.answer);
      const rtMs = Math.max(0, now - s.current.presentedAt);
      s.placement.asked += 1;
      s.placement.results.push({ itemId: item.id, nodeId: item.nodeId, correct, rtMs });
      s.totals.answered += 1;
      if (correct) s.totals.correct += 1;
      push("answer", { sessionId: s.placement.sessionId, itemId: item.id, nodeId: item.nodeId, answer: value, correct, rtMs, mode: "placement" });
      s.current = { kind: "placement_feedback", itemId: item.id, correct, stage: s.placement.stage };
      return {
        state: s, events: ev,
        screen: {
          kind: "placement_feedback",
          title: correct ? "这块图亮了" : "探明一块没开的图",
          detail: correct ? "探路 +1，接着探。" : "这块先记下，回头再来开。",
          prompt: item.prompt,
          action: { type: "continue", label: "继续探路" },
        },
      };
    }

    case "continue": {
      if (s.current && s.current.kind === "placement_feedback") {
        const screen = advancePlacement(s, content, now, ev, newId);
        return { state: s, events: ev, screen };
      }
      throw new Error("invalid_action");
    }

    case "begin_learning": {
      if (s.phase !== "placement_done") throw new Error("invalid_action");
      const target = s.placement.frontier[0];
      if (!target) throw new Error("no_frontier");
      const sid = newId();
      s.phase = "lesson";
      s.session = { id: sid, startedAt: now, targetNodeId: target };
      push("session_start", { sessionId: sid, kind: "lesson" });
      return {
        state: s, events: ev,
        screen: { kind: "lesson_ready", nodeId: target, nodeTitle: titleOf(content, target), action: { type: "begin_lesson", label: "开始" } },
      };
    }

    default:
      throw new Error("invalid_action");
  }
}

function presentPlacement(s, content, itemId, bandIdx, now, ev, newId) {
  const item = itemById(content, itemId);
  s.current = { kind: "placement", itemId, presentedAt: now };
  if (s.placement.stage === "gate") s.placement.gateBand = bandIdx;
  ev.push(newEvent(newId, "item_present", now, { sessionId: s.placement.sessionId, itemId, nodeId: item.nodeId, mode: "placement" }));
  return {
    kind: "placement_question", itemId, nodeId: item.nodeId, nodeTitle: titleOf(content, item.nodeId),
    prompt: item.prompt, input: "numeric", progress: { asked: s.placement.asked + 1 },
  };
}

function advancePlacement(s, content, now, ev, newId) {
  const p = s.placement;
  const last = p.results[p.results.length - 1];
  const lastBand = content.bands.length - 1;

  if (p.stage === "gate") {
    const b = p.gateBand;
    let nextGate = null;
    let probeBand = null;
    // 规则：细测落在「第一道没过的闸门」那一带；闸门全过就细测顶带。
    if (last.correct) {
      if (b >= lastBand) probeBand = b;
      else if (b === 1) nextGate = 2;
      else if (b === 2) nextGate = 3;
      else if (b === 0) probeBand = 1; // 二下过了但三上没过 → 在三年级带里细测
    } else {
      if (b === 1) nextGate = 0;       // 三上没过，降到二下再问
      else probeBand = b;              // 二下 / 三下 / 四上没过 → 细测这一带
    }
    if (nextGate !== null) return presentPlacement(s, content, content.placement.gates[content.bands[nextGate]], nextGate, now, ev, newId);
    p.probeBand = probeBand;
    p.stage = "refine";
    p.queue = [...(content.placement.samples[content.bands[probeBand]] || [])];
    p.pos = 0;
    return presentPlacement(s, content, p.queue[p.pos], probeBand, now, ev, newId);
  }

  // refine
  p.pos += 1;
  if (p.pos < p.queue.length) return presentPlacement(s, content, p.queue[p.pos], p.probeBand, now, ev, newId);

  finishPlacement(s, content, now, ev, newId);
  return placementDoneScreen(s, content);
}

function finishPlacement(s, content, now, ev, newId) {
  const p = s.placement;
  const probeBand = p.probeBand;
  const queue = new Set(p.queue);
  const mastered = [], pending = [], untouched = [];

  for (const node of content.nodes) {
    const bi = content.bands.indexOf(node.band);
    let status = "未接触";
    if (bi < probeBand) status = "已会";
    else if (bi === probeBand) {
      const rs = p.results.filter((r) => r.nodeId === node.id && queue.has(r.itemId));
      if (rs.length) {
        const c = rs.filter((r) => r.correct).length;
        status = c === rs.length ? "已会" : c > 0 ? "待确认" : "未接触";
      }
    }
    if (!s.nodes[node.id]) s.nodes[node.id] = {};
    s.nodes[node.id].status = status;
    if (status === "已会") mastered.push(node.id);
    else if (status === "待确认") pending.push(node.id);
    else untouched.push(node.id);
  }

  const frontier = computeFrontier(content, s.nodes);
  p.done = true;
  p.probeBandName = content.bands[probeBand];
  p.mastered = mastered;
  p.pending = pending;
  p.frontier = frontier;
  p.stage = "done";

  ev.push(newEvent(newId, "placement_done", now, { sessionId: p.sessionId, band: p.probeBandName, asked: p.asked, mastered: mastered.length, frontier }));
  ev.push(newEvent(newId, "session_end", now, { sessionId: p.sessionId, reason: "completed" }));
  s.phase = "placement_done";
  s.current = { kind: "placement_done" };
}

function placementDoneScreen(s, content) {
  const p = s.placement;
  return {
    kind: "placement_done",
    title: "地图开了！",
    summary: {
      band: p.probeBandName,
      mastered: p.mastered.length,
      pending: p.pending.length,
      untouched: p.frontier ? content.nodes.length - p.mastered.length - p.pending.length : 0,
      frontier: p.frontier.map((id) => titleOf(content, id)),
    },
    action: { type: "begin_learning", label: "开始今天的学习" },
  };
}
