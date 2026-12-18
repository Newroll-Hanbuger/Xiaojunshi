import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInitialState, step } from "../src/engine.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));

function newIds() { let n = 0; return () => `id-${++n}`; }
function drive(content, answerPlan, opts = {}) {
  const newId = newIds();
  let t = opts.start ?? 1000;
  const tick = () => (t += opts.stepMs ?? 3000);
  let state = createInitialState();
  const screens = []; const events = [];
  let out = step({ content, state, action: { type: "start" }, now: tick(), newId });
  let guard = 0;
  while (guard++ < 80) {
    screens.push(out.screen); events.push(...out.events); state = out.state;
    if (out.screen.kind === "placement_done") break;
    if (out.screen.kind === "placement_question") {
      const it = content.items.find((i) => i.id === out.screen.itemId);
      const how = answerPlan(it, state);
      const value = how === "right" ? String(it.answer) : how === "wrong" ? String(Number(it.answer) + 1) : String(how);
      out = step({ content, state, action: { type: "answer", value }, now: tick(), newId });
    } else if (out.screen.kind === "placement_feedback") {
      out = step({ content, state, action: { type: "continue" }, now: tick(), newId });
    } else throw new Error("unexpected screen " + out.screen.kind);
  }
  return { state, screens, events, asked: screens.filter((s) => s.kind === "placement_question").length };
}
const rootsOfErBands = ["g2.mul.table", "g2.addsub.1000", "g2.unit.length", "g2.angle.basic"];

test("开图关从三年级带起步：第一题是三上闸门题，不叫测试", () => {
  const out = step({ content: map, state: createInitialState(), action: { type: "start" }, now: 1000, newId: newIds() });
  const gateItem = map.items.find((i) => i.id === map.placement.gates["三上"]);
  assert.equal(out.screen.kind, "placement_question");
  assert.equal(out.screen.prompt, gateItem.prompt);
  assert.equal(out.state.placement.done, false);
  assert.deepEqual(out.events.map((e) => e.type), ["session_start", "item_present"]);
  assert.ok(!/测试|正确率|得分|评估/.test(JSON.stringify(out.screen)));
});

test("全对：一路探到四上，两小关 11 题，点亮 25 块，给出外沿", () => {
  const r = drive(map, () => "right");
  assert.equal(r.state.placement.done, true);
  assert.equal(r.state.placement.probeBandName, "四上");
  assert.equal(r.asked, 11);                    // 3 道闸门 + 四上 4 节点×2 题
  const mastered = Object.values(r.state.nodes).filter((n) => n.status === "已会").length;
  assert.equal(mastered, 25);                   // 二下5 + 三上8 + 三下8 + 四上采样4
  assert.ok(r.state.placement.frontier.length >= 1);
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const pre = new Map();
  for (const e of map.edges) { if (!pre.has(e.to)) pre.set(e.to, []); pre.get(e.to).push(e.from); }
  for (const f of r.state.placement.frontier) {
    assert.notEqual(r.state.nodes[f].status, "已会");
    for (const p of pre.get(f) || []) assert.equal(r.state.nodes[p].status, "已会", f + " 的前置 " + p);
  }
  assert.ok(r.events.some((e) => e.type === "placement_done"));
  const done = r.screens.find((s) => s.kind === "placement_done");
  assert.ok(done && done.summary.mastered === 25);
});

test("全错：落点二下，外沿只给二下的四个无前置节点；沿途没有正确率/测试字样", () => {
  const r = drive(map, () => "wrong");
  assert.equal(r.state.placement.probeBandName, "二下");
  const mastered = Object.values(r.state.nodes).filter((n) => n.status === "已会").length;
  assert.equal(mastered, 0);
  assert.deepEqual([...r.state.placement.frontier].sort(), [...rootsOfErBands].sort());
  for (const s of r.screens) assert.ok(!/正确率|测试|得分|评估/.test(JSON.stringify(s)), JSON.stringify(s).slice(0, 80));
  assert.ok(r.screens.filter((s) => s.kind === "placement_feedback").every((s) => s.title !== "答错了"));
});

test("对一档错一档：三上对、三下错 → 落点三下，二下与三上全亮，共 10 题", () => {
  let first = true;
  const r = drive(map, (it) => (first ? ((first = false), "right") : "wrong"));
  assert.equal(r.state.placement.probeBandName, "三下");
  assert.equal(r.asked, 10);                    // 三上闸门 + 三下闸门 + 三下 8 题
  const mastered = Object.values(r.state.nodes).filter((n) => n.status === "已会").length;
  assert.equal(mastered, 13);                   // 二下5 + 三上8
  assert.ok(r.state.nodes["g3.div.1"].status !== "已会");
});

test("开图关收尾可继续：begin_learning 进学习，外沿第一个节点成为今日目标", () => {
  const r = drive(map, () => "right");
  const out = step({ content: map, state: r.state, action: { type: "begin_learning" }, now: 99999, newId: newIds() });
  assert.equal(out.state.phase, "lesson");
  assert.equal(out.state.session.targetNodeId, r.state.placement.frontier[0]);
  assert.equal(out.screen.kind, "lesson_ready");
  assert.deepEqual(out.events.map((e) => e.type), ["session_start"]);
});
