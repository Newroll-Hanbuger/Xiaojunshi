// 生成 content/map.json：30 个节点卡、依赖边、误概念指纹、120 道可求解题、开图关与出题配置。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { solveExpr } from "../src/solver.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const N = [
  ["g2.mul.table", "表内乘法（乘法口诀）", "二下", "数与运算", [], "用乘法口诀算 1–9 的乘法", "看到 a×b 立刻说出口诀和积", "6×7：六七四十二", "把 3×4 算成 3+4", "直接算|填因数|解决简单问题", "0 和 1 的乘法、口诀规律"],
  ["g2.div.table", "表内除法（用口诀求商）", "二下", "数与运算", ["g2.mul.table"], "除法是乘法的逆运算", "用口诀求商", "42÷6=7，想六七四十二", "口诀背反、商和除数弄混", "直接算|填空|平均分", "表内整除，不带余数"],
  ["g2.addsub.1000", "千以内加减法（进位退位）", "二下", "数与运算", [], "三位数加减，相同数位对齐", "连续进位与退位", "48+27=75", "忘记进位、退位后十位没减 1", "直接算|竖式改错|解决问题", "中间有 0 的退位"],
  ["g2.unit.length", "长度单位（米/分米/厘米）", "二下", "图形与几何", [], "1 米=10 分米=100 厘米", "长度单位换算", "2 米=200 厘米", "进率记成 10", "换算|比大小|估长度", "复名数换算"],
  ["g2.angle.basic", "角与直角", "二下", "图形与几何", [], "直角是 90°，比直角小是锐角、大是钝角", "辨认直角、锐角、钝角", "三角尺上有一个直角", "角的大小和边的长短混淆", "认角|比大小", "角的大小只看张口"],
  ["g3.mul.2x1", "两位数乘一位数（进位）", "三上", "数与运算", ["g2.mul.table", "g2.addsub.1000"], "两位数乘一位数，从个位乘起、满几十进几", "进位乘法", "24×3=72", "忘记加进位", "直接算|竖式|解决问题", "个位乘积满十"],
  ["g3.mul.3x1", "三位数乘一位数", "三上", "数与运算", ["g3.mul.2x1"], "三位数乘一位数，注意中间、末尾有 0", "连续进位", "128×4=512", "中间 0 漏乘", "直接算|改错|解决问题", "中间有 0 的乘法"],
  ["g3.addsub.10000", "万以内加减法", "三上", "数与运算", ["g2.addsub.1000"], "四位数加减，连续进位与退位", "连续进位、连续退位", "345+287=632", "忘记退位", "直接算|验算|解决问题", "连续退位"],
  ["g3.time", "时、分、秒", "三上", "量与计量", ["g2.addsub.1000"], "1 时=60 分，1 分=60 秒", "时间单位换算与经过时间", "2 时=120 分", "进率当成 100", "换算|经过时间|比较", "跨整点的经过时间"],
  ["g3.measure", "测量（毫米/分米/千米/吨）", "三上", "量与计量", ["g2.unit.length"], "新增长度与质量单位及进率", "单位换算", "3 千米=3000 米", "千米与米的进率弄错", "换算|选单位|估测", "吨与千克"],
  ["g3.bei", "倍的认识", "三上", "数与运算", ["g2.mul.table", "g2.div.table"], "求一个数的几倍用乘法；求一个数是另一个数的几倍用除法", "先找标准量", "6 的 4 倍是 24", "把「倍」当成加", "求几倍|求倍数|解决问题", "分清谁是标准量"],
  ["g3.shape.rect", "长方形与正方形（周长）", "三上", "图形与几何", ["g2.unit.length", "g2.angle.basic"], "长方形对边相等，正方形四边相等；周长是一周的长度", "周长公式", "(8+5)×2=26", "只算长加宽，忘了乘 2", "直接算|逆求边长|解决问题", "已知周长求边长"],
  ["g3.frac.initial", "分数的初步认识", "三上", "数与运算", ["g2.div.table"], "平均分才有分数；认识几分之一、几分之几", "认分母分子、同分母比大小", "3/8 里有 3 个 1/8", "分母越大分数越大", "认分数|比大小|简单加减", "必须平均分"],
  ["g3.div.1", "除数是一位数的除法", "三下", "数与运算", ["g2.div.table", "g3.mul.2x1"], "从高位除起，余数要比除数小", "竖式除法", "84÷4=21", "商的数位对错、漏写 0", "直接算|余数|解决问题", "商中间有 0"],
  ["g3.mul.2x2", "两位数乘两位数", "三下", "数与运算", ["g3.mul.2x1", "g3.addsub.10000"], "拆成两次乘，再相加", "竖式第二层要错位", "23×14=322", "第二层没有错位", "直接算|估算|解决问题", "进位叠加"],
  ["g3.area", "面积（长方形、正方形面积）", "三下", "图形与几何", ["g3.shape.rect", "g3.mul.2x2", "g2.unit.length"], "面积=长×宽；周长是一周的长度", "面积公式与面积单位", "8×6=48 平方厘米", "周长面积弄混", "直接算|单位换算|解决问题", "面积单位进率是 100"],
  ["g3.year.month.day", "年、月、日", "三下", "量与计量", ["g3.time", "g2.addsub.1000"], "大月 31 天、小月 30 天，二月分平闰", "平闰年判断与 24 时计时", "闰年二月 29 天", "把二月固定 28 天", "判断闰年|算天数|经过时间", "整百年要能被 400 整除"],
  ["g3.decimal.initial", "小数的初步认识", "三下", "数与运算", ["g3.frac.initial"], "一位小数表示十分之几", "一位小数读写、比较与加减", "0.3+0.4=0.7", "小数点没对齐", "读写|比较|加减", "小数进位到 1"],
  ["g3.stats", "复式统计表", "三下", "统计与概率", ["g2.addsub.1000"], "把两组数据合并整理在一张表里", "读表、求合计数", "两组人数相加", "看错行列", "读表|求合计|解决问题", "合计与总计"],
  ["g3.dir", "位置与方向", "三下", "图形与几何", ["g2.angle.basic"], "东、南、西、北与东南等八个方向；地图上北下南", "辨认方向", "早晨面向太阳，前面是东", "方向与朝向混淆", "认方向|看图找位置", "相对方向"],
  ["g3.combo", "搭配与集合", "三下", "数与代数", ["g2.mul.table"], "搭配用乘法计数，集合用重叠部分", "有序思考，不重不漏", "3 件上衣 2 条裤子共 6 种搭配", "重复或遗漏", "搭配计数|集合重叠", "有序不重不漏"],
  ["g4.mul.3x2", "三位数乘两位数", "四上", "数与运算", ["g3.mul.2x2", "g3.mul.3x1"], "三位数乘两位数，分两层乘再相加", "竖式对齐与进位", "234×12=2808", "第二层错位", "直接算|估算|解决问题", "末尾有 0"],
  ["g4.div.2", "除数是两位数的除法", "四上", "数与运算", ["g3.div.1", "g3.mul.2x2"], "把除数看作整十数试商，再调商", "试商与调商", "780÷26=30", "商的位置写错", "直接算|余数|解决问题", "调商"],
  ["g4.large.num", "大数的认识", "四上", "数与运算", ["g3.addsub.10000"], "亿以内、亿以上的计数单位与读法", "数位顺序表与改写", "1 亿=10000 万", "数位错位", "读写|改写|比大小", "四舍五入求近似数"],
  ["g4.line", "线与角", "四上", "图形与几何", ["g3.measure", "g2.angle.basic"], "线段、射线、直线；角的度量", "量角器与角的度数", "平角 180°、周角 360°", "量角看错内外圈刻度", "认线|算角度|量角", "0 刻度线要对齐一条边"],
  ["g4.quad", "平行四边形与梯形", "四上", "图形与几何", ["g4.line", "g3.shape.rect"], "两组对边分别平行的是平行四边形；只有一组的是梯形", "辨认图形与画高", "平行四边形有两组对边平行", "把梯形当成平行四边形", "辨认|画高", "正方形、长方形是特殊的平行四边形"],
  ["g4.par", "平行与垂直", "四上", "图形与几何", ["g4.line"], "同一平面内两条直线的位置关系", "辨认平行与垂直", "垂直相交成 90°", "相交与垂直混淆", "辨认|画垂线", "必须在同一平面内"],
  ["g4.calc.law", "运算律", "四上", "数与运算", ["g3.mul.2x2", "g3.addsub.10000"], "加法交换、结合；乘法交换、结合、分配", "凑整简算", "25×4=100，125×8=1000", "分配律漏乘", "简算|填空|判断", "减法和除法没有交换律"],
  ["g4.decimal.meaning", "小数的意义与性质", "四上", "数与运算", ["g3.decimal.initial", "g3.frac.initial"], "小数的计数单位与性质", "理解计数单位、比较大小与改写", "0.25 里有 25 个 0.01", "小数位数多就认为数大", "意义|比较|改写", "末尾添 0 大小不变"],
  ["g4.stat", "条形统计图", "四上", "统计与概率", ["g3.stats"], "用直条的长短表示数量的多少", "读图、比较与求合计", "直条越长数量越多", "看错一格代表几", "读图|求合计|提问", "一格表示多个单位"],
];

