"use strict";
// Host and realm isolation of Expressions+: Function constructors
// reached through values, not call sites, and writes to editor built-ins.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { compile, sandboxFunction } = require("../plugins/expressions-plus/compiler");
const { createCallGuard } = require("../plugins/expressions-plus/call-guard");
const BLOCKED = /Expression cannot (call Function constructors|change built-in objects)/;
function sandbox(source, extra = {}) {
  let realm;
  const doc = { body: { appendChild() {} }, createElement() { realm = vm.createContext({}); return { setAttribute() {}, remove() {}, contentWindow: { Function: vm.runInContext("Function", realm) } }; } };
  const methods = { random: n => n, list: () => [1, 2], fail: () => { throw new Error("host failure"); }, ...extra };
  const fn = sandboxFunction(doc, compile(source, Object.keys(methods)).code);
  const guard = createCallGuard();
  const run = () => fn(30, 1, methods, {}, fn.zoidiumPure.Math, { ...guard, pure: fn.zoidiumPure, api: { value: 4 } });
  return { run, realm: () => realm };
}
const evaluate = (source, extra) => sandbox(source, extra).run();
const S = "({}).constructor.getOwnPropertySymbols([].constructor.prototype)[0].constructor";
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

test("host Function constructors reached through values stay unusable", async () => {
  const pending = [];
  const onUncaught = error => pending.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    for (const source of [
      // Promise.all calls a constructor's resolve natively.
      "var O=({}).constructor; var FP=O.getPrototypeOf(random); var P=[].constructor.fromAsync([1]).constructor; var F=random.constructor; var C=function(ex){ return new P(ex) }; C.resolve=F; FP.then=FP.call; P.all.call(C,['globalThis.__zoidiumHost=31']); 1",
      // String.prototype.replace calls the Symbol.replace member natively.
      `var O=({}).constructor; var FP=O.getPrototypeOf(random); var F=random.constructor; F[${S}.replace]=FP.call; var f='x'.replace(F,'globalThis.__zoidiumHost=41'); ({valueOf:f})+1; 1`,
      "var F=random.constructor; ({valueOf:F})+1",
      "var O=({}).constructor; O.create(null,{x:{get:random.constructor}}).x",
      "var O=({}).constructor; O.values(O.getOwnPropertyDescriptor(O.getPrototypeOf(random),'constructor'))[0]('return 1')",
      "var O=({}).constructor; var d=O.getOwnPropertyDescriptors(O.getPrototypeOf(random)); [d.constructor].map(x=>O.values(x)[0])[0]('return 1')",
      "var F=(random.constructor ||= 0); ({valueOf:F})+1",
    ]) {
      try { evaluate(source); } catch (error) { assert.match(error.message, BLOCKED, source); }
      await settle();
      assert.equal(globalThis.__zoidiumHost, undefined, source);
      assert.equal(Function.prototype.then, undefined, source);
    }
  } finally { process.off("uncaughtException", onUncaught); }
  for (const error of pending) assert.match(error.message, BLOCKED);
});

test("the sandbox realm's own Function constructors are replaced and its built-ins frozen", async () => {
  const pending = [];
  const onUncaught = error => pending.push(error);
  process.on("uncaughtException", onUncaught);
  try {
    const box = sandbox("var O=({}).constructor; var FP=O.getPrototypeOf(sin); var P=[].constructor.fromAsync([1]).constructor; var F=sin.constructor; var C=function(ex){ return new P(ex) }; C.resolve=F; FP.then=FP.call; P.all.call(C,['globalThis.__pwned=29']).catch(e => e); 1");
    box.run();
    await settle();
    assert.equal(vm.runInContext("globalThis.__pwned", box.realm()), undefined);
    assert.equal(vm.runInContext("Function.prototype.then", box.realm()), undefined);
  } finally { process.off("uncaughtException", onUncaught); }
  for (const error of pending) assert.match(error.message, BLOCKED);
  assert.throws(() => evaluate("[].constructor.constructor('return 29')"), BLOCKED);
  assert.throws(() => evaluate("({valueOf: sin.constructor}) + 1"), BLOCKED);
  assert.equal(evaluate("var O=({}).constructor; O.isFrozen(O.getPrototypeOf(sin)) && O.isFrozen([].constructor.prototype)"), true);
});

test("errors thrown by the editor only expose read-only built-ins", () => {
  const prepare = Error.prepareStackTrace;
  assert.throws(() => evaluate("try { fail() } catch (e) { e.constructor.constructor('return 1')() }"), BLOCKED);
  assert.throws(() => evaluate("try { fail() } catch (e) { e.constructor.prepareStackTrace = 1 }"), BLOCKED);
  assert.throws(() => evaluate("try { fail() } catch (e) { e.__proto__.then = 1 }"), BLOCKED);
  assert.equal(Error.prepareStackTrace, prepare);
  assert.equal(Error.prototype.then, undefined);
  assert.equal(evaluate("var r; try { fail() } catch (e) { r = e.message + ':' + e.constructor.name } r"), "host failure:Error");
});

test("editor prototypes reached from host results are read-only views", () => {
  assert.throws(() => evaluate("list().__proto__.map = 1"), BLOCKED);
  assert.throws(() => evaluate("var O=({}).constructor; O.getPrototypeOf(list()).then = 1"), BLOCKED);
  assert.throws(() => evaluate("var p='__proto__'; list()[p].constructor.prototype.then = 1"), BLOCKED);
  assert.equal(Array.prototype.map.length, 1);
  assert.equal(Object.prototype.then, undefined);
  assert.equal(evaluate("list().__proto__ === list().__proto__ && list().constructor.name === 'Array' && list().map(x => x * 2).join()"), "2,4");
  assert.equal(evaluate("random.constructor === random.constructor && random.constructor.name"), "Function");
});

test("destructuring constructor, prototype, __proto__ or computed keys is rejected", () => {
  for (const source of ["var {constructor: F} = sin", "var {['con'+'structor']: F} = sin", "let F; ({__proto__: F} = sin)", "function f({prototype}) {}", "try {} catch ({constructor}) {}"]) {
    assert.throws(() => compile(source), SyntaxError, source);
  }
  assert.equal(evaluate("var {a, b: [c] = [2], ...rest} = {a: 1, d: 3}; a + c + rest.d"), 6);
});

test("ordinary reads, writes and calls keep their results", () => {
  assert.equal(evaluate("var a=[1,2,3], s=0; for (var i=0;i<a.length;i++) s+=a[i]; var o={k:2}; o['k']+=1; o.k + s"), 9);
  assert.equal(evaluate("function F(){ } F.prototype.v = 5; new F().v + (new F() instanceof F ? 1 : 0)"), 6);
  assert.equal(evaluate("var o={}; o.x = {y: 1}; o?.x?.['y'] + (o?.constructor === ({}).constructor ? 1 : 0)"), 2);
  assert.equal(evaluate("var f = function(n){ return n * 2 }; [1,2].map(f).concat([3].map(x => f(x))).join()"), "2,4,6");
  assert.equal(evaluate("var key='con'+'structor'; [1][key] === [2][key] && sin.constructor === [].constructor.constructor"), true);
});
