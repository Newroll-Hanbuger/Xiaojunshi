// 橘猫金满仓：脚本化台词带 + 可教知识态（离线可跑，不接大模型，不碰数学判定）。
// 规则：没教/半懂 → 试做孩子的题会翻车并请教；教过 → 才会答对。

export const CAT_LINES = {
  opening: [
    "军师！我是金满仓，家里有矿，氪金派来的。",
    "数学嘛……我是真不行，看到数字就头晕。",
    "所以这一路我出钱出装备，你出脑子——缺你这位军师！",
  ],
  taught: [
    "听你这么一讲，我好像懂了一半！",
    "原来是这样……脑子里的雾散了一点。",
    "嗯嗯，关键那句我先记下了。",
  ],
  flip_ask: [
    "你出的这题我试了……翻车了，军师教教我！",
    "我照着做了一遍，怎么算出来不对？求军师指点！",
    "氪金买得到装备，买不到心眼……这题我是真不会，教教我。",
  ],
  collect: [
    "这块我学会了！军师真稳。",
    "收下了！我金满仓又学会一块。",
    "原来如此，这块图我记牢了！",
  ],
  settle: [
    "今天先到这儿，军师辛苦了。",
    "收工！明天我还等你带我。",
    "这节就到这，我回去慢慢消化。",
  ],
  praise: [
    "漂亮！这手速我给满分。",
    "军师厉害，我就在后面喊加油。",
    "稳得很！氪金都买不来这手感。",
  ],
};

export const CAT_KEYS = ["opening", "taught", "flip_ask", "collect", "settle", "praise"];
export const KNOWLEDGE_STATES = ["没教", "半懂", "教过"];

export function createCatState() {
  return { taught: {}, knowledge: {}, count: {}, openingSeen: false };
}

export function ensureCat(cat) {
  const c = cat && typeof cat === "object" ? cat : createCatState();
  if (!c.taught || typeof c.taught !== "object") c.taught = {};
  if (!c.knowledge || typeof c.knowledge !== "object") c.knowledge = {};
  if (!c.count || typeof c.count !== "object") c.count = {};
  if (typeof c.openingSeen !== "boolean") c.openingSeen = false;
  return c;
}

export function knowledgeOf(cat, nodeId) {
  const v = ensureCat(cat).knowledge[nodeId];
  return KNOWLEDGE_STATES.includes(v) ? v : "没教";
}

export function setKnowledge(cat, nodeId, state) {
  const c = ensureCat(cat);
  if (KNOWLEDGE_STATES.includes(state)) c.knowledge[nodeId] = state;
  return c.knowledge[nodeId];
}

// 台词轮换：同一事件按变体顺序循环，不连续重复；循环完才回到第一句。
export function nextLine(cat, key, ctx = {}) {
  const c = ensureCat(cat);
  const bank = CAT_LINES[key] || [];
  if (!bank.length) return { key, index: 0, text: "", knowledge: ctx.knowledge ?? null };
  const idx = (Number(c.count[key]) || 0) % bank.length;
  c.count[key] = idx + 1;
  let text = bank[idx];
  for (const [k, v] of Object.entries(ctx)) text = text.split(`{${k}}`).join(String(v));
  return { key, index: idx, text, knowledge: ctx.knowledge ?? null };
}

// 猫试做孩子出的题：没教 / 半懂 → 必翻车；只有「教过」才会答对。
export function catTryAnswer(cat, nodeId) {
  return { correct: knowledgeOf(cat, nodeId) === "教过" };
}