const ITEMS = {
  "g2.mul.table": [["p", "6 × 7 = ?", "6*7"], ["p", "8 × 9 = ?", "8*9"], ["v", "9 × 4 = ?", "9*4"], ["v", "一盒彩笔有 6 支，4 盒一共有多少支？", "6*4", { transfer: true, applied: true }]],
  "g2.div.table": [["p", "42 ÷ 6 = ?", "42/6"], ["p", "56 ÷ 7 = ?", "56/7"], ["v", "36 ÷ 4 = ?", "36/4"], ["v", "把 24 个苹果平均分给 4 人，每人几个？", "24/4", { transfer: true, applied: true }]],
  "g2.addsub.1000": [["p", "48 + 27 = ?", "48 + 27", { d: [65, "fp.add.nocarry"] }], ["p", "83 - 36 = ?", "83 - 36"], ["v", "56 + 38 = ?", "56 + 38"], ["v", "图书角有 85 本书，借走 29 本，还剩多少本？", "85 - 29", { transfer: true, applied: true }]],
  "g2.unit.length": [["p", "2 米 = ( ) 厘米", "2*100"], ["p", "1 米 = ( ) 分米", "1*10"], ["v", "30 分米 = ( ) 米", "30/10"], ["v", "课桌高 7 分米，合 ( ) 厘米", "7*10", { transfer: true }]],
  "g2.angle.basic": [["p", "直角是（ ）度。", "90"], ["p", "三角尺上有（ ）个直角。", "1"], ["v", "一个角比直角小，它是锐角。是锐角写 1，不是写 0。", "1"], ["v", "钟面上 3 时整，时针和分针成直角，这个角是（ ）度。", "90", { transfer: true }]],
  "g3.mul.2x1": [["p", "24 × 3 = ?", "24*3", { d: [27, "fp.mul.as.add"] }], ["p", "36 × 4 = ?", "36*4"], ["v", "18 × 5 = ?", "18*5"], ["v", "每箱牛奶 24 瓶，3 箱一共多少瓶？", "24*3", { transfer: true, applied: true }]],
  "g3.mul.3x1": [["p", "128 × 4 = ?", "128*4"], ["p", "205 × 3 = ?", "205*3"], ["v", "132 × 3 = ?", "132*3"], ["v", "一列火车每小时行 128 千米，4 小时行多少千米？", "128*4", { transfer: true, applied: true }]],
  "g3.addsub.10000": [["p", "345 + 287 = ?", "345+287"], ["p", "700 - 358 = ?", "700-358"], ["v", "456 + 378 = ?", "456+378"], ["v", "学校有图书 800 本，借出 356 本，还剩多少本？", "800-356", { transfer: true, applied: true }]],
  "g3.time": [["p", "2 时 = ( ) 分", "2*60"], ["p", "1 分 = ( ) 秒", "60"], ["v", "3 分 = ( ) 秒", "3*60"], ["v", "小明 7:30 出门，7:45 到校，路上用了（ ）分钟。", "15", { transfer: true }]],
  "g3.measure": [["p", "3 千米 = ( ) 米", "3*1000"], ["p", "2 吨 = ( ) 千克", "2*1000"], ["v", "5 分米 = ( ) 毫米", "5*100"], ["v", "一枚硬币厚约 2 毫米，5 枚叠起来厚（ ）毫米。", "2*5", { transfer: true }]],
  "g3.bei": [["p", "8 的 3 倍是多少？", "8*3"], ["p", "24 是 6 的几倍？", "24/6"], ["v", "7 的 5 倍是多少？", "7*5"], ["v", "红花有 6 朵，黄花朵数是红花的 4 倍，黄花有多少朵？", "6*4", { transfer: true, applied: true }]],
  "g3.shape.rect": [["p", "长 8 厘米、宽 5 厘米的长方形，周长是多少厘米？", "(8+5)*2", { d: [13, "fp.rect.one.side"] }], ["p", "边长 6 厘米的正方形，周长是多少厘米？", "6*4"], ["v", "长 10 米、宽 4 米的长方形，周长是多少米？", "(10+4)*2"], ["v", "长方形花坛长 9 米、宽 6 米，四周围一圈篱笆，篱笆长多少米？", "(9+6)*2", { transfer: true, applied: true }]],
  "g3.frac.initial": [["p", "3/8 里有几个 1/8？（写分子）", "3"], ["p", "把一张纸平均分成 5 份，每份是它的几分之一？写分母。", "5"], ["v", "5/9 里有几个 1/9？", "5"], ["v", "一块蛋糕平均分给 4 人，每人分得它的四分之一。分母是几？", "4", { transfer: true }]],
  "g3.div.1": [["p", "84 ÷ 4 = ?", "84/4"], ["p", "96 ÷ 3 = ?", "96/3"], ["v", "72 ÷ 6 = ?", "72/6"], ["v", "把 84 本书平均分给 4 个班，每班分到多少本？", "84/4", { transfer: true, applied: true }]],
  "g3.mul.2x2": [["p", "23 × 14 = ?", "23*14"], ["p", "32 × 21 = ?", "32*21"], ["v", "12 × 43 = ?", "12*43"], ["v", "每排 23 人，一共 14 排，一共有多少人？", "23*14", { transfer: true, applied: true }]],
  "g3.area": [["p", "长 8 厘米、宽 6 厘米的长方形，面积是多少平方厘米？", "8*6", { d: [28, "fp.perim.as.area"] }], ["p", "边长 5 厘米的正方形，面积是多少平方厘米？", "5*5"], ["v", "长 9 米、宽 4 米的长方形，面积是多少平方米？", "9*4"], ["v", "一块长方形菜地长 12 米、宽 7 米，面积是多少平方米？", "12*7", { transfer: true, applied: true }]],
  "g3.year.month.day": [["p", "2024 年是闰年，2 月有几天？", "29"], ["p", "一年有几个月？", "12"], ["v", "2023 年是平年，2 月有几天？", "28"], ["v", "一场电影 14:30 开始，16:00 结束，一共放映多少分钟？", "90", { transfer: true }]],
  "g3.decimal.initial": [["p", "0.3 + 0.4 = ?", "0.3 + 0.4"], ["p", "1.2 - 0.5 = ?", "1.2 - 0.5"], ["v", "0.6 + 0.2 = ?", "0.6 + 0.2"], ["v", "一支铅笔 0.8 元，一块橡皮 0.5 元，一共多少元？", "0.8 + 0.5", { transfer: true, applied: true }]],
  "g3.stats": [["p", "统计表：跳绳 12 人，踢毽 8 人，一共多少人？", "12+8"], ["p", "统计表：男生 18 人，女生 16 人，一共多少人？", "18+16"], ["v", "统计表：一班 25 人，二班 23 人，两班一共多少人？", "25+23"], ["v", "兴趣小组：美术 14 人，音乐 9 人，两个小组一共多少人？", "14+9", { transfer: true, applied: true }]],
  "g3.dir": [["p", "地图上通常是上北下南，图的上方是（ ）方。填数字：1 北 2 南 3 东 4 西", "1"], ["p", "早晨面向太阳，前面是东，后面是（ ）方。填数字：1 南 2 北 3 西 4 东", "3"], ["v", "与东相对的方向是（ ）方。填数字：1 西 2 南 3 北 4 东", "1"], ["v", "小明面向北，向右转后面向（ ）方。填数字：1 东 2 西 3 南 4 北", "1", { transfer: true }]],
  "g3.combo": [["p", "3 件上衣和 2 条裤子，一共有几种搭配？", "3*2"], ["p", "2 种主食和 3 种饮料，各选一种，有几种选法？", "2*3"], ["v", "4 个男生和 2 个女生各选一人参加比赛，有几种选法？", "4*2"], ["v", "从家到学校有 2 条路，从学校到公园有 3 条路，从家经学校到公园有几种走法？", "2*3", { transfer: true, applied: true }]],
  "g4.mul.3x2": [["p", "234 × 12 = ?", "234*12"], ["p", "145 × 13 = ?", "145*13"], ["v", "312 × 21 = ?", "312*21"], ["v", "一台机器每小时生产 128 个零件，12 小时生产多少个？", "128*12", { transfer: true, applied: true }]],
  "g4.div.2": [["p", "780 ÷ 26 = ?", "780/26"], ["p", "364 ÷ 52 = ?", "364/52"], ["v", "638 ÷ 29 = ?", "638/29"], ["v", "学校买 26 元一个的足球，一共花了 780 元，买了多少个？", "780/26", { transfer: true, applied: true }]],
  "g4.large.num": [["p", "1 亿 = ( ) 万", "10000"], ["p", "10 个一万是（ ）。", "100000"], ["v", "1 千万 = ( ) 个一百万", "10"], ["v", "一个数由 5 个万和 3 个千组成，这个数是（ ）。", "53000", { transfer: true }]],
  "g4.line": [["p", "平角是多少度？", "180"], ["p", "1 周角 = ( ) 度", "360"], ["v", "1 平角 = ( ) 个直角", "2"], ["v", "钟面上 6 时整，时针和分针成平角，这个角是（ ）度。", "180", { transfer: true }]],
  "g4.quad": [["p", "平行四边形有（ ）组对边分别平行。", "2"], ["p", "梯形只有（ ）组对边平行。", "1"], ["v", "正方形是特殊的平行四边形吗？是写 1，不是写 0。", "1"], ["v", "一个平行四边形的一组对边相等，另一组对边（ ）：1 也相等 2 不相等。填数字", "1", { transfer: true }]],
  "g4.par": [["p", "两条直线互相垂直，它们相交成（ ）度角。", "90"], ["p", "同一平面内，不相交的两条直线叫做（ ）线。填数字：1 平行 2 垂直 3 相交", "1"], ["v", "长方形相邻的两条边互相（ ）：1 平行 2 垂直。填数字", "2"], ["v", "同一平面内，两条直线的位置关系有相交和（ ）两种。填数字：1 平行 2 垂直 3 重合", "1", { transfer: true }]],
  "g4.calc.law": [["p", "25 × 4 × 8 = ?", "25*4*8"], ["p", "125 × 8 + 25 = ?", "125*8+25"], ["v", "25 × 32 = ?", "25*32"], ["v", "简算：36 + 47 + 64 = ?", "36+47+64", { transfer: true }]],
  "g4.decimal.meaning": [["p", "0.25 里面有（ ）个 0.01。", "25"], ["p", "0.3 里面有（ ）个 0.1。", "3"], ["v", "0.7 和 0.70 相比：相等写 1，0.7 大写 2，0.70 大写 3。", "1"], ["v", "把 3.5 改写成两位小数是 3.50，大小变了吗？变了写 0，没变写 1。", "1", { transfer: true }]],
  "g4.stat": [["p", "条形统计图中，直条越长表示数量越（ ）：1 多 2 少。填数字", "1"], ["p", "统计图里一格表示 2 本书，3 格表示（ ）本。", "2*3"], ["v", "一格表示 5 人，4 格表示（ ）人。", "5*4"], ["v", "条形统计图里，跳绳 12 人、踢毽 8 人，跳绳比踢毽多（ ）人。", "12-8", { transfer: true, applied: true }]],
};

