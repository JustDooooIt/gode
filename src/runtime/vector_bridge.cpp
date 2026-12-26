#include "runtime/vector_bridge.h"
#include "runtime/value_convert.h"
#include "vector_source.gen.h"

#include <godot_cpp/core/object.hpp>
#include <godot_cpp/variant/builtin_types.hpp>

#include <cstdlib>
#include <string>

namespace gode {
namespace {
using godot::StringName;
using godot::Variant;

Napi::ObjectReference bridge;
struct Metrics {
	uint64_t returned = 0, converted = 0, attached = 0, committed = 0;
};
Metrics metrics;
bool instrument = false;

template <class V>
Napi::Value pack(Napi::Env env, const V &v) {
	napi_value args[V::AXIS_COUNT + 1];
	args[0] = Napi::Number::New(env, godot::GetTypeInfo<V>::VARIANT_TYPE);
	for (int i = 0; i < V::AXIS_COUNT; i++) {
		args[i + 1] = Napi::Number::New(env, v[i]);
	}
	return bridge.Value().Get("fromNative").As<Napi::Function>().Call(V::AXIS_COUNT + 1, args);
}

// Read the Variant type ID and its independent components in constructor
// order. Braced initialization below keeps reads ordered left to right.
struct Snapshot {
	Napi::Array parts;
	uint32_t index = 0;

	template <class T>
	T number() {
		const auto component = parts.Get(index++);
		if (!component.IsNumber()) {
			throw Napi::TypeError::New(parts.Env(), "Invalid math component");
		}
		if constexpr (std::is_integral_v<T>) {
			return component.As<Napi::Number>().Int32Value();
		} else {
			return static_cast<T>(component.As<Napi::Number>().DoubleValue());
		}
	}

	template <class V>
	V vector() {
		V v;
		for (int i = 0; i < V::AXIS_COUNT; i++) {
			v[i] = number<std::remove_reference_t<decltype(v[i])>>();
		}
		return v;
	}

	godot::Basis basis() {
		return { vector<godot::Vector3>(), vector<godot::Vector3>(), vector<godot::Vector3>() };
	}

