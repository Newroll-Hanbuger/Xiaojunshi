import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { lintContent } from "../src/content-lint.mjs";
import { solveExpr } from "../src/solver.mjs";

const map = JSON.parse(fs.readFileSync(new URL("../content/map.json", import.meta.url), "utf8"));

test("地图入库体检通过：28–34 节点、四个年级带、边无环、题目可解且唯一", () => {
  const r = lintContent(map);
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
  assert.ok(map.nodes.length >= 28 && map.nodes.length <= 34, "节点数 " + map.nodes.length);
  const bands = new Set(map.nodes.map((n) => n.band));
  for (const b of ["二下", "三上", "三下", "四上"]) assert.ok(bands.has(b), b);
  assert.ok(map.edges.length >= 25, "边数 " + map.edges.length);
  assert.ok(map.fingerprints.length >= 4, "指纹数");
  assert.ok(map.items.length >= 100, "题目数 " + map.items.length);
  // 独立核对：48 + 27 = 75（已知好值）
  const it = map.items.find((i) => i.expr === "48 + 27" && i.nodeId === "g2.addsub.1000");
  assert.ok(it);
  assert.equal(it.answer, 75);
  assert.equal(it.distractors[0].fingerprint, "fp.add.nocarry");
});

test("红队坏内容：逐条被 linter 拦下", () => {
  const clone = () => structuredClone(map);
  const codes = (c) => lintContent(c).errors.map((e) => e.code);
  let c;

  c = clone(); c.items[0].answer += 1;
  assert.ok(codes(c).includes("answer_mismatch"), "答案对不上");

  c = clone(); delete c.nodes[0].card.boundaryCase;
  assert.ok(codes(c).includes("card_missing"), "卡片缺字段");

  c = clone(); { const e = c.edges[0]; c.edges.push({ from: e.to, to: e.from, why: "造环" }); }
  assert.ok(codes(c).includes("cycle"), "依赖成环");

  c = clone(); c.edges.push({ from: "no.such.node", to: c.nodes[0].id, why: "悬空" });
  assert.ok(codes(c).includes("edge_unknown_node"), "悬空边");

  c = clone(); c.items[0].distractors = [{ value: 1, fingerprint: "fp.nope" }];
  assert.ok(codes(c).includes("distractor_unknown_fingerprint"), "干扰项挂到未登记指纹");

  c = clone(); c.items.push({ ...c.items[0] });
  assert.ok(codes(c).includes("dup_id"), "重复 id");

  c = clone(); c.nodes = c.nodes.slice(0, 10);
  assert.ok(codes(c).includes("node_count"), "节点数不足");

  c = clone(); c.items[0].answer = "75";
  assert.ok(codes(c).includes("answer_not_number"), "答案不是数字");
});

test("起步配置红队：entry 缺失、起点不存在、假设带与本带重叠都被拒", () => {
  const codes = (c) => lintContent(c).errors.map((e) => e.code);
  let c = structuredClone(map); delete c.entry;
  assert.ok(codes(c).includes("entry_missing"));
  c = structuredClone(map); c.entry.startNodeId = "no.such.node";
  assert.ok(codes(c).includes("entry_unknown_node"));
  c = structuredClone(map); c.entry.assumedBands = ["二下", "三上"];
  assert.ok(codes(c).includes("entry_bad_band"));
});

test("讲清题红队：缺 explain、选项重复、correctIndex 越界都被拒", () => {
  const codes = (c) => lintContent(c).errors.map((e) => e.code);
  let c = structuredClone(map); delete c.nodes[0].explain;
  assert.ok(codes(c).includes("explain_missing"));
  c = structuredClone(map); c.nodes[0].explain.options = ["甲", "甲", "乙"];
  assert.ok(codes(c).includes("explain_missing"));
  c = structuredClone(map); c.nodes[0].explain.correctIndex = 9;
  assert.ok(codes(c).includes("explain_missing"));
});

test("熟练线内容红队：缺 fluency、冲刺题答案非数字、数感题缺解释都被拒", () => {
  const codes = (c) => lintContent(c).errors.map((e) => e.code);
  let c = structuredClone(map); delete c.fluency;
  assert.ok(codes(c).includes("fluency_missing"));
  c = structuredClone(map); c.fluency.sprint.items[0].answer = "56";
  assert.ok(codes(c).includes("fluency_item_bad"));
  c = structuredClone(map); delete c.fluency.sense.puzzles[0].explain;
  assert.ok(codes(c).includes("fluency_puzzle_bad"));
});