const EXPLAIN_WRONG_FALLBACK = "算完不用检查，直接交卷";
const nodes = N.map(([id, title, band, domain, prereqs, definition, skill, example, mis, vt, boundaryCase], idx) => {
  const misconceptions = mis.split("|");
  const wrong = [misconceptions[0] || "先算哪一步都一样", EXPLAIN_WRONG_FALLBACK];
  const raw = [skill, ...wrong.slice(0, 2)];
  const shift = idx % 3;
  const options = [...raw.slice(shift), ...raw.slice(0, shift)];
  return {
    id, title, band, domain,
    card: { definition, skill, example, misconceptions, variationTypes: vt.split("|"), boundaryCase },
    explain: {
      prompt: `讲清「${title}」：做这类题，关键是什么？`,
      options,
      correctIndex: options.indexOf(skill),
    },
  };
});
const prereqMap = new Map(N.map(([id, , , , prereqs]) => [id, prereqs]));
const edges = [];
for (const [id, , , , prereqs] of N) for (const p of prereqs) edges.push({ from: p, to: id, why: `不会「${N.find((x) => x[0] === p)[1]}」就做不对「${N.find((x) => x[0] === id)[1]}」` });

const items = [];
for (const [nodeId, list] of Object.entries(ITEMS)) {
  const counts = { p: 0, v: 0 };
  for (const [k, prompt, expr, opts = {}] of list) {
    counts[k] += 1;
    const kind = k === "p" ? "practice" : "variant";
    const answer = solveExpr(expr);
    if (!Number.isFinite(answer)) throw new Error(`bad expr ${nodeId}: ${expr}`);
    items.push({
      id: `${nodeId}#${k}${counts[k]}`, nodeId, kind, prompt, expr, answer, input: "numeric",
      variantGroup: kind === "variant" ? `${nodeId}:v` : null,
      transfer: !!opts.transfer, applied: !!opts.applied,
      distractors: opts.d ? [{ value: opts.d[0], fingerprint: opts.d[1] }] : [],
      steps: 1,
    });
  }
}

