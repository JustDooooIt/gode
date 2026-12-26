// Compiled at binding generation time and evaluated once per Node environment.
// Scalar and vector arithmetic stays here. Packed arrays and Godot formatting
// use the engine to avoid copying elements or approximating Variant.stringify().
function makeVectors(
	commit: (owner: unknown, property: string, path: string[], value: unknown) => void,
	signatures: string,
	single: boolean,
	nativeTypes: any = {},
	native: {
		stringify(value: object): string;
		multiplyPacked(t: object, values: object): object;
		neutralHue?(r: number, g: number, b: number): number;
	} = nativeTypes,
) {
	type Integer = number | bigint;
	type Write = { owner: unknown; property: string };
	const api: Record<string, Record<string, string[]>> = JSON.parse(signatures);
	const types: Record<string, any> = Object.create(null);
	const variantTypes: Record<string, number> = __MATH_IDS__;
	const dimensions: number[] = [];
	const real = single ? Math.fround : (x: number) => x;
	const axes = ["x", "y", "z", "w"] as const;
	const lerp = (x: number, y: number, t: number) => x + (y - x) * t;
	const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
	const snap = (x: number, step: number) => (step === 0 ? x : Math.floor(x / step + 0.5) * step);
	const posmod = (x: number, n: number) => {
		const r = x % n;
		return (r && r < 0 !== n < 0 ? r + n : r) + 0;
	};
	function int64(n: bigint) {
		if (BigInt.asIntN(64, n) !== n) throw new RangeError("Integer outside int64 range");
		return n;
	}
	function int32(n: Integer): number {
		if (typeof n !== "bigint" && !Number.isSafeInteger(n)) throw new TypeError("Expected a safe integer or bigint");
		if (n < -2147483648 || n > 2147483647) throw new RangeError("Integer outside int32 range");
		return Number(n) | 0;
	}
	function float(n: number): number {
		if (typeof n !== "number" || Number.isNaN(n)) throw new TypeError("Expected a number other than NaN");
		return real(n);
	}
	function fromFloat(n: number) {
		const t = Math.trunc(n);
		if (!Number.isFinite(t) || t < -2147483648 || t > 2147483647) throw new RangeError("Invalid int32 conversion");
		return t | 0;
	}
	function divi(a: number, b: number) {
		if (!b || (a === -2147483648 && b === -1)) throw new RangeError("Invalid integer division");
		return (a / b) | 0;
	}
	function remainder(a: number, b: number) {
		if (!b) throw new RangeError("Division by zero");
		return (a % b) | 0;
	}
	function arity(expected: number, got: number) {
		if (expected !== got)
			throw new TypeError(
				"Godot API call expected exactly " +
					expected +
					" argument" +
					(expected === 1 ? "" : "s") +
					", got " +
					got,
			);
	}

	// Private slots provide a brand across the six types without a native allocation.
	class Value {
		#kind: number;
		#write?: Write;
		#x = 0;
		#y = 0;
		#z = 0;
		#w = 0;
		constructor(kind: number) {
			this.#kind = kind;
		}
		static valid(v: any, kind?: number) {
			return typeof v === "object" && v !== null && #kind in v && (kind === undefined || kind === v.#kind);
		}
		static snapshot(v: Value) {
			return [v.#kind, v.#x, v.#y, v.#z, v.#w];
		}
		static append(v: Value, out: number[]) {
			const size = dimensions[v.#kind];
			out.push(v.#x, v.#y);
			if (size > 2) out.push(v.#z);
			if (size > 3) out.push(v.#w);
		}
		static attach(v: Value, owner: unknown, property: string) {
			v.#write = { owner, property };
		}
		static store(v: Value, x: number, y: number, z: number, w: number) {
			v.#x = x;
			v.#y = y;
			v.#z = z;
			v.#w = w;
		}
		static read(v: Value, index: number) {
			return index === 0 ? v.#x : index === 1 ? v.#y : index === 2 ? v.#z : v.#w;
		}
		static put(v: Value, index: number, n: number) {
			const link = v.#write;
			if (link) propagate(link, [axes[index]], n);
			if (index === 0) v.#x = n;
			else if (index === 1) v.#y = n;
			else if (index === 2) v.#z = n;
			else v.#w = n;
		}
	}
	const get = Value.read;
	const internal = Symbol();
	const inspect = Symbol.for("nodejs.util.inspect.custom");

	function define(name: string) {
		const kind = variantTypes[name];
		const size = Number(name[6]);
		dimensions[kind] = size;
		const integer = name.endsWith("i");
		const other = integer ? name.slice(0, -1) : name + "i";
		const convert = integer ? int32 : float;
		const narrow = integer ? (x: number) => x | 0 : real;
		class Vector extends Value {
			declare x: number;
			declare y: number;
			declare z: number;
			declare w: number;
			static [Symbol.hasInstance](v: unknown) {
				return Value.valid(v, kind) && Function.prototype[Symbol.hasInstance].call(this, v);
			}
			constructor(...args: any[]) {
				super(kind);
				const a = args[0];
				if (a === internal) {
					Value.store(this, narrow(args[1]), narrow(args[2]), narrow(args[3] ?? 0), narrow(args[4] ?? 0));
					return;
				}
				if (!args.length) return;
				if (args.length === 1 && Value.valid(a) && (a instanceof Vector || a instanceof types[other])) {
					const c = integer ? fromFloat : real;
					Value.store(
						this,
						c(get(a, 0)),
						c(get(a, 1)),
						size > 2 ? c(get(a, 2)) : 0,
						size > 3 ? c(get(a, 3)) : 0,
					);
					return;
				}
				if (
					args.length !== size ||
					args.some((x) => typeof x !== "number" && !(integer && typeof x === "bigint"))
				)
					throw new TypeError("No matching constructor overload for " + name);
				Value.store(
					this,
					convert(a),
					convert(args[1]),
					size > 2 ? convert(args[2]) : 0,
					size > 3 ? convert(args[3]) : 0,
				);
			}
			toString() {
				return native.stringify(this);
			}
			[inspect]() {
				return this.toString();
			}
			equal(b: Vector) {
				arity(1, arguments.length);
				return b instanceof Vector && every((i) => get(this, i) === get(b, i));
			}
			not_equal(b: Vector) {
				arity(1, arguments.length);
				return !this.equal(b);
			}
			positive() {
				arity(0, arguments.length);
				return new Vector(this);
			}
			negate() {
				arity(0, arguments.length);
				return map((i) => -get(this, i));
			}
			less(b: Vector) {
				check(b, arguments.length);
				return compare(this, b) < 0;
			}
			less_equal(b: Vector) {
				check(b, arguments.length);
				return compare(this, b) <= 0;
			}
			greater(b: Vector) {
				check(b, arguments.length);
				return compare(this, b) > 0;
			}
			greater_equal(b: Vector) {
				check(b, arguments.length);
				return compare(this, b) >= 0;
			}
			add(b: Vector) {
				check(b, arguments.length);
				return map((i) => get(this, i) + get(b, i));
			}
			subtract(b: Vector) {
				check(b, arguments.length);
				return map((i) => get(this, i) - get(b, i));
			}
			multiply(b: any) {
				arity(1, arguments.length);
				return scale(this, b, false);
			}
			divide(b: any) {
				arity(1, arguments.length);
				return scale(this, b, true);
			}
		}
		Object.defineProperty(Vector, "name", { value: name });
		types[name] = Vector;
		const proto = Vector.prototype;
		for (let i = 0; i < size; ++i) {
			Object.defineProperty(proto, axes[i], {
				get(this: Value) {
					return get(this, i);
				},
				set(this: Value, n: number) {
					Value.put(this, i, convert(n));
				},
			});
		}
		function map(fn: (index: number) => number): Vector {
			return new Vector(internal, fn(0), fn(1), size > 2 ? fn(2) : 0, size > 3 ? fn(3) : 0);
		}
		function every(test: (i: number) => boolean) {
			for (let i = 0; i < size; ++i) if (!test(i)) return false;
			return true;
		}
		function check(b: Vector, count: number) {
			arity(1, count);
			if (!(b instanceof Vector)) throw new TypeError("Expected " + name);
		}
		function compare(a: Vector, b: Vector) {
			for (let i = 0; i < size; ++i) if (get(a, i) !== get(b, i)) return get(a, i) - get(b, i);
			return 0;
		}
		function scale(a: Vector, b: any, divide: boolean): any {
			if (b instanceof Vector) {
				return map((i) =>
					integer
						? (divide ? divi : Math.imul)(get(a, i), get(b, i))
						: divide
							? get(a, i) / get(b, i)
							: get(a, i) * get(b, i),
				);
			}
			if (integer && typeof b === "bigint") {
				const s = int32(b);
				return map((i) => (divide ? divi : Math.imul)(get(a, i), s));
			}
			if (!integer && !divide && typeof b === "object" && b !== null && !Value.valid(b))
				return inverseProduct(a, b);
			const s = typeof b === "bigint" ? real(Number(int64(b))) : float(b);
			if (integer) return new types[other](a)[divide ? "divide" : "multiply"](s);
			return map((i) => (divide ? get(a, i) / s : get(a, i) * s));
		}
		function method(key: string, fn: (this: Vector, ...args: any[]) => any, target: any = proto) {
			const spec = api[name][key];
			if (!spec) return;
			const optional = spec.at(-1)?.endsWith("?");
			Object.defineProperty(target, key, {
				value: function (this: Vector, ...args: any[]) {
					if (!optional || args.length !== spec.length - 1) arity(spec.length, args.length);
					for (let i = 0; i < args.length; ++i) {
						const kind = spec[i];
						if (kind === "int") args[i] = int32(args[i]);
						else if (kind === "float" || kind === "float?") args[i] = float(args[i]);
						else if (!(args[i] instanceof types[kind])) throw new TypeError("Expected " + kind);
					}
					return fn.apply(this, args);
				},
			});
		}
		if (integer) {
			for (const k of ["muli", "divi"]) {
				Object.defineProperty(proto, k, {
					value: function (this: Vector, b: Integer) {
						arity(1, arguments.length);
						const s = int32(b);
						return map((i) => (k === "muli" ? Math.imul : divi)(get(this, i), s));
					},
				});
			}
			Object.defineProperty(proto, "module", {
				value: function (this: Vector, b: Integer | Vector) {
					arity(1, arguments.length);
					if (b instanceof Vector) return map((i) => remainder(get(this, i), get(b, i)));
					const s = int32(b);
					return map((i) => remainder(get(this, i), s));
				},
			});
		}
		function dot(a: Vector, b: Vector) {
			let total = 0;
			for (let i = 0; i < size; i++) total = real(total + real(get(a, i) * get(b, i)));
			return total;
		}
		function square(a: Vector): Integer {
			if (!integer) return dot(a, a);
			let n = 0;
			for (let i = 0; i < size; ++i) n += get(a, i) ** 2;
			if (Number.isSafeInteger(n)) return n;
			let exact = 0n;
			for (let i = 0; i < size; ++i) exact += BigInt(get(a, i)) ** 2n;
			return int64(exact);
		}
		const length = (v: Vector) => (integer ? Math.sqrt(Number(square(v))) : real(Math.sqrt(dot(v, v))));
		const near = (a: number, b: number) => a === b || Math.abs(a - b) < Math.max(1, Math.abs(a)) * 1e-5;
		method("dot", function (b) {
			return dot(this, b);
		});
		method("length", function () {
			return length(this);
		});
		method("length_squared", function () {
			return square(this);
		});
		method("distance_to", function (b) {
			return length(b.subtract(this));
		});
		method("distance_squared_to", function (b) {
			return square(b.subtract(this));
		});
		method("is_equal_approx", function (b) {
			return every((i) => near(get(this, i), get(b, i)));
		});
		method("is_zero_approx", function () {
			return every((i) => near(get(this, i), 0));
		});
		method("is_finite", function () {
			return every((i) => Number.isFinite(get(this, i)));
		});
		method("is_normalized", function () {
			return Math.abs(dot(this, this) - 1) < 0.001;
		});
		method("aspect", function () {
			return real(real(this.x) / real(this.y));
		});
		for (const axis of ["min_axis_index", "max_axis_index"])
			method(axis, function () {
				let best = 0;
				for (let i = 1; i < size; i++)
					if (axis[1] === "i" ? get(this, i) <= get(this, best) : get(this, i) > get(this, best)) best = i;
				return best;
			});
		const unary: Record<string, (x: number) => number> = {
			sign: Math.sign,
			abs: Math.abs,
			floor: Math.floor,
			ceil: Math.ceil,
			inverse: (x) => 1 / x,
			round: (x) => Math.sign(x) * Math.floor(Math.abs(x) + 0.5),
		};
		for (const [key, op] of Object.entries(unary))
			method(key, function () {
				return map((i) => op(get(this, i)));
			});
		for (const [key, op] of Object.entries({ min: Math.min, max: Math.max, snapped: snap })) {
			method(key, function (b) {
				return map((i) => op(get(this, i), get(b, i)));
			});
			method(key + (integer ? "i" : "f"), function (b) {
				return map((i) => op(get(this, i), b));
			});
		}
		method("clamp", function (a, b) {
			return map((i) => clamp(get(this, i), get(a, i), get(b, i)));
		});
		method(integer ? "clampi" : "clampf", function (a, b) {
			return map((i) => clamp(get(this, i), a, b));
		});
		method("posmod", function (b) {
			return map((i) => posmod(get(this, i), b));
		});
		method("posmodv", function (b) {
			return map((i) => posmod(get(this, i), get(b, i)));
		});
		if (integer) return;
		function unit(a: Vector) {
			const len = length(a);
			return len ? a.divide(len) : new Vector();
		}
		function cross(a: Vector, b: Vector): any {
			const det = (i: number, j: number) => real(real(get(a, i) * get(b, j)) - real(get(a, j) * get(b, i)));
			return size === 2 ? det(0, 1) : new Vector(det(1, 2), det(2, 0), det(0, 1));
		}
		function angle(a: Vector, b: Vector) {
			const c = cross(a, b);
			return real(Math.atan2(size === 2 ? c : length(c), dot(a, b)));
		}
		function rotate(a: Vector, t: number, n?: Vector) {
			const c = real(Math.cos(t)),
				s = real(Math.sin(t));
			if (!n) return new Vector(real(a.x * c) - real(a.y * s), real(a.x * s) + real(a.y * c));
			return a
				.multiply(c)
				.add(cross(n, a).multiply(s))
				.add(n.multiply(dot(n, a) * (1 - c)));
		}
		function blend(a: Vector, b: Vector, t: number) {
			return map((i) => lerp(get(a, i), get(b, i), t));
		}
		method("normalized", function () {
			return unit(this);
		});
		method("direction_to", function (b) {
			return unit(b.subtract(this));
		});
		method("limit_length", function (limit = 1) {
			const len = length(this);
			return len > 0 && len > limit ? this.divide(len).multiply(limit) : new Vector(this);
		});
		method("move_toward", function (b, d) {
			const diff = b.subtract(this),
				len = length(diff);
			return len <= d || len < 1e-5 ? new Vector(b) : this.add(diff.divide(len).multiply(d));
		});
		method("angle", function () {
			return real(Math.atan2(this.y, this.x));
		});
		method("angle_to_point", function (b) {
			return real(Math.atan2(b.y - this.y, b.x - this.x));
		});
		method("angle_to", function (b) {
			return angle(this, b);
		});
		method("signed_angle_to", function (b, axis) {
			return angle(this, b) * (dot(cross(this, b), axis) < 0 ? -1 : 1);
		});
		method("cross", function (b) {
			return cross(this, b);
		});
		method("outer", function (b) {
			return new Basis(this.multiply(b.x), this.multiply(b.y), this.multiply(b.z));
		});
		method("project", function (b) {
			return b.multiply(dot(this, b) / dot(b, b));
		});
		method("slide", function (n) {
			return this.subtract(n.multiply(dot(this, n)));
		});
		method("reflect", function (n) {
			return n.multiply(2 * dot(this, n)).subtract(this);
		});
		method("bounce", function (n) {
			return this.subtract(n.multiply(2 * dot(this, n)));
		});
		method("orthogonal", function () {
			return new Vector(this.y, -this.x);
		});
		method("rotated", function (a, b) {
			return size === 2 ? rotate(this, a) : rotate(this, b, a);
		});
		method("lerp", function (b, t) {
			return blend(this, b, t);
		});
		method("slerp", function (b, t) {
			const start = length(this),
				end = length(b);
			if (!start || !end) return blend(this, b, t);
			const axis = size === 3 ? cross(this, b) : undefined;
			if (axis && !length(axis)) return blend(this, b, t);
			return rotate(this, angle(this, b) * t, axis && unit(axis)).multiply(lerp(start, end, t) / start);
		});
		method("bezier_interpolate", function (c1, c2, b, t) {
			const u = 1 - t;
			return map(
				(i) =>
					u ** 3 * get(this, i) +
					3 * u * u * t * get(c1, i) +
					3 * u * t * t * get(c2, i) +
					t ** 3 * get(b, i),
			);
		});
		method("bezier_derivative", function (c1, c2, b, t) {
			const u = 1 - t;
			return map(
				(i) =>
					3 * u * u * (get(c1, i) - get(this, i)) +
					6 * u * t * (get(c2, i) - get(c1, i)) +
					3 * t * t * (get(b, i) - get(c2, i)),
			);
		});
		method("cubic_interpolate", function (b, pre, post, t) {
			return map((i) => {
				const x = get(this, i),
					y = get(b, i),
					p = get(pre, i),
					q = get(post, i);
				return (
					0.5 *
					(2 * x + (y - p) * t + (2 * p - 5 * x + 4 * y - q) * t * t + (3 * x - 3 * y + q - p) * t * t * t)
				);
			});
		});
		method("cubic_interpolate_in_time", function (b, pre, post, weight, end, start, last) {
			const t = end * weight;
			return map((i) => {
				const x = get(this, i),
					y = get(b, i);
				const a = lerp(get(pre, i), x, start === 0 ? 0 : (t - start) / -start);
				const m = lerp(x, y, end === 0 ? 0.5 : t / end);
				const c = lerp(y, get(post, i), last === end ? 1 : (t - end) / (last - end));
				return lerp(
					lerp(a, m, end === start ? 0 : (t - start) / (end - start)),
					lerp(m, c, last === 0 ? 1 : t / last),
					end === 0 ? 0.5 : t / end,
				);
			});
		});
		method(
			"from_angle",
			function (t) {
				return new Vector(Math.cos(t), Math.sin(t));
			},
			Vector,
		);
		method("octahedron_encode", function () {
			const n = this.divide(Math.abs(this.x) + Math.abs(this.y) + Math.abs(this.z));
			const x = n.z >= 0 ? n.x : (1 - Math.abs(n.y)) * (n.x >= 0 ? 1 : -1);
			const y = n.z >= 0 ? n.y : (1 - Math.abs(n.x)) * (n.y >= 0 ? 1 : -1);
			return new types.Vector2(x * 0.5 + 0.5, y * 0.5 + 0.5);
		});
		method(
			"octahedron_decode",
			function (uv) {
				const x = uv.x * 2 - 1,
					y = uv.y * 2 - 1,
					z = 1 - Math.abs(x) - Math.abs(y);
				const t = clamp(-z, 0, 1);
				return unit(new Vector(x + (x >= 0 ? -t : t), y + (y >= 0 ? -t : t), z));
			},
			Vector,
		);
	}
	for (const name of Object.keys(api)) define(name);
	/* MATH_MODULES */
	// Native fields already have the correct scalar width and every nested
	// value is newly allocated. Give the snapshot ownership of those fields.
	const constructors = [];
	for (const [name, id] of Object.entries(variantTypes)) constructors[id] = types[name];
	function fromNative(id: number, ...parts: any[]) {
		return new constructors[id](internal, ...parts);
	}
	// Read private slots directly. Public getters would allocate and attach a
	// copy for each nested field, and can be shadowed by application code.
	function snapshot(v: any) {
		if (Value.valid(v)) return Value.snapshot(v);
		return Composite.valid(v) ? Composite.snapshot(v) : null;
	}
	return Object.assign(types, { attach, snapshot, fromNative });
}
