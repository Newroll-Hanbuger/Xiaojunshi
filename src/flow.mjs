// 全流程引擎：零摸底起步（默认从三上第一块开始）+ 试金石点亮；没过就进一节课（热身→教具→练习→讲清→过闸）。
// 与 legacy 简单流（content 无 entry 配置时）共用同一个 step 签名。
import { validateL2 } from "./authoring.mjs";
import {
  classifyAnswer, updateRtBaseline, planBacktrack, cardMessage, triageEvidence,
  DEFAULT_BASELINE_MS, REMEDY_LIMIT_MS, BACKTRACK_MAX_DEPTH,
} from "./diagnosis.mjs";
import {
  DAILY_FITNESS_LIMIT_MS, SPRINT_MS, SENSE_ITEM_MS, MIN_FITNESS_SLOT_MS,
  dayKey, remainingFitnessMs, sprintMultiplier, praiseFor,
} from "./fluency.mjs";
import {
  CAT_LINES, ensureCat, knowledgeOf, setKnowledge, nextLine, catTryAnswer,
} from "./cat.mjs";
import { MATERIAL_AWARDS, BUILD_ITEMS, findBuildItem } from "./game-shell.mjs";

export const LESSON_BEATS = [
  { key: "warmup", label: "旧题热身", minutes: 3 },
  { key: "teach", label: "教具与例题", minutes: 5 },
  { key: "practice", label: "闯关练习", minutes: 4 },
  { key: "explain", label: "讲清与出题", minutes: 3 },
  { key: "settle", label: "结算", minutes: 1 },
];
export const LESSON_CAP_MS = LESSON_BEATS.reduce((n, b) => n + b.minutes, 0) * 60_000; // 16 分钟硬上限

function beatOf(key) {
  const i = LESSON_BEATS.findIndex((b) => b.key === key);
  return i < 0 ? null : { ...LESSON_BEATS[i], index: i + 1, total: LESSON_BEATS.length };
}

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

const baseItems = (content, nodeId) => (content.items || []).filter((i) => i.nodeId === nodeId).map((i) => i.id);
const hintFor = (node, item) => `再读一遍题，想想「${node?.card?.skill || "关键做法"}」，这一步别急。`;

function formatValue(action, item) {
  return String(action.value ?? "").trim();
}
function judge(item, value) {
  return value !== "" && Number.isFinite(Number(value)) && Number(value) === Number(item.answer);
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
    prompt: item.prompt, input: "numeric", progress: { index: stepIdx + 1, total: ids.length },
  };
}

function checkPassedScreen(s, content, nodeId, via) {
  const frontier = computeFrontier(content, s.nodes);
  const next = frontier[0] || null;
  const done = frontier.length === 0;
  s.phase = "check";
  s.current = { kind: "check_passed", nodeId, done };
  return {
    kind: "check_passed", nodeId, nodeTitle: titleOf(content, nodeId), via,
    lit: countLit(s.nodes), done,
    nextNodeId: next, nextNodeTitle: next ? titleOf(content, next) : null, frontier,
    book: structuredClone(s.book || []),
    materials: ensureWorld(s).materials, built: structuredClone(ensureWorld(s).built),
    action: { type: done ? "end" : "open_map", label: done ? "收尾" : "回地图选下一块" },
  };
}

function authoringL1Of(s, content) {
  const list = content.authoring?.l1 || [];
  if (!list.length) return null;
  const idx = (s.today?.authoringCount || 0) % list.length;
  return list[idx];
}

function authoringScreen(s, content, receipt = null) {
  const l = s.lesson;
  const l1 = authoringL1Of(s, content);
  const l2 = content.authoring?.l2 || { situations: [], quantityCards: [], questionCards: [] };
  l.step = "authoring";
  s.current = { kind: "lesson_authoring", nodeId: l.nodeId };
  return {
    kind: "lesson_authoring", nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId),
    beat: beatOf("explain"), receipt: receipt ? { ...receipt } : null,
    todayCount: s.today?.authoringCount || 0,
    detail: "想一道自己的题交给金满仓：找茬改错，或拼一张条件卡。过了就记进你的题册。",
    l1: l1 ? { id: l1.id, prompt: l1.prompt, options: [...l1.options] } : null,
    l2: {
      situations: l2.situations.map(({ id, text }) => ({ id, text })),
      quantityCards: l2.quantityCards.map(({ id, text, var: v, value }) => ({ id, text, var: v, value })),
      questionCards: l2.questionCards.map(({ id, text, uses, steps }) => ({ id, text, uses: [...uses], steps })),
    },
  };
}

function addBookEntry(s, content, entry, ev, now, newId) {
  const rec = { ...entry, nodeId: s.lesson?.nodeId || entry.nodeId || null, author: "我", at: now };
  rec.id = newId();
  if (!s.book) s.book = [];
  s.book.push(rec);
  if (!s.today) s.today = { day: null, reviewMs: 0, sprintMs: 0, authoringCount: 0 };
  s.today.authoringCount = (s.today.authoringCount || 0) + 1;
  const total = award(s, MATERIAL_AWARDS.authoring);
  ev.push(newEvent(newId, "authoring_valid", now, {
    sessionId: s.session.id, kind: rec.kind, entryId: rec.id, answer: rec.answer, author: rec.author,
    materialsAwarded: MATERIAL_AWARDS.authoring, materialsTotal: total,
  }));
  return rec;
}

function teachStepsOf(node) {
  const tv = node?.teach;
  if (tv && Array.isArray(tv.steps) && tv.steps.length) return tv.steps;
  return [
    { text: `看定义：${node?.card?.definition || ""}` },
    { text: `关键做法：${node?.card?.skill || ""}` },
    { text: `看例子：${node?.card?.example || ""}` },
    { text: `注意：${node?.card?.boundaryCase || ""}` },
  ];
}

function teachScreen(s, content) {
  const l = s.lesson;
  const node = nodeById(content, l.nodeId);
  const mode = l.teachMode || "first";
  const steps = teachStepsOf(node);
  const maxStep = steps.length - 1;
  const stepIndex = Math.max(0, Math.min(maxStep, Number(l.teachStep) || 0));
  l.teachStep = stepIndex;
  const atEnd = stepIndex >= maxStep;
  s.current = { kind: "lesson_teach", nodeId: l.nodeId };
  return {
    kind: "lesson_teach", nodeId: l.nodeId, nodeTitle: node?.title || l.nodeId,
    beat: beatOf("teach"), mode,
    title: mode === "reteach" ? "换个说法再看一遍" : "跟着一步一步看",
    card: {
      definition: node?.card?.definition || "",
      skill: node?.card?.skill || "",
      example: node?.card?.example || "",
      boundaryCase: node?.card?.boundaryCase || "",
    },
    visual: node?.teach || { kind: "generic", example: node?.card?.example || "" },
    step: steps[stepIndex], stepIndex, stepTotal: steps.length,
    action: atEnd
      ? { type: "teach_done", label: mode === "reteach" ? "看懂了，再练一次" : "看懂了，开始练" }
      : { type: "teach_next", label: "下一步" },
  };
}

