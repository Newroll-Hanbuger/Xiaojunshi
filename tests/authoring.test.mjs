import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { validateL2 } from "../src/authoring.mjs";
import { createInitialState, step } from "../src/engine.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));
const L2 = map.authoring.l2;

function harness() {
  let n = 0;
  const ids = () => `id-${++n}`;
  let t = 1000;
  let state = createInitialState();
  function go(action, advanceMs = 3000) {
    t += advanceMs;
    const out = step({ content: map, state, action, now: t, newId: ids });
    state = out.state;
    return out;
  }
  return { go, get state() { return state; } };
}
const answerPractice = (h, v) => h.go({ type: "answer", value: String(v) });

// 一路：试金石错 → 教具 → 四题全对（变式含换情境）→ 讲清屏（不选，直接出题）
function toAuthoring(h) {
  let r = h.go({ type: "start" });
  assert.equal(r.screen.kind, "check_question");
  r = h.go({ type: "answer", value: "27" });
  assert.equal(r.screen.kind, "lesson_teach");
  h.go({ type: "teach_done" });
  for (const v of ["72", "144", "90", "72"]) answerPractice(h, v);
  const ex = h.go({ type: "to_authoring" });
  assert.equal(ex.screen.kind, "lesson_authoring");
  return ex;
}

test("L2 校验：合法两步题通过（含滑杆改数），回执带答案与步骤", () => {
  const ok = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.note", "qc.count3"],
    questionCardId: "qq.pen.set", values: {},
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.entry.answer, 46);      // 12*3 + 5*2
  assert.equal(ok.entry.steps, 2);
  assert.equal(ok.entry.kind, "L2");
  assert.equal(ok.entry.quantityCardIds.length, 3);

  const slider = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.note", "qc.count3"],
    questionCardId: "qq.pen.set", values: { a: 10 },
  });
  assert.equal(slider.ok, true);
  assert.equal(slider.entry.answer, 40);  // 10*3 + 5*2
  assert.equal(slider.entry.values.a, 10);

  const groups = validateL2(L2, {
    situationId: "sit.people", quantityCardIds: ["qc.boys", "qc.girls", "qc.groups"],
    questionCardId: "qq.groups", values: {},
  });
  assert.equal(groups.ok, true);
  assert.equal(groups.entry.answer, 8);   // (22+18)/5
});

test("红队坏题逐条被拒：缺条件 / 多解（数量不唯一）/ 太简单 / 数值不合理", () => {
  const missing = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.count3"],
    questionCardId: "qq.pen.set", values: {},
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "missing_condition");
  assert.match(missing.reason, /缺条件/);
  assert.match(missing.reason, /b/);

  const conflict = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.pen2", "qc.note", "qc.count3"],
    questionCardId: "qq.pen.set", values: {},
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, "not_unique");
  assert.match(conflict.reason, /不唯一/);

  const simple = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.count3"],
    questionCardId: "qq.pen3", values: {},
  });
  assert.equal(simple.ok, false);
  assert.equal(simple.code, "too_simple");
  assert.match(simple.reason, /太简单/);

  const negative = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.note"],
    questionCardId: "qq.neg", values: {},
  });
  assert.equal(negative.ok, false);
  assert.equal(negative.code, "bad_numbers");
  assert.match(negative.reason, /数值不合理|负数|正数/);

  const zero = validateL2(L2, {
    situationId: "sit.pen", quantityCardIds: ["qc.pen", "qc.note", "qc.count3"],
    questionCardId: "qq.pen.set", values: { a: 0 },
  });
  assert.equal(zero.ok, false);
  assert.equal(zero.code, "bad_numbers");

  const empty = validateL2(L2, { situationId: "sit.pen", quantityCardIds: [], questionCardId: null, values: {} });
  assert.equal(empty.ok, false);
  assert.equal(empty.code, "missing_cards");
});

