import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createInitialState, step } from "../src/engine.mjs";
import { BUILD_ITEMS, MATERIAL_AWARDS } from "../src/game-shell.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));
const itemOf = (id) => map.items.find((i) => i.id === id);

function harness() {
  let n = 0;
  const ids = () => `w-${++n}`;
  let t = 1000;
  let state = createInitialState();
  const go = (action, advanceMs = 3000) => {
    t += advanceMs;
    const out = step({ content: map, state, action, now: t, newId: ids });
    state = out.state;
    return out;
  };
  return { go, get state() { return state; } };
}

test("洞府地图：open_map 初始化知识态并给出外沿、灵砂、工地与今日委托；只有外沿节点能进", () => {
  const h = harness();
  const m = h.go({ type: "open_map" });
  assert.equal(m.screen.kind, "map");
  assert.equal(m.state.phase, "map");
  assert.equal(m.screen.nodes.length, 30);
  assert.equal(m.screen.lit, 0);
  assert.equal(m.screen.materials, 0);
  assert.deepEqual(m.screen.built, []);
  assert.equal(m.screen.buildItems.length, BUILD_ITEMS.length);
  assert.ok(m.screen.frontier.includes("g3.mul.2x1"));
  assert.ok(m.screen.frontier.includes("g3.shape.rect"));
  assert.ok(!m.screen.frontier.includes("g3.mul.3x1")); // 需要先点亮 2x1
  assert.match(m.screen.objective, /今日委托/);
  assert.match(m.screen.buildGoal, /灵砂/);
  const statuses = new Map(m.screen.nodes.map((n) => [n.id, n.status]));
  assert.equal(statuses.get("g2.mul.table"), "默认");

  assert.throws(() => h.go({ type: "start", nodeId: "g3.mul.3x1" }), /node_not_available/);
  const s = h.go({ type: "start", nodeId: "g3.shape.rect" });
  assert.equal(s.screen.kind, "check_question");
  assert.equal(s.screen.nodeId, "g3.shape.rect");
  assert.equal(s.state.phase, "check");
});

test("地图自选闭环：点亮一块得 2 灵砂 → 回地图看到进度与题册 → 下一块可选", () => {
  const h = harness();
  h.go({ type: "open_map" });
  let r = h.go({ type: "start", nodeId: "g3.shape.rect" });
  for (let i = 0; i < 2; i++) {
    const it = itemOf(r.screen.itemId);
    r = h.go({ type: "answer", value: String(it.answer) });
  }
  assert.equal(r.screen.kind, "check_passed");
  assert.equal(r.screen.lit, 1);
  assert.equal(r.screen.materials, 2);
  assert.equal(r.state.world.materials, 2);
  const lit = r.events.find((e) => e.type === "node_lit");
  assert.equal(lit.materialsAwarded, MATERIAL_AWARDS.check_pass);
  assert.equal(lit.materialsTotal, 2);
  assert.equal(r.screen.action.type, "open_map");

  const back = h.go({ type: "open_map" });
  assert.equal(back.screen.kind, "map");
  assert.equal(back.screen.lit, 1);
  assert.equal(back.screen.materials, 2);
  assert.ok(back.screen.frontier.includes("g3.mul.2x1"));       // 2x1 还没亮，仍可去
  assert.ok(!back.screen.frontier.includes("g3.mul.3x1"));      // 3x1 还等着 2x1 先亮
  assert.equal(back.screen.nodes.find((n) => n.id === "g3.shape.rect").status, "已会");
  assert.ok(back.events.some((e) => e.type === "session_end" && e.reason === "early"));
  assert.equal(back.state.phase, "map");
});

