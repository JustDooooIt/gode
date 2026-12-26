function boxType<N extends "Rect2" | "Rect2i" | "AABB">(name: N, V, keys) {
	const integer = V === I2,
		space = V === V3;
	const map = (fn) => new V(...keys.map((k) => (integer ? fn(k) | 0 : fn(k))));
	const vtype = V.name;
	function clip(box, from, dir, limit) {
		let enter = 0,
			exit = limit;
		const lo = box.position,
			hi = box.end;
		for (const k of keys) {
			if (!dir[k]) {
				if (from[k] < lo[k] || from[k] > hi[k]) return null;
				continue;
			}
			const a = (lo[k] - from[k]) / dir[k],
				b = (hi[k] - from[k]) / dir[k];
			enter = Math.max(enter, Math.min(a, b));
			exit = Math.min(exit, Math.max(a, b));
			if (enter > exit) return null;
		}
		return from.add(dir.multiply(enter));
	}
	function extreme(size, longest) {
		return keys.reduce((i, k, j) => ((longest ? size[k] > size[keys[i]] : size[k] < size[keys[i]]) ? j : i), 0);
	}
	const Box = mathType(
		name,
		{ position: vtype, size: vtype },
		(...a) => {
			if (!a.length) return [new V(), new V()];
			if (a.length === 1) return [new V(a[0].position), new V(a[0].size)];
			if (a.length === 2) return a;
			return [new V(a[0], a[1]), new V(a[2], a[3])];
		},
		{
			get_center() {
				return this.position.add(integer ? this.size.divi(2) : this.size.multiply(0.5));
			},
			get_area() {
				const s = this.size;
				return integer ? Math.imul(s.x, s.y) : real(s.x * s.y);
			},
			get_volume() {
				const s = this.size;
				return real(s.x * s.y * s.z);
			},
			has_area() {
				return keys.every((k) => this.size[k] > 0);
			},
			has_volume() {
				return keys.every((k) => this.size[k] > 0);
			},
			has_surface() {
				return keys.some((k) => this.size[k] > 0);
			},
			has_point(p) {
				return keys.every(
					(k) => p[k] >= this.position[k] && (space ? p[k] <= this.end[k] : p[k] < this.end[k]),
				);
			},
			intersects(b, border = false) {
				return keys.every((k) =>
					border
						? this.position[k] <= b.end[k] && this.end[k] >= b.position[k]
						: this.position[k] < b.end[k] && this.end[k] > b.position[k],
				);
			},
			encloses(b) {
				return keys.every((k) => this.position[k] <= b.position[k] && this.end[k] >= b.end[k]);
			},
			intersection(b) {
				if (!space && !this.intersects(b)) return new Box();
				const p = this.position.max(b.position),
					s = this.end.min(b.end).subtract(p);
				return keys.some((k) => s[k] < 0) ? new Box() : new Box(p, s);
			},
			merge(b) {
				const p = this.position.min(b.position);
				return new Box(p, this.end.max(b.end).subtract(p));
			},
			expand(v) {
				const p = this.position.min(v);
				return new Box(p, this.end.max(v).subtract(p));
			},
			get_support(v) {
				return map((k) => (v[k] > 0 ? this.end[k] : this.position[k]));
			},
			grow(d) {
				return new Box(
					map((k) => this.position[k] - d),
					map((k) => this.size[k] + 2 * d),
				);
			},
			grow_side(side, d) {
				return this.grow_individual(...[0, 1, 2, 3].map((i) => (i === side ? d : 0)));
			},
			grow_individual(l, t, r, b) {
				const p = this.position,
					s = this.size;
				return new Box(p.x - l, p.y - t, s.x + l + r, s.y + t + b);
			},
			abs() {
				return new Box(this.position.min(this.end), this.size.abs());
			},
			get_endpoint(i) {
				return i < 0 || i > 7
					? new V3()
					: map((k) => (i & (4 >> keys.indexOf(k)) ? this.end[k] : this.position[k]));
			},
			intersects_plane(p) {
				let over = false,
					under = false;
				for (let i = 0; i < 8; i++)
					if (p.is_point_over(this.get_endpoint(i))) over = true;
					else under = true;
				return over && under;
			},
			get_longest_axis_index() {
				return extreme(this.size, true);
			},
			get_shortest_axis_index() {
				return extreme(this.size, false);
			},
			get_longest_axis() {
				return map((k) => Number(k === keys[this.get_longest_axis_index()]));
			},
			get_shortest_axis() {
				return map((k) => Number(k === keys[this.get_shortest_axis_index()]));
			},
			get_longest_axis_size() {
				return this.size[keys[this.get_longest_axis_index()]];
			},
			get_shortest_axis_size() {
				return this.size[keys[this.get_shortest_axis_index()]];
			},
			intersects_ray(p, d) {
				return clip(this, p, d, Infinity);
			},
			intersects_segment(a, b) {
				return clip(this, a, b.subtract(a), 1);
			},
			multiply(t) {
				return t.inverse().multiply(this);
			},
		},
		{ end: { type: vtype, get: (p) => p[0].add(p[1]), set: (p, v) => (p[1] = v.subtract(p[0])) } },
	);
	return Box;
}
const xy = ["x", "y"],
	xyz = [...xy, "z"];
const Rect2 = boxType("Rect2", V2, xy),
	Rect2i = boxType("Rect2i", I2, xy),
	AABB = boxType("AABB", V3, xyz);
function planeHit(p, a, dir, segment) {
	const d = p.normal.dot(dir);
	if (Math.abs(d) < 1e-5) return null;
	const t = -p.distance_to(a) / d;
	return t < -1e-5 || (segment && t > 1.00001) ? null : a.add(dir.multiply(t));
}
const Plane = mathType(
	"Plane",
	{ normal: "Vector3", d: "float" },
	(a = new V3(), b = 0, c, d) => {
		if (scalar(a)) return [new V3(a, b, c), d];
		if (c) {
			const n = a.subtract(c).cross(a.subtract(b)).normalized();
			return [n, n.dot(a)];
		}
		return [a, scalar(b) ? b : a.dot(b)];
	},
	{
		normalized() {
			const l = this.normal.length();
			return l ? new Plane(this.normal.divide(l), this.d / l) : new Plane();
		},
		get_center() {
			return this.normal.multiply(this.d);
		},
		distance_to(p) {
			return real(this.normal.dot(p) - this.d);
		},
		is_point_over(p) {
			return this.distance_to(p) > 0;
		},
		has_point(p, e = 1e-5) {
			return Math.abs(this.distance_to(p)) <= e;
		},
		project(p) {
			return p.subtract(this.normal.multiply(this.distance_to(p)));
		},
		intersect_3(b, c) {
			const n = this.normal,
				m = b.normal,
				k = c.normal,
				d = n.cross(m).dot(k);
			return Math.abs(d) < 1e-5
				? null
				: m.cross(k).multiply(this.d).add(k.cross(n).multiply(b.d)).add(n.cross(m).multiply(c.d)).divide(d);
		},
		intersects_ray(a, d) {
			return planeHit(this, a, d, false);
		},
		intersects_segment(a, b) {
			return planeHit(this, a, b.subtract(a), true);
		},
		negate() {
			return new Plane(this.normal.negate(), -this.d);
		},
		multiply(t) {
			return t.inverse().multiply(this);
		},
	},
	Object.fromEntries(
		xyz.map((k) => [
			k,
			{
				type: "float",
				get: (p) => p[0][k],
				set: (p, v) => {
					p[0] = copy(p[0]);
					p[0][k] = v;
				},
			},
		]),
	),
);
