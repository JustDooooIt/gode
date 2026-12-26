const homogeneous = (v, w) => new V4(v.x, v.y, v.z, w);
const degrees = 180 / Math.PI;
const projectionMap = (fn) => new Projection(fn("x", 0), fn("y", 1), fn("z", 2), fn("w", 3));
function diagonal(x, y, z, a, b, c) {
	// Degenerate bounds can produce non-finite results inside the engine.
	return new Projection(
		new V4(internal, x, 0, 0, 0),
		new V4(internal, 0, y, 0, 0),
		new V4(internal, 0, 0, z, 0),
		new V4(internal, a, b, c, 1),
	);
}
function eliminate(p, invert) {
	const rows = axes.map((k, i) => [...axes.map((c) => p[c][k]), ...axes.map((_, j) => Number(i === j))]);
	let det = 1;
	for (let i = 0; i < 4; i++) {
		let pivot = i;
		for (let j = i + 1; j < 4; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[pivot][i])) pivot = j;
		if (!rows[pivot][i]) return invert ? copy(p) : 0;
		if (pivot !== i) {
			[rows[i], rows[pivot]] = [rows[pivot], rows[i]];
			det = -det;
		}
		const scale = rows[i][i];
		det *= scale;
		rows[i] = rows[i].map((x) => x / scale);
		for (let j = 0; j < 4; j++)
			if (j !== i) {
				const factor = rows[j][i];
				rows[j] = rows[j].map((x, k) => x - factor * rows[i][k]);
			}
	}
	return invert ? projectionMap((_, i) => new V4(...rows.map((r) => r[4 + i]))) : real(det);
}
// A shifted frustum changes the center, not the size of its near/far planes.
function extents(p, depth) {
	const w = real(p.w.w - real(depth * p.z.w));
	return new V2(w / p.x.x, w / p.y.y);
}
const Projection = mathType(
	"Projection",
	{ x: "Vector4", y: "Vector4", z: "Vector4", w: "Vector4" },
	(...a) => {
		if (!a.length) return axes.map((k) => new V4(...axes.map((j) => Number(j === k))));
		if (a.length === 4) return a;
		return [...xyz.map((k) => homogeneous(a[0].basis[k], 0)), homogeneous(a[0].origin, 1)];
	},
	{
		create_depth_correction(flip) {
			return diagonal(1, flip ? -1 : 1, -0.5, 0, 0, 0.5);
		},
		create_light_atlas_rect(r) {
			return diagonal(r.size.x, r.size.y, 1, r.position.x, r.position.y, 0);
		},
		create_perspective(fov, aspect, n, f, flip = false) {
			if (!aspect || n === f || !fov) return new Projection();
			const y = (1 / Math.tan(fov / (2 * degrees))) * (flip ? aspect : 1);
			return new Projection(
				new V4(y / aspect, 0, 0, 0),
				new V4(0, y, 0, 0),
				new V4(0, 0, -(f + n) / (f - n), -1),
				new V4(0, 0, (-2 * n * f) / (f - n), 0),
			);
		},
		create_perspective_hmd(fov, aspect, n, f, flip, eye, dist, convergence) {
			const y = (n * Math.tan(fov / (2 * degrees))) / (flip ? aspect : 1),
				x = y * aspect;
			const offset = eye === 1 ? dist / 2 : eye === 2 ? -dist / 2 : 0,
				shift = (offset * n) / convergence;
			return Projection.create_frustum(-x + shift, x + shift, -y, y, n, f).multiply(
				diagonal(1, 1, 1, offset, 0, 0),
			);
		},
		create_for_hmd(eye, aspect, dist, width, lens, sample, n, f) {
			if (eye !== 1 && eye !== 2) return new Projection();
			const add = (width * (sample - 1)) / (4 * lens),
				a = n * (dist / (2 * lens) + add),
				b = n * ((width - dist) / (2 * lens) + add),
				y = (n * width * sample) / (4 * lens * aspect);
			return Projection.create_frustum(eye === 1 ? -b : -a, eye === 1 ? a : b, -y, y, n, f);
		},
		create_orthogonal(l, r, b, t, n, f) {
			return diagonal(
				2 / (r - l),
				2 / (t - b),
				-2 / (f - n),
				-(r + l) / (r - l),
				-(t + b) / (t - b),
				-(f + n) / (f - n),
			);
		},
		create_orthogonal_aspect(size, aspect, n, f, flip = false) {
			const x = (size * (flip ? 1 : aspect)) / 2;
			return Projection.create_orthogonal(-x, x, -x / aspect, x / aspect, n, f);
		},
		create_frustum(l, r, b, t, n, f) {
			if (r <= l || t <= b || f <= n) return new Projection();
			return new Projection(
				new V4((2 * n) / (r - l), 0, 0, 0),
				new V4(0, (2 * n) / (t - b), 0, 0),
				new V4((r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1),
				new V4(0, 0, (-2 * n * f) / (f - n), 0),
			);
		},
		create_frustum_aspect(size, aspect, offset, n, f, flip = false) {
			const x = (size * (flip ? 1 : aspect)) / 2;
			return Projection.create_frustum(
				offset.x - x,
				offset.x + x,
				offset.y - x / aspect,
				offset.y + x / aspect,
				n,
				f,
			);
		},
		create_fit_aabb(b) {
			const s = b.size,
				t = b.position.add(b.end).negate().divide(s);
			return diagonal(2 / s.x, 2 / s.y, 2 / s.z, t.x, t.y, t.z);
		},
		determinant() {
			return eliminate(this, false);
		},
		inverse() {
			return eliminate(this, true);
		},
		perspective_znear_adjusted(n) {
			const p = copy(this),
				f = p.get_z_far();
			p.z.z = -(f + n) / (f - n);
			p.w.z = (-2 * n * f) / (f - n);
			return p;
		},
		get_projection_plane(i) {
			const k = ["z", "z", "x", "y", "x", "y"][i],
				s = [1, -1, 1, -1, -1, 1][i];
			if (!k) return new Plane();
			const v = axes.map((c) => this[c].w + s * this[c][k]);
			return new Plane(-v[0], -v[1], -v[2], v[3]).normalized();
		},
		flipped_y() {
			const p = copy(this);
			p.y = p.y.negate();
			return p;
		},
		jitter_offseted(v) {
			const p = copy(this);
			p.w.x += v.x;
			p.w.y += v.y;
			return p;
		},
		get_fovy(x, aspect) {
			return degrees * 2 * Math.atan(aspect * Math.tan(x / (2 * degrees)));
		},
		get_z_far() {
			const { w, z } = this;
			return real(real(w.w - w.z) / real(z.w - z.z));
		},
		get_z_near() {
			const { w, z } = this;
			return real(real(w.w + w.z) / real(z.w + z.z));
		},
		get_aspect() {
			return real(this.y.y / this.x.x);
		},
		get_fov() {
			const offset = this.z.x,
				scale = this.x.x;
			const right = real(Math.atan2(real(offset + 1), scale));
			const left = real(Math.atan2(real(offset - 1), scale));
			return real(real(180 / real(Math.PI)) * real(right - left));
		},
		is_orthogonal() {
			return this.z.w === 0;
		},
		get_viewport_half_extents() {
			return extents(this, this.get_z_near());
		},
		get_far_plane_half_extents() {
			return extents(this, this.get_z_far());
		},
		get_pixels_per_meter(width) {
			return Math.trunc(real(width / (2 * this.get_viewport_half_extents().x)));
		},
		get_lod_multiplier() {
			return real(2 / this.x.x);
		},
		multiply(b) {
			if (b instanceof V4) return axes.map((k) => this[k].multiply(b[k])).reduce((a, v) => a.add(v));
			return projectionMap((k) => this.multiply(b[k]));
		},
	},
);
