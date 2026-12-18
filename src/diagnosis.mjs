// 卡点分诊（四路）与回溯探测规划：纯函数，不碰 DOM、不调大模型。
// 四路：concept 概念没懂 / translation 关系没转译 / fluency 算法没自动 / misread 漏读看错。

export const DEFAULT_BASELINE_MS = 12000;
export const SLOW_FACTOR = 2;
export const REMEDY_LIMIT_MS = 30000;
export const BACKTRACK_MAX_DEPTH = 2;

export const CATEGORY_LABELS = {
  concept: "概念没懂",
  translation: "关系没转译",
  fluency: "算法没自动",
  misread: "漏读看错",
};

export function median(nums) {
  const a = [...nums].filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 0).sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

export function updateRtBaseline(baseline, rtMs) {
  const samples = [...(baseline?.samples || []), rtMs].filter((n) => Number.isFinite(n) && n >= 0).slice(-30);
  return { samples, medianMs: median(samples) };
}

export function matchFingerprint(item, value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  for (const d of item.distractors || []) {
    if (Number(d.value) === n && d.fingerprint && d.fingerprint !== "unclassified") return d.fingerprint;
  }
  return null;
}

// 判定一条作答：返回 null（无需分诊）或分诊结果。
export function classifyAnswer({ item, value, correct, rtMs, baselineMs }) {
  const base = Number.isFinite(baselineMs) && baselineMs > 0 ? baselineMs : DEFAULT_BASELINE_MS;
  const rt = Number.isFinite(rtMs) && rtMs >= 0 ? rtMs : null;
  const slow = rt !== null && rt > base * SLOW_FACTOR;
  const fingerprintId = matchFingerprint(item, value);
  const wordy = !!(item.applied || item.transfer);

  if (correct) {
    if (slow) {
      return { category: "fluency", confidence: "high", fingerprintId: null, slow: true, wordy, baselineMs: base, thresholdMs: base * SLOW_FACTOR };
    }
    return null;
  }
  if (fingerprintId) {
    return { category: "concept", confidence: "high", fingerprintId, slow, wordy, baselineMs: base, thresholdMs: base * SLOW_FACTOR };
  }
  if (rt === null) {
    return { category: "concept", confidence: "low", fingerprintId: null, slow: false, wordy, baselineMs: base, thresholdMs: base * SLOW_FACTOR };
  }
  if (slow && wordy) {
    return { category: "translation", confidence: "high", fingerprintId: null, slow, wordy, baselineMs: base, thresholdMs: base * SLOW_FACTOR };
  }
  if (!slow) {
    return { category: "misread", confidence: "medium", fingerprintId: null, slow, wordy, baselineMs: base, thresholdMs: base * SLOW_FACTOR };
  }
  // 又错又慢、没有指纹、也不是文字题：多半是概念没懂，但没有指纹佐证 → 低置信，只发卡点卡，不回溯
  return { category: "concept", confidence: "low", fingerprintId: null, slow, wordy, baselineMs: base, thresholdMs: base * SLOW_FACTOR };
}

// 沿前置依赖边回溯：最多 maxDepth 层、找到第一个有题的前置节点就停（每次只探 1 题）。
export function planBacktrack(content, nodeId, { maxDepth = BACKTRACK_MAX_DEPTH } = {}) {
  const pre = new Map();
  for (const e of content.edges || []) {
    if (!pre.has(e.to)) pre.set(e.to, []);
    pre.get(e.to).push(e.from);
  }
  const seen = new Set([nodeId]);
  let frontier = (pre.get(nodeId) || []).map((id) => ({ id, depth: 1 }));
  while (frontier.length) {
    const next = [];
    for (const { id, depth } of frontier) {
      if (depth > maxDepth || seen.has(id)) continue;
      seen.add(id);
      const items = (content.items || []).filter((i) => i.nodeId === id);
      const pick = items.find((i) => i.kind === "practice") || items[0];
      if (pick) return { targetNodeId: id, depth, itemId: pick.id };
      if (depth < maxDepth) {
        for (const p of pre.get(id) || []) next.push({ id: p, depth: depth + 1 });
      }
    }
    frontier = next;
  }
  return null;
}

export function cardMessage(category, { nodeTitle, gapTitle } = {}) {
  switch (category) {
    case "concept": return gapTitle
      ? `不是你不会，是「${gapTitle}」这一步还没分清。`
      : `不是你不会，是「${nodeTitle || "这一块"}」这一步还没分清。`;
    case "translation": return "题目的意思还没换成算式，我们再读一遍题。";
    case "misread": return "题没看漏吧？我们再仔细看一眼题目。";
    case "fluency": return "方法你已经会了，只是还不太熟，多算几次就快了。";
    default: return "这里卡了一下，先看看小提示。";
  }
}

export function triageEvidence({ category, confidence, fingerprintId, slow, wordy, rtMs, baselineMs, thresholdMs }) {
  const cat = CATEGORY_LABELS[category] || category;
  const conf = confidence === "high" ? "高" : confidence === "medium" ? "中" : "低";
  const fp = fingerprintId ? ` 命中指纹 ${fingerprintId}` : " 未命中指纹";
  const t = Number.isFinite(rtMs) ? `${(rtMs / 1000).toFixed(1)}s` : "—";
  const b = Number.isFinite(baselineMs) ? `${(baselineMs / 1000).toFixed(1)}s` : "—";
  const tag = slow ? "慢" : "快";
  return `${cat}（置信${conf}）｜${fp}｜用时 ${t} / 基线 ${b}（${tag}${wordy ? "·文字题" : ""}）`;
}