function presentWarmup(s, content, now, ev, newId) {
  const l = s.lesson;
  const id = l.warmupItems[l.warmupPos];
  const item = itemById(content, id);
  l.step = "warmup";
  l.currentItemId = id;
  l.presentedAt = now;
  s.current = { kind: "lesson_warmup", nodeId: item.nodeId, itemId: id };
  ev.push(newEvent(newId, "item_present", now, { sessionId: s.session.id, itemId: id, nodeId: item.nodeId, mode: "warmup" }));
  return {
    kind: "lesson_warmup", nodeId: item.nodeId, nodeTitle: titleOf(content, item.nodeId),
    itemId: item.id, prompt: item.prompt, input: "numeric",
    progress: { index: l.warmupPos + 1, total: l.warmupItems.length }, beat: beatOf("warmup"),
  };
}

function presentPractice(s, content, now, ev, newId) {
  const l = s.lesson;
  const id = l.practiceQueue[l.practicePos];
  const item = itemById(content, id);
  l.step = "practice";
  l.currentItemId = id;
  l.presentedAt = now;
  s.current = { kind: "lesson_practice", nodeId: l.nodeId, itemId: id };
  ev.push(newEvent(newId, "item_present", now, { sessionId: s.session.id, itemId: id, nodeId: item.nodeId, mode: "practice" }));
  const kindLabel = item.kind === "variant" ? (item.transfer ? "换情境变式" : "变式") : "练习";
  return {
    kind: "lesson_practice", nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId),
    itemId: item.id, prompt: item.prompt, input: "numeric", kindLabel,
    progress: { index: l.practicePos + 1, total: l.practiceQueue.length }, beat: beatOf("practice"),
  };
}

function explainScreen(s, content, wrong = false) {
  const l = s.lesson;
  const node = nodeById(content, l.nodeId);
  const ex = node?.explain || { prompt: `讲清「${titleOf(content, l.nodeId)}」：关键是什么？`, options: [] };
  s.current = { kind: "lesson_explain", nodeId: l.nodeId };
  return {
    kind: "lesson_explain", nodeId: l.nodeId, nodeTitle: node?.title || l.nodeId,
    prompt: ex.prompt, options: [...ex.options], wrong: !!wrong,
    detail: wrong ? "再想一想：哪个才是这一块的关键做法？" : "",
    beat: beatOf("explain"), action: { type: "choose", label: "就选这个" },
  };
}

function gateMissing(content, l) {
  const nodeId = l.nodeId;
  const variants = (content.items || []).filter((i) => i.nodeId === nodeId && i.kind === "variant");
  const variantOk = variants.filter((v) => l.correct[v.id] === true).length;
  const transferOk = variants.some((v) => v.transfer && l.correct[v.id] === true);
  const missing = [];
  if (variantOk < 2) missing.push(`变式还差 ${2 - variantOk} 道（需要 2 道）`);
  if (!transferOk) missing.push("换情境的变式还没过");
  if (!(l.explainCorrect || l.authoringValid)) missing.push("还没讲清，也没出题");
  return { nodeId, variants, variantOk, transferOk, missing };
}

function gateFailedScreen(s, content) {
  const l = s.lesson;
  const m = gateMissing(content, l);
  s.current = { kind: "gate_failed", nodeId: l.nodeId };
  return {
    kind: "gate_failed", nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId),
    beat: beatOf("practice"), missing: m.missing,
    detail: "别急，换条路再来一次：再看一遍教具，或者把没过的变式再练一次。",
    actions: [
      { type: "retry_practice", label: "再练一次" },
      { type: "reteach", label: "再看一遍教具" },
      { type: "end", label: "今天就到这" },
    ],
  };
}

function beginPractice(s, content, retry, now, ev, newId) {
  const l = s.lesson;
  let queue = baseItems(content, l.nodeId);
  if (retry) {
    const variantIds = (content.items || []).filter((i) => i.nodeId === l.nodeId && i.kind === "variant").map((i) => i.id);
    queue = variantIds.filter((id) => l.correct[id] !== true);
    if (!queue.length) queue = baseItems(content, l.nodeId).filter((id) => l.correct[id] !== true);
    for (const id of queue) { delete l.attempts[id]; delete l.correct[id]; }
  }
  l.practiceQueue = queue;
  l.practicePos = 0;
  l.step = "practice";
  l.currentItemId = null;
  if (!queue.length) return null;
  return presentPractice(s, content, now, ev, newId);
}

function startExplain(s, content, now, ev, newId) {
  const l = s.lesson;
  l.step = "explain";
  l.explainPresentedAt = now;
  return explainScreen(s, content, false);
}

// 开始一节课（试金石没过时进入）
function startLesson(s, content, nodeId, now, ev, newId) {
  s.phase = "lesson";
  const mastered = content.nodes.filter((n) => s.nodes[n.id]?.status === "已会" && n.id !== nodeId);
  const warmupItems = [];
  for (const n of mastered) {
    const first = baseItems(content, n.id)[0];
    if (first) warmupItems.push(first);
    if (warmupItems.length >= 2) break;
  }
  s.lesson = {
    nodeId, startedAt: now, step: null, teachMode: "first",
    warmupItems, warmupPos: 0, currentItemId: null, presentedAt: now,
    practiceQueue: [], practicePos: 0, attempts: {}, correct: {}, mistakes: [],
    explainAttempts: 0, explainCorrect: false, explainPresentedAt: null, hints: [],
    skippedExplain: false, authoringValid: false, authoringAttempts: 0, teachStep: 0,
  };
  s.session = { ...s.session, kind: "lesson", targetNodeId: nodeId, lessonStartedAt: now };
  ev.push(newEvent(newId, "lesson_open", now, { sessionId: s.session.id, nodeId }));
  if (warmupItems.length) return presentWarmup(s, content, now, ev, newId);
  s.lesson.step = "teach";
  return teachScreen(s, content);
}

function advanceWarmup(s, content, now, ev, newId) {
  const l = s.lesson;
  l.warmupPos += 1;
  l.currentItemId = null;
  if (l.warmupPos < l.warmupItems.length) return presentWarmup(s, content, now, ev, newId);
  l.step = "teach";
  l.teachStep = 0;
  return teachScreen(s, content);
}

function evaluateGate(s, content, now, ev, newId) {
  const l = s.lesson;
  const m = gateMissing(content, l);
  if (m.missing.length === 0) {
    s.nodes[l.nodeId] = { status: "已会" };
    const matTotal = award(s, MATERIAL_AWARDS.gate_pass);
    ev.push(newEvent(newId, "node_lit", now, {
      sessionId: s.session.id, nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId), via: "gate",
      materialsAwarded: MATERIAL_AWARDS.gate_pass, materialsTotal: matTotal,
    }));
    setKnowledge(catState(s), l.nodeId, "教过");
    const catInfo = emitCatLine(s, "collect", { knowledge: "教过", node: titleOf(content, l.nodeId) }, ev, now, newId, s.session.id);
    s.lesson = null;
    const screen = checkPassedScreen(s, content, l.nodeId, "gate");
    screen.cat = catInfo;
    return screen;
  }
  l.step = "gate_failed";
  l.currentItemId = null;
  ev.push(newEvent(newId, "gate_failed", now, {
    sessionId: s.session.id, nodeId: l.nodeId, missing: m.missing, variantOk: m.variantOk, transferOk: m.transferOk,
  }));
  return gateFailedScreen(s, content);
}

function advancePractice(s, content, now, ev, newId) {
  const l = s.lesson;
  l.practicePos += 1;
  l.currentItemId = null;
  if (l.practicePos < l.practiceQueue.length) return presentPractice(s, content, now, ev, newId);
  return l.explainCorrect ? evaluateGate(s, content, now, ev, newId) : startExplain(s, content, now, ev, newId);
}