const fingerprints = [
  { id: "fp.add.nocarry", nodeId: "g2.addsub.1000", title: "加法忘了进位", wrongExample: "48 + 27 算成 65", explain: { prompt: "上次 48 + 27 你算成了 65，是哪一步出的问题？", options: ["个位满十，没向十位进 1", "十位上的数加错了", "把 48 抄成了 84"], correctIndex: 0 } },
  { id: "fp.mul.as.add", nodeId: "g3.mul.2x1", title: "把乘法当成了加法", wrongExample: "24 × 3 算成 27", explain: { prompt: "上次 24 × 3 你算成了 27，是怎么来的？", options: ["把 24 和 3 相加了", "忘记加进位了", "口诀背错了"], correctIndex: 0 } },
  { id: "fp.rect.one.side", nodeId: "g3.shape.rect", title: "周长只算了一条长加一条宽", wrongExample: "(8+5) 只算 13", explain: { prompt: "上次算长方形周长你写成了 13，漏了哪一步？", options: ["只算了一长一宽，忘了乘 2", "长和宽相加错了", "把周长当成面积了"], correctIndex: 0 } },
  { id: "fp.perim.as.area", nodeId: "g3.area", title: "周长和面积弄混了", wrongExample: "面积题算成了周长", explain: { prompt: "上次求长方形面积，你算成了 28，问题出在哪？", options: ["求的是周长，不是面积", "乘法算错了", "单位换算错了"], correctIndex: 0 } },
];