test("灵砂与建造：答题/出题/过闸给灵砂；花灵砂建洞府与猫装备，立即可见，不能重复建、不够会被拦", () => {
  assert.equal(MATERIAL_AWARDS.check_pass, 2);
  assert.equal(MATERIAL_AWARDS.gate_pass, 4);
  assert.equal(MATERIAL_AWARDS.authoring, 3);
  assert.equal(MATERIAL_AWARDS.remedy, 1);

  // 走完整一节课：讲清 + 出题 + 过闸 → 3 + 4 = 7 灵砂
  const h = harness();
  h.go({ type: "start" });
  h.go({ type: "answer", value: "27" });   // 试金石不过 → 进课
  h.go({ type: "teach_done" });
  for (const v of ["72", "144", "90", "72"]) h.go({ type: "answer", value: v });
  const node = map.nodes.find((n) => n.id === "g3.mul.2x1");
  h.go({ type: "choose", value: node.explain.correctIndex });
  const passed = h.go({ type: "author_l1", l1Id: "l1.1", choice: map.authoring.l1[0].correctIndex });
  assert.equal(passed.screen.kind, "check_passed");
  assert.equal(passed.state.world.materials, 7);
  assert.equal(passed.events.find((e) => e.type === "authoring_valid").materialsAwarded, 3);
  assert.equal(passed.events.find((e) => e.type === "node_lit" && e.via === "gate").materialsAwarded, 4);
  assert.equal(passed.screen.materials, 7);

  const m = h.go({ type: "open_map" });
  assert.equal(m.screen.book.length, 1);
  assert.equal(m.screen.book[0].author, "我");
  assert.ok(m.screen.buildItems.some((it) => it.id === "lamp" && it.cost === 4));

  // 建长明灯（4）→ 剩 3；立即可见
  const b1 = h.go({ type: "build", itemId: "lamp" });
  assert.equal(b1.screen.kind, "map");
  assert.equal(b1.screen.materials, 3);
  assert.deepEqual(b1.screen.built.map((x) => x.itemId), ["lamp"]);
  assert.match(b1.screen.notice, /长明灯/);
  assert.match(b1.screen.cat.text, /长明灯/);
  assert.equal(b1.screen.builtJustNow, "lamp");
  const wb = b1.events.find((e) => e.type === "world_build");
  assert.equal(wb.itemId, "lamp");
  assert.equal(wb.cost, 4);
  assert.equal(wb.materialsLeft, 3);
  // 不改变知识态与进度
  assert.equal(b1.state.nodes["g3.mul.2x1"].status, "已会");

  // 重复建：拒绝但不出错
  const rep = h.go({ type: "build", itemId: "lamp" });
  assert.equal(rep.screen.materials, 3);
  assert.match(rep.screen.notice, /已经建好/);
  // 灵砂不够：建暖炉（5）被拦
  const poor = h.go({ type: "build", itemId: "kettle" });
  assert.equal(poor.screen.materials, 3);
  assert.match(poor.screen.notice, /灵砂还不够/);
  assert.equal(poor.screen.built.length, 1);
});

test("补救答对也给 1 灵砂；建造不触及任何闸门字段", () => {
  const h = harness();
  h.go({ type: "start" });
  h.go({ type: "answer", value: "27" }); // 试金石不过 → 教具
  h.go({ type: "teach_done" });
  h.go({ type: "answer", value: "27" }); // 第一次错 → 提示
  h.go({ type: "retry" });
  const card = h.go({ type: "answer", value: "27" }); // 第二次错 → 卡点卡
  assert.equal(card.screen.kind, "stuck_card");
  h.go({ type: "start_remedy" });
  const res = h.go({ type: "answer", value: "40" }); // 补救题答错
  assert.equal(res.events.find((e) => e.type === "remedy_result").materialsAwarded, 0);
  // 另起一局答对补救题
  const h2 = harness();
  h2.go({ type: "start" });
  h2.go({ type: "answer", value: "27" });
  h2.go({ type: "teach_done" });
  h2.go({ type: "answer", value: "27" });
  h2.go({ type: "retry" });
  h2.go({ type: "answer", value: "27" });
  h2.go({ type: "start_remedy" });
  const rr = h2.go({ type: "answer", value: "42" }); // 6×7=42
  assert.equal(rr.screen.kind, "remedy_result");
  assert.equal(rr.screen.correct, true);
  assert.equal(rr.state.world.materials, 1);
  assert.equal(rr.events.find((e) => e.type === "remedy_result").materialsAwarded, 1);
  // 熟练线不产灵砂（只改倍率/夸奖）
  const h3 = harness();
  h3.go({ type: "start_sprint" });
  const fin = h3.go({ type: "fluency_timeout" });
  assert.equal(fin.state.world.materials, 0);
});
