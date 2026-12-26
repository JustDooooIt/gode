#include "runtime/vector_bridge.h"
#include "runtime/value_convert.h"
#include "vector_source.gen.h"
#include <godot_cpp/core/object.hpp>
#include <godot_cpp/variant/builtin_types.hpp>
#include "builtin/rect2_binding.gen.h"
#include "builtin/rect2i_binding.gen.h"
#include "builtin/aabb_binding.gen.h"
#include "builtin/plane_binding.gen.h"
#include "builtin/basis_binding.gen.h"
#include "builtin/projection_binding.gen.h"
#include "builtin/transform2d_binding.gen.h"
#include "builtin/transform3d_binding.gen.h"
#include <cstdlib>

namespace gode {
namespace {
using godot::Variant;
using godot::StringName;
Napi::ObjectReference bridge;
struct Metrics {
	uint64_t returned = 0, converted = 0, attached = 0, committed = 0;
};
Metrics metrics;
bool instrument = false;

#define VECTOR_KINDS(X) \
	X(Vector2, VECTOR2, 2) X(Vector2i, VECTOR2I, 2) \
	X(Vector3, VECTOR3, 3) X(Vector3i, VECTOR3I, 3) \
	X(Vector4, VECTOR4, 4) X(Vector4i, VECTOR4I, 4)

template <class V> struct Kind;
#define KIND(V, T, N) template <> struct Kind<godot::V> { \
	static constexpr const char *name = #V; static constexpr int size = N; };
VECTOR_KINDS(KIND)
#undef KIND

template <class V>
Napi::Object pack(Napi::Env env, V v) {
	napi_value components[Kind<V>::size];
	for (int i = 0; i < Kind<V>::size; i++) components[i] = Napi::Number::New(env, v[i]);
	return vector_constructor(env, Kind<V>::name).New(Kind<V>::size, components);
}

template <class V>
V unpack(Napi::Object value) {
	if (instrument) ++metrics.converted;
	V result;
	for (int i = 0; i < Kind<V>::size; i++) {
		auto c = value.Get(i == 0 ? "x" : i == 1 ? "y" : i == 2 ? "z" : "w");
		if (!c.IsNumber()) throw Napi::TypeError::New(value.Env(), "Invalid vector component");
		using Scalar = std::remove_reference_t<decltype(result[i])>;
		result[i] = static_cast<Scalar>(c.As<Napi::Number>().DoubleValue());
	}
	return result;
}

bool is_vector(Napi::Object o) {
	return !bridge.IsEmpty() && bridge.Value().Get("isVector").As<Napi::Function>().Call({o}).ToBoolean().Value();
}

// Build the replacement from the current root, preserving unrelated physics updates.
using Path = std::vector<StringName>;
Variant patch(Variant current, const Path &path, size_t count, const Variant &value, Napi::Env env) {
	if (!count) return value;
	bool ok = false;
	const auto &name = path[count - 1];
	auto child = current.get_named(name, ok);
	if (!ok) throw Napi::Error::New(env, "Invalid vector property path");
	current.set_named(name, patch(child, path, count - 1, value, env), ok);
	if (!ok) throw Napi::Error::New(env, "Cannot update vector property");
	return current;
}

void commit_owner(Napi::Env env, uint64_t id, const StringName &property, Path &path, const Variant &scalar) {
	auto *owner = godot::ObjectDB::get_instance(id);
	if (!owner) throw Napi::Error::New(env, "Vector owner has been deleted");
	bool ok = false;
	Variant object(owner);
	auto root = object.get_named(property, ok);
	if (!ok) throw Napi::Error::New(env, "Invalid vector owner property");
	object.set_named(property, patch(root, path, path.size(), scalar, env), ok);
	if (!ok) throw Napi::Error::New(env, "Cannot write vector owner property");
}

void commit_parent(Napi::Object obj, Path &path, const Variant &scalar);
template <typename B>
void update_parent(Napi::Object obj, Path &path, const Variant &scalar) {
	auto *binding = B::Unwrap(obj);
	if (!binding) throw Napi::TypeError::New(obj.Env(), "Invalid vector parent");
	auto local = patch(binding->instance, path, path.size(), scalar, obj.Env());
	if (binding->owner_object_id) {
		commit_owner(obj.Env(), binding->owner_object_id, binding->owner_property, path, scalar);
	} else if (!binding->parent_builtin.IsEmpty()) {
		path.push_back(binding->parent_property);
		commit_parent(binding->parent_builtin.Value(), path, scalar);
	}
	// Keep each local snapshot independent of newer sibling components.
	using Builtin = decltype(binding->instance);
	binding->instance = local.operator Builtin();
}

void commit_parent(Napi::Object obj, Path &path, const Variant &scalar) {
#define PARENT(B) if (obj.InstanceOf(B##Binding::constructor.Value())) return update_parent<B##Binding>(obj,path,scalar);
	PARENT(Rect2) PARENT(Rect2i) PARENT(Transform2D) PARENT(Transform3D)
	PARENT(Basis) PARENT(AABB) PARENT(Plane) PARENT(Projection)
#undef PARENT
	throw Napi::TypeError::New(obj.Env(), "Unsupported vector parent");
}

Napi::Value commit(const Napi::CallbackInfo &info) {
	if (instrument) ++metrics.committed;
	auto property = StringName(info[1].As<Napi::String>().Utf8Value().c_str());
	Path path{StringName(info[2].As<Napi::String>().Utf8Value().c_str())};
	auto value = napi_to_godot(info[3]);
	if (info[0].IsBigInt()) {
		bool lossless;
		commit_owner(info.Env(), info[0].As<Napi::BigInt>().Uint64Value(&lossless), property, path, value);
	} else {
		path.push_back(property);
		commit_parent(info[0].As<Napi::Object>(), path, value);
	}
	return info.Env().Undefined();
}

// These operations involve native matrix/quaternion types, not JS-only math.
Napi::Value mixed(const Napi::CallbackInfo &info) {
	auto lhs = napi_to_godot(info[0]), rhs = napi_to_godot(info[1]);
	if (info[2].ToBoolean()) return godot_to_napi(info.Env(), lhs.call("outer", rhs));
	Variant result;
	bool valid = false;
	Variant::evaluate(Variant::OP_MULTIPLY, lhs, rhs, result, valid);
	if (!valid) throw Napi::TypeError::New(info.Env(), "Invalid vector multiply operand");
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

void init_vector_bridge(Napi::Env env) {
	auto factory = env.RunScript(vector_source).As<Napi::Function>();
	auto api = factory.Call({Napi::Function::New(env, commit), Napi::Function::New(env, mixed),
			Napi::String::New(env, vector_signatures), Napi::Boolean::New(env, sizeof(real_t) == 4)}).As<Napi::Object>();
	bridge = Napi::Persistent(api);
	bridge.SuppressDestruct();
	instrument = std::getenv("GODE_VECTOR_METRICS") != nullptr;
	if (instrument) env.Global().Set("__gode_vector_metrics", Napi::Function::New(env, sample));
}

void reset_vector_bridge() {
	if (!bridge.IsEmpty()) bridge.Reset();
	metrics = {};
}

Napi::Function vector_constructor(Napi::Env env, const char *name) {
	return bridge.Value().Get(name).As<Napi::Function>();
}

bool attach_vector(Napi::Object value, Napi::Value owner, const StringName &property) {
	if (!is_vector(value)) return false;
	if (instrument) ++metrics.attached;
	bridge.Value().Get("attach").As<Napi::Function>().Call({value, owner,
			Napi::String::New(value.Env(), godot::String(property).utf8().get_data())});
	return true;
}

Napi::Value vector_to_js(Napi::Env env, const Variant &value) {
	if (instrument) ++metrics.returned;
	switch (value.get_type()) {
#define PACK(V,T,N) case Variant::T: return pack(env, value.operator godot::V());
		VECTOR_KINDS(PACK)
#undef PACK
		default: return env.Null();
	}
}

bool vector_from_js(Napi::Object obj, Variant &out) {
	if (!is_vector(obj)) return false;
#define UNPACK(V,T,N) if (obj.InstanceOf(vector_constructor(obj.Env(), #V))) { out = unpack<godot::V>(obj); return true; }
	VECTOR_KINDS(UNPACK)
#undef UNPACK
	return false;
}

template <class V> V read_vector(Napi::Value value) {
	if (!value.IsObject() || !value.As<Napi::Object>().InstanceOf(vector_constructor(value.Env(), Kind<V>::name))) {
		Napi::TypeError::New(value.Env(), std::string("Expected ") + Kind<V>::name).ThrowAsJavaScriptException();
		return V();
	}
	return unpack<V>(value.As<Napi::Object>());
}
#define READ(V,T,N) template godot::V read_vector<godot::V>(Napi::Value);
VECTOR_KINDS(READ)
#undef READ
#undef VECTOR_KINDS
} // namespace gode
