// 出题校验：L2 条件卡拼装由规则求解器判定（能解 / 答案唯一 / 至少两步 / 数值合理）。
// 绝不经过大模型。返回 { ok:true, entry } 或 { ok:false, code, reason }。
import { solveWith } from "./solver.mjs";

const num = (v) => (typeof v === "number" ? v : Number(v));

export function validateL2(l2, payload) {
  const fail = (code, reason) => ({ ok: false, code, reason });
  if (!l2 || !payload) return fail("missing_cards", "先选好情境、数量卡和问句，再交题。");

  const situation = (l2.situations || []).find((s) => s.id === payload.situationId);
  const question = (l2.questionCards || []).find((q) => q.id === payload.questionCardId);
  const allQ = l2.quantityCards || [];
  const ids = Array.isArray(payload.quantityCardIds) ? payload.quantityCardIds : [];
  const selected = ids.map((id) => allQ.find((c) => c.id === id)).filter(Boolean);
  if (!situation || !question || selected.length === 0 || selected.length !== ids.length) {
    return fail("missing_cards", "先选好情境、数量卡和问句，再交题。");
  }

  const overrides = payload.values && typeof payload.values === "object" ? payload.values : {};
  // 1) 能解：问句用到的每个字母都得有数量卡
  const provided = new Map();       // var -> value from first card / override
  const conflicts = [];             // [var, v1, v2, ...]
  const varValues = new Map();      // var -> [values...]
  for (const c of selected) {
    const v = overrides[c.var] !== undefined ? num(overrides[c.var]) : num(c.value);
    if (!varValues.has(c.var)) varValues.set(c.var, []);
    varValues.get(c.var).push({ cardId: c.id, value: v });
  }
  for (const [k, list] of varValues) {
    const uniq = [...new Set(list.map((x) => x.value))];
    if (uniq.length > 1) conflicts.push([k, ...uniq]);
    provided.set(k, list[0].value);
  }

  const missing = (question.uses || []).filter((v) => !provided.has(v));
  if (missing.length) {
    const names = missing.map((v) => {
      const sample = allQ.find((c) => c.var === v);
      return sample ? `「${sample.text.replace(/[0-9]+/g, "□")}」` : v;
    });
    return fail("missing_condition", `缺条件：问句还用到了 ${missing.join("、")}，需要补上对应的数量卡（${names.join("、")}）。`);
  }

  // 2) 答案唯一：同一个数量不能同时给出两个不同的数
  if (conflicts.length) {
    const [k, ...vals] = conflicts[0];
    return fail("not_unique", `不唯一：同一个数量（${k}）同时出现了 ${vals.join(" 和 ")} 两个不同的数，只留一张数量卡。`);
  }

  // 3) 数值合理：数量必须是 1–999 的整数
  for (const [k, v] of provided) {
    if (!Number.isFinite(v) || !Number.isInteger(v) || v < 1 || v > 999) {
      return fail("bad_numbers", `数值不合理：数量 ${k} 要填 1–999 的整数（现在是 ${v}）。`);
    }
  }

  // 4) 能算出来
  const answer = solveWith(question.expr, Object.fromEntries(provided));
  if (!Number.isFinite(answer)) return fail("unsolvable", "条件冲突或除数不能为 0，这道题算不出来，改一个数字或换张卡。");
  if (answer <= 0) return fail("bad_numbers", `数值不合理：算出来是 ${answer}，结果得是正数。换个问法或改数字。`);
  if (answer > 1_000_000) return fail("bad_numbers", "数值不合理：结果太大了（要贴近三年级能算的数），改小一点。");

  // 5) 至少两步或一次条件转换
  if (!(Number(question.steps) >= 2)) {
    return fail("too_simple", "太简单：这道题一步就算完了（至少两步，或让条件转一次弯）。换一张问句卡或改条件。");
  }

  return {
    ok: true,
    entry: {
      kind: "L2", situationId: situation.id, situationText: situation.text,
      quantityCardIds: selected.map((c) => c.id), quantityTexts: selected.map((c) => c.text),
      questionCardId: question.id, questionText: question.text,
      values: Object.fromEntries(provided), expr: question.expr, answer, steps: question.steps,
      text: `${selected.map((c) => c.text).join("，")}，${question.text}（答：${answer}）`,
    },
  };
}