const authoring = {
  l1: [
    { id: "l1.1", nodeId: "g2.addsub.1000", prompt: "48 + 27 = ?\n小军的解答：48 + 27 = 65", options: ["十位相加时漏加了进位的 1", "个位加错了", "把 48 抄成了 84"], correctIndex: 0 },
    { id: "l1.2", nodeId: "g2.addsub.1000", prompt: "小红有 20 元，买 5 元一本的本子 3 本。还剩多少元？\n小红的解答：20 - 5 = 15（元）", options: ["把 20 元看成了 5 元", "只减了 1 本的钱，忘了乘 3", "加法和减法弄反了"], correctIndex: 1 },
    { id: "l1.3", nodeId: "g3.shape.rect", prompt: "长方形长 8 米、宽 4 米，周长是多少米？\n小明的解答：8 × 4 = 32（米）", options: ["把周长当成面积算了", "忘记写单位", "长和宽看反了"], correctIndex: 0 },
    { id: "l1.4", nodeId: "g3.area", prompt: "长 8 厘米、宽 6 厘米的长方形，面积是多少平方厘米？\n小红的解答：(8 + 6) × 2 = 28（平方厘米）", options: ["算的是周长，不是面积", "乘法算错了", "单位写错了"], correctIndex: 0 },
  ],
  l2: {
    situations: [
      { id: "sit.pen", text: "文具店：钢笔 12 元一支，笔记本 5 元一本。" },
      { id: "sit.rope", text: "一根彩带长 48 米，平均剪成 6 段。" },
      { id: "sit.people", text: "三（1）班有男生 22 人，女生 18 人，平均分成 5 组。" },
    ],
    quantityCards: [
      { id: "qc.pen", text: "钢笔单价 12 元", var: "a", value: 12 },
      { id: "qc.pen2", text: "钢笔单价 15 元", var: "a", value: 15 },
      { id: "qc.note", text: "笔记本单价 5 元", var: "b", value: 5 },
      { id: "qc.count3", text: "买 3 支钢笔", var: "c", value: 3 },
      { id: "qc.rope", text: "彩带长 48 米", var: "r", value: 48 },
      { id: "qc.parts", text: "平均剪成 6 段", var: "n", value: 6 },
      { id: "qc.boys", text: "男生 22 人", var: "m", value: 22 },
      { id: "qc.girls", text: "女生 18 人", var: "w", value: 18 },
      { id: "qc.groups", text: "平均分成 5 组", var: "g", value: 5 },
      { id: "qc.three", text: "一共 3 个人", var: "s", value: 3 },
    ],
    questionCards: [
      { id: "qq.pen3", text: "买 3 支钢笔一共多少元？", uses: ["a", "c"], expr: "a*c", steps: 1 },
      { id: "qq.pen.set", text: "买 3 支钢笔和 2 本笔记本，一共多少元？", uses: ["a", "b", "c"], expr: "a*c+b*2", steps: 2 },
      { id: "qq.rope.seg", text: "每段彩带长多少米？", uses: ["r", "n"], expr: "r/n", steps: 1 },
      { id: "qq.groups", text: "平均每组多少人？", uses: ["m", "w", "g"], expr: "(m+w)/g", steps: 2 },
      { id: "qq.simple", text: "3 个人一共有几只手？", uses: ["s"], expr: "s*2", steps: 1 },
      { id: "qq.neg", text: "钢笔比笔记本贵多少元？", uses: ["a", "b"], expr: "b-a", steps: 1 },
    ],
  },
};

