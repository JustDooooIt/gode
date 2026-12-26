const palette = __PALETTE__;
const channels = ["r", "g", "b", "a"];
const colorMap = (fn) => new Color(fn("r"), fn("g"), fn("b"), fn("a"));
const byte = (x) => clamp(Math.round(Math.fround(x * 255)), 0, 255);
const linear = (x) => (x < 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const srgb = (x) => (x < 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
function packColor(c, order, bits) {
	const mask = (1 << bits) - 1;
	let value = 0n;
	for (const k of order) {
		const x = Math.fround(c[k] * mask);
		value = (value << BigInt(bits)) | BigInt((Math.sign(x) * Math.round(Math.abs(x))) & mask);
	}
	return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value;
}
function unpackColor(n, bits) {
	const mask = (1 << bits) - 1;
	const channel = (i) => Number((BigInt(n) >> BigInt(bits * i)) & BigInt(mask)) / mask;
	return new Color(channel(3), channel(2), channel(1), channel(0));
}
function hsv([r, g, b]) {
	const v = Math.max(r, g, b),
		d = v - Math.min(r, g, b);
	let h = !d ? 0 : v === r ? (g - b) / d : v === g ? 2 + (b - r) / d : 4 + (r - g) / d;
	return [(h < 0 ? h + 6 : h) / 6, v ? d / v : 0, v];
}
function rgb(h, s, v) {
	const x = posmod(h, 1) * 6,
		i = Math.floor(x),
		f = x - i,
		p = v * (1 - s),
		q = v * (1 - s * f),
		t = v * (1 - s * (1 - f));
	return [
		[v, t, p],
		[q, v, p],
		[p, v, t],
		[p, q, v],
		[t, p, v],
		[v, p, q],
	][i];
}
function colorFields() {
	const fields = {};
	channels.forEach(
		(k, i) =>
			(fields[k + "8"] = {
				type: "int",
				get: (p) => byte(p[i]),
				set: (p, v) => (p[i] = Math.fround(clamp(v, 0, 255) / 255)),
			}),
	);
	function space(names, read, write) {
		names.forEach(
			(k, i) =>
				(fields[k] = {
					type: "float",
					get: (p) => read(p)[i],
					set: (p, v) => {
						const values = read(p);
						values[i] = v;
						p.splice(0, 3, ...write(...values).map(Math.fround));
					},
				}),
		);
	}
	space(["h", "s", "v"], hsv, rgb);
	space(["ok_hsl_h", "ok_hsl_s", "ok_hsl_l"], toOkhsl, fromOkhsl);
	return fields;
}
const Color = mathType(
	"Color",
	{ r: "float", g: "float", b: "float", a: "float" },
	(a: number | string | import("godot").Color = 0, b, c, d = 1) => {
		if (typeof a === "string") a = Color.from_string(a, new Color());
		if (a instanceof Color) return [a.r, a.g, a.b, b ?? a.a];
		return [a, b ?? 0, c ?? 0, d];
	},
	{
		to_argb32() {
			return packColor(this, "argb", 8);
		},
		to_argb64() {
			return packColor(this, "argb", 16);
		},
		to_abgr32() {
			return packColor(this, "abgr", 8);
		},
		to_abgr64() {
			return packColor(this, "abgr", 16);
		},
		to_rgba32() {
			return packColor(this, "rgba", 8);
		},
		to_rgba64() {
			return packColor(this, "rgba", 16);
		},
		to_html(alpha = true) {
			return channels
				.slice(0, alpha ? 4 : 3)
				.map((k) => byte(this[k]).toString(16).padStart(2, "0"))
				.join("");
		},
		clamp(lo = new Color(0, 0, 0, 0), hi = new Color(1, 1, 1, 1)) {
			return colorMap((k) => clamp(this[k], lo[k], hi[k]));
		},
		inverted() {
			return new Color(1 - this.r, 1 - this.g, 1 - this.b, this.a);
		},
		lerp(b, t) {
			return colorMap((k) => lerp(this[k], b[k], t));
		},
		lightened(t) {
			return colorMap((k) => (k === "a" ? this.a : lerp(this[k], 1, t)));
		},
		darkened(t) {
			return colorMap((k) => (k === "a" ? this.a : this[k] * (1 - t)));
		},
		blend(b) {
			const w = this.a * (1 - b.a),
				a = w + b.a;
			return colorMap((k) => (k === "a" ? a : a ? (this[k] * w + b[k] * b.a) / a : 0));
		},
		get_luminance() {
			return real(0.2126 * this.r + 0.7152 * this.g + 0.0722 * this.b);
		},
		srgb_to_linear() {
			return colorMap((k) => (k === "a" ? this.a : linear(this[k])));
		},
		linear_to_srgb() {
			return colorMap((k) => (k === "a" ? this.a : srgb(this[k])));
		},
		hex(n) {
			return unpackColor(n, 8);
		},
		hex64(n) {
			return unpackColor(n, 16);
		},
		html(s) {
			if (!Color.html_is_valid(s)) return new Color();
			let h = s.replace(/^#/, "");
			if (h.length <= 4)
				h = h
					.split("")
					.map((x) => x + x)
					.join("");
			return Color.hex(parseInt(h.padEnd(8, "f"), 16));
		},
		html_is_valid(s) {
			return /^#?(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s);
		},
		from_string(s, fallback) {
			if (Color.html_is_valid(s)) return Color.html(s);
			const n = palette[s.toUpperCase().replace(/[ _\-\t\n]/g, "")];
			return n === undefined ? copy(fallback) : Color.hex(n);
		},
		from_hsv(h, s, v, a = 1) {
			const [r, g, b] = rgb(h, s, v);
			return new Color(r, g, b, a);
		},
		from_ok_hsl(h, s, l, a = 1) {
			const [r, g, b] = fromOkhsl(h, s, l);
			return new Color(r, g, b, clamp(a, 0, 1));
		},
		from_rgbe9995(n) {
			const m = 2 ** ((n >>> 27) - 24);
			return new Color((n & 511) * m, ((n >>> 9) & 511) * m, ((n >>> 18) & 511) * m);
		},
		from_rgba8(r, g, b, a = 255) {
			return new Color(r / 255, g / 255, b / 255, a / 255);
		},
		add(b) {
			return colorMap((k) => this[k] + b[k]);
		},
		subtract(b) {
			return colorMap((k) => this[k] - b[k]);
		},
		negate() {
			return colorMap((k) => 1 - this[k]);
		},
		multiply(b) {
			return colorMap((k) => this[k] * (scalar(b) ? b : b[k]));
		},
		divide(b) {
			return colorMap((k) => this[k] / (scalar(b) ? b : b[k]));
		},
	},
	colorFields(),
);
