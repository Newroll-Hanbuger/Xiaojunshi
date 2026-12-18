// 熟练线（计算自动化）规则：每日 3 分钟额度、90 秒冲刺、30 秒/题数感玩法、倍率与猫的夸奖。
// 熟练线永不设闸：这里的读数只写进 today.multiplier / fluencyLog / 事件，不改节点状态、不改闸门判定。

export const DAILY_FITNESS_LIMIT_MS = 180000; // 每日 3 分钟硬上限
export const SPRINT_MS = 90000;               // 90 秒速算冲刺
export const SENSE_ITEM_MS = 30000;           // 数感一题占 30 秒额度（每日最多 6 题）
export const MIN_FITNESS_SLOT_MS = 30000;     // 剩余不足 30 秒即收起入口

export function dayKey(now) {
  return new Date(now).toISOString().slice(0, 10);
}

export function remainingFitnessMs(today) {
  const used = Number(today?.fitnessMs) || 0;
  return Math.max(0, DAILY_FITNESS_LIMIT_MS - Math.min(DAILY_FITNESS_LIMIT_MS, Math.max(0, used)));
}

export function sprintMultiplier(streakMax) {
  const n = Math.max(0, Math.min(4, Number(streakMax) || 0));
  return Math.round((1 + n * 0.25) * 100) / 100; // 1 → 1.25 → 1.5 → 1.75 → 2（封顶 ×2）
}

export function praiseFor(mode, { correct = false, streakMax = 0 } = {}) {
  if (mode === "sprint") {
    if (streakMax >= 6) return "金满仓：这手速，氪金都买不到！";
    if (streakMax >= 3) return "金满仓：稳！手感来了。";
    return "金满仓：手热了，明天继续。";
  }
  if (correct) return "金满仓：原来数还能这么看，学到了！";
  return "金满仓：差一点，记住这个套路就是赚到。";
}