function recordTriage(s, content, { item, value, correct, rtMs, mode, sessionId }, ev, now, newId) {
  const baselineMs = s.rtBaseline?.medianMs || DEFAULT_BASELINE_MS;
  const diag = classifyAnswer({ item, value, correct, rtMs, baselineMs });
  if (!diag) return null;
  const evidence = triageEvidence({ ...diag, rtMs });
  ev.push(newEvent(newId, "triage", now, {
    sessionId, mode, itemId: item.id, nodeId: item.nodeId,
    category: diag.category, confidence: diag.confidence, fingerprintId: diag.fingerprintId,
    slow: diag.slow, wordy: diag.wordy, rtMs, baselineMs, thresholdMs: diag.thresholdMs, evidence,
  }));
  if (!s.triageLog) s.triageLog = [];
  s.triageLog.push({
    at: now, itemId: item.id, nodeId: item.nodeId, mode,
    category: diag.category, confidence: diag.confidence, fingerprintId: diag.fingerprintId,
    slow: diag.slow, wordy: diag.wordy, rtMs, baselineMs, evidence,
  });
  if (s.triageLog.length > 20) s.triageLog.shift();
  return diag;
}

function stuckCardScreen(s, content) {
  const l = s.lesson;
  const p = l.pending || {};
  return {
    kind: "stuck_card", nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId), beat: beatOf("practice"),
    category: p.category, confidence: p.confidence,
    message: p.message || cardMessage(p.category, { nodeTitle: titleOf(content, l.nodeId) }),
    backtrack: p.probe ? { targetNodeId: p.probe.targetNodeId, depth: p.probe.depth, itemId: p.probe.itemId } : null,
    action: { type: "start_remedy", label: "30 秒补救" },
  };
}

function startRemedy(s, content, now, ev, newId) {
  const l = s.lesson;
  const p = l.pending || {};
  let mode = "remedy", targetNodeId = l.nodeId, itemId = null, depth = 0;
  if (p.probe) {
    mode = "backtrack"; targetNodeId = p.probe.targetNodeId; itemId = p.probe.itemId; depth = p.probe.depth;
  } else {
    const its = (content.items || []).filter((i) => i.nodeId === l.nodeId && i.id !== p.itemId);
    const pick = its.find((i) => i.kind === "practice") || its[0] || itemById(content, p.itemId);
    itemId = pick ? pick.id : p.itemId;
  }
  l.remedy = { mode, targetNodeId, itemId, depth, startedAt: now, sourceItemId: p.itemId };
  l.step = "remedy";
  l.currentItemId = itemId;
  l.presentedAt = now;
  s.current = { kind: "remedy_question", nodeId: targetNodeId, itemId };
  ev.push(newEvent(newId, "item_present", now, {
    sessionId: s.session.id, itemId, nodeId: targetNodeId, mode: "remedy", source: mode,
  }));
  const item = itemById(content, itemId);
  return {
    kind: "remedy_question", nodeId: targetNodeId, nodeTitle: titleOf(content, targetNodeId),
    itemId, prompt: item.prompt, input: "numeric", beat: beatOf("practice"),
    timeLimitMs: REMEDY_LIMIT_MS, progress: { index: 1, total: 1 },
    detail: mode === "backtrack" ? "30 秒补救：试一道更早的小题，看看卡在哪。" : "30 秒补救：再看一道同类题。",
  };
}

function remedyResultScreen(s, content) {
  const l = s.lesson;
  const r = l.remedyResult || {};
  return {
    kind: "remedy_result", nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId), beat: beatOf("practice"),
    correct: !!r.correct, gapNodeId: r.gapNodeId || null, stop: r.stop || null, withinLimit: r.withinLimit !== false,
    message: r.message || "记住这句小提示。",
    action: { type: "resume_practice", label: "接着练" },
  };
}

function ensureWorld(s) {
  if (!s.world || typeof s.world !== "object") s.world = { materials: 0, built: [] };
  if (typeof s.world.materials !== "number" || !Number.isFinite(s.world.materials)) s.world.materials = 0;
  if (!Array.isArray(s.world.built)) s.world.built = [];
  return s.world;
}

function initNodes(s, content) {
  const entry = content.entry;
  if (s.nodes && Object.keys(s.nodes).length) return s.nodes;
  s.nodes = {};
  for (const n of content.nodes) {
    s.nodes[n.id] = { status: (entry?.assumedBands || []).includes(n.band) ? "默认" : "未接触" };
  }
  return s.nodes;
}

function award(s, amount) {
  const w = ensureWorld(s);
  w.materials += amount;
  return w.materials;
}

function mapScreen(s, content, notice = null) {
  const w = ensureWorld(s);
  const frontier = computeFrontier(content, s.nodes);
  const builtIds = new Set(w.built.map((b) => b.itemId || b.id));
  const nextGoal = frontier[0] ? titleOf(content, frontier[0]) : null;
  const nextBuild = BUILD_ITEMS.find((it) => !builtIds.has(it.id));
  return {
    kind: "map", title: "金满仓的洞府地图",
    bands: content.bands,
    nodes: content.nodes.map((n) => ({ id: n.id, title: n.title, band: n.band, status: s.nodes[n.id]?.status || "未接触" })),
    frontier, lit: countLit(s.nodes), materials: w.materials,
    built: structuredClone(w.built),
    buildItems: BUILD_ITEMS.map(({ id, name, cost, where, desc }) => ({ id, name, cost, where, desc })),
    book: structuredClone(s.book || []),
    objective: nextGoal ? `今日委托：点亮「${nextGoal}」` : "地图已全亮，洞府也快修好了。",
    buildGoal: nextBuild ? `再攒 ${Math.max(0, nextBuild.cost - w.materials)} 灵砂就能建「${nextBuild.name}」` : "工地全部建好啦。",
    notice: notice || null,
    cat: { key: "map", text: notice || "军师，点一块发光的图块，咱们开工！", knowledge: null },
  };
}

function catState(s) {
  s.cat = ensureCat(s.cat);
  return s.cat;
}

function emitCatLine(s, key, ctx, ev, now, newId, sessionId) {
  const cat = catState(s);
  const line = nextLine(cat, key, { ...ctx, knowledge: ctx.knowledge ?? null });
  ev.push(newEvent(newId, "cat_line", now, {
    sessionId: sessionId ?? null, key: line.key, index: line.index, text: line.text, knowledge: line.knowledge,
  }));
  return { key: line.key, text: line.text, knowledge: line.knowledge };
}

function catAuthoringReaction(s, content, nodeId, kind, ev, now, newId) {
  const cat = catState(s);
  const tried = catTryAnswer(cat, nodeId);
  ev.push(newEvent(newId, "cat_try", now, {
    sessionId: s.session?.id ?? null, nodeId, questionKind: kind,
    correct: tried.correct, knowledge: knowledgeOf(cat, nodeId),
  }));
  let catInfo;
  if (!tried.correct) {
    if (knowledgeOf(cat, nodeId) !== "教过") setKnowledge(cat, nodeId, "半懂");
    catInfo = emitCatLine(s, "flip_ask", { knowledge: knowledgeOf(cat, nodeId), node: titleOf(content, nodeId) }, ev, now, newId, s.session?.id ?? null);
  } else {
    catInfo = emitCatLine(s, "praise", { knowledge: knowledgeOf(cat, nodeId), node: titleOf(content, nodeId) }, ev, now, newId, s.session?.id ?? null);
  }
  return { ...catInfo, triedCorrect: tried.correct };
}

