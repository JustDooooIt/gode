function transformBounds(t, box, keys) {
	const lo = box.position,
		hi = box.end;
	let min = t.origin,
		max = t.origin;
	for (const k of keys) {
		const col = keys === xy ? t[k] : t.basis[k],
			a = col.multiply(lo[k]),
			b = col.multiply(hi[k]);
		min = min.add(a.min(b));
		max = max.add(a.max(b));
	}
	return new box.constructor(min, max.subtract(min));
}
const angleLerp = (a, b, t) => {
	const d = (b - a) % (2 * Math.PI);
	return a + (((2 * d) % (2 * Math.PI)) - d) * t;
};
const T2 = mathType(
	"Transform2D",
	{ x: "Vector2", y: "Vector2", origin: "Vector2" },
	(...a) => {
		if (a.length === 3) return a;
		const [r = 0, s = new V2(1, 1), skew = 0, p = new V2()] = a.length === 2 ? [a[0], undefined, 0, a[1]] : a;
		return [
			new V2(Math.cos(r) * s.x, Math.sin(r) * s.x),
			new V2(-Math.sin(r + skew) * s.y, Math.cos(r + skew) * s.y),
			p,
		];
	},
	{
		inverse() {
			const t = new T2(new V2(this.x.x, this.y.x), new V2(this.x.y, this.y.y), new V2());
			t.origin = t.basis_xform(this.origin.negate());
			return t;
		},
		affine_inverse() {
			const d = this.determinant();
			if (!d) return copy(this);
			const t = new T2(new V2(this.y.y, -this.x.y).divide(d), new V2(-this.y.x, this.x.x).divide(d), new V2());
			t.origin = t.basis_xform(this.origin.negate());
			return t;
		},
		get_rotation() {
			return this.x.angle();
		},
		get_origin() {
			return copy(this.origin);
		},
		get_scale() {
			return new V2(this.x.length(), Math.sign(this.determinant()) * this.y.length());
		},
		get_skew() {
			return (
				Math.acos(clamp(this.x.normalized().dot(this.y.normalized()) * Math.sign(this.determinant()), -1, 1)) -
				Math.PI / 2
			);
		},
		orthonormalized() {
			const x = this.x.normalized();
			return new T2(x, this.y.slide(x).normalized(), this.origin);
		},
		rotated(r) {
			return new T2(r, new V2()).multiply(this);
		},
		rotated_local(r) {
			return this.multiply(new T2(r, new V2()));
		},
		scaled(s) {
			return new T2(this.x.multiply(s), this.y.multiply(s), this.origin.multiply(s));
		},
		scaled_local(s) {
			return new T2(this.x.multiply(s.x), this.y.multiply(s.y), this.origin);
		},
		translated(v) {
			return new T2(this.x, this.y, this.origin.add(v));
		},
		translated_local(v) {
			return this.translated(this.basis_xform(v));
		},
		determinant() {
			return this.x.cross(this.y);
		},
		basis_xform(v) {
			return this.x.multiply(v.x).add(this.y.multiply(v.y));
		},
		basis_xform_inv(v) {
			return new V2(this.x.dot(v), this.y.dot(v));
		},
		interpolate_with(b, t) {
			return new T2(
				angleLerp(this.get_rotation(), b.get_rotation(), t),
				this.get_scale().lerp(b.get_scale(), t),
				angleLerp(this.get_skew(), b.get_skew(), t),
				this.origin.lerp(b.origin, t),
			);
		},
		is_conformal() {
			const { x, y } = this;
			return (approx(x.x, y.y) && approx(x.y, -y.x)) || (approx(x.x, -y.y) && approx(x.y, y.x));
		},
		looking_at(p = new V2()) {
			return new T2(
				this.get_rotation() + this.affine_inverse().multiply(p).multiply(this.get_scale()).angle(),
				this.origin,
			);
		},
		multiply(b) {
			if (scalar(b)) return new T2(this.x.multiply(b), this.y.multiply(b), this.origin.multiply(b));
			if (b instanceof V2) return this.basis_xform(b).add(this.origin);
			if (b instanceof Rect2) return transformBounds(this, b, xy);
			if (b instanceof T2) return new T2(this.basis_xform(b.x), this.basis_xform(b.y), this.multiply(b.origin));
			return native.multiplyPacked(this, b);
		},
		divide(s) {
			return this.multiply(1 / s);
		},
	},
);
const T3 = mathType(
	"Transform3D",
	{ basis: "Basis", origin: "Vector3" },
	(...a) => {
		if (!a.length) return [new Basis(), new V3()];
		if (a.length === 1) return [basisMap((k) => vec(a[0][k])), vec(a[0].w)];
		return a.length === 2 ? a : [new Basis(a[0], a[1], a[2]), a[3]];
	},
	{
		inverse() {
			const b = this.basis.transposed();
			return new T3(b, b.multiply(this.origin.negate()));
		},
		affine_inverse() {
			const b = this.basis.inverse();
			return new T3(b, b.multiply(this.origin.negate()));
		},
		orthonormalized() {
			return new T3(this.basis.orthonormalized(), this.origin);
		},
		rotated(a, r) {
			return new T3(new Basis(a, r), new V3()).multiply(this);
		},
		rotated_local(a, r) {
			return new T3(this.basis.multiply(new Basis(a, r)), this.origin);
		},
		scaled(s) {
			return new T3(this.basis.scaled(s), this.origin.multiply(s));
		},
		scaled_local(s) {
			return new T3(this.basis.multiply(Basis.from_scale(s)), this.origin);
		},
		translated(v) {
			return new T3(this.basis, this.origin.add(v));
		},
		translated_local(v) {
			return this.translated(this.basis.multiply(v));
		},
		looking_at(p, up = new V3(0, 1, 0), front = false) {
			return new T3(Basis.looking_at(p.subtract(this.origin), up, front), this.origin);
		},
		interpolate_with(b, t) {
			const q = this.basis.get_rotation_quaternion().slerp(b.basis.get_rotation_quaternion(), t).normalized();
			const s = this.basis.get_scale().lerp(b.basis.get_scale(), t);
			return new T3(new Basis(q).multiply(Basis.from_scale(s)), this.origin.lerp(b.origin, t));
		},
		multiply(b) {
			if (scalar(b)) return new T3(this.basis.multiply(b), this.origin.multiply(b));
			if (b instanceof V3) return this.basis.multiply(b).add(this.origin);
			if (b instanceof AABB) return transformBounds(this, b, xyz);
			if (b instanceof Plane)
				return new Plane(
					this.basis.inverse().transposed().multiply(b.normal).normalized(),
					this.multiply(b.get_center()),
				);
			if (b instanceof T3) return new T3(this.basis.multiply(b.basis), this.multiply(b.origin));
			return native.multiplyPacked(this, b);
		},
		divide(s) {
			return this.multiply(1 / s);
		},
	},
);