// 教具：分步演示 + 竖式/图示（三上重点节点手工写；其余节点按卡片生成步骤）
const TEACH = {
  "g3.mul.2x1": { kind: "vertical", title: "竖式计算 24 × 3", a: "24", op: "×", b: "3", result: "72", carries: ["1"], resultStep: 2, steps: [
    { text: "先算个位：4 × 3 = 12。个位写 2，向十位进 1。" },
    { text: "再算十位：2 × 3 = 6，加上进位的 1，6 + 1 = 7。" },
    { text: "合起来：24 × 3 = 72。" },
  ]},
  "g3.mul.3x1": { kind: "vertical", title: "竖式计算 128 × 4", a: "128", op: "×", b: "4", result: "512", carries: ["3", "1"], resultStep: 3, steps: [
    { text: "个位：8 × 4 = 32，写 2 进 3。" },
    { text: "十位：2 × 4 = 8，加进位 3 得 11，写 1 进 1。" },
    { text: "百位：1 × 4 = 4，加进位 1 得 5。" },
    { text: "合起来：128 × 4 = 512。" },
  ]},
  "g3.addsub.10000": { kind: "vertical", title: "竖式计算 345 + 287", a: "345", op: "+", b: "287", result: "632", carries: ["1", "1"], resultStep: 3, steps: [
    { text: "个位：5 + 7 = 12，写 2 进 1。" },
    { text: "十位：4 + 8 + 1 = 13，写 3 进 1。" },
    { text: "百位：3 + 2 + 1 = 6。" },
    { text: "合起来：345 + 287 = 632。" },
  ]},
  "g3.shape.rect": { kind: "rect_perimeter", w: 8, h: 5, steps: [
    { text: "周长就是绕长方形走一圈的长度：四条边加起来。" },
    { text: "先算一长一宽：8 + 5 = 13（厘米）。" },
    { text: "长方形有两组「长 + 宽」，所以 13 × 2 = 26（厘米）。" },
  ]},
  "g3.frac.initial": { kind: "fraction_bar", parts: 8, filled: 3, steps: [
    { text: "把整条平均分成 8 份，每份是 1/8。" },
    { text: "涂色的有 3 份，就是 3 个 1/8，写作 3/8。" },
    { text: "分母 8 表示平均分成几份，分子 3 表示取了几份。" },
  ]},
  "g3.bei": { kind: "generic", example: "6 × 4 = 24", steps: [
    { text: "先找标准量：「6 的 4 倍」里，6 是标准量。" },
    { text: "求一个数的几倍，用乘法：6 × 4 = 24。" },
    { text: "反过来，求 24 是 6 的几倍，用除法：24 ÷ 6 = 4。" },
  ]},
  "g3.time": { kind: "generic", example: "1 时 = 60 分", steps: [
    { text: "记住进率：1 时 = 60 分，1 分 = 60 秒。" },
    { text: "2 时就是 2 个 60 分：2 × 60 = 120 分。" },
    { text: "经过时间 = 结束时刻 − 开始时刻。" },
  ]},
  "g3.measure": { kind: "generic", example: "1 千米 = 1000 米", steps: [
    { text: "长度进率：1 千米 = 1000 米，1 米 = 10 分米，1 分米 = 10 厘米，1 厘米 = 10 毫米。" },
    { text: "3 千米就是 3 个 1000 米：3 × 1000 = 3000 米。" },
    { text: "质量进率：1 吨 = 1000 千克。" },
  ]},
};
for (const n of nodes) {
  n.teach = TEACH[n.id] || { kind: "generic", example: n.card.example, steps: [
    { text: `看定义：${n.card.definition}` },
    { text: `关键做法：${n.card.skill}` },
    { text: `看例子：${n.card.example}` },
    { text: `注意：${n.card.boundaryCase}` },
  ]};
}