function ensureToday(s, now) {
  const key = dayKey(now);
  if (!s.today || s.today.day !== key) {
    const keepAuthoring = s.today && s.today.authoringCount ? 0 : 0;
    s.today = { day: key, reviewMs: 0, sprintMs: 0, authoringCount: keepAuthoring, fitnessMs: 0, multiplier: 1, senseIndex: 0 };
  }
  if (typeof s.today.fitnessMs !== "number") s.today.fitnessMs = 0;
  if (typeof s.today.multiplier !== "number") s.today.multiplier = 1;
  if (typeof s.today.senseIndex !== "number") s.today.senseIndex = 0;
  return s.today;
}

function doneScreenFromState(s) {
  return {
    kind: "done", title: "今天到这儿", beat: beatOf("settle"),
    summary: { answered: s.totals?.answered || 0, correct: s.totals?.correct || 0, lit: countLit(s.nodes) },
    book: structuredClone(s.book || []),
    materials: ensureWorld(s).materials, built: structuredClone(ensureWorld(s).built),
    action: { type: "resume", label: "接着来" },
  };
}

function fluencyClosedScreen(remainingMs) {
  return {
    kind: "fluency_closed", title: "今天练完了", remainingMs,
    message: "今天的 3 分钟熟练线练完了，明天再来！",
    action: { type: "fluency_exit", label: "回到刚才" },
  };
}

function restoreFluencyReturn(s) {
  const ret = s.fluencyReturn || { phase: "idle", current: null, paused: null };
  s.phase = ret.phase;
  s.current = ret.current ? structuredClone(ret.current) : null;
  s.paused = ret.paused ? structuredClone(ret.paused) : null;
  s.fluency = null;
  s.fluencyReturn = null;
}

function currentSprintItem(content, f) {
  const items = content.fluency?.sprint?.items || [];
  return items.length ? items[f.index % items.length] : null;
}

function sprintQuestionScreen(content, f, timeLeftMs, remainingMs) {
  const item = currentSprintItem(content, f);
  return {
    kind: "sprint_question", itemId: item.id, prompt: item.prompt, input: "numeric",
    streak: f.streak, streakMax: f.streakMax, answered: f.answered, correct: f.correct,
    timeLeftMs: Math.max(0, timeLeftMs), roundMs: f.roundMs, remainingMs,
  };
}

function finishSprint(s, content, now, ev, newId, reason) {
  const f = s.fluency;
  const elapsed = Math.max(0, now - f.startedAt);
  const charged = reason === "time_up" ? f.roundMs : Math.min(f.roundMs, elapsed);
  s.today.fitnessMs = (s.today.fitnessMs || 0) + charged;
  const multiplier = sprintMultiplier(f.streakMax);
  s.today.multiplier = Math.max(Number(s.today.multiplier) || 1, multiplier);
  const remainingMs = remainingFitnessMs(s.today);
  const rec = {
    mode: "sprint", at: now, sessionId: f.sessionId, answered: f.answered, correct: f.correct,
    streakMax: f.streakMax, chargedMs: charged, multiplier, reason,
  };
  if (!s.fluencyLog) s.fluencyLog = [];
  s.fluencyLog.push(rec);
  if (s.fluencyLog.length > 30) s.fluencyLog.shift();
  ev.push(newEvent(newId, "fluency_round", now, {
    sessionId: f.sessionId, mode: "sprint", answered: f.answered, correct: f.correct,
    streakMax: f.streakMax, chargedMs: charged, multiplier, reason, remainingMs,
  }));
  ev.push(newEvent(newId, "session_end", now, {
    sessionId: f.sessionId, reason,
    totals: { answered: f.answered, correct: f.correct },
  }));
  const catInfo = emitCatLine(s, "praise", { streakMax: f.streakMax }, ev, now, newId, f.sessionId);
  restoreFluencyReturn(s);
  return {
    kind: "fluency_result", mode: "sprint", reason,
    answered: f.answered, correct: f.correct, streakMax: f.streakMax,
    chargedMs: charged, remainingMs, multiplier, closed: remainingMs < MIN_FITNESS_SLOT_MS,
    praise: praiseFor("sprint", { streakMax: f.streakMax }),
    cat: catInfo,
    action: { type: "fluency_exit", label: "回到刚才" },
  };
}

function startFluency(s, content, mode, now, ev, newId) {
  if (s.phase !== "idle" && s.phase !== "done" && s.phase !== "map") throw new Error("invalid_action");
  const remaining = remainingFitnessMs(s.today);
  if (remaining < MIN_FITNESS_SLOT_MS) return fluencyClosedScreen(remaining);
  const ret = { phase: s.phase, current: s.current ? structuredClone(s.current) : null, paused: s.paused ? structuredClone(s.paused) : null };
  const sid = newId();
  if (mode === "sprint") {
    const items = content.fluency?.sprint?.items || [];
    if (!items.length) throw new Error("no_sprint_items");
    const roundMs = Math.min(SPRINT_MS, remaining);
    s.phase = "fluency";
    s.fluencyReturn = ret;
    s.fluency = { mode: "sprint", sessionId: sid, startedAt: now, presentedAt: now, roundMs, index: 0, streak: 0, streakMax: 0, answered: 0, correct: 0 };
    s.current = { kind: "sprint_question", itemId: items[0].id };
    ev.push(newEvent(newId, "session_start", now, { sessionId: sid, kind: "sprint" }));
    ev.push(newEvent(newId, "item_present", now, { sessionId: sid, itemId: items[0].id, mode: "sprint" }));
    return sprintQuestionScreen(content, s.fluency, roundMs, remaining);
  }
  // sense：一题一题来，每题占 30 秒额度
  const puzzles = content.fluency?.sense?.puzzles || [];
  if (!puzzles.length) throw new Error("no_sense_puzzles");
  const idx = (s.today.senseIndex || 0) % puzzles.length;
  const puzzle = puzzles[idx];
  s.phase = "fluency";
  s.fluencyReturn = ret;
  s.fluency = { mode: "sense", sessionId: sid, startedAt: now, puzzleId: puzzle.id, remainingAtStart: remaining };
  s.current = { kind: "sense_question", puzzleId: puzzle.id };
  ev.push(newEvent(newId, "session_start", now, { sessionId: sid, kind: "sense" }));
  ev.push(newEvent(newId, "item_present", now, { sessionId: sid, itemId: puzzle.id, mode: "sense" }));
  return {
    kind: "sense_question", puzzleId: puzzle.id, puzzleKind: puzzle.kind, kindLabel: puzzle.kindLabel,
    prompt: puzzle.prompt, input: "numeric", remainingMs: remaining, slotMs: SENSE_ITEM_MS,
  };
}

function endLessonSession(s, content, now, ev, newId, reason, title) {
  ev.push(newEvent(newId, "session_end", now, {
    sessionId: s.session.id, reason, totals: { answered: s.totals.answered, correct: s.totals.correct },
  }));
  s.paused = structuredClone({
    phase: s.phase, current: s.current, lesson: s.lesson || null,
    session: s.session ? { ...s.session } : null,
  });
  s.phase = "done";
  s.current = { kind: "done" };
  const catInfo = emitCatLine(s, "settle", {}, ev, now, newId, s.session?.id ?? null);
  return {
    kind: "done", title: title || (reason === "completed" ? "这张图走完了" : "今天到这儿"),
    beat: beatOf("settle"),
    summary: { answered: s.totals.answered, correct: s.totals.correct, lit: countLit(s.nodes) },
    book: structuredClone(s.book || []),
    materials: ensureWorld(s).materials, built: structuredClone(ensureWorld(s).built),
    cat: catInfo,
    action: { type: "resume", label: "接着来" },
  };
}

