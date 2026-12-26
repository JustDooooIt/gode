// Copyright(c) 2021 Björn Ottosson
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of
// this software and associated documentation files(the "Software"), to deal in
// the Software without restriction, including without limitation the rights to
// use, copy, modify, merge, publish, distribute, sublicense, and /or sell copies
// of the Software, and to permit persons to whom the Software is furnished to do
// so, subject to the following conditions :
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

// Adapted from Björn Ottosson’s ok_color.h. Only the constant-lightness
// intersection is required for OKHSL.
const rgbRows = [
	[4.0767416621, -3.3077115913, 0.2309699292],
	[-1.2684380046, 2.6097574011, -0.3413193965],
	[-0.0041960863, -0.7034186147, 1.707614701],
];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const slopes = (a, b) => [
	0.3963377774 * a + 0.2158037573 * b,
	-0.1055613458 * a - 0.0638541728 * b,
	-0.0894841775 * a - 1.291485548 * b,
];
function labRgb(L, C, k) {
	const cubes = k.map((x) => (L + x * C) ** 3);
	return rgbRows.map((row) => dot3(row, cubes));
}
function chroma(L, a, b) {
	const k = slopes(a, b);
	const channel = -1.88170328 * a - 0.80936493 * b > 1 ? 0 : 1.81444104 * a - 1.19445276 * b > 1 ? 1 : 2;
	const coeff = [
		[1.19086277, 1.76576728, 0.59662641, 0.75515197, 0.56771245],
		[0.73956515, -0.45954404, 0.08285427, 0.1254107, 0.14503204],
		[1.35733652, -0.00915799, -1.1513021, -0.50559606, 0.00692167],
	][channel];
	function step(row, light, c, target) {
		const p = k.map((x) => light + c * x);
		const f =
			dot3(
				row,
				p.map((x) => x ** 3),
			) - target;
		const d = dot3(
			row,
			p.map((x, i) => 3 * k[i] * x * x),
		);
		const dd = dot3(
			row,
			p.map((x, i) => 6 * k[i] * k[i] * x),
		);
		const u = d / (d * d - 0.5 * f * dd);
		return target && u < 0 ? Infinity : -f * u;
	}
	let S = coeff[0] + coeff[1] * a + coeff[2] * b + coeff[3] * a * a + coeff[4] * a * b;
	S += step(rgbRows[channel], 1, S, 0);
	const cusp = Math.cbrt(1 / Math.max(...labRgb(1, S, k)));
	const triangle = Math.min(L * S, ((1 - L) * cusp * S) / (1 - cusp));
	const max = L <= cusp ? triangle : triangle + Math.min(...rgbRows.map((row) => step(row, L, triangle, 1)));
	const s =
		0.11516993 +
		1 /
			(7.4477897 +
				4.1590124 * b +
				a *
					(-2.19557347 +
						1.75198401 * b +
						a * (-2.13704948 - 10.02301043 * b + a * (-4.24894561 + 5.38770819 * b + 4.69891013 * a))));
	const t =
		0.11239642 +
		1 /
			(1.6132032 -
				0.68124379 * b +
				a *
					(0.40370612 +
						0.90148123 * b +
						a * (-0.27087943 + 0.6122399 * b + a * (0.00299215 - 0.45399568 * b - 0.14661872 * a))));
	const soft = (u, v, n) => (1 / (u ** -n + v ** -n)) ** (1 / n);
	return [soft(L * 0.4, (1 - L) * 0.8, 2), ((0.9 * max) / triangle) * soft(L * s, (1 - L) * t, 4), max];
}
const toeScale = 1.206 / 1.03;
function fromOkhsl(h, s, l) {
	if (l === 0 || l === 1) return [l, l, l];
	const a = Math.cos(2 * Math.PI * h),
		b = Math.sin(2 * Math.PI * h),
		L = (l * l + 0.206 * l) / (toeScale * (l + 0.03));
	const [zero, mid, max] = chroma(L, a, b);
	const low = s < 0.8,
		x = low ? 1.25 * s : 5 * (s - 0.8),
		k = low ? 0.8 * zero : (0.3125 * mid * mid) / zero;
	const C = (low ? 0 : mid) + (x * k) / (1 - (1 - k / (low ? mid : max - mid)) * x);
	return labRgb(L, C, slopes(a, b)).map((v) => clamp(srgb(v), 0, 1));
}
// Color uses floats even in a double-precision engine. Near the gray axis,
// rounding only the final Lab value can change the direction of the hue.
const f32 = Math.fround;
function labRow(x, y, z, a, b, c) {
	const xy = f32(f32(x * f32(a)) + f32(y * f32(b)));
	return f32(xy + f32(z * f32(c)));
}
function toOkhsl(parts) {
	const [r, g, b] = parts
		.slice(0, 3)
		.map((x) => (x <= f32(0.04045) ? f32(x / f32(12.92)) : f32(f32(f32(x + f32(0.055)) / f32(1.055)) ** f32(2.4))));
	const u = f32(Math.cbrt(labRow(r, g, b, 0.4122214708, 0.5363325363, 0.0514459929)));
	const v = f32(Math.cbrt(labRow(r, g, b, 0.2119034982, 0.6806995451, 0.1073969566)));
	const w = f32(Math.cbrt(labRow(r, g, b, 0.0883024619, 0.2817188376, 0.6299787005)));
	const L = labRow(u, v, w, 0.2104542553, 0.793617785, -0.0040720468);
	const A = labRow(u, v, w, 1.9779984951, -2.428592205, 0.4505937099);
	const B = labRow(u, v, w, 0.0259040371, 0.7827717662, -0.808675766);
	const C = Math.hypot(A, B),
		x = toeScale * L - 0.206,
		l = (x + Math.sqrt(x * x + 0.12 * toeScale * L)) / 2;
	// At nearly zero chroma, rounding differences in cbrtf can change the hue
	// that becomes visible when a script increases saturation.
	const h =
		C < 1e-5 && native.neutralHue
			? native.neutralHue(parts[0], parts[1], parts[2])
			: 0.5 + Math.atan2(-B, -A) / (2 * Math.PI);
	if (!C || L === 1) return [h, 0, clamp(l, 0, 1)];
	const [zero, mid, max] = chroma(L, A / C, B / C),
		low = C < mid;
	const k = low ? 0.8 * zero : (0.3125 * mid * mid) / zero,
		delta = low ? C : C - mid;
	const t = delta / (k + (1 - k / (low ? mid : max - mid)) * delta);
	return [h, low ? t * 0.8 : 0.8 + t * 0.2, l].map((x) => clamp(x || 0, 0, 1));
}
