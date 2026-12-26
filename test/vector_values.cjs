// Inspect the exact embedded JS used by the runtime, without loading Godot.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const path = require("node:path");
const text = fs.readFileSync(path.join(__dirname, "../include/generated/vector_source.gen.h"), "utf8");
function read(name) {
	const literal = text.split(name + "[] =")[1].split(/;\r?\n/)[0];
	return literal.trim().replace(/^\{|\}$/g,"").trim().split(/,?\r?\n/).map(line => JSON.parse(line)).join("");
}
const signatures = read("vector_signatures");
const illegal = () => assert.fail("Unexpected native bridge call");
const create = vm.runInNewContext(read("vector_source"), Object.create(null));
const vectors = create(illegal, signatures, true);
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

const {Vector2:V2,Vector3:V3,Vector4:V4,Rect2,Rect2i,AABB,Plane,Basis,Quaternion,Transform2D:T2,Transform3D:T3,Projection,Color}=vectors;
const api = JSON.parse(fs.readFileSync(process.env.GODOT_EXTENSION_API_JSON || path.join(__dirname,"../third/godot-cpp/gdextension/extension_api.json"),"utf8"));
const arg=t=>({int:1,float:1,String:"#123",bool:false})[t] ?? new vectors[t]();
for(const {name,constructors,methods,members} of api.builtin_classes) {
	if(!vectors[name] || result[name]) continue;
	const C=vectors[name], v=new C();
	assert.ok(!(Object.create(C.prototype) instanceof C));
	assert.throws(()=>new C({}),/No matching constructor/);
	const signatures=constructors.map(c=>(c.arguments||[]).map(a=>a.type));
	for(const signature of signatures) assert.ok(new C(...signature.map(arg)) instanceof C);
	const keys=members.map(m=>m.name);
	for(const k of keys) {
		const field=Object.getOwnPropertyDescriptor(C.prototype,k);
		assert.ok(field?.get && field?.set,name+"."+k);
	}
	for(const m of methods) {
		const target=m.is_static?C:v;
		assert.equal(typeof target[m.name],"function",name+"."+m.name);
		const params=(m.arguments||[]).filter(a=>!("default_value" in a)).map(a=>arg(a.type));
		target[m.name](...params);
	}
	const functions=o=>Object.getOwnPropertyNames(o).filter(k=>typeof Object.getOwnPropertyDescriptor(o,k).value==="function");
	result[name]={constructors:signatures,instance:functions(C.prototype),static:functions(C),members:keys};
}
const near=(a,b,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,a+" != "+b);
const x=new V3(1,0,0),y=new V3(0,1,0),z=new V3(0,0,1);
assert.ok(x.outer(y).y.equal(x));
const t=new T3(),column=t.basis.x;
t.basis.y.y=4;column.z=3;
assert.equal(t.basis.x.z,3);
assert.equal(t.basis.y.y,4);
const r=new Rect2i(1,2,3,4);
r.end.y=12;assert.equal(r.size.y,10);
assert.ok(new Rect2(r).has_point(new V2(2,3)));
const p=new Plane(y,2);
p.normal.x=1;assert.equal(p.x,1);
assert.ok(p.intersects_ray(new V3(),y).equal(y.multiply(2)));
assert.equal(p.intersects_ray(x,z),null);
const box=new AABB(new V3(),new V3(1,1,1));
assert.ok(box.intersects_segment(x.negate(),x).equal(new V3()));
for(let i=0;i<60;i++){
	const v=new V3(Math.sin(i),Math.cos(i),Math.sin(i*0.5));
	const b=Basis.from_euler(v,i%6);
	assert.ok(Basis.from_euler(b.get_euler(i%6),i%6).is_equal_approx(b));
	assert.ok(b.inverse().multiply(b).is_equal_approx(new Basis()));
	assert.ok(b.get_rotation_quaternion().multiply(x).is_equal_approx(b.multiply(x)));
	const tr=new T3(b,v);
	assert.ok(tr.multiply(x).multiply(tr).is_equal_approx(x));
	const c=Color.from_ok_hsl(i/60,0.5,0.6);
	near(c.ok_hsl_s,0.5,0.0002); near(c.ok_hsl_l,0.6,0.0002);
}
const proj=Projection.create_perspective(70,1.5,0.1,100);
near(proj.get_z_near(),0.1);near(proj.get_z_far(),100,0.01);near(proj.get_aspect(),1.5);
assert.ok(proj.inverse().multiply(proj.multiply(new V4(1,2,3,1))).is_equal_approx(new V4(1,2,3,1)));
assert.equal(new Color("alice blue").to_html(),"f0f8ffff");
assert.equal(Color.hex64(0xffffffffffffffffn).to_rgba64(),0xffffffffffffffffn);
assert.ok(!(Object.setPrototypeOf(new Color(),Plane.prototype) instanceof Plane));
assert.equal(new V3(1,2,3).multiply(new Basis()).x,1);
assert.ok(new Basis(new V3(),y,z).inverse().equal(new Basis(new V3(),y,z)));
assert.equal(new Rect2(0,0,1,1).intersects(new Rect2(1,0,1,1)),false);
assert.equal(new Rect2(0,0,1,1).intersects(new Rect2(1,0,1,1),true),true);
assert.ok(new Plane(y,0).intersect_3(new Plane(x,0),new Plane(z,1)).equal(z));
assert.ok(new Quaternion().spherical_cubic_interpolate(new Quaternion(),new Quaternion(),new Quaternion(),0.5).equal(new Quaternion()));
const precise=create(illegal,signatures,false);
const delta=1+2**-28;
assert.equal(new precise.Quaternion(delta,0,0,1).x,delta);
assert.equal(new precise.Color(delta,0,0).r,1);
const stale=new T3();
vectors.attach(stale,1n,"transform");
assert.throws(()=>stale.basis.y.x=42,/Unexpected native/);
assert.equal(stale.basis.y.x,0);

if(process.env.GODOT_BIN) {
	const {execFileSync}=require("node:child_process");
	const output=execFileSync(process.env.GODOT_BIN,["--headless","--script",path.join(__dirname,"math_reference.gd")],
		{encoding:"utf8",timeout:30000,cwd:__dirname});
	const rows=output.split(/\r?\n/).filter(line=>line.startsWith("MATH_REF "));
	assert.equal(rows.length,36);
	rows.forEach((line,i)=>{
		const [a,b,c,...expected]=JSON.parse(line.slice(9)),v=new V3(a,b,c),point=new V3(1,2,-3);
		const basis=Basis.from_euler(v,i%6),q=Quaternion.from_euler(v),transform=new T3(basis,v);
		const bounds=transform.multiply(new AABB(new V3(-1,-2,0),new V3(3,5,7)));
		const rect=new T2(a,new V2(b,c)).multiply(new Rect2(1,2,3,4));
		const projection=Projection.create_perspective(60+a,1.5,0.1,40,i%2===0);
		const values=[basis.multiply(point),point.multiply(basis),q.multiply(point),point.multiply(q),
			transform.multiply(point),point.multiply(transform),bounds.position,bounds.size,rect.position,rect.size,
			projection.multiply(new V4(1,2,-3,1)),new Plane(v.normalized(),0.25).project(point),Color.from_ok_hsl(i/36,0.5,0.6)];
		const actual=values.flatMap(v=>[...(v instanceof Color?"rgba":v instanceof V2?"xy":v instanceof V3?"xyz":"xyzw")].map(k=>v[k]));
		assert.equal(actual.length,expected.length);
		actual.forEach((x,j)=>near(x,expected[j],2e-5));
	});
}

process.stdout.write(JSON.stringify(result));