	Variant read() {
		using namespace godot;
		switch (number<int32_t>()) {
			case Variant::VECTOR2:
				return vector<Vector2>();
			case Variant::VECTOR2I:
				return vector<Vector2i>();
			case Variant::VECTOR3:
				return vector<Vector3>();
			case Variant::VECTOR3I:
				return vector<Vector3i>();
			case Variant::VECTOR4:
				return vector<Vector4>();
			case Variant::VECTOR4I:
				return vector<Vector4i>();
			case Variant::RECT2:
				return Rect2{ vector<Vector2>(), vector<Vector2>() };
			case Variant::RECT2I:
				return Rect2i{ vector<Vector2i>(), vector<Vector2i>() };
			case Variant::AABB:
				return AABB{ vector<Vector3>(), vector<Vector3>() };
			case Variant::PLANE:
				return Plane{ vector<Vector3>(), number<real_t>() };
			case Variant::BASIS:
				return basis();
			case Variant::TRANSFORM2D:
				return Transform2D{ vector<Vector2>(), vector<Vector2>(), vector<Vector2>() };
			case Variant::TRANSFORM3D:
				return Transform3D{ basis(), vector<Vector3>() };
			case Variant::PROJECTION:
				return Projection{ vector<Vector4>(), vector<Vector4>(), vector<Vector4>(), vector<Vector4>() };
			case Variant::QUATERNION:
				return Quaternion{ number<real_t>(), number<real_t>(), number<real_t>(), number<real_t>() };
			case Variant::COLOR:
				return Color{ number<float>(), number<float>(), number<float>(), number<float>() };
			default:
				throw Napi::TypeError::New(parts.Env(), "Unknown math type");
		}
	}
};

// Read only independent fields from Godot, never derived properties.
struct MathLayout {
	Variant::Type type;
	const char *fields[4];
};

constexpr MathLayout layouts[] = {
	{ Variant::RECT2, { "position", "size" } },
	{ Variant::RECT2I, { "position", "size" } },
	{ Variant::AABB, { "position", "size" } },
	{ Variant::PLANE, { "normal", "d" } },
	{ Variant::BASIS, { "x", "y", "z" } },
	{ Variant::TRANSFORM2D, { "x", "y", "origin" } },
	{ Variant::TRANSFORM3D, { "basis", "origin" } },
	{ Variant::PROJECTION, { "x", "y", "z", "w" } },
	{ Variant::QUATERNION, { "x", "y", "z", "w" } },
	{ Variant::COLOR, { "r", "g", "b", "a" } },
};

// Patch only the changed field of the latest root. A cached child must not undo
// unrelated changes made by physics, animations or a different JS snapshot.
Variant patch(Variant current, const Napi::Array &path, uint32_t index, const Variant &value) {
	const auto key = godot::String::utf8(path.Get(index).As<Napi::String>().Utf8Value().c_str());
	bool valid = false;
	Variant next = value;
	if (index + 1 < path.Length()) {
		auto child = current.get_named(key, valid);
		if (!valid) {
			throw Napi::Error::New(path.Env(), "Invalid math property path");
		}
		next = patch(child, path, index + 1, value);
	}
	current.set_named(key, next, valid);
	if (!valid) {
		throw Napi::Error::New(path.Env(), "Cannot update math property");
	}
	return current;
}

Napi::Value commit(const Napi::CallbackInfo &info) {
	auto env = info.Env();
	bool lossless = false;
	const auto id = info[0].As<Napi::BigInt>().Uint64Value(&lossless);
	const StringName property(godot::String::utf8(info[1].As<Napi::String>().Utf8Value().c_str()));
	auto path = info[2].As<Napi::Array>();
	auto value = napi_to_godot(info[3]);
	if (env.IsExceptionPending()) {
		return env.Undefined();
	}
	auto *owner = lossless ? godot::ObjectDB::get_instance(id) : nullptr;
	if (!owner) {
		throw Napi::Error::New(env, "Math value owner has been deleted");
	}
	Variant object(owner);
	bool valid = false;
	auto root = object.get_named(property, valid);
	if (!valid || path.Length() == 0) {
		throw Napi::Error::New(env, "Invalid math owner property");
	}
	auto updated = patch(root, path, 0, value);
	object.set_named(property, updated, valid);
	if (!valid) {
		throw Napi::Error::New(env, "Cannot write math owner property");
	}
	if (instrument) {
		++metrics.committed;
	}
	return env.Undefined();
}

Napi::Value stringify(const Napi::CallbackInfo &info) {
	Variant value;
	if (!info[0].IsObject() || !vector_from_js(info[0].As<Napi::Object>(), value)) {
		throw Napi::TypeError::New(info.Env(), "Expected a Godot math value");
	}
	return Napi::String::New(info.Env(), value.stringify().utf8().get_data());
}

Napi::Value neutral_hue(const Napi::CallbackInfo &info) {
	const Variant color = godot::Color(info[0].As<Napi::Number>().FloatValue(),
			info[1].As<Napi::Number>().FloatValue(), info[2].As<Napi::Number>().FloatValue());
	bool valid = false;
	const auto hue = color.get_named("ok_hsl_h", valid);
	if (!valid) {
		throw Napi::Error::New(info.Env(), "Cannot read Color.ok_hsl_h");
	}
	return Napi::Number::New(info.Env(), static_cast<double>(hue));
}

Napi::Value multiply_packed(const Napi::CallbackInfo &info) {
	Variant transform, points;
	if (!vector_from_js(info[0].As<Napi::Object>(), transform)) {
		throw Napi::TypeError::New(info.Env(), "Expected a transform");
	}
	if (transform.get_type() == Variant::TRANSFORM2D) {
		points = napi_to_godot<godot::PackedVector2Array>(info[1]);
	} else if (transform.get_type() == Variant::TRANSFORM3D) {
		points = napi_to_godot<godot::PackedVector3Array>(info[1]);
	} else {
		throw Napi::TypeError::New(info.Env(), "Expected a transform");
	}
	if (info.Env().IsExceptionPending()) {
		return info.Env().Undefined();
	}
	Variant result;
	bool valid = false;
	Variant::evaluate(Variant::OP_MULTIPLY, transform, points, result, valid);
	if (!valid) {
		throw Napi::TypeError::New(info.Env(), "Invalid packed vector transform");
	}
	return godot_to_napi(info.Env(), result);
}

Napi::Value sample(const Napi::CallbackInfo &info) {
	auto out = Napi::Object::New(info.Env());
	out.Set("returned", double(metrics.returned));
	out.Set("converted", double(metrics.converted));
	out.Set("attached", double(metrics.attached));
	out.Set("committed", double(metrics.committed));
	metrics = {};
	return out;
}
} // namespace

void init_vector_bridge(Napi::Env env, Napi::Object exports) {
	std::string source;
	for (auto chunk : vector_source) {
		source += chunk;
	}
	auto factory = env.RunScript(source).As<Napi::Function>();
	auto native = Napi::Object::New(env);
	native.Set("stringify", Napi::Function::New(env, stringify));
	native.Set("neutralHue", Napi::Function::New(env, neutral_hue));
	native.Set("multiplyPacked", Napi::Function::New(env, multiply_packed));
	auto signatures = Napi::String::New(env, vector_signatures);
	auto single = Napi::Boolean::New(env, sizeof(real_t) == 4);
	auto api = factory.Call({ Napi::Function::New(env, commit), signatures, single, exports, native }).As<Napi::Object>();
	bridge = Napi::Persistent(api);
	bridge.SuppressDestruct();
	instrument = std::getenv("GODE_VECTOR_METRICS") != nullptr;
	if (instrument) {
		env.Global().Set("__gode_vector_metrics", Napi::Function::New(env, sample));
	}
}

void reset_vector_bridge() {
	if (!bridge.IsEmpty()) {
		bridge.Reset();
	}
	metrics = {};
}

Napi::Function vector_constructor(Napi::Env env, const char *name) {
	return bridge.Value().Get(name).As<Napi::Function>();
}

bool attach_vector(Napi::Object value, Napi::Value owner, const StringName &property) {
	if (bridge.IsEmpty()) {
		return false;
	}
	auto key = Napi::String::New(value.Env(), godot::String(property).utf8().get_data());
	auto attach = bridge.Value().Get("attach").As<Napi::Function>();
	const bool attached = attach.Call({ value, owner, key }).As<Napi::Boolean>().Value();
	if (instrument && attached) {
		++metrics.attached;
	}
	return attached;
}

Napi::Value vector_to_js(Napi::Env env, const Variant &value) {
	if (instrument) {
		++metrics.returned;
	}
	switch (value.get_type()) {
		case Variant::VECTOR2:
			return pack(env, value.operator godot::Vector2());
		case Variant::VECTOR2I:
			return pack(env, value.operator godot::Vector2i());
		case Variant::VECTOR3:
			return pack(env, value.operator godot::Vector3());
		case Variant::VECTOR3I:
			return pack(env, value.operator godot::Vector3i());
		case Variant::VECTOR4:
			return pack(env, value.operator godot::Vector4());
		case Variant::VECTOR4I:
			return pack(env, value.operator godot::Vector4i());
		default:
			for (const auto &layout : layouts) {
				if (layout.type != value.get_type()) {
					continue;
				}
				napi_value components[5];
				components[0] = Napi::Number::New(env, layout.type);
				size_t count = 1;
				for (auto key : layout.fields) {
					if (!key) {
						break;
					}
					bool valid = false;
					auto field = value.get_named(key, valid);
					if (!valid) {
						throw Napi::Error::New(env, "Invalid math layout");
					}
					components[count++] = godot_to_napi(env, field);
				}
				return bridge.Value().Get("fromNative").As<Napi::Function>().Call(count, components);
			}
			throw Napi::TypeError::New(env, "Unknown math type");
	}
}

bool vector_from_js(Napi::Object obj, Variant &out) {
	if (bridge.IsEmpty()) {
		return false;
	}
	auto data = bridge.Value().Get("snapshot").As<Napi::Function>().Call({ obj });
	if (!data.IsArray()) {
		return false;
	}
	if (instrument) {
		++metrics.converted;
	}
	out = Snapshot{ data.As<Napi::Array>() }.read();
	return true;
}

bool read_math_value(Napi::Value value, Variant::Type type, Variant &out) {
	if (value.IsObject() && vector_from_js(value.As<Napi::Object>(), out)) {
		if (value.Env().IsExceptionPending()) {
			return false;
		}
		if (type == Variant::BASIS && out.get_type() == Variant::QUATERNION) {
			out = godot::Basis(out.operator godot::Quaternion());
			return true;
		}
		if (out.get_type() == type || Variant::can_convert_strict(out.get_type(), type)) {
			return true;
		}
	}
	Napi::TypeError::New(value.Env(), std::string("Expected ") + Variant::get_type_name(type).utf8().get_data()).ThrowAsJavaScriptException();
	return false;
}
} // namespace gode
