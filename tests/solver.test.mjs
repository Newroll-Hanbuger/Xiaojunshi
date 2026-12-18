import test from "node:test";
import assert from "node:assert/strict";
import { solveExpr, solveWith } from "../src/solver.mjs";

test("求解器：四则运算、括号、小数与除零", () => {
  assert.equal(solveExpr("48 + 27"), 75);
  assert.equal(solveExpr("24 * 3"), 72);
  assert.equal(solveExpr("(8 + 6) * 2"), 28);
  assert.equal(solveExpr("84 / 4"), 21);
  assert.equal(solveExpr("0.3 + 0.4"), 0.7);
  assert.equal(solveExpr("0.8 + 0.5"), 1.3);
  assert.ok(Number.isNaN(solveExpr("48 + +")));
  assert.ok(Number.isNaN(solveExpr("1 / 0")));
});

test("求解器：带变量的表达式", () => {
  assert.equal(solveWith("a * c + b * 2", { a: 12, b: 5, c: 3 }), 46);
  assert.equal(solveWith("(m + w) / g", { m: 22, w: 18, g: 5 }), 8);
  assert.ok(Number.isNaN(solveWith("a * c", { a: 12 })));
});
