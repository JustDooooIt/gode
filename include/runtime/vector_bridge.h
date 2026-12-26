#pragma once
#include <napi.h>
#include <godot_cpp/variant/variant.hpp>

namespace gode {
void init_vector_bridge(Napi::Env env, Napi::Object exports);
void reset_vector_bridge();
Napi::Function vector_constructor(Napi::Env env, const char *name);
bool attach_vector(Napi::Object value, Napi::Value owner, const godot::StringName &property);
Napi::Value vector_to_js(Napi::Env env, const godot::Variant &value);
bool vector_from_js(Napi::Object value, godot::Variant &out);
} //namespace gode
