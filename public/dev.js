// 开发端：口令进入 → 观测（会话/摘要/事件）→ 导出/导入整包。
const app = document.getElementById("app");
const msg = document.getElementById("msg");

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const pad2 = (n) => String(n).padStart(2, "0");
function fmtTime(ms) { if (!ms) return "—"; const d = new Date(ms); return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
function fmtDur(ms) { if (ms == null) return "进行中"; const s = Math.round(ms / 1000); return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`; }

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) { showLogin(); throw new Error("unauthorized"); }
  if (!r.ok) throw new Error("http_" + r.status);
  return r.json();
}

function showLogin() {
  app.replaceChildren();
  msg.textContent = "输入口令进入开发端（口令在家里电脑的 data/pin.txt，启动服务时也会打印）。";
  const inp = h("input", { type: "password", inputmode: "numeric", placeholder: "6 位口令", style: "font-size:22px;padding:10px;width:220px;border:2px solid #3a2c22;border-radius:12px" });
  const err = h("p", { class: "sub" });
  const go = async () => {
    const r = await fetch("/api/dev/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin: inp.value.trim() }) });
    if (r.ok) { await load(); } else { err.textContent = "口令不对，再试一次。"; inp.select(); }
  };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  app.append(h("div", { class: "actions" }, inp, h("button", { class: "btn", onclick: go }, "进入")), err);
  inp.focus();
}

async function load() {
  const [sum, ev, content] = await Promise.all([api("/api/dev/summary"), api("/api/dev/events"), api("/api/dev/content")]);
  render(sum, ev.events, content);
}

function todayLine(sessions) {
  const now = new Date();
  const todays = sessions.filter((s) => { const d = new Date(s.startedAt || 0); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate(); });
  const ms = todays.reduce((n, s) => n + (s.durationMs || 0), 0);
  const ans = todays.reduce((n, s) => n + s.answered, 0);
  const cor = todays.reduce((n, s) => n + s.correct, 0);
  return `今日摘要：${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} · ${todays.length} 节 · ${fmtDur(ms)} · 答 ${ans} 题 · 对 ${cor} 题`;
}

function render(sum, events, content) {
  app.replaceChildren();
  msg.textContent = "登录成功。";
  app.append(
    h("div", { class: "bubble" }, todayLine(sum.sessions)),
    h("div", {},
      h("span", { class: "badge" }, `会话 ${sum.totals.sessions}`),
      h("span", { class: "badge" }, `答题 ${sum.totals.answered}`),
      h("span", { class: "badge" }, `答对 ${sum.totals.correct}`),
      h("span", { class: "badge" }, `事件 ${events.length}`),
    ),
  );
  const table = h("table", {},
    h("thead", {}, h("tr", {}, ...["开始", "时长", "答 / 对", "收尾", "事件"].map((t) => h("th", {}, t)))),
    h("tbody", {}, ...(sum.sessions.length ? sum.sessions.map((s) => h("tr", {},
      h("td", {}, fmtTime(s.startedAt)), h("td", {}, fmtDur(s.durationMs)), h("td", {}, `${s.answered} / ${s.correct}`),
      h("td", {}, s.status === "ended" ? (s.reason === "early" ? "提前结束" : "走完") : "进行中"), h("td", {}, String(s.events)),
    )) : [h("tr", {}, h("td", { colspan: "5" }, "还没有会话记录。"))])),
  );
  app.append(h("h1", { class: "title", style: "text-align:left;font-size:16px;margin-top:14px" }, "会话"), table);

  const recent = [...events].slice(-25).reverse();
  app.append(h("h1", { class: "title", style: "text-align:left;font-size:16px;margin-top:14px" }, "最近事件"),
    h("div", { class: "mono" }, ...recent.map((e) => h("div", {}, `${fmtTime(e.at)}  ${e.type}  ${e.itemId || ""}${e.type === "answer" ? (e.correct ? "  ✓" : "  ✗") + "  " + e.rtMs + "ms" : ""}${e.type === "triage" ? "  " + (e.evidence || e.category || "") : ""}${e.type === "remedy_result" ? "  " + (e.correct ? "补救对" : "补救没过") + (e.gapNodeId ? "  gap=" + e.gapNodeId : "") : ""}${e.type === "stuck_card" ? "  " + (e.category || "") + "/" + (e.confidence || "") + (e.backtrack ? "  →" + e.backtrack.targetNodeId : "") : ""}${e.type === "cat_line" ? "  [" + e.key + "]" + (e.knowledge ? "(" + e.knowledge + ")" : "") + "  " + (e.text || "") : ""}${e.type === "cat_try" ? "  " + (e.questionKind || "") + "  猫试做：" + (e.correct ? "对" : "翻车") + "  知识态=" + (e.knowledge || "") : ""}`))));

  if (content && content.nodes) {
    const itemCount = new Map();
    for (const it of content.items || []) itemCount.set(it.nodeId, (itemCount.get(it.nodeId) || 0) + 1);
    const titles = new Map(content.nodes.map((n) => [n.id, n.title]));
    const pre = new Map();
    for (const e of content.edges || []) { if (!pre.has(e.to)) pre.set(e.to, []); pre.get(e.to).push(titles.get(e.from) || e.from); }
    app.append(
      h("h1", { class: "title", style: "text-align:left;font-size:16px;margin-top:14px" }, "内容表（地图）"),
      h("div", {}, h("span", { class: "badge" }, `节点 ${content.nodes.length}`), h("span", { class: "badge" }, `依赖边 ${(content.edges || []).length}`), h("span", { class: "badge" }, `指纹 ${(content.fingerprints || []).length}`), h("span", { class: "badge" }, `题 ${(content.items || []).length}`)),
      h("table", {},
        h("thead", {}, h("tr", {}, ...["节点", "年级带", "前置", "题数"].map((t) => h("th", {}, t)))),
        h("tbody", {}, ...content.nodes.map((n) => h("tr", {},
          h("td", {}, n.title), h("td", {}, n.band), h("td", {}, (pre.get(n.id) || ["—"]).join("、")), h("td", {}, String(itemCount.get(n.id) || 0)),
        ))),
      ),
    );
  }

  const file = h("input", { type: "file", accept: "application/json", class: "hidden" });
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    try {
      const pack = JSON.parse(await f.text());
      await api("/api/dev/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(pack) });
      alert("已导入整包。"); await load();
    } catch (e) { alert("导入失败：" + e.message); }
  });
  app.append(h("div", { class: "actions", style: "margin-top:16px" },
    h("button", { class: "btn small plain", onclick: async () => {
      const pack = await api("/api/dev/export");
      const blob = new Blob([JSON.stringify(pack, null, 2)], { type: "application/json" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
      const d = new Date(); a.download = `xiaojunshi-backup-${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}.json`;
      a.click(); URL.revokeObjectURL(a.href);
    } }, "导出整包"),
    h("button", { class: "btn small plain", onclick: () => file.click() }, "导入整包"), file,
    h("button", { class: "btn small plain", onclick: () => load() }, "刷新"),
  ));
}

load().catch(() => {});
