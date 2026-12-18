// 引擎唯一入口：纯函数 step(内容包, 状态, 动作) → { 新状态, 事件, 屏幕描述 }
// 不碰 DOM、不读时钟、不用随机数（now / newId 由外部注入）。
// content 带 entry 配置时走全流程（flow.mjs）：零摸底起步 + 每块试金石；否则走最小流（旧种子内容 / 旧测试）。
import { stepFull } from "./flow.mjs";

export function step(args) {
  if (args.content && args.content.entry) return stepFull(args);
  return stepSimple(args);
}

export function createInitialState() {
  return {
    schema: "kid-state/1",
    phase: "idle",
    nodes: {},
    errors: [],
    streak: {},
    today: { day: null, reviewMs: 0, sprintMs: 0, authoringCount: 0, fitnessMs: 0, multiplier: 1, senseIndex: 0 },
    book: [],
    cat: { taught: {}, knowledge: {}, count: {}, openingSeen: false },
    session: null,
    current: null,
    lesson: null,
    paused: null,
    rtBaseline: { samples: [], medianMs: null },
    triageLog: [],
    fluency: null,
    fluencyReturn: null,
    fluencyLog: [],
    world: { materials: 0, built: [] },
    sessionId: null,
    sessionStartedAt: null,
    status: "idle", // idle | presenting | feedback | done
    currentIndex: -1,
    currentItemId: null,
    presentedAt: null,
    answered: [],
    totals: { answered: 0, correct: 0 },
  };
}

function nodeOf(content, item) {
  return content.nodes.find((n) => n.id === item.nodeId) || { id: item.nodeId, title: "" };
}

function questionScreen(content, item) {
  const node = nodeOf(content, item);
  return {
    kind: "question",
    itemId: item.id,
    nodeId: item.nodeId,
    nodeTitle: node.title,
    prompt: item.prompt,
    input: item.type || "numeric",
  };
}

function stepSimple({ content, state, action, now, newId }) {
  const s = structuredClone(state);

  if (action.type === "start") {
    if (s.status !== "idle") throw new Error("invalid_action");
    if (!content.items || content.items.length === 0) throw new Error("empty_content");
    s.sessionId = newId();
    s.sessionStartedAt = now;
    s.status = "presenting";
    s.currentIndex = 0;
    const item = content.items[0];
    s.currentItemId = item.id;
    s.presentedAt = now;
    const events = [
      { eventId: newId(), type: "session_start", sessionId: s.sessionId, at: now },
      { eventId: newId(), type: "item_present", sessionId: s.sessionId, at: now, itemId: item.id, nodeId: item.nodeId },
    ];
    return { state: s, events, screen: questionScreen(content, item) };
  }

  if (action.type === "answer") {
    if (s.status !== "presenting") throw new Error("invalid_action");
    const item = content.items[s.currentIndex];
    const raw = action.value;
    const normalized = typeof raw === "string" ? raw.trim() : String(raw ?? "");
    const numeric = normalized !== "" && Number.isFinite(Number(normalized));
    const correct = numeric && Number(normalized) === Number(item.answer);
    const rtMs = Math.max(0, now - s.presentedAt);

    s.answered.push({ itemId: item.id, answer: normalized, correct, rtMs });
    s.totals.answered += 1;
    if (correct) s.totals.correct += 1;
    s.status = "feedback";

    const events = [{
      eventId: newId(), type: "answer", sessionId: s.sessionId, at: now,
      itemId: item.id, nodeId: item.nodeId, answer: normalized, correct, rtMs,
    }];
    const screen = {
      kind: "feedback",
      correct,
      title: correct ? "答对了！" : "再想一想",
      prompt: item.prompt,
      detail: correct ? "这一步稳了。" : "不着急，回到题上再看一眼。",
      action: { type: "continue", label: "继续" },
    };
    return { state: s, events, screen };
  }

  if (action.type === "continue") {
    if (s.status !== "feedback") throw new Error("invalid_action");
    const nextIndex = s.currentIndex + 1;
    if (nextIndex < content.items.length) {
      const item = content.items[nextIndex];
      s.currentIndex = nextIndex;
      s.currentItemId = item.id;
      s.presentedAt = now;
      s.status = "presenting";
      const events = [{
        eventId: newId(), type: "item_present", sessionId: s.sessionId, at: now,
        itemId: item.id, nodeId: item.nodeId,
      }];
      return { state: s, events, screen: questionScreen(content, item) };
    }
    s.status = "done";
    const events = [{
      eventId: newId(), type: "session_end", sessionId: s.sessionId, at: now,
      reason: "completed", totals: { ...s.totals },
    }];
    return { state: s, events, screen: doneScreen(s, "completed") };
  }

  if (action.type === "end") {
    if (s.status !== "presenting" && s.status !== "feedback") throw new Error("invalid_action");
    s.status = "done";
    const events = [{
      eventId: newId(), type: "session_end", sessionId: s.sessionId, at: now,
      reason: "early", totals: { ...s.totals },
    }];
    return { state: s, events, screen: doneScreen(s, "early") };
  }

  throw new Error("invalid_action");
}

function doneScreen(s, reason) {
  return {
    kind: "done",
    title: reason === "completed" ? "今天的节拍走完了" : "今天就到这",
    summary: { ...s.totals },
    action: { type: "restart", label: "再来一节" },
  };
}
