import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInitialState, step } from "../src/engine.mjs";
import {
  classifyAnswer, planBacktrack, cardMessage, CATEGORY_LABELS,
  DEFAULT_BASELINE_MS, BACKTRACK_MAX_DEPTH,
} from "../src/diagnosis.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));
const itemOf = (id) => map.items.find((i) => i.id === id);
const P1 = itemOf("g3.mul.2x1#p1");   // 24×3=72，干扰项 27 挂 fp.mul.as.add
const P2 = itemOf("g3.mul.2x1#p2");   // 36×4=144，无指纹
const V2 = itemOf("g3.mul.2x1#v2");   // 换情境应用题，无指纹

function harness(baselineMs = 10000) {
  let n = 0;
  const ids = () => `id-${++n}`;
  let t = 1000;
  let state = createInitialState();
  if (baselineMs) state.rtBaseline = { samples: [baselineMs, baselineMs, baselineMs], medianMs: baselineMs };
  function go(action, advanceMs = 3000) {
    t += advanceMs;
    const out = step({ content: map, state, action, now: t, newId: ids });
    state = out.state;
    return out;
  }
  return { go, get state() { return state; } };
}

function enterLesson(h) {
  let r = h.go({ type: "start" });
  r = h.go({ type: "answer", value: "27" });
  assert.equal(r.screen.kind, "lesson_teach");
  h.go({ type: "teach_done" });
  return r;
}

test("四路分诊判定：指纹错→概念没懂；对但慢→算法没自动；快错无指纹→漏读；慢错文字题→关系没转译；慢错无指纹非文字→低置信", () => {
  const concept = classifyAnswer({ item: P1, value: "27", correct: false, rtMs: 3000, baselineMs: 10000 });
  assert.equal(concept.category, "concept");
  assert.equal(concept.confidence, "high");
  assert.equal(concept.fingerprintId, "fp.mul.as.add");
  assert.equal(CATEGORY_LABELS[concept.category], "概念没懂");

  const fluency = classifyAnswer({ item: P1, value: "72", correct: true, rtMs: 25000, baselineMs: 10000 });
  assert.equal(fluency.category, "fluency");
  assert.equal(fluency.slow, true);
  assert.equal(classifyAnswer({ item: P1, value: "72", correct: true, rtMs: 5000, baselineMs: 10000 }), null);

  const misread = classifyAnswer({ item: P2, value: "100", correct: false, rtMs: 3000, baselineMs: 10000 });
  assert.equal(misread.category, "misread");

  const translation = classifyAnswer({ item: V2, value: "60", correct: false, rtMs: 25000, baselineMs: 10000 });
  assert.equal(translation.category, "translation");
  assert.equal(translation.wordy, true);

  const low = classifyAnswer({ item: P2, value: "100", correct: false, rtMs: 25000, baselineMs: 10000 });
  assert.equal(low.category, "concept");
  assert.equal(low.confidence, "low");
  assert.equal(low.fingerprintId, null);
});

test("回溯规划：沿前置边找到第一层有题的前置就停；最多 2 层；找不到返回 null", () => {
  const plan = planBacktrack(map, "g3.mul.2x1");
  assert.deepEqual(plan, { targetNodeId: "g2.mul.table", depth: 1, itemId: "g2.mul.table#p1" });
  assert.equal(BACKTRACK_MAX_DEPTH, 2);

  const fixture = {
    nodes: [{ id: "T" }, { id: "P1" }, { id: "P2" }, { id: "P3" }],
    edges: [
      { from: "P1", to: "T" }, { from: "P2", to: "P1" }, { from: "P3", to: "P2" },
    ],
    items: [{ id: "i3", nodeId: "P3" }],
  };
  assert.equal(planBacktrack(fixture, "T"), null);          // 第 3 层才有题：超出 2 层，停
  const withP2 = structuredClone(fixture);
  withP2.items.push({ id: "i2", nodeId: "P2" });
  const found = planBacktrack(withP2, "T");
  assert.deepEqual(found, { targetNodeId: "P2", depth: 2, itemId: "i2" });
});

