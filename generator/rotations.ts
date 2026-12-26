const unitAxis = (i) => new V3(...xyz.map((_, j) => Number(i === j)));
const vec = (q) => new V3(q.x, q.y, q.z);
const quat = (v, w) => new Quaternion(v.x, v.y, v.z, w);
const qmap = (f) => new Quaternion(f("x"), f("y"), f("z"), f("w"));
const orders = [
	[0, 1, 2],
	[0, 2, 1],
	[1, 0, 2],
	[1, 2, 0],
	[2, 0, 1],
	[2, 1, 0],
];
function euler(b, order) {
	if (!orders[order]) return new V3();
	const [i, j, k] = orders[order],
		sign = (j - i + 3) % 3 === 1 ? 1 : -1;
	const m = (r, c) => b[xyz[c]][xyz[r]];
	const v = [0, 0, 0],
		s = sign * m(i, k);
	if (Math.abs(s) < 1 - 2.5e-7) {
		// Preserve the full angle for isolated Y (XYZ) and X (YXZ) rotations.
		if ((order === 0 || order === 2) && m(j, j) === 1 && !m(j, i) && !m(i, j) && !m(j, k) && !m(k, j)) {
			v[j] = Math.atan2(s, m(i, i));
			return new V3(...v);
		}
		v[i] = Math.atan2(-sign * m(j, k), m(k, k));
		v[j] = Math.asin(s);
		v[k] = Math.atan2(-sign * m(i, j), m(i, i));
	} else {
		v[j] = (Math.sign(s) * Math.PI) / 2;
		if (order === 3 || order === 4) v[k] = Math.atan2(sign * m(j, i), m(j, j));
		else v[i] = Math.atan2(sign * m(k, j), m(j, j));
	}
	return new V3(...v);
}
function rotationQuat(b) {
	const m = (r, c) => b[xyz[c]][xyz[r]];
	const trace = m(0, 0) + m(1, 1) + m(2, 2);
	if (trace > 0) {
		const s = 2 * Math.sqrt(trace + 1);
		return new Quaternion((m(2, 1) - m(1, 2)) / s, (m(0, 2) - m(2, 0)) / s, (m(1, 0) - m(0, 1)) / s, s / 4);
	}
	const i = [0, 1, 2].reduce((a, b) => (m(a, a) > m(b, b) ? a : b)),
		j = (i + 1) % 3,
		k = (i + 2) % 3;
	const s = 2 * Math.sqrt(1 + m(i, i) - m(j, j) - m(k, k)),
		q = [0, 0, 0];
	q[i] = s / 4;
	q[j] = (m(i, j) + m(j, i)) / s;
	q[k] = (m(i, k) + m(k, i)) / s;
	return new Quaternion(q[0], q[1], q[2], (m(k, j) - m(j, k)) / s);
}
function spherical(a, b, t, shortest) {
	let d = a.dot(b);
	if (shortest && d < 0) {
		d = -d;
		b = b.negate();
	}
	if (!shortest && Math.abs(d) > 0.9999) return copy(a);
	let u = 1 - t,
		v = t;
	if (1 - d > 1e-5) {
		const theta = Math.acos(d);
		u = Math.sin(u * theta) / Math.sin(theta);
		v = Math.sin(t * theta) / Math.sin(theta);
	}
	return a.multiply(u).add(b.multiply(v));
}
function cubicQuat(start, end, pre, post, t, ...times) {
	let [a, b, p, q] = [start, end, pre, post].map((v) => new Basis(v).get_rotation_quaternion());
	if (a.dot(p) < 0) p = p.negate();
	const flip = a.dot(b) < 0;
	if (flip) b = b.negate();
	if (flip ? b.dot(q) <= 0 : b.dot(q) < 0) q = q.negate();
	function interpolate(origin) {
		const [u, v, l, r] = [a, b, p, q].map((x) =>
			x === origin ? new V3() : vec(origin.inverse().multiply(x).log()),
		);
		const w = times.length ? u.cubic_interpolate_in_time(v, l, r, t, ...times) : u.cubic_interpolate(v, l, r, t);
		return origin.multiply(quat(w, 0).exp());
	}
	return interpolate(a).slerp(interpolate(b), t);
}
const Quaternion = mathType(
	"Quaternion",
	{ x: "float", y: "float", z: "float", w: "float" },
	(...a) => {
		if (!a.length) return [0, 0, 0, 1];
		if (a.length === 4) return a;
		if (a.length === 1) return Composite.parts(rotationQuat(a[0]));
		const [v, b] = a;
		if (scalar(b)) {
			const l = v.length();
			if (!l) return [0, 0, 0, 0];
			return [...xyz.map((k) => (v[k] * Math.sin(b / 2)) / l), Math.cos(b / 2)];
		}
		const d = v.dot(b),
			s = Math.sqrt((1 + d) * 2),
			cross = v.cross(b);
		return d < -1 + 1e-5 ? [0, 1, 0, 0] : [...xyz.map((k) => cross[k] / s), s / 2];
	},
	{
		length() {
			return real(Math.sqrt(this.length_squared()));
		},
		length_squared() {
			return this.dot(this);
		},
		dot(b) {
			return real(axes.reduce((s, k) => s + this[k] * b[k], 0));
		},
		normalized() {
			return this.divide(this.length());
		},
		is_normalized() {
			return Math.abs(this.length_squared() - 1) < 0.001;
		},
		inverse() {
			return quat(vec(this).negate(), this.w);
		},
		log() {
			return quat(this.get_axis().multiply(this.get_angle()), 0);
		},
		exp() {
			const v = vec(this),
				l = v.length();
			return l < 1e-5 ? new Quaternion() : new Quaternion(v.divide(l), l);
		},
		angle_to(b) {
			return Math.acos(clamp(2 * this.dot(b) ** 2 - 1, -1, 1));
		},
		slerp(b, t) {
			return spherical(this, b, t, true);
		},
		slerpni(b, t) {
			return spherical(this, b, t, false);
		},
		spherical_cubic_interpolate(b, pre, post, t) {
			return cubicQuat(this, b, pre, post, t);
		},
		spherical_cubic_interpolate_in_time(b, pre, post, t, ...times) {
			return cubicQuat(this, b, pre, post, t, ...times);
		},
		get_euler(order = 2) {
			return new Basis(this).get_euler(order);
		},
		from_euler(v) {
			return orders[2].map((i) => new Quaternion(unitAxis(i), v[xyz[i]])).reduce((a, b) => a.multiply(b));
		},
		get_axis() {
			return Math.abs(this.w) > 1 - 1e-5 ? vec(this) : vec(this).divide(Math.sqrt(1 - this.w * this.w));
		},
		get_angle() {
			return 2 * Math.acos(this.w);
		},
		add(b) {
			return qmap((k) => this[k] + b[k]);
		},
		subtract(b) {
			return qmap((k) => this[k] - b[k]);
		},
		negate() {
			return qmap((k) => -this[k]);
		},
		divide(b) {
			return qmap((k) => this[k] / b);
		},
		multiply(b) {
			if (scalar(b)) return qmap((k) => this[k] * b);
			const u = vec(this),
				v = vec(b),
				uv = u.cross(v);
			if (b instanceof V3) return v.add(uv.multiply(this.w).add(u.cross(uv)).multiply(2));
			return quat(v.multiply(this.w).add(u.multiply(b.w)).add(uv), this.w * b.w - u.dot(v));
		},
	},
);
const basisMap = (f) => new Basis(f("x"), f("y"), f("z"));
const Basis = mathType(
	"Basis",
	{ x: "Vector3", y: "Vector3", z: "Vector3" },
	(...a) => {
		if (!a.length || (a.length === 2 && a[0].is_zero_approx())) return [0, 1, 2].map(unitAxis);
		if (a.length === 3) return a;
		const q = a.length === 2 ? new Quaternion(a[0], a[1]) : a[0],
			{ x, y, z, w } = q,
			s = 2 / q.length_squared();
		return [
			new V3(1 - s * (y * y + z * z), s * (x * y + w * z), s * (x * z - w * y)),
			new V3(s * (x * y - w * z), 1 - s * (x * x + z * z), s * (y * z + w * x)),
			new V3(s * (x * z + w * y), s * (y * z - w * x), 1 - s * (x * x + y * y)),
		];
	},
	{
		inverse() {
			const { x, y, z } = this,
				d = this.determinant();
			return d ? new Basis(y.cross(z), z.cross(x), x.cross(y)).transposed().divide(d) : copy(this);
		},
		transposed() {
			return basisMap((k) => new V3(this.x[k], this.y[k], this.z[k]));
		},
		orthonormalized() {
			const x = this.x.normalized(),
				y = this.y.slide(x).normalized(),
				z = this.z;
			return new Basis(
				x,
				y,
				z
					.subtract(x.multiply(x.dot(z)))
					.subtract(y.multiply(y.dot(z)))
					.normalized(),
			);
		},
		determinant() {
			return this.x.dot(this.y.cross(this.z));
		},
		rotated(a, t) {
			return new Basis(a, t).multiply(this);
		},
		scaled(v) {
			return basisMap((k) => this[k].multiply(v));
		},
		scaled_local(v) {
			return basisMap((k) => this[k].multiply(v[k]));
		},
		get_scale() {
			return new V3(...xyz.map((k) => this[k].length())).multiply(Math.sign(this.determinant()));
		},
		get_euler(order = 2) {
			return euler(this, order);
		},
		tdotx(v) {
			return this.x.dot(v);
		},
		tdoty(v) {
			return this.y.dot(v);
		},
		tdotz(v) {
			return this.z.dot(v);
		},
		slerp(b, t) {
			const rot = new Basis(new Quaternion(this).slerp(new Quaternion(b), t));
			const u = this.transposed(),
				v = b.transposed();
			return rot.scaled(new V3(...xyz.map((k) => lerp(u[k].length(), v[k].length(), t))));
		},
		is_orthonormal() {
			const { x, y, z } = this;
			return (
				[x, y, z].every((v) => approx(v.length_squared(), 1)) &&
				approx(x.dot(y), 0) &&
				approx(x.dot(z), 0) &&
				approx(y.dot(z), 0)
			);
		},
		is_conformal() {
			const { x, y, z } = this;
			return (
				approx(x.length_squared(), y.length_squared()) &&
				approx(x.length_squared(), z.length_squared()) &&
				approx(x.dot(y), 0) &&
				approx(x.dot(z), 0) &&
				approx(y.dot(z), 0)
			);
		},
		get_rotation_quaternion() {
			const b = this.orthonormalized();
			return rotationQuat(b.determinant() < 0 ? b.multiply(-1) : b);
		},
		looking_at(target, up = new V3(0, 1, 0), front = false) {
			if (target.is_zero_approx() || up.is_zero_approx()) return new Basis();
			const z = target.normalized().multiply(front ? 1 : -1);
			let x = up.cross(z);
			if (x.is_zero_approx()) {
				// Godot chooses an axis perpendicular to up when the directions coincide.
				const a = up.abs();
				x = up.cross(unitAxis(a.x <= a.y && a.x <= a.z ? 0 : 1));
			}
			x = x.normalized();
			return new Basis(x, z.cross(x), z);
		},
		from_scale(s) {
			return new Basis().scaled(s);
		},
		from_euler(v, order = 2) {
			return (orders[order] || []).reduce((b, i) => b.multiply(new Basis(unitAxis(i), v[xyz[i]])), new Basis());
		},
		multiply(b) {
			if (b instanceof V3) return this.x.multiply(b.x).add(this.y.multiply(b.y)).add(this.z.multiply(b.z));
			return basisMap((k) => (scalar(b) ? this[k].multiply(b) : this.multiply(b[k])));
		},
		divide(s) {
			return basisMap((k) => this[k].divide(s));
		},
	},
);