function endSession(s, content, now, ev, newId, reason) {
  const titles = { completed: "这张图走完了", early: "今天到这儿", time_cap: "到点了，今天就到这" };
  return endLessonSession(s, content, now, ev, newId, reason, titles[reason] || "今天到这儿");
}

function resumePaused(s, content, now, ev, newId) {
  const paused = s.paused;
  s.paused = null;
  const sid = newId();
  s.session = { ...(paused.session || {}), id: sid, startedAt: now };
  ev.push(newEvent(newId, "session_start", now, { sessionId: sid, kind: paused.phase === "lesson" ? "lesson" : "check", resumed: true }));

  if (paused.phase === "lesson" && paused.lesson) {
    s.phase = "lesson";
    s.lesson = paused.lesson;
    s.lesson.startedAt = now;                        // 续上的一节重新计硬上限
    const l = s.lesson;
    if (l.step === "warmup") {
      l.step = "warmup";
      return presentWarmup(s, content, now, ev, newId);
    }
    if (l.step === "teach") return teachScreen(s, content);
    if (l.step === "hint") { l.step = "practice"; l.currentItemId = null; }
    if (l.step === "practice" || l.currentItemId === null && l.step === "practice") {
      if (!l.practiceQueue?.length) l.practiceQueue = baseItems(content, l.nodeId);
      return presentPractice(s, content, now, ev, newId);
    }
    if (l.step === "explain") return startExplain(s, content, now, ev, newId);
    if (l.step === "authoring") return authoringScreen(s, content, null);
    if (l.step === "stuck") return stuckCardScreen(s, content);
    if (l.step === "remedy") return startRemedy(s, content, now, ev, newId);
    if (l.step === "remedy_result") return remedyResultScreen(s, content);
    if (l.step === "gate_failed") return gateFailedScreen(s, content);
    return teachScreen(s, content);
  }

  if (paused.phase === "check" && paused.current) {
    s.phase = "check";
    s.lesson = null;
    s.current = paused.current;
    if (s.current.kind === "check") {
      const item = itemById(content, s.current.itemId);
      s.current.presentedAt = now;
      ev.push(newEvent(newId, "item_present", now, {
        sessionId: sid, itemId: item.id, nodeId: s.current.nodeId, mode: "check", checkStep: s.current.step + 1,
      }));
      return {
        kind: "check_question", itemId: item.id, nodeId: s.current.nodeId, nodeTitle: titleOf(content, s.current.nodeId),
        prompt: item.prompt, input: "numeric",
        progress: { index: s.current.step + 1, total: s.current.checkItems.length },
      };
    }
    if (s.current.kind === "check_passed") return checkPassedScreen(s, content, s.current.nodeId, "resume");
  }

  // 没有可续的屏：从外沿重新起步（保留已点亮的节点）
  const entry = content.entry;
  if (!s.nodes || !Object.keys(s.nodes).length) {
    for (const n of content.nodes) s.nodes[n.id] = { status: (entry.assumedBands || []).includes(n.band) ? "默认" : "未接触" };
  }
  s.lesson = null;
  const frontier = computeFrontier(content, s.nodes);
  const target = (paused.phase === "check" || paused.phase === "lesson") && paused.lesson?.nodeId
    ? paused.lesson.nodeId
    : (frontier[0] || entry.startNodeId);
  s.phase = "check";
  s.current = null;
  return presentCheck(s, content, target, 0, now, ev, newId);
}

