import assert from "node:assert/strict";
import { GD, Node3D, Vector2, Vector2i, Vector3, Vector3i, Vector4, Vector4i,
	Rect2, AABB, Plane, Quaternion, Color, StyleBoxFlat, PackedVector3Array, Basis, Projection, Rect2i, Transform2D, Transform3D, PackedVector4Array, PackedVector2Array } from "godot";

type Counts = Record<"returned"|"converted"|"attached"|"committed", number>;

export function testVectorValues() {
	const sample = (globalThis as {__gode_vector_metrics?: () => Counts}).__gode_vector_metrics;
	const values = [new Vector2(1,2),new Vector2i(-7,5),new Vector3(2,3,4),new Vector3i(2,3,4),
		new Vector4(1,2,3,4), new Vector4i(1,2,3,4),
		new Rect2(1,2,3,4), new Rect2i(1,2,3,4), new AABB(Vector3.UP,Vector3.ONE),
		new Plane(Vector3.UP,3), new Quaternion(1,2,3,4), new Color(0.2,0.3,0.4,0.5),
		new Basis(Vector3.UP,Vector3.RIGHT,Vector3.BACK),new Transform2D(0,Vector2.RIGHT),
		new Transform3D(Basis.IDENTITY,Vector3.UP),new Projection()];
	for (const v of values) {
		const copy = GD.bytes_to_var(GD.var_to_bytes(v));
		assert.ok(copy instanceof v.constructor);
		assert.equal(GD.typeof(copy), GD.typeof(v));
		assert.ok(v.equal(copy));
	}
	for (const i of [new Vector2i(-7,5),new Vector3i(-7,5,1),new Vector4i(-7,5,1,2)]) {
		assert.equal(i.divi(2).x,-3);
		assert.equal(i.module(2).x,-1);
		assert.equal(i.muli(2).x,-14);
		assert.ok(i.muli(2) instanceof i.constructor);
		assert.ok(i.multiply(2n) instanceof i.constructor);
		assert.ok(!(i.multiply(2) instanceof i.constructor));
		assert.throws(()=>i.divi(0), RangeError);
		assert.throws(()=>i.muli(0.5), TypeError);
		assert.equal(i.x,-7);
	}
	assert.equal(new Vector2i(100000001,1).length_squared(),10000000200000002n);
	assert.equal(new Vector3i(2147483647,0,0).muli(2147483647).x,1);
	assert.equal(new Vector2i(new Vector2(-1.75,1.75)).x,-1);
	assert.equal(new Vector4i(1,1,1,1).min_axis_index(),3);
	assert.equal(new Vector4i(1,1,1,1).max_axis_index(),0);
	assert.equal(new Vector4i(0,1,2,3).w,3);
	assert.ok(Vector2.RIGHT.multiply(Transform2D.IDENTITY).equal(Vector2.RIGHT));
	assert.ok(Vector3.UP.multiply(Basis.IDENTITY).equal(Vector3.UP));
	assert.ok(Vector3.UP.multiply(Transform3D.IDENTITY).equal(Vector3.UP));
	assert.ok(new PackedVector2Array([Vector2.RIGHT]).get(0).equal(Vector2.RIGHT));
	const v4 = new Vector4(1,2,3,4);
	assert.ok(new PackedVector4Array([v4]).get(0).equal(v4));
	assert.ok(v4.multiply(Projection.IDENTITY).equal(v4));
	const p = new Projection();
	p.w.z = 7;
	assert.equal(p.w.z,7);
	const r = new Rect2i(1,2,3,4);
	r.position.x = 6;
	assert.equal(r.position.x,6);
	const packed = new PackedVector3Array([Vector3.UP]);
	const moved = new Transform3D(Basis.IDENTITY,Vector3.RIGHT);
	assert.ok(moved.multiply([Vector3.UP]).get(0).equal(new Vector3(1,1,0)));
	assert.ok(moved.multiply(packed).get(0).equal(new Vector3(1,1,0)));
	assert.ok(packed.multiply(moved).get(0).equal(new Vector3(-1,1,0)));
	const style = new StyleBoxFlat();
	style.bg_color = new Color(1,0,0,1);
	const oldColor = style.bg_color;
	style.bg_color.g = 0.5;
	oldColor.a = 0.25;
	assert.equal(style.bg_color.g,0.5);
	assert.equal(style.bg_color.a,0.25);
	assert.equal(oldColor.g,0);
	const node = new Node3D();
	const stale = node.position;
	const staleColumn = node.transform.basis.y;
	try {
		node.position = new Vector3(1,2,3);
		sample?.();
		const old = node.position;
		const read = sample?.();
		if (read) {
			assert.equal(read.returned,1);
			assert.equal(read.attached,1);
		}
		for (let j=0;j<100;j++) {
			assert.equal(old.y,2);
			assert.ok(Vector3.RIGHT.outer(Vector3.UP).y.equal(Vector3.RIGHT));
			assert.ok(new Quaternion().multiply(Vector3.UP).equal(Vector3.UP));
			assert.ok(moved.inverse().multiply(moved).equal(Transform3D.IDENTITY));
			assert.equal(Color.html("#abc").to_html(false),"aabbcc");
			assert.equal(Vector2.RIGHT.add(Vector2.UP).x,1);
			assert.equal(Vector2i.ONE.muli(3).x,3);
			assert.equal(old.add(Vector3.RIGHT).normalized().is_normalized(),true);
			assert.equal(Vector3i.ONE.divi(2).x,0);
			assert.equal(v4.dot(v4),30);
			assert.equal(Vector4i.ONE.muli(4).w,4);
		}
		const math = sample?.();
		if (math) {
			assert.deepEqual(math, {returned:0,converted:0,attached:0,committed:0});
			GD.print("[GodeTest] vector counters ", JSON.stringify({read,math}));
		}
		node.position.y = 100;
		old.x = 50;
		assert.equal(old.y,2);
		assert.ok(node.position.equal(new Vector3(50,100,3)));
		const t = node.transform;
		const origin = t.origin;
		node.scale = new Vector3(2,3,4);
		node.position.z = 44;
		origin.y = 7;
		assert.equal(t.origin.y,7);
		assert.equal(t.origin.z,3);
		assert.equal(node.position.z,44);
		assert.equal(node.position.y,7);
		assert.equal(node.scale.z,4);
		const basisColumn = node.transform.basis.x;
		node.position.z = 46;
		basisColumn.x = 5;
		assert.equal(node.position.z,46);
		assert.equal(node.transform.basis.x.x,5);
		assert.equal(node.transform.basis.y.y,3);
		const detached = new Vector3(node.position);
		detached.y = 300;
		assert.equal(node.position.y,7);
		assert.throws(()=>{ node.position = {x:1,y:2,z:3} as Vector3; },TypeError);
		assert.equal(node.position.y,7);
	} finally {
		node.call("free");
	}
	assert.throws(()=>{ stale.x = 9; }, /deleted/);
	assert.equal(stale.x,0);
	assert.throws(()=>{ staleColumn.x = 3; }, /deleted/);
	assert.equal(staleColumn.x,0);
	GD.print("[GodeTest] vector values passed");
}
