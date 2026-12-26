// Inspect the exact embedded JS used by the runtime, without loading Godot.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const path = require("node:path");
const text = fs.readFileSync(path.join(__dirname, "../include/generated/vector_source.gen.h"), "utf8");
function read(name) {
	const literal = text.split(name + "[] =")[1].split(/;\r?\n/)[0];
	return literal.trim().split(/\r?\n/).map(line => JSON.parse(line)).join("");
}
const signatures = read("vector_signatures");
const illegal = () => assert.fail("Unexpected native bridge call");
const create = vm.runInNewContext(read("vector_source"), Object.create(null));
const vectors = create(illegal, illegal, signatures, true);
const result = {};
for (const name of Object.keys(JSON.parse(signatures))) {
	const C = vectors[name];
	const args = Array.from({length:Number(name[6])}, (_,i)=>i+1);
	const v = new C(...args);
	assert.equal(new C().x, 0);
	assert.equal(new C(v).x, 1);
	const sibling = vectors[name.endsWith("i") ? name.slice(0,-1) : name+"i"];
	assert.equal(new C(new sibling(...args)).x, 1);
	assert.throws(()=>new C(1),/No matching constructor/);
	assert.throws(()=>new C(...args, 0),/No matching constructor/);
	assert.throws(()=>new C("x", ...args.slice(1)),/No matching constructor/);
	assert.throws(()=>v.add(v,v), /expected exactly 1 argument/);
	assert.throws(()=>v.negate(1), /expected exactly 0 arguments/);
	assert.ok(!(Object.create(C.prototype) instanceof C));
	assert.equal(v.add(v).x,2);
	assert.equal(v.length_squared(),args.reduce((s,n)=>s+n*n,0));
	if (name.endsWith("i")) {
		assert.equal(new C(...args.map(BigInt)).x,1);
		assert.ok(v.multiply(2) instanceof sibling);
		assert.ok(v.multiply(2n) instanceof C);
		assert.equal(v.muli(3).divi(2).x,1);
		assert.throws(()=>v.divi(0));
		assert.throws(()=>v.x = 1.1);
		assert.equal(v.x,1);
	} else {
		assert.ok(v.normalized().is_normalized());
		assert.ok(v.lerp(v,0.2).equal(v));
	}
	result[name] = {
		constructors: [[], [name], [sibling.name], args.map(()=>name.endsWith("i")?"int":"float")],
		instance: Object.getOwnPropertyNames(C.prototype).filter(k=>typeof Object.getOwnPropertyDescriptor(C.prototype,k).value==="function"),
		static: Object.getOwnPropertyNames(C).filter(k=>typeof C[k]==="function"),
	};
}
process.stdout.write(JSON.stringify(result));