export function stepFull({ content, state, action, now, newId }) {
  const s = structuredClone(state);
  const ev = [];
  const push = (type, payload) => ev.push(newEvent(newId, type, now, payload));
  ensureToday(s, now);
  catState(s);

  // 硬上限（15–18 分钟内的 16 分钟）：到点自动收尾，进度留存
  if (s.phase === "lesson" && s.lesson && typeof s.lesson.startedAt === "number"
      && now - s.lesson.startedAt >= LESSON_CAP_MS && action.type !== "end") {
    return { state: s, events: ev, screen: endSession(s, content, now, ev, newId, "time_cap") };
  }

  switch (action.type) {
    case "opening": {
      if (s.phase !== "idle") throw new Error("invalid_action");
      const cat = catState(s);
      if (cat.openingSeen) {
        return { state: s, events: ev, screen: { kind: "welcome", opening: null, cat: null } };
      }
      cat.openingSeen = true;
      const lines = [];
      CAT_LINES.opening.forEach((text, i) => {
        lines.push(text);
        ev.push(newEvent(newId, "cat_line", now, { sessionId: null, key: `opening.${i + 1}`, index: i, text, knowledge: null, opening: true }));
      });
      return { state: s, events: ev, screen: { kind: "welcome", opening: lines, cat: { key: "opening", text: lines[0], lines, knowledge: null } } };
    }

    case "start": {
      if (s.phase !== "idle" && s.phase !== "map") throw new Error("invalid_action");
      const entry = content.entry;
      if (!entry || !entry.startNodeId) throw new Error("no_entry");
      initNodes(s, content);
      let target = entry.startNodeId;
      if (action.nodeId) {
        const frontier = computeFrontier(content, s.nodes);
        if (!frontier.includes(action.nodeId)) throw new Error("node_not_available");
        target = action.nodeId;
      } else if (s.phase === "map") {
        target = computeFrontier(content, s.nodes)[0] || entry.startNodeId;
      }
      s.totals = { answered: 0, correct: 0 };
      s.lesson = null;
      s.paused = null;
      const sid = newId();
      s.session = { id: sid, startedAt: now, kind: "check" };
      s.phase = "check";
      s.current = null;
      push("session_start", { sessionId: sid, kind: "check" });
      return { state: s, events: ev, screen: presentCheck(s, content, target, 0, now, ev, newId) };
    }

    case "open_map": {
      if (s.phase === "check" && s.current && s.current.kind === "check_passed") {
        if (!s.current.done && s.session) {
          push("session_end", { sessionId: s.session.id, reason: "early", totals: { answered: s.totals.answered, correct: s.totals.correct } });
        }
        s.current = null;
        s.lesson = null;
      } else if (s.phase !== "idle" && s.phase !== "map" && s.phase !== "done") {
        throw new Error("invalid_action");
      } else if (s.phase === "idle" || s.phase === "done") {
        initNodes(s, content);
      }
      if (s.phase === "done") s.paused = null;
      s.phase = "map";
      s.current = { kind: "map" };
      return { state: s, events: ev, screen: mapScreen(s, content, null) };
    }

    case "build": {
      if (s.phase !== "map") throw new Error("invalid_action");
      const w = ensureWorld(s);
      const item = findBuildItem(action.itemId);
      if (!item) throw new Error("unknown_build_item");
      const owned = w.built.some((b) => (b.itemId || b.id) === item.id);
      if (owned) return { state: s, events: ev, screen: mapScreen(s, content, `「${item.name}」已经建好了。`) };
      if (w.materials < item.cost) {
        return { state: s, events: ev, screen: mapScreen(s, content, `灵砂还不够：建「${item.name}」要 ${item.cost}，现在只有 ${w.materials}。再去点亮一块吧。`) };
      }
      w.materials -= item.cost;
      w.built.push({ itemId: item.id, at: now });
      const cat = emitCatLine(s, "praise", {}, ev, now, newId, null);
      ev.push(newEvent(newId, "world_build", now, {
        itemId: item.id, name: item.name, cost: item.cost, materialsLeft: w.materials, where: item.where,
      }));
      const notice = `${cat.text}「${item.name}」建好了！`;
      const screen = mapScreen(s, content, notice);
      screen.cat = { key: "praise", text: notice, knowledge: null };
      screen.builtJustNow = item.id;
      return { state: s, events: ev, screen };
    }

    case "resume": {
      if (s.phase !== "done") throw new Error("invalid_action");
      if (!s.paused || !s.paused.session) {
        // 直接再开一节：保留已点亮的节点，从外沿继续
        const entry = content.entry;
        s.nodes = s.nodes && Object.keys(s.nodes).length ? s.nodes : {};
        if (!Object.keys(s.nodes).length) {
          for (const n of content.nodes) s.nodes[n.id] = { status: (entry.assumedBands || []).includes(n.band) ? "默认" : "未接触" };
        }
        const frontier = computeFrontier(content, s.nodes);
        const target = frontier[0] || entry.startNodeId;
        const sid = newId();
        s.session = { id: sid, startedAt: now, kind: "check" };
        s.phase = "check"; s.current = null; s.lesson = null; s.paused = null;
        s.totals = { answered: 0, correct: 0 };
        push("session_start", { sessionId: sid, kind: "check" });
        return { state: s, events: ev, screen: presentCheck(s, content, target, 0, now, ev, newId) };
      }
      return { state: s, events: ev, screen: resumePaused(s, content, now, ev, newId) };
    }

    case "start_sprint": {
      const screen = startFluency(s, content, "sprint", now, ev, newId);
      return { state: s, events: ev, screen };
    }

    case "start_sense": {
      const screen = startFluency(s, content, "sense", now, ev, newId);
      return { state: s, events: ev, screen };
    }

    case "fluency_timeout": {
      if (s.phase !== "fluency" || !s.fluency || s.fluency.mode !== "sprint") throw new Error("invalid_action");
      return { state: s, events: ev, screen: finishSprint(s, content, now, ev, newId, "time_up") };
    }

    case "fluency_end": {
      if (s.phase !== "fluency" || !s.fluency) throw new Error("invalid_action");
      if (s.fluency.mode === "sprint") {
        return { state: s, events: ev, screen: finishSprint(s, content, now, ev, newId, "early") };
      }
      // 数感没答就退出：不扣额度
      const f = s.fluency;
      ev.push(newEvent(newId, "session_end", now, { sessionId: f.sessionId, reason: "early", totals: { answered: 0, correct: 0 } }));
      restoreFluencyReturn(s);
      const screen = s.phase === "done" ? doneScreenFromState(s) : s.phase === "map" ? mapScreen(s, content, null) : { kind: "welcome" };
      return { state: s, events: ev, screen };
    }

    case "fluency_exit": {
      if (s.phase === "fluency") throw new Error("invalid_action");
      if (s.phase === "done") return { state: s, events: ev, screen: doneScreenFromState(s) };
      if (s.phase === "map") return { state: s, events: ev, screen: mapScreen(s, content, null) };
      if (s.phase === "idle") return { state: s, events: ev, screen: { kind: "welcome" } };
      throw new Error("invalid_action");
    }

    case "answer": {
      const cur = s.current;
      if (!cur) throw new Error("invalid_action");

      if (s.phase === "fluency" && cur.kind === "sprint_question") {
        const f = s.fluency;
        const elapsed = Math.max(0, now - f.startedAt);
        if (elapsed >= f.roundMs) return { state: s, events: ev, screen: finishSprint(s, content, now, ev, newId, "time_up") };
        const item = currentSprintItem(content, f);
        const value = formatValue(action, item);
        const correct = judge(item, value);
        const rtMs = Math.max(0, now - (f.presentedAt || f.startedAt));
        f.answered += 1;
        if (correct) { f.correct += 1; f.streak += 1; } else { f.streak = 0; }
        f.streakMax = Math.max(f.streakMax || 0, f.streak);
        ev.push(newEvent(newId, "answer", now, {
          sessionId: f.sessionId, itemId: item.id, nodeId: null, answer: value, correct, rtMs,
          mode: "sprint", streak: f.streak,
        }));
        f.index += 1;
        f.presentedAt = now;
        const nextItem = currentSprintItem(content, f);
        s.current = { kind: "sprint_question", itemId: nextItem.id };
        ev.push(newEvent(newId, "item_present", now, { sessionId: f.sessionId, itemId: nextItem.id, mode: "sprint" }));
        return {
          state: s, events: ev,
          screen: sprintQuestionScreen(content, f, f.roundMs - elapsed, remainingFitnessMs(s.today)),
        };
      }

      if (s.phase === "fluency" && cur.kind === "sense_question") {
        const f = s.fluency;
        const puzzles = content.fluency?.sense?.puzzles || [];
        const puzzle = puzzles.find((p) => p.id === f.puzzleId) || puzzles[0];
        const value = formatValue(action, { answer: puzzle.answer });
        const correct = value !== "" && Number.isFinite(Number(value)) && Number(value) === Number(puzzle.answer);
        const rtMs = Math.max(0, now - f.startedAt);
        const remainingBefore = remainingFitnessMs(s.today);
        const charged = Math.min(SENSE_ITEM_MS, remainingBefore);
        s.today.fitnessMs = (s.today.fitnessMs || 0) + charged;
        s.today.senseIndex = (s.today.senseIndex || 0) + 1;
        const remainingAfter = remainingFitnessMs(s.today);
        ev.push(newEvent(newId, "answer", now, {
          sessionId: f.sessionId, itemId: puzzle.id, nodeId: null, answer: value, correct, rtMs, mode: "sense",
        }));
        ev.push(newEvent(newId, "session_end", now, {
          sessionId: f.sessionId, reason: "finished", totals: { answered: 1, correct: correct ? 1 : 0 },
        }));
        ev.push(newEvent(newId, "fluency_round", now, {
          sessionId: f.sessionId, mode: "sense", puzzleId: puzzle.id, correct, chargedMs: charged,
          remainingMs: remainingAfter, multiplier: Number(s.today.multiplier) || 1,
        }));
        if (!s.fluencyLog) s.fluencyLog = [];
        s.fluencyLog.push({
          mode: "sense", at: now, sessionId: f.sessionId, puzzleId: puzzle.id, correct,
          chargedMs: charged, remainingMs: remainingAfter,
        });
        if (s.fluencyLog.length > 30) s.fluencyLog.shift();
        const catInfo = emitCatLine(s, "praise", { correct }, ev, now, newId, f.sessionId);
        restoreFluencyReturn(s);
        return {
          state: s, events: ev,
          screen: {
            kind: "fluency_result", mode: "sense", correct, answer: puzzle.answer, prompt: puzzle.prompt,
            explain: puzzle.explain, chargedMs: charged, remainingMs: remainingAfter,
            closed: remainingAfter < MIN_FITNESS_SLOT_MS, multiplier: Number(s.today.multiplier) || 1,
            praise: praiseFor("sense", { correct }), cat: catInfo,
            action: { type: "fluency_exit", label: "回到刚才" },
          },
        };
      }
      if (cur.kind === "check") {
        const item = itemById(content, cur.itemId);
        const value = formatValue(action, item);
        const correct = judge(item, value);
        const rtMs = Math.max(0, now - cur.presentedAt);
        s.totals.answered += 1;
        if (correct) s.totals.correct += 1;
        push("answer", { sessionId: s.session.id, itemId: item.id, nodeId: item.nodeId, answer: value, correct, rtMs, mode: "check" });
        if (correct) {
          if (cur.step + 1 < cur.checkItems.length) {
            return { state: s, events: ev, screen: presentCheck(s, content, cur.nodeId, cur.step + 1, now, ev, newId) };
          }
          s.nodes[cur.nodeId] = { status: "已会" };
          const matTotal = award(s, MATERIAL_AWARDS.check_pass);
          push("node_lit", {
            sessionId: s.session.id, nodeId: cur.nodeId, nodeTitle: titleOf(content, cur.nodeId), via: "check",
            materialsAwarded: MATERIAL_AWARDS.check_pass, materialsTotal: matTotal,
          });
          return { state: s, events: ev, screen: checkPassedScreen(s, content, cur.nodeId, "check") };
        }
        // 试金石没过：不点亮，直接进这节课
        s.nodes[cur.nodeId] = { status: "未接触" };
        push("check_failed", { sessionId: s.session.id, nodeId: cur.nodeId, itemId: item.id });
        return { state: s, events: ev, screen: startLesson(s, content, cur.nodeId, now, ev, newId) };
      }

      if (s.phase === "lesson" && s.lesson && cur.kind === "lesson_warmup") {
        const item = itemById(content, s.lesson.currentItemId);
        const value = formatValue(action, item);
        const correct = judge(item, value);
        const rtMs = Math.max(0, now - s.lesson.presentedAt);
        s.totals.answered += 1;
        if (correct) s.totals.correct += 1;
        push("answer", { sessionId: s.session.id, itemId: item.id, nodeId: item.nodeId, answer: value, correct, rtMs, mode: "warmup" });
        return { state: s, events: ev, screen: advanceWarmup(s, content, now, ev, newId) };
      }

      if (s.phase === "lesson" && s.lesson && cur.kind === "lesson_practice") {
        const l = s.lesson;
        const item = itemById(content, l.currentItemId);
        const value = formatValue(action, item);
        const correct = judge(item, value);
        const rtMs = Math.max(0, now - l.presentedAt);
        const attempt = (l.attempts[item.id] || 0) + 1;
        l.attempts[item.id] = attempt;
        s.totals.answered += 1;
        if (correct) s.totals.correct += 1;
        push("answer", { sessionId: s.session.id, itemId: item.id, nodeId: item.nodeId, answer: value, correct, rtMs, mode: "practice", attempt });
        const diag = recordTriage(s, content, { item, value, correct, rtMs, mode: "practice", sessionId: s.session.id }, ev, now, newId);
        if (correct) {
          s.rtBaseline = updateRtBaseline(s.rtBaseline, rtMs);
          l.correct[item.id] = true;
          return { state: s, events: ev, screen: advancePractice(s, content, now, ev, newId) };
        }
        if (attempt === 1) {
          const node = nodeById(content, l.nodeId);
          const hint = hintFor(node, item);
          l.hints.push({ itemId: item.id, hint });
          push("hint", { sessionId: s.session.id, nodeId: l.nodeId, itemId: item.id });
          l.step = "hint";
          l.currentItemId = item.id;
          s.current = { kind: "lesson_hint", nodeId: l.nodeId, itemId: item.id };
          return {
            state: s, events: ev,
            screen: {
              kind: "lesson_hint", nodeId: l.nodeId, nodeTitle: titleOf(content, l.nodeId),
              itemId: item.id, prompt: item.prompt, hint, beat: beatOf("practice"),
              action: { type: "retry", label: "再试一次" },
            },
          };
        }
        l.correct[item.id] = false;
        l.mistakes.push(item.id);
        push("mistake", { sessionId: s.session.id, nodeId: l.nodeId, itemId: item.id, attempts: attempt });

        // 四路分诊 + 回溯规划（命中指纹的「概念没懂」才回溯；低置信/无指纹只发卡点卡）
        let category = diag?.category || "concept";
        let confidence = diag?.confidence || "low";
        let fingerprintId = diag?.fingerprintId || null;
        let probe = null;
        if (category === "concept" && confidence === "high" && fingerprintId) {
          probe = planBacktrack(content, l.nodeId, { maxDepth: BACKTRACK_MAX_DEPTH });
          if (!probe) confidence = "low";     // 探满 2 层没有可用前置题 → 低置信停
        }
        if (!probe && category === "concept" && confidence === "high") confidence = "low";
        const message = cardMessage(category, { nodeTitle: titleOf(content, l.nodeId) });
        l.pending = { itemId: item.id, category, confidence, fingerprintId, probe, message };
        l.step = "stuck";
        s.current = { kind: "stuck_card", nodeId: l.nodeId };
        push("stuck_card", {
          sessionId: s.session.id, nodeId: l.nodeId, itemId: item.id, category, confidence,
          backtrack: probe ? { targetNodeId: probe.targetNodeId, depth: probe.depth, itemId: probe.itemId } : null,
        });
        return { state: s, events: ev, screen: stuckCardScreen(s, content) };
      }

      if (s.phase === "lesson" && s.lesson && cur.kind === "remedy_question") {
        const l = s.lesson;
        const item = itemById(content, l.remedy.itemId);
        const value = formatValue(action, item);
        const correct = judge(item, value);
        const rtMs = Math.max(0, now - l.remedy.startedAt);
        s.totals.answered += 1;
        if (correct) s.totals.correct += 1;
        push("answer", {
          sessionId: s.session.id, itemId: item.id, nodeId: item.nodeId, answer: value, correct, rtMs,
          mode: "remedy", source: l.remedy.mode,
        });
        const withinLimit = rtMs <= REMEDY_LIMIT_MS;
        let gapNodeId, stop, message;
        if (l.remedy.mode === "backtrack") {
          if (correct) {
            gapNodeId = l.nodeId; stop = "probe_correct";
            message = `这块你其实会，卡点还在「${titleOf(content, l.nodeId)}」这一步，先记住小提示。`;
          } else {
            gapNodeId = l.remedy.targetNodeId; stop = "gap_found";
            message = `找到啦：卡点在「${titleOf(content, l.remedy.targetNodeId)}」。先记住小提示，回头我们把它补上。`;
          }
        } else {
          gapNodeId = l.nodeId; stop = "no_backtrack";
          message = l.pending?.message || cardMessage(l.pending?.category, { nodeTitle: titleOf(content, l.nodeId) });
        }
        l.remedyResult = { gapNodeId, stop, correct, withinLimit, message };
        l.step = "remedy_result";
        s.current = { kind: "remedy_result", nodeId: l.nodeId };
        let matAwarded = 0, matTotal = null;
        if (correct) { matAwarded = MATERIAL_AWARDS.remedy; matTotal = award(s, matAwarded); }
        push("remedy_result", {
          sessionId: s.session.id, nodeId: l.nodeId, probeNodeId: l.remedy.targetNodeId, mode: l.remedy.mode,
          correct, rtMs, withinLimit, depth: l.remedy.depth, gapNodeId, stop,
          materialsAwarded: matAwarded, materialsTotal: matTotal,
        });
        if (s.triageLog && s.triageLog.length) {
          const last = s.triageLog[s.triageLog.length - 1];
          if (last.itemId === l.pending?.itemId) { last.gapNodeId = gapNodeId; last.remedyCorrect = correct; last.stop = stop; }
        }
        return { state: s, events: ev, screen: remedyResultScreen(s, content) };
      }

      throw new Error("invalid_action");
    }

    case "start_remedy": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "stuck") throw new Error("invalid_action");
      return { state: s, events: ev, screen: startRemedy(s, content, now, ev, newId) };
    }

    case "resume_practice": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "remedy_result") throw new Error("invalid_action");
      s.lesson.pending = null;
      s.lesson.remedy = null;
      s.lesson.remedyResult = null;
      s.lesson.currentItemId = null;
      return { state: s, events: ev, screen: advancePractice(s, content, now, ev, newId) };
    }

    case "retry": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "hint") throw new Error("invalid_action");
      s.lesson.currentItemId = null;
      return { state: s, events: ev, screen: presentPractice(s, content, now, ev, newId) };
    }

    case "teach_next": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "teach") throw new Error("invalid_action");
      const steps = teachStepsOf(nodeById(content, s.lesson.nodeId));
      s.lesson.teachStep = Math.min(steps.length - 1, (Number(s.lesson.teachStep) || 0) + 1);
      return { state: s, events: ev, screen: teachScreen(s, content) };
    }

    case "teach_done": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "teach") throw new Error("invalid_action");
      const retry = s.lesson.teachMode === "reteach";
      s.lesson.teachMode = "first";
      const screen = beginPractice(s, content, retry, now, ev, newId);
      return { state: s, events: ev, screen: screen || gateFailedScreen(s, content) };
    }

    case "choose": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "explain") throw new Error("invalid_action");
      const l = s.lesson;
      const node = nodeById(content, l.nodeId);
      const correctIndex = node?.explain?.correctIndex;
      const value = Number(action.value);
      const correct = Number.isInteger(value) && value === correctIndex;
      const rtMs = Math.max(0, now - (l.explainPresentedAt || now));
      l.explainAttempts += 1;
      s.totals.answered += 1;
      if (correct) s.totals.correct += 1;
      push("answer", { sessionId: s.session.id, itemId: `${l.nodeId}:explain`, nodeId: l.nodeId, answer: value, correct, rtMs, mode: "explain" });
      if (!correct) {
        l.explainPresentedAt = now;
        return { state: s, events: ev, screen: explainScreen(s, content, true) };
      }
      l.explainCorrect = true;
      const cat = catState(s);
      if (knowledgeOf(cat, l.nodeId) !== "教过") setKnowledge(cat, l.nodeId, "半懂");
      const catInfo = emitCatLine(s, "taught", { knowledge: knowledgeOf(cat, l.nodeId), node: titleOf(content, l.nodeId) }, ev, now, newId, s.session.id);
      const authScreen = authoringScreen(s, content, null);
      authScreen.cat = catInfo;
      return { state: s, events: ev, screen: authScreen };
    }

    case "to_authoring": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "explain") throw new Error("invalid_action");
      s.lesson.skippedExplain = true;
      return { state: s, events: ev, screen: authoringScreen(s, content, null) };
    }

    case "author_l1": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "authoring") throw new Error("invalid_action");
      const l = s.lesson;
      const l1 = authoringL1Of(s, content);
      if (!l1) throw new Error("no_l1");
      const choice = Number(action.choice);
      l.authoringAttempts += 1;
      if (action.l1Id !== undefined && action.l1Id !== l1.id) {
        push("authoring_invalid", { sessionId: s.session.id, kind: "L1", code: "stale_item" });
        return { state: s, events: ev, screen: authoringScreen(s, content, { ok: false, kind: "L1", code: "stale_item", message: "这道找茬题换过了，看新题再选一次。" }) };
      }
      if (!Number.isInteger(choice) || choice !== l1.correctIndex) {
        push("authoring_invalid", { sessionId: s.session.id, kind: "L1", code: "trap_not_identified" });
        return {
          state: s, events: ev,
          screen: authoringScreen(s, content, {
            ok: false, kind: "L1", code: "trap_not_identified",
            message: "这还不是陷阱所在：再看看题里哪一步算偏了，换一个说法再选一次。",
          }),
        };
      }
      const rec = addBookEntry(s, content, {
        kind: "L1", l1Id: l1.id, prompt: l1.prompt, answer: l1.options[l1.correctIndex],
        text: `${l1.prompt.replace(/\n/g, "；")}——陷阱是：${l1.options[l1.correctIndex]}`,
      }, ev, now, newId);
      l.authoringValid = true;
      push("authoring_ok", { sessionId: s.session.id, kind: "L1", entryId: rec.id });
      const catReact = catAuthoringReaction(s, content, l.nodeId, "L1", ev, now, newId);
      const gateScreen = evaluateGate(s, content, now, ev, newId);
      if (!gateScreen.cat) gateScreen.cat = catReact;
      else gateScreen.cat.triedCorrect = catReact.triedCorrect;
      return { state: s, events: ev, screen: gateScreen };
    }

    case "author_l2": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "authoring") throw new Error("invalid_action");
      const l = s.lesson;
      l.authoringAttempts += 1;
      const res = validateL2(content.authoring?.l2, action);
      if (!res.ok) {
        push("authoring_invalid", { sessionId: s.session.id, kind: "L2", code: res.code });
        return {
          state: s, events: ev,
          screen: authoringScreen(s, content, { ok: false, kind: "L2", code: res.code, message: res.reason }),
        };
      }
      const rec = addBookEntry(s, content, res.entry, ev, now, newId);
      l.authoringValid = true;
      push("authoring_ok", { sessionId: s.session.id, kind: "L2", entryId: rec.id, answer: rec.answer });
      const catReact = catAuthoringReaction(s, content, l.nodeId, "L2", ev, now, newId);
      const gateScreen = evaluateGate(s, content, now, ev, newId);
      if (!gateScreen.cat) gateScreen.cat = catReact;
      else gateScreen.cat.triedCorrect = catReact.triedCorrect;
      return { state: s, events: ev, screen: gateScreen };
    }

    case "retry_practice": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "gate_failed") throw new Error("invalid_action");
      const screen = beginPractice(s, content, true, now, ev, newId);
      return { state: s, events: ev, screen: screen || gateFailedScreen(s, content) };
    }

    case "reteach": {
      if (s.phase !== "lesson" || !s.lesson || s.lesson.step !== "gate_failed") throw new Error("invalid_action");
      s.lesson.step = "teach";
      s.lesson.teachMode = "reteach";
      s.lesson.currentItemId = null;
      s.lesson.teachStep = 0;
      return { state: s, events: ev, screen: teachScreen(s, content) };
    }

    case "next_node": {
      if (!s.current || s.current.kind !== "check_passed") throw new Error("invalid_action");
      const frontier = computeFrontier(content, s.nodes);
      if (!frontier.length) throw new Error("no_frontier");
      return { state: s, events: ev, screen: presentCheck(s, content, frontier[0], 0, now, ev, newId) };
    }

    case "end": {
      if (s.phase !== "check" && s.phase !== "lesson") throw new Error("invalid_action");
      if (!s.session) throw new Error("invalid_action");
      const completed = s.phase === "check" && s.current && s.current.kind === "check_passed" && s.current.done;
      return { state: s, events: ev, screen: endSession(s, content, now, ev, newId, completed ? "completed" : "early") };
    }

    default:
      throw new Error("invalid_action");
  }
}