test("出题屏：不暴露答案；L1 选错给回执不算失败、选对进题册并过闸（出题可替代讲清输出）", () => {
  const h = harness();
  const auth = toAuthoring(h);
  assert.equal(auth.screen.beat.key, "explain");
  assert.equal(auth.screen.beat.minutes, 3);
  assert.equal(auth.state.lesson.skippedExplain, true);
  assert.equal(auth.screen.l1.id, "l1.1");
  assert.equal(auth.screen.l1.correctIndex, undefined);
  assert.ok(auth.screen.l2.situations.length >= 3);
  assert.equal(auth.screen.l2.questionCards.some((q) => "expr" in q), false);

  // 选错陷阱：留在出题屏 + 回执，不记事件为有效、不点亮
  const bad = h.go({ type: "author_l1", l1Id: "l1.1", choice: 2 });
  assert.equal(bad.screen.kind, "lesson_authoring");
  assert.equal(bad.screen.receipt.ok, false);
  assert.equal(bad.screen.receipt.code, "trap_not_identified");
  assert.match(bad.screen.receipt.message, /陷阱/);
  assert.equal(bad.state.book.length, 0);
  assert.equal(bad.state.lesson.authoringValid, false);
  assert.equal(bad.state.today.authoringCount, 0);
  assert.ok(bad.events.some((e) => e.type === "authoring_invalid" && e.kind === "L1"));

  // 选对：进题册（署名），并作为输出过闸
  const good = h.go({ type: "author_l1", l1Id: "l1.1", choice: 0 });
  assert.equal(good.screen.kind, "check_passed");
  assert.equal(good.screen.via, "gate");
  assert.equal(good.state.nodes["g3.mul.2x1"].status, "已会");
  assert.equal(good.state.book.length, 1);
  const entry = good.state.book[0];
  assert.equal(entry.kind, "L1");
  assert.equal(entry.author, "我");
  assert.match(entry.text, /陷阱是/);
  assert.equal(entry.answer, "十位相加时漏加了进位的 1");
  assert.equal(good.state.today.authoringCount, 1);
  assert.equal(good.screen.book.length, 1);
  assert.equal(good.screen.book[0].author, "我");
  assert.ok(good.events.some((e) => e.type === "authoring_valid" && e.kind === "L1"));
  assert.ok(good.events.some((e) => e.type === "node_lit" && e.via === "gate"));
  assert.equal(good.state.lesson, null);
});

test("L2 出题：缺条件被拦下并说原因，补齐后通过、署名进题册并过闸", () => {
  const h = harness();
  toAuthoring(h);

  const bad = h.go({
    type: "author_l2", situationId: "sit.pen",
    quantityCardIds: ["qc.pen", "qc.count3"], questionCardId: "qq.pen.set", values: {},
  });
  assert.equal(bad.screen.kind, "lesson_authoring");
  assert.equal(bad.screen.receipt.code, "missing_condition");
  assert.match(bad.screen.receipt.message, /缺条件/);
  assert.equal(bad.state.today.authoringCount, 0);
  assert.ok(bad.events.some((e) => e.type === "authoring_invalid" && e.kind === "L2"));

  const good = h.go({
    type: "author_l2", situationId: "sit.pen",
    quantityCardIds: ["qc.pen", "qc.note", "qc.count3"], questionCardId: "qq.pen.set", values: { a: 10 },
  });
  assert.equal(good.screen.kind, "check_passed");
  assert.equal(good.screen.via, "gate");
  assert.equal(good.state.book.length, 1);
  const entry = good.state.book[0];
  assert.equal(entry.kind, "L2");
  assert.equal(entry.author, "我");
  assert.equal(entry.answer, 40);
  assert.equal(entry.values.a, 10);
  assert.match(entry.text, /买 3 支钢笔和 2 本笔记本/);
  assert.equal(good.screen.book[0].kind, "L2");
  assert.equal(good.state.today.authoringCount, 1);
});

test("不交有效题回不了结算：出题屏上直接 next_node 被拒；讲清答对也只是进到出题屏", () => {
  const h = harness();
  let r = h.go({ type: "start" });
  r = h.go({ type: "answer", value: "27" });
  h.go({ type: "teach_done" });
  for (const v of ["72", "144", "90", "72"]) answerPractice(h, v);
  const ex = h.go({ type: "choose", value: map.nodes.find((n) => n.id === "g3.mul.2x1").explain.correctIndex });
  assert.equal(ex.screen.kind, "lesson_authoring");
  assert.equal(ex.state.lesson.authoringValid, false);
  assert.throws(() => h.go({ type: "next_node" }), /invalid_action/);
  const bad = h.go({ type: "author_l2", situationId: "sit.pen", quantityCardIds: ["qc.pen"], questionCardId: "qq.pen3", values: {} });
  assert.equal(bad.screen.kind, "lesson_authoring");
  assert.equal(bad.screen.receipt.ok, false);
  assert.notEqual(bad.state.nodes["g3.mul.2x1"].status, "已会");
});
