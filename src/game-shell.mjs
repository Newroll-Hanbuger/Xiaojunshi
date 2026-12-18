// 游戏壳：洞府地图 + 灵砂建造 + 题册铭牌（不改数学闸门，只给选择、可见成长与被需要感）。

export const MATERIAL_AWARDS = { check_pass: 2, gate_pass: 4, authoring: 3, remedy: 1 };

export const BUILD_ITEMS = [
  { id: "lamp", name: "长明灯", cost: 4, where: "洞府", desc: "洞府里多一盏长明灯" },
  { id: "kettle", name: "暖炉", cost: 5, where: "洞府", desc: "冬天写题不冻手" },
  { id: "shelf", name: "小书架", cost: 7, where: "洞府", desc: "把题册摆上去" },
  { id: "goggles", name: "护目镜", cost: 5, where: "金满仓", desc: "金满仓挖矿时戴" },
  { id: "backpack", name: "鱼干背包", cost: 6, where: "金满仓", desc: "金满仓出门背的口粮" },
  { id: "cape", name: "小披风", cost: 8, where: "金满仓", desc: "金满仓的队长披风" },
];

export function findBuildItem(id) {
  return BUILD_ITEMS.find((x) => x.id === id) || null;
}