test("命中指纹 → 概念没懂 → 回溯到前置「表内乘法」；探题答错定位到前置节点，再回下一题", () => {
  const h = harness();
  enterLesson(h);
  let r = h.go({ type: "answer", value: "27" });
  assert.equal(r.screen.kind, "lesson_hint");
  const t1 = r.events.find((e) => e.type === "triage");
  assert.equal(t1.category, "concept");
  assert.equal(t1.confidence, "high");
  assert.match(t1.evidence, /概念没懂/);

  h.go({ type: "retry" });
  r = h.go({ type: "answer", value: "27" });
  assert.equal(r.screen.kind, "stuck_card");
  assert.match(r.screen.message, /不是你不会/);
  assert.match(r.screen.message, /两位数乘一位数/);
  assert.equal(r.screen.confidence, "high");
  assert.deepEqual(r.screen.backtrack, { targetNodeId: "g2.mul.table", depth: 1, itemId: "g2.mul.table#p1" });
  assert.equal(r.state.lesson.step, "stuck");
  const sc = r.events.find((e) => e.type === "stuck_card");
  assert.equal(sc.backtrack.targetNodeId, "g2.mul.table");
  assert.equal(sc.backtrack.depth, 1);

  const rem = h.go({ type: "start_remedy" });
  assert.equal(rem.screen.kind, "remedy_question");
  assert.equal(rem.screen.nodeId, "g2.mul.table");
  assert.equal(rem.screen.itemId, "g2.mul.table#p1");
  assert.equal(rem.screen.prompt, "6 × 7 = ?");
  assert.equal(rem.screen.timeLimitMs, 30000);
  assert.ok(rem.events.some((e) => e.type === "item_present" && e.mode === "remedy" && e.source === "backtrack"));

  const res = h.go({ type: "answer", value: "40" });
  assert.equal(res.screen.kind, "remedy_result");
  assert.equal(res.screen.correct, false);
  assert.equal(res.screen.gapNodeId, "g2.mul.table");
  assert.equal(res.screen.stop, "gap_found");
  assert.match(res.screen.message, /卡点在「表内乘法/);
  const rr = res.events.find((e) => e.type === "remedy_result");
  assert.equal(rr.mode, "backtrack");
  assert.equal(rr.probeNodeId, "g2.mul.table");
  assert.equal(rr.depth, 1);
  assert.equal(rr.withinLimit, true);
  assert.equal(res.state.triageLog[res.state.triageLog.length - 1].gapNodeId, "g2.mul.table");

  const next = h.go({ type: "resume_practice" });
  assert.equal(next.screen.kind, "lesson_practice");
  assert.equal(next.screen.itemId, "g3.mul.2x1#p2");
  assert.equal(next.state.lesson.practicePos, 1);
});

test("探到「会」即停：补救题答对 → 停在当前节点不再往深挖；超过 30 秒记 withinLimit=false", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "answer", value: "27" });
  h.go({ type: "retry" });
  const card = h.go({ type: "answer", value: "27" });
  assert.equal(card.screen.kind, "stuck_card");
  h.go({ type: "start_remedy" });
  const res = h.go({ type: "answer", value: "42" }, 40000); // 补救题答对但超过 30 秒
  assert.equal(res.screen.kind, "remedy_result");
  assert.equal(res.screen.correct, true);
  assert.equal(res.screen.gapNodeId, "g3.mul.2x1");
  assert.equal(res.screen.stop, "probe_correct");
  assert.equal(res.screen.withinLimit, false);
  assert.match(res.screen.message, /这块你其实会/);
  assert.equal(res.events.find((e) => e.type === "remedy_result").withinLimit, false);
  // 答对不影响进下一题，也不会点亮本块
  const next = h.go({ type: "resume_practice" });
  assert.equal(next.screen.kind, "lesson_practice");
  assert.notEqual(next.state.nodes["g3.mul.2x1"].status, "已会");
});