// 熟练线内容：90 秒冲刺题 + 数感小玩法（拆数 / 估算 / 找规律）
const SPRINT_EXPRS = [
  "7 + 8", "15 - 9", "6 * 7", "8 * 4", "9 * 6", "45 + 27", "63 - 28", "4 * 8", "7 * 9", "56 / 7",
  "36 / 6", "25 + 38", "52 - 17", "12 * 3", "13 * 4", "24 * 2", "15 * 3", "48 / 4", "72 / 8", "19 + 23",
  "81 - 36", "5 * 12", "14 * 5", "16 * 3", "54 / 9", "32 * 2", "100 - 37", "18 + 46", "9 * 9", "63 / 7",
];
const sprintItems = SPRINT_EXPRS.map((expr, i) => {
  const ans = solveExpr(expr);
  if (!Number.isFinite(ans)) throw new Error("bad sprint expr " + expr);
  return {
    id: `fl.s.${i + 1}`,
    prompt: `${expr.replace(/\*/g, " × ").replace(/\//g, " ÷ ")} = ?`,
    answer: ans,
  };
});
const sensePuzzles = [
  { id: "fl.n.1", kind: "split", kindLabel: "拆数", prompt: "36 × 5 = 36 × 10 ÷ 2 = ?", answer: 180, explain: "36×10=360，360÷2=180。" },
  { id: "fl.n.2", kind: "split", kindLabel: "拆数", prompt: "25 × 16 = 25 × 4 × 4 = ?", answer: 400, explain: "25×4=100，100×4=400。" },
  { id: "fl.n.3", kind: "split", kindLabel: "拆数", prompt: "98 + 99 = 200 − ?", answer: 3, explain: "把 98 看成 100、99 看成 100，多加了 2+1=3。" },
  { id: "fl.n.4", kind: "split", kindLabel: "拆数", prompt: "324 = 18 × ?", answer: 18, explain: "324 = 18 × 18。看到接近平方的数，可以想想 18×18。" },
  { id: "fl.n.5", kind: "estimate", kindLabel: "估算", prompt: "198 × 4 大约是多少？（填整百数）", answer: 800, explain: "198 接近 200，200×4=800。" },
  { id: "fl.n.6", kind: "estimate", kindLabel: "估算", prompt: "29 × 31 大约是多少？（填整百数）", answer: 900, explain: "29≈30，31≈30，30×30=900。" },
  { id: "fl.n.7", kind: "estimate", kindLabel: "估算", prompt: "503 + 297 大约是多少？（填整百数）", answer: 800, explain: "503≈500，297≈300，约 800。" },
  { id: "fl.n.8", kind: "estimate", kindLabel: "估算", prompt: "612 ÷ 6 大约是多少？（填整百数）", answer: 100, explain: "612≈600，600÷6=100。" },
  { id: "fl.n.9", kind: "pattern", kindLabel: "找规律", prompt: "1, 4, 9, 16, 25, ?", answer: 36, explain: "1×1、2×2、3×3、4×4、5×5，下一个是 6×6=36。" },
  { id: "fl.n.10", kind: "pattern", kindLabel: "找规律", prompt: "2, 4, 8, 16, ?", answer: 32, explain: "每次乘 2，16×2=32。" },
  { id: "fl.n.11", kind: "pattern", kindLabel: "找规律", prompt: "1, 3, 6, 10, 15, ?", answer: 21, explain: "每次多 1：15+6=21。" },
  { id: "fl.n.12", kind: "pattern", kindLabel: "找规律", prompt: "17 × 19 = ?（提示：18 × 18 = 324）", answer: 323, explain: "17×19 = 18×18 − 1 = 324 − 1 = 323。" },
];

const content = {
  schema: "content/2",
  version: "0.4.0",
  bands: ["二下", "三上", "三下", "四上"],
  nodes, edges, fingerprints, items, authoring,
  entry: { startBand: "三上", startNodeId: "g3.mul.2x1", assumedBands: ["二下"] },
  fluency: { sprint: { items: sprintItems }, sense: { puzzles: sensePuzzles } },
};

fs.writeFileSync(path.join(ROOT, "content", "map.json"), JSON.stringify(content, null, 1) + "\n", "utf8");
console.log(`map.json: nodes=${nodes.length} edges=${edges.length} fingerprints=${fingerprints.length} items=${items.length} l1=${authoring.l1.length} l2q=${authoring.l2.questionCards.length}`);
