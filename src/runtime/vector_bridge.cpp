#include "runtime/vector_bridge.h"
#include "runtime/value_convert.h"
#include "vector_source.gen.h"
#include <godot_cpp/core/object.hpp>
#include <godot_cpp/variant/builtin_types.hpp>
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

Napi::Value commit(const Napi::CallbackInfo &info) {
	if (instrument) ++metrics.committed;
	auto property = StringName(info[1].As<Napi::String>().Utf8Value().c_str());
	Path path;
	auto keys = info[2].As<Napi::Array>();
	for (uint32_t i = keys.Length(); i; --i)
		path.emplace_back(keys.Get(i - 1).As<Napi::String>().Utf8Value().c_str());
	bool lossless;
	commit_owner(info.Env(), info[0].As<Napi::BigInt>().Uint64Value(&lossless), property, path, napi_to_godot(info[3]));
	return info.Env().Undefined();
}

// Only independent components cross the boundary. Derived properties are computed in JS.
struct MathLayout {
	Variant::Type type;
	const char *name;
	const char *fields[4];
};
constexpr MathLayout layouts[] = {
	{Variant::RECT2, "Rect2", {"position", "size"}},
	{Variant::RECT2I, "Rect2i", {"position", "size"}},
	{Variant::AABB, "AABB", {"position", "size"}},
	{Variant::PLANE, "Plane", {"normal", "d"}},
	{Variant::BASIS, "Basis", {"x", "y", "z"}},
	{Variant::TRANSFORM2D, "Transform2D", {"x", "y", "origin"}},
	{Variant::TRANSFORM3D, "Transform3D", {"basis", "origin"}},
	{Variant::PROJECTION, "Projection", {"x", "y", "z", "w"}},
	{Variant::QUATERNION, "Quaternion", {"x", "y", "z", "w"}},
	{Variant::COLOR, "Color", {"r", "g", "b", "a"}},
};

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
	for (auto chunk : vector_source) source += chunk;
	auto factory = env.RunScript(source).As<Napi::Function>();
	auto api = factory.Call({Napi::Function::New(env, commit),
			Napi::String::New(env, vector_signatures), Napi::Boolean::New(env, sizeof(real_t) == 4), exports}).As<Napi::Object>();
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
		default:
			for (const auto &layout : layouts) {
				if (layout.type != value.get_type()) continue;
				auto result = vector_constructor(env, layout.name).New({});
				for (auto key : layout.fields) {
					if (!key) break;
					bool valid;
					auto field = value.get_named(key, valid);
					if (!valid) throw Napi::Error::New(env, "Invalid math layout");
					result.Set(key, godot_to_napi(env, field));
				}
				return result;
			}
			return env.Null();
	}
}

bool vector_from_js(Napi::Object obj, Variant &out) {
	if (!is_vector(obj)) return false;
#define UNPACK(V,T,N) if (obj.InstanceOf(vector_constructor(obj.Env(), #V))) { out = unpack<godot::V>(obj); return true; }
	VECTOR_KINDS(UNPACK)
#undef UNPACK
	for (const auto &layout : layouts) {
		if (!obj.InstanceOf(vector_constructor(obj.Env(), layout.name))) continue;
		if (instrument) ++metrics.converted;
		switch (layout.type) {
			case Variant::RECT2: out = godot::Rect2(); break;
			case Variant::RECT2I: out = godot::Rect2i(); break;
			case Variant::AABB: out = godot::AABB(); break;
			case Variant::PLANE: out = godot::Plane(); break;
			case Variant::BASIS: out = godot::Basis(); break;
			case Variant::TRANSFORM2D: out = godot::Transform2D(); break;
			case Variant::TRANSFORM3D: out = godot::Transform3D(); break;
			case Variant::PROJECTION: out = godot::Projection(); break;
			case Variant::QUATERNION: out = godot::Quaternion(); break;
			case Variant::COLOR: out = godot::Color(); break;
			default: return false;
		}
		for (auto key : layout.fields) {
			if (!key) break;
			bool valid;
			out.set_named(key, napi_to_godot(obj.Get(key)), valid);
			if (!valid) throw Napi::TypeError::New(obj.Env(), "Invalid math component");
		}
		return true;
	}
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
