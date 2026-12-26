extends SceneTree

# Native reference for the independent Node implementation. Emit only primitives
# so the comparison cannot accidentally use the extension's Variant conversion.
func _init() -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = 1729
	for i in 36:
		var v := Vector3(rng.randf_range(-1, 1), rng.randf_range(-1, 1), rng.randf_range(-1, 1))
		var order := i % 6
		var basis := Basis.from_euler(v, order)
		var q := Quaternion.from_euler(v)
		var point := Vector3(1, 2, -3)
		var transform := Transform3D(basis, v)
		var box := transform * AABB(Vector3(-1, -2, 0), Vector3(3, 5, 7))
		var rect := Transform2D(v.x, Vector2(v.y, v.z)) * Rect2(1, 2, 3, 4)
		var projection := Projection.create_perspective(60 + v.x, 1.5, 0.1, 40, i % 2 == 0)
		var color := Color.from_ok_hsl(i / 36.0, 0.5, 0.6)
		var plane := Plane(v.normalized(), 0.25)
		var hit := plane.project(point)
		var values := [basis * point, point * basis, q * point, point * q,
			transform * point, point * transform, box.position, box.size, rect.position,
			rect.size, projection * Vector4(1, 2, -3, 1), hit, color]
		var result := [v.x, v.y, v.z]
		for value in values:
			var count := 2 if value is Vector2 else (3 if value is Vector3 else 4)
			for j in count:
				result.append(value[j])
		var shift := i / 16.0
		var shifted := Projection.create_orthogonal(-2 + shift, 1 + shift, 0.5 - shift, 3 - shift, 0.1, 10)
		if i % 2:
			shifted = Projection.create_frustum(-2 + shift, 1 + shift, 0.5 - shift, 3 - shift, 0.1, 10)
		var near_size := shifted.get_viewport_half_extents()
		var far_size := shifted.get_far_plane_half_extents()
		result.append_array([shifted.get_aspect(), shifted.get_fov(), shifted.get_lod_multiplier(),
			shifted.get_pixels_per_meter(917), near_size.x, near_size.y, far_size.x, far_size.y])
		print("MATH_REF ", JSON.stringify(result, "", true, true))
	quit()
