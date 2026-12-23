// This module and the type definitions share the makeVectors closure.
const specs: any = __MATH_SPEC__;
const {Vector2: V2, Vector2i: I2, Vector3: V3, Vector4: V4} = types;
const approx = (a,b) => a === b || Math.abs(a-b) < Math.max(1,Math.abs(a))*1e-5;
const scalar = x => typeof x === "number";
const copy = v => scalar(v) ? v : new v.constructor(v);
const inverseSymbol = Symbol.for("gode.inverseTransform");

function attach(v,owner,property) {
	if (Value.valid(v)) Value.attach(v,owner,property);
	else Composite.link(v,{owner,property});
}
function propagate({owner,property},path,value) {
	if (typeof owner === "bigint") commit(owner,property,path,value);
	else Composite.update(owner,[property,...path],value);
}

// Snapshots are copied on read. A leaf edit patches the latest parent snapshot,
// then updates the child only after its ancestors have accepted the write.
class Composite {
	#fields;
	#parts;
	#link;
	static valid(v) { return typeof v === "object" && v !== null && #parts in v; }
	static link(v,link) { v.#link = link; }
	static parts(v) { return v.#parts; }
	constructor(fields,parts) { this.#fields=fields; this.#parts=parts.map(copy); }
	static update(v,path,value) {
		const key = path[0], field = v.#fields[key];
		let next = value;
		if (path.length > 1) {
			next = copy(field.get(v.#parts));
			if (Composite.valid(next)) Composite.update(next,path.slice(1),value);
			else next[path[1]] = value;
		}
		const parts = v.#parts.slice();
		field.set(parts,copy(next));
		if (v.#link) propagate(v.#link,path,value);
		v.#parts = parts;
	}
}
function accepts(t,v) {
	if (t === "int") return typeof v === "bigint" || Number.isSafeInteger(v);
	if (t === "float") return scalar(v);
	if (t === "bool") return typeof v === "boolean";
	if (t === "String") return typeof v === "string" || ["GDString","StringName"].some(k=>nativeTypes[k] && v instanceof nativeTypes[k]);
	if (t.startsWith("Packed")) return Array.isArray(v) || (nativeTypes[t] && v instanceof nativeTypes[t]);
	return !!types[t] && v instanceof types[t];
}
function convert(t,v) {
	if (!accepts(t,v)) throw new TypeError("Expected "+t);
	if (t === "String") return String(v);
	if (t === "int") return typeof v === "bigint" ? int64(v) : v;
	return t === "float" ? real(v) : v;
}
function mathType(name,layout,init,methods,extra={}) {
	const spec = specs[name], names = Object.keys(layout);
	const fields = Object.create(null);
	class MathValue extends Composite {
		#brand;
		static [Symbol.hasInstance](v) {
			return Composite.valid(v) && #brand in v && Function.prototype[Symbol.hasInstance].call(this,v);
		}
		constructor(...args) {
			const signature = spec.ctors.find(s=>s.length===args.length && s.every((t,i)=>accepts(t,args[i])));
			if (!signature) throw new TypeError("No matching constructor overload for "+name);
			const parts = args[0] instanceof MathValue && args.length===1 ? Composite.parts(args[0]) :
				init(...args.map((v,i)=>convert(signature[i],v)));
			super(fields,parts.map(x=>scalar(x) ? (name==="Color"?Math.fround:real)(x) : x));
		}
		equal(b) {
			arity(1,arguments.length);
			return b instanceof MathValue && Composite.parts(this).every((x,i)=>{
				const y=Composite.parts(b)[i];
				return scalar(x) ? x===y : x.equal(y);
			});
		}
		not_equal(b) { arity(1,arguments.length); return !this.equal(b); }
		toString() {
			const p=Composite.parts(this);
			if (name==="Color" || name==="Quaternion") return "("+p.join(", ")+")";
			const values=name==="Transform3D"?[...Composite.parts(p[0]),p[1]]:p;
			const labels=name==="Transform3D"?["x","y","z","origin"]:names;
			return "["+values.map((v,i)=>labels[i][0].toUpperCase()+": "+v).join(", ")+"]";
		}
		[inspect]() { return this.toString(); }
	}
	Object.defineProperty(MathValue,"name",{value:name});
	types[name] = MathValue;
	names.forEach((key,i)=>fields[key]={type:layout[key],get:p=>p[i],set:(p,v)=>p[i]=v});
	Object.assign(fields,extra);
	for (const [key,f] of Object.entries<any>(fields)) {
		Object.defineProperty(MathValue.prototype,key,{
			get() {
				const result = copy(f.get(Composite.parts(this)));
				if (!scalar(result)) attach(result,this,key);
				return result;
			},
			set(v) {
				const x=convert(f.type,v);
				Composite.update(this,[key],name==="Color"?Math.fround(Number(x)):x);
			}
		});
	}
	const common = {
		is_equal_approx(b) { return Composite.parts(this).every((x,i)=>{
			const y=Composite.parts(b)[i];
			return scalar(x)?approx(x,y):x.is_equal_approx(y);
		}); },
		is_finite() { return Composite.parts(this).every(x=>scalar(x)?Number.isFinite(x):x.is_finite()); },
		positive() { return copy(this); }
	};
	function bind(key,target,fn) { Object.defineProperty(target,key,{value:fn}); }
	for (const [key,[sig,stat]] of Object.entries<any>(spec.methods)) {
		const fn = methods[key] || common[key];
		if (!fn) throw Error("Missing "+name+"."+key);
		bind(key,stat?MathValue:MathValue.prototype,function(...args){
			if (args.length>sig.length || sig.slice(args.length).some(t=>!t.endsWith("?"))) arity(sig.length,args.length);
			return fn.apply(this,args.map((a,i)=>{
				const t=sig[i].replace("?","");
				if (key==="hex64" && typeof a==="bigint" && a>=0n && a<=0xffffffffffffffffn) return a;
				if (t==="float" && !Number.isFinite(a)) throw new TypeError("Expected finite number");
				const v=convert(t,a);
				return t==="int" && key!=="hex64" ? Number(v) : v;
			}));
		});
	}
	for (const [key,t] of spec.ops) {
		if (!key || key in MathValue.prototype) continue;
		const fn=methods[key] || common[key];
		if (!fn) throw Error("Missing operator "+name+"."+key);
		bind(key,MathValue.prototype,function(...args){
			arity(t?1:0,args.length);
			if (t && !spec.ops.some(([k,r])=>k===key && accepts(r,args[0]))) throw new TypeError("Invalid "+name+" "+key+" operand");
			return fn.call(this,typeof args[0]==="bigint"?Number(int64(args[0])):args[0]);
		});
	}
	return MathValue;
}
function inverseProduct(a,b) {
	if ((a instanceof V2 && b instanceof T2) || (a instanceof V3 && (b instanceof T3 || b instanceof Quaternion))) return b.inverse().multiply(a);
	if ((a instanceof V3 && b instanceof Basis) || (a instanceof V4 && b instanceof Projection)) return b.transposed ? b.transposed().multiply(a) : new V4(...axes.map(k=>b[k].dot(a)));
	throw new TypeError("Invalid vector multiply operand");
}
