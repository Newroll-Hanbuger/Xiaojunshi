// 全流程引擎：零摸底起步（默认从三年级上册开始）+ 每块「试金石」点亮 → 没过就转教学。
// 与 legacy 简单流（content 无 entry 配置时）共用同一个 step 签名。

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

const READY = new Set(["已会", "默认"]);
const countLit = (nodes) => Object.values(nodes || {}).filter((n) => n.status === "已会").length;

// 外沿 = 还没点亮、也没有被默认跳过、且前置都已就绪（已会或默认）的节点。
export function computeFrontier(content, nodes) {
  const pre = prereqMap(content);
  return content.nodes
    .filter((n) => {
      const st = nodes[n.id]?.status || "未接触";
      return st !== "已会" && st !== "默认";
    })
    .filter((n) => (pre.get(n.id) || []).every((p) => READY.has(nodes[p]?.status)))
    .map((n) => n.id);
}

// 试金石：每块 2 道——一道基础练习（第一道 p）+ 一道换情境变式（最后一道 v）。
function checkItemsFor(content, nodeId) {
  const its = (content.items || []).filter((i) => i.nodeId === nodeId);
  const p = its.find((i) => i.kind === "practice") || its[0];
  const vs = its.filter((i) => i.kind === "variant");
  const v = vs.find((i) => i.transfer) || vs[vs.length - 1];
  const ids = [p?.id, v?.id].filter(Boolean);
  if (new Set(ids).size < 2) return its.slice(0, 2).map((i) => i.id);
  return ids;
}

function presentCheck(s, content, nodeId, stepIdx, now, ev, newId) {
  const ids = checkItemsFor(content, nodeId);
  const item = itemById(content, ids[stepIdx]);
  s.phase = "check";
  s.current = { kind: "check", nodeId, step: stepIdx, itemId: item.id, checkItems: ids, presentedAt: now };
  ev.push(newEvent(newId, "item_present", now, {
    sessionId: s.session.id, itemId: item.id, nodeId, mode: "check", checkStep: stepIdx + 1,
  }));
  return {
    kind: "check_question", itemId: item.id, nodeId, nodeTitle: titleOf(content, nodeId),
    prompt: item.prompt, input: "numeric",
    progress: { index: stepIdx + 1, total: ids.length },
  };
}

function endSession(s, content, now, ev, newId, reason) {
  ev.push(newEvent(newId, "session_end", now, {
    sessionId: s.session.id, reason, totals: { answered: s.totals.answered, correct: s.totals.correct },
  }));
  s.phase = "done";
  s.current = { kind: "done" };
  return {
    kind: "done", title: reason === "completed" ? "这张图走完了" : "今天到这儿",
    summary: { answered: s.totals.answered, correct: s.totals.correct, lit: countLit(s.nodes) },
  };
}

export function stepFull({ content, state, action, now, newId }) {
  const s = structuredClone(state);
  const ev = [];
  const push = (type, payload) => ev.push(newEvent(newId, type, now, payload));

  switch (action.type) {
    case "start": {
      if (s.phase !== "idle") throw new Error("invalid_action");
      const entry = content.entry;
      if (!entry || !entry.startNodeId) throw new Error("no_entry");
      s.nodes = {};
      for (const n of content.nodes) {
        s.nodes[n.id] = { status: (entry.assumedBands || []).includes(n.band) ? "默认" : "未接触" };
      }
      s.totals = { answered: 0, correct: 0 };
      const sid = newId();
      s.session = { id: sid, startedAt: now, kind: "check" };
      s.phase = "check";
      s.current = null;
      push("session_start", { sessionId: sid, kind: "check" });
      const screen = presentCheck(s, content, entry.startNodeId, 0, now, ev, newId);
      return { state: s, events: ev, screen };
    }

    case "answer": {
      if (!s.current || s.current.kind !== "check") throw new Error("invalid_action");
      const item = itemById(content, s.current.itemId);
      const value = String(action.value ?? "").trim();
      const correct = value !== "" && Number.isFinite(Number(value)) && Number(value) === Number(item.answer);
      const rtMs = Math.max(0, now - s.current.presentedAt);
      s.totals.answered += 1;
      if (correct) s.totals.correct += 1;
      push("answer", {
        sessionId: s.session.id, itemId: item.id, nodeId: item.nodeId, answer: value, correct, rtMs, mode: "check",
      });

      if (correct) {
        if (s.current.step + 1 < s.current.checkItems.length) {
          const screen = presentCheck(s, content, s.current.nodeId, s.current.step + 1, now, ev, newId);
          return { state: s, events: ev, screen };
        }
        // 两道都过：点亮这一块
        s.nodes[s.current.nodeId] = { status: "已会" };
        push("node_lit", { sessionId: s.session.id, nodeId: s.current.nodeId, nodeTitle: titleOf(content, s.current.nodeId), via: "check" });
        const frontier = computeFrontier(content, s.nodes);
        const next = frontier[0] || null;
        s.current = { kind: "check_passed", nodeId: s.current.nodeId, done: frontier.length === 0 };
        return {
          state: s, events: ev,
          screen: {
            kind: "check_passed",
            nodeId: s.current.nodeId,
            nodeTitle: titleOf(content, s.current.nodeId),
            lit: countLit(s.nodes),
            done: frontier.length === 0,
            nextNodeId: next,
            nextNodeTitle: next ? titleOf(content, next) : null,
            frontier,
            action: { type: frontier.length ? "next_node" : "end", label: frontier.length ? "下一块" : "收尾" },
          },
        };
      }

      // 试金石没过：不点亮，转教学
      s.nodes[s.current.nodeId] = { status: "未接触" };
      push("check_failed", { sessionId: s.session.id, nodeId: s.current.nodeId, itemId: item.id });
      s.phase = "lesson";
      s.session = { ...s.session, kind: "lesson", targetNodeId: s.current.nodeId, lessonStartedAt: now };
      push("lesson_open", { sessionId: s.session.id, nodeId: s.current.nodeId });
      s.current = { kind: "lesson_ready", nodeId: s.session.targetNodeId };
      return {
        state: s, events: ev,
        screen: {
          kind: "lesson_ready", nodeId: s.session.targetNodeId, nodeTitle: titleOf(content, s.session.targetNodeId),
          title: "这块先一起学",
          detail: "试金石没过不要紧，这里正是要学的地方。",
          action: { type: "end", label: "今天就到这" },
        },
      };
    }

    case "next_node": {
      if (!s.current || s.current.kind !== "check_passed") throw new Error("invalid_action");
      const frontier = computeFrontier(content, s.nodes);
      if (!frontier.length) throw new Error("no_frontier");
      const screen = presentCheck(s, content, frontier[0], 0, now, ev, newId);
      return { state: s, events: ev, screen };
    }

    case "end": {
      if (s.phase !== "check" && s.phase !== "lesson") throw new Error("invalid_action");
      if (!s.session) throw new Error("invalid_action");
      const completed = !!(s.current && s.current.kind === "check_passed" && s.current.done);
      const screen = endSession(s, content, now, ev, newId, completed ? "completed" : "early");
      return { state: s, events: ev, screen };
    }

    default:
      throw new Error("invalid_action");
  }
}
