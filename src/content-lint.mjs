// 内容体检 linter：每次加载前跑，任何一项不过就拒载。
import { solveExpr } from "./solver.mjs";

export const BANDS = ["二下", "三上", "三下", "四上"];
const CARD_FIELDS = ["definition", "skill", "example", "misconceptions", "variationTypes", "boundaryCase"];
const NON_EMPTY_VALUES = (v) => v !== undefined && v !== null && v !== "" && (!Array.isArray(v) || v.length > 0);

export function lintContent(content) {
  const errors = [];
  const err = (code, detail) => errors.push({ code, detail: detail ?? "" });

  if (!content || typeof content !== "object") { err("bad_content"); return { ok: false, errors }; }

  // 节点卡
  const nodeIds = new Set();
  if (!Array.isArray(content.nodes) || content.nodes.length < 28 || content.nodes.length > 34) {
    err("node_count", `节点数 ${content.nodes?.length}`);
  }
  for (const n of content.nodes || []) {
    if (!n || !n.id) { err("node_field_missing", "id"); continue; }
    if (nodeIds.has(n.id)) err("dup_id", n.id);
    nodeIds.add(n.id);
    if (!n.title || !n.band) err("node_field_missing", n.id);
    if (!BANDS.includes(n.band)) err("bad_band", `${n.id}:${n.band}`);
    for (const f of CARD_FIELDS) {
      if (!NON_EMPTY_VALUES(n.card?.[f])) err("card_missing", `${n.id}.${f}`);
    }
  }

  // 依赖边
  for (const e of content.edges || []) {
    if (!nodeIds.has(e.from) || !nodeIds.has(e.to)) err("edge_unknown_node", `${e.from}->${e.to}`);
    if (e.from === e.to) err("cycle", `${e.from} 自环`);
    if (!e.why) err("edge_no_why", `${e.from}->${e.to}`);
  }
  {
    const adj = new Map([...nodeIds].map((id) => [id, []]));
    for (const e of content.edges || []) if (adj.has(e.from) && adj.has(e.to)) adj.get(e.from).push(e.to);
    const color = new Map();
    let hasCycle = false;
    const dfs = (u) => {
      color.set(u, 1);
      for (const v of adj.get(u) || []) {
        if (color.get(v) === 1) hasCycle = true;
        else if (!color.get(v)) dfs(v);
      }
      color.set(u, 2);
    };
    for (const id of nodeIds) if (!color.get(id)) dfs(id);
    if (hasCycle) err("cycle", "依赖边成环");
  }

  // 误概念指纹
  const fpIds = new Set();
  for (const f of content.fingerprints || []) {
    if (!f || !f.id) { err("fingerprint_field_missing", "id"); continue; }
    if (fpIds.has(f.id)) err("dup_id", f.id);
    fpIds.add(f.id);
    if (!nodeIds.has(f.nodeId)) err("fingerprint_unknown_node", f.id);
    const ex = f.explain;
    if (!ex || !Array.isArray(ex.options) || ex.options.length < 3 || !Number.isInteger(ex.correctIndex) || ex.correctIndex < 0 || ex.correctIndex >= ex.options.length) {
      err("fingerprint_explain", f.id);
    }
  }

  // 题目
  const itemIds = new Set();
  for (const it of content.items || []) {
    if (!it || !it.id) { err("item_field_missing", "id"); continue; }
    if (itemIds.has(it.id)) err("dup_id", it.id);
    itemIds.add(it.id);
    if (!nodeIds.has(it.nodeId)) err("item_unknown_node", it.id);
    if (!it.prompt) err("item_field_missing", `${it.id}.prompt`);
    if (typeof it.answer !== "number" || !Number.isFinite(it.answer)) { err("answer_not_number", it.id); continue; }
    const solved = solveExpr(it.expr);
    if (!Number.isFinite(solved)) err("expr_invalid", it.id);
    else if (Math.abs(solved - it.answer) > 1e-9) err("answer_mismatch", `${it.id}: expr=${solved} answer=${it.answer}`);
    for (const d of it.distractors || []) {
      if (d.fingerprint !== "unclassified" && !fpIds.has(d.fingerprint)) err("distractor_unknown_fingerprint", `${it.id}:${d.fingerprint}`);
      if (Number(d.value) === it.answer) err("distractor_equals_answer", it.id);
    }
  }

  // 起步配置与出题配置（content/2 起）：零摸底起步 + 每块试金石，不再有开局摸底
  if (content.schema === "content/2") {
    for (const n of content.nodes || []) {
      const x = n.explain;
      if (!x || typeof x.prompt !== "string" || !x.prompt || !Array.isArray(x.options) || x.options.length < 3
          || !Number.isInteger(x.correctIndex) || x.correctIndex < 0 || x.correctIndex >= x.options.length
          || new Set(x.options).size !== x.options.length) {
        err("explain_missing", n.id);
      }
    }
    const e = content.entry;
    if (!e || !e.startNodeId || !e.startBand || !Array.isArray(e.assumedBands)) err("entry_missing");
    else {
      if (!nodeIds.has(e.startNodeId)) err("entry_unknown_node", e.startNodeId);
      const sn = (content.nodes || []).find((n) => n.id === e.startNodeId);
      if (sn && sn.band !== e.startBand) err("entry_bad_band", `${e.startNodeId}:${e.startBand}`);
      if (!BANDS.includes(e.startBand)) err("entry_bad_band", e.startBand);
      for (const b of e.assumedBands) if (!BANDS.includes(b)) err("entry_bad_band", b);
      if (e.assumedBands.includes(e.startBand)) err("entry_bad_band", `assumed:${e.startBand}`);
    }
    const a = content.authoring;
    if (!a || !Array.isArray(a.l1) || a.l1.length < 1) err("authoring_l1_missing");
    if (!a || !a.l2 || !Array.isArray(a.l2.questionCards) || a.l2.questionCards.length < 1 || !Array.isArray(a.l2.quantityCards)) err("authoring_l2_missing");
    const f = content.fluency;
    if (!f || !f.sprint || !Array.isArray(f.sprint.items) || f.sprint.items.length < 10
        || !f.sense || !Array.isArray(f.sense.puzzles) || f.sense.puzzles.length < 6) {
      err("fluency_missing");
    } else {
      for (const it of f.sprint.items) {
        if (!it || !it.id || !it.prompt || typeof it.answer !== "number" || !Number.isFinite(it.answer)) err("fluency_item_bad", it && it.id);
      }
      for (const p of f.sense.puzzles) {
        if (!p || !p.id || !p.kindLabel || !p.prompt || typeof p.answer !== "number" || !p.explain) err("fluency_puzzle_bad", p && p.id);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
