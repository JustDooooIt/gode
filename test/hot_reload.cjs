'use strict';
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../src/runtime/node_bootstrap_scripts.cpp'), 'utf8');
const bootstrap = source.split('R"GODE(')[1].split(')GODE"')[0];
Function(bootstrap)();
const reload = global.__gode_reload;
for (const kind of ['Node', 'Resource']) {
    let allocations = 0;
    class Native { constructor() { allocations++; } }
    Native.prototype[Symbol.for('__gode.cpp_binding__')] = true;
    class Old extends Native {}
    class Intermediate extends Native { self = this; }
    class Updated extends Intermediate {
        constructor(nested) {
            super();
            if (!nested) this.child = new Updated(true);
        }
        method() { return kind; }
    }
    const original = new Old();
    const weak = new WeakRef(original);
    const map = new Map([[original, 1]]);
    const set = new Set([original]);
    const current = reload.reconstruct(Updated, original);
    global.gc?.();
    assert.equal(current, weak.deref());
    assert.equal(current.self, original);
    assert.ok(original instanceof Updated && original instanceof Intermediate);
    assert.equal(original.method(), kind);
    assert.ok(set.has(current) && map.get(current) === 1);
    assert.equal(allocations, 2);
    assert.notEqual(current.child, original);
    assert.equal(current.child.self, current.child);
    class Broken extends Intermediate { fail = (() => { throw Error('test'); })(); }
    assert.throws(() => reload.reconstruct(Broken, current), /test/);
    assert.equal(Object.getPrototypeOf(Intermediate), Native);
    assert.ok(current instanceof Updated);
}