test("对但慢 → 算法没自动：只记 triage（归熟练线），不进错题/错记，不弹卡点卡", () => {
  const h = harness();
  enterLesson(h);
  const r = h.go({ type: "answer", value: "72" }, 30000); // 30s > 2×10s
  assert.equal(r.screen.kind, "lesson_practice");
  assert.equal(r.screen.itemId, "g3.mul.2x1#p2");
  const tr = r.events.find((e) => e.type === "triage");
  assert.ok(tr);
  assert.equal(tr.category, "fluency");
  assert.equal(tr.confidence, "high");
  assert.match(tr.evidence, /算法没自动/);
  assert.equal(r.state.triageLog[r.state.triageLog.length - 1].category, "fluency");
  assert.deepEqual(r.state.lesson.mistakes, []);
  assert.ok(!r.events.some((e) => e.type === "mistake" || e.type === "stuck_card"));
});

test("快而错、无指纹 → 漏读看错：只发卡点卡不回溯；补救是同类题（不走前置）", () => {
  const h = harness();
  enterLesson(h);
  let r = h.go({ type: "answer", value: "72" }); // p1 对 → p2
  assert.equal(r.screen.itemId, "g3.mul.2x1#p2");
  r = h.go({ type: "answer", value: "100" });    // 第一次错（快）
  assert.equal(r.screen.kind, "lesson_hint");
  const t = r.events.find((e) => e.type === "triage");
  assert.equal(t.category, "misread");
  assert.equal(t.confidence, "medium");
  assert.match(t.evidence, /漏读看错/);
  h.go({ type: "retry" });
  r = h.go({ type: "answer", value: "101" });    // 第二次错（快）
  assert.equal(r.screen.kind, "stuck_card");
  assert.equal(r.screen.category, "misread");
  assert.equal(r.screen.confidence, "medium");
  assert.equal(r.screen.backtrack, null);
  assert.match(r.screen.message, /看漏|仔细看/);
  const rem = h.go({ type: "start_remedy" });
  assert.equal(rem.screen.kind, "remedy_question");
  assert.equal(rem.screen.nodeId, "g3.mul.2x1");   // 不回溯前置
  assert.equal(rem.screen.itemId, "g3.mul.2x1#p1");
  assert.ok(!rem.events.some((e) => e.type === "item_present" && e.source === "backtrack"));
});

test("又错又慢的文字题、无指纹 → 关系没转译，卡点卡说人话且不回溯", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "answer", value: "72" });
  h.go({ type: "answer", value: "144" });
  h.go({ type: "answer", value: "90" }); // 到 v2 换情境应用题
  let r = h.go({ type: "answer", value: "60" }, 30000);
  assert.equal(r.screen.kind, "lesson_hint");
  const t = r.events.find((e) => e.type === "triage");
  assert.equal(t.category, "translation");
  assert.equal(t.confidence, "high");
  assert.match(t.evidence, /关系没转译/);
  h.go({ type: "retry" });
  r = h.go({ type: "answer", value: "61" }, 30000);
  assert.equal(r.screen.kind, "stuck_card");
  assert.equal(r.screen.category, "translation");
  assert.equal(r.screen.backtrack, null);
  assert.match(r.screen.message, /换成算式|读一遍题/);
});

test("低置信就停：又错又慢、无指纹、非文字题 → 低置信、只发卡点卡（不回溯）", () => {
  const h = harness();
  enterLesson(h);
  h.go({ type: "answer", value: "72" }); // p1 对 → p2（无指纹非应用题）
  h.go({ type: "answer", value: "100" }, 30000);
  h.go({ type: "retry" });
  const r = h.go({ type: "answer", value: "101" }, 30000);
  assert.equal(r.screen.kind, "stuck_card");
  assert.equal(r.screen.category, "concept");
  assert.equal(r.screen.confidence, "low");
  assert.equal(r.screen.backtrack, null);
  const ev = r.events.find((e) => e.type === "stuck_card");
  assert.equal(ev.backtrack, null);
  assert.equal(ev.confidence, "low");
  assert.match(ev.category === "concept" ? cardMessage("concept", { nodeTitle: "两位数乘一位数（进位）" }) : "", /不是你不会/);
});
