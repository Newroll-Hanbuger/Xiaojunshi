// 表达式求解器：只认四则运算、括号、小数与变量（a–z）。绝不 eval。
export function solveExpr(expr) { return solveWith(expr, {}); }

export function solveWith(expr, vars = {}) {
  const toks = tokenize(String(expr ?? ""));
  if (!toks) return NaN;
  let pos = 0;
  const peek = () => toks[pos];
  const next = () => toks[pos++];

  function parseExpr() {
    let v = parseTerm();
    while (peek() && (peek().t === "+" || peek().t === "-")) {
      const op = next().t;
      const r = parseTerm();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (peek() && (peek().t === "*" || peek().t === "/")) {
      const op = next().t;
      const r = parseFactor();
      if (op === "/") { if (r === 0) return NaN; v = v / r; } else v = v * r;
    }
    return v;
  }
  function parseFactor() {
    const tk = peek();
    if (!tk) return NaN;
    if (tk.t === "-") { next(); return -parseFactor(); }
    if (tk.t === "(") {
      next();
      const v = parseExpr();
      if (!peek() || peek().t !== ")") return NaN;
      next();
      return v;
    }
    if (tk.t === "num") { next(); return tk.v; }
    if (tk.t === "id") { next(); return tk.v in vars ? Number(vars[tk.v]) : NaN; }
    return NaN;
  }

  const value = parseExpr();
  if (pos !== toks.length || !Number.isFinite(value)) return NaN;
  return Math.round(value * 1e10) / 1e10;
}

function tokenize(s) {
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const raw = s.slice(i, j);
      if (raw === "." || (raw.match(/\./g) || []).length > 1) return null;
      out.push({ t: "num", v: Number(raw) });
      i = j; continue;
    }
    if (/[a-z_]/.test(c)) {
      let j = i;
      while (j < s.length && /[a-z0-9_]/.test(s[j])) j++;
      out.push({ t: "id", v: s.slice(i, j) });
      i = j; continue;
    }
    if ("+-*/()".includes(c)) { out.push({ t: c }); i++; continue; }
    return null;
  }
  return out;
}
