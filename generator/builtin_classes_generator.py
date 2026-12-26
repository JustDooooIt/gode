import json
import os
import re
import subprocess
from pathlib import Path

from .base_generator import CodeGenerator
from .utils.api_data import load_extension_api_json
from .utils.binding_policy import (
    builtin_operator_method_name,
    method_conflicts_with_builtin_member,
    variant_operator_enum_name,
)
from .utils.string_utils import sanitize_method_name, to_snake_case
from .utils.type_mappings import (
    GENERATED_BUILTIN_TYPES,
    PACKED_ARRAY_TYPES,
    PACKED_ARRAY_TYPED_INPUTS,
    constant_cpp_value,
    default_arg_napi_expr,
    get_cpp_type,
    js_class_name as get_js_class_name,
)

VECTOR_TYPES = {f"Vector{n}{suffix}" for n in (2, 3, 4) for suffix in ("", "i")}
MATH_TYPES = VECTOR_TYPES | set("Rect2 Rect2i AABB Plane Basis Transform2D Transform3D Projection Quaternion Color".split())


def napi_match_expr(type_name, index, allow_number_for_int=True):
    value = f"info[{index}]"
    if type_name == 'int':
        if not allow_number_for_int:
            return f"{value}.IsBigInt()"
        return f"({value}.IsNumber() || {value}.IsBigInt())"
    if type_name == 'float':
        return f"{value}.IsNumber()"
    if type_name == 'bool':
        return f"{value}.IsBoolean()"
    if type_name in ('String', 'StringName', 'NodePath'):
        return (
            f"{value}.IsString() || "
            f"({value}.IsObject() && {value}.As<Napi::Object>().InstanceOf({type_name}Binding::constructor.Value()))"
        )
    if type_name == 'Basis':
        return (
            f"{value}.IsObject() && "
            f"({value}.As<Napi::Object>().InstanceOf(BasisBinding::constructor.Value()) || "
            f"{value}.As<Napi::Object>().InstanceOf(QuaternionBinding::constructor.Value()))"
        )
    if type_name == 'Variant':
        return 'true'
    if type_name == 'Array':
        return (
            f"{value}.IsArray() || "
            f"({value}.IsObject() && {value}.As<Napi::Object>().InstanceOf(ArrayBinding::constructor.Value()))"
        )
    if type_name in PACKED_ARRAY_TYPES:
        typed_input = f"{value}.IsTypedArray() || " if type_name in PACKED_ARRAY_TYPED_INPUTS else ''
        return (
            f"{typed_input}{value}.IsArray() || "
            f"({value}.IsObject() && {value}.As<Napi::Object>().InstanceOf({type_name}Binding::constructor.Value()))"
        )
    if type_name.startswith('typedarray::'):
        return f"{value}.IsArray() || {value}.IsObject()"
    if type_name in GENERATED_BUILTIN_TYPES:
        return f"{value}.IsObject() && {value}.As<Napi::Object>().InstanceOf({type_name}Binding::constructor.Value())"
    return f"{value}.IsObject()"


class BuiltinClassGenerator(CodeGenerator):
    def run(self):
        api_data = load_extension_api_json(required_keys=("builtin_classes",))
            
        # Bundle the implementation with the extension, including exported games.
        self.generate_math_values(api_data)

        # Collect refcounted classes
        refcounted_classes = set()
        if 'classes' in api_data:
            for c in api_data['classes']:
                if c.get('is_refcounted'):
                    refcounted_classes.add(c['name'])

        for builtin_class in api_data['builtin_classes']:
            class_name = builtin_class['name']
            
            # Skip some types if needed (e.g., Nil, void)
            if class_name == 'Nil' or class_name == 'void':
                continue
            
            # Skip POD types (int, float, bool)
            if class_name in ['bool', 'int', 'float']:
                continue
                
            print(f"Generating bindings for builtin class: {class_name}")
            
            js_class_name = get_js_class_name(class_name)
            
            # JS values only need the native constructor identity, constants and enums.
            if class_name in MATH_TYPES:
                builtin_class = {k: builtin_class[k] for k in ("name", "constants", "enums") if k in builtin_class}

            # Prepare context for the template
            methods = builtin_class.get('methods', [])
            vararg_methods = []
            dependencies = set()
            
            # Filter ignored methods
            ignored_methods = set()
            methods = [m for m in methods if m['name'] not in ignored_methods]
            
            # Detect overloads
            method_counts = {}
            for m in methods:
                name = m['name']
                method_counts[name] = method_counts.get(name, 0) + 1
            
            # Collect member names to avoid redefinition
            member_names = set()
            if 'members' in builtin_class:
                for member in builtin_class['members']:
                     member_names.add(member['name'])

            
            # Filter out methods that conflict with member getters/setters
            filtered_methods = []
            for method in methods:
                method_name = method['name']
                if not method_conflicts_with_builtin_member(method_name, member_names):
                    filtered_methods.append(method)
            
            methods = filtered_methods
            
            for method in methods:
                method['name_cpp'] = sanitize_method_name(method['name'])
                # Extract return type from return_value if present
                if 'return_value' in method:
                    method['return_type'] = method['return_value']['type']
                
                # Handle overloads
                is_overloaded = method_counts[method['name']] > 1
                
                if is_overloaded:
                    # Generate signature
                    ret_type = method.get('return_type', 'void')
                    ret_meta = ''
                    if 'return_value' in method and 'meta' in method['return_value']:
                        ret_meta = method['return_value']['meta']
                    
                    ret_cpp = get_cpp_type(ret_type, ret_meta, refcounted_classes, False)
                    
                    args_cpp = []
                    for arg in method.get('arguments', []):
                        args_cpp.append(get_cpp_type(arg['type'], arg.get('meta', ''), refcounted_classes, True))
                    
                    const_qualifier = " const" if method.get('is_const', False) else ""
                    
                    method['cast_signature'] = f"static_cast<{ret_cpp} (godot::{class_name}::*)({', '.join(args_cpp)}){const_qualifier}>"

                # Check for vararg
                if method.get('is_vararg', False):
                    # Check return type
                    if 'return_type' in method and method['return_type'] != 'void':
                        method['has_return_value'] = True
                        ret_type = method['return_type']
                        ret_meta = ''
                        if 'return_value' in method and 'meta' in method['return_value']:
                            ret_meta = method['return_value']['meta']
                        
                        method['return_type_cpp'] = get_cpp_type(ret_type, ret_meta, refcounted_classes, False)
                    else:
                        method['has_return_value'] = False
                    vararg_methods.append(method)

                method['default_args'] = []
                method['has_default_args'] = False
                for arg in method.get('arguments', []):
                    if 'default_value' in arg:
                        method['has_default_args'] = True
                    method['default_args'].append(default_arg_napi_expr(arg))
            
            # Process members
            members = []
            if 'members' in builtin_class:
                for member in builtin_class['members']:
                    member_name = member['name']
                    
                    member_data = {
                        'name': member_name,
                        'type': member['type'],
                        'getter': f"get_{member_name}",
                        'setter': f"set_{member_name}",
                    }
                    members.append(member_data)

            # Process constructors
            constructors = []
            if 'constructors' in builtin_class:
                for c in builtin_class['constructors']:
                    args = []
                    for arg in c.get('arguments', []):
                         args.append({
                             'name': arg['name'],
                             'type': arg['type'],
                             'type_cpp': get_cpp_type(arg['type'], '', refcounted_classes, True),
                             'match_expr': napi_match_expr(arg['type'], len(args)),
                         })
                    constructors.append({
                        'index': c['index'],
                        'arguments': args
                    })

            # Process operators
            operators = []
            operator_groups = {}
            for constructor in constructors:
                for arg in constructor['arguments']:
                    arg_type = arg['type']
                    if arg_type in GENERATED_BUILTIN_TYPES and arg_type != class_name:
                        dependencies.add(f"builtin/{to_snake_case(arg_type)}_binding.gen.h")
                    if arg_type == 'Basis' and class_name != 'Quaternion':
                        dependencies.add("builtin/quaternion_binding.gen.h")
            
            if 'operators' in builtin_class:
                for op in builtin_class['operators']:
                    op_symbol = op['name']
                    
                    # Determine arguments
                    right_type = op.get('right_type')
                    is_unary = not bool(right_type)

                    op_name = builtin_operator_method_name(op_symbol)
                    variant_op = variant_operator_enum_name(op_symbol)
                    if not op_name or not variant_op:
                        continue

                    args = []
                    if right_type:
                        args.append({
                            'name': 'right',
                            'type': right_type,
                            'type_cpp': get_cpp_type(right_type, '', refcounted_classes, True),
                            'match_expr': napi_match_expr(right_type, 0),
                        })
                        
                        if right_type in GENERATED_BUILTIN_TYPES and right_type != class_name:
                             dependencies.add(f"builtin/{to_snake_case(right_type)}_binding.gen.h")
                        elif right_type == 'Object':
                             dependencies.add(f"classes/object_binding.gen.h")
                        
                    
                    return_type = op['return_type']
                    
                    # C++ operator is just the symbol
                    cpp_op = op_symbol
                    if op_symbol == 'unary-': cpp_op = '-'
                    if op_symbol == 'unary+': cpp_op = '+'
                    if op_symbol == 'not': cpp_op = '!';
                    if op_symbol == 'and': cpp_op = '&&';
                    if op_symbol == 'or': cpp_op = '||';
                    if op_symbol == 'xor': cpp_op = '^'; # ??
                    
                    op_data = {
                        'name': op_name, # JS method name (e.g. 'add')
                        'cpp_op': cpp_op, # C++ symbol (e.g. '+')
                        'return_type': return_type,
                        'return_type_cpp': get_cpp_type(return_type, '', refcounted_classes, False),
                        'arguments': args,
                        'is_unary': is_unary,
                        'variant_op': variant_op,
                    }
                    
                    if op_name not in operator_groups:
                        operator_groups[op_name] = []
                    operator_groups[op_name].append(op_data)

            # Flatten operators for context, but keep groups accessible if needed
            # Actually, we should pass groups to template
            operators = [] 
            # We construct a list of unique operator names for the header
            # But for implementation, we need the group logic.
            
            # Let's restructure 'operators' to be a list of groups
            # Each item has 'name' and 'overloads' list
            grouped_operators = []
            for name, overloads in operator_groups.items():
                binary_types = {
                    overload['arguments'][0]['type']
                    for overload in overloads
                    if not overload['is_unary'] and overload['arguments']
                }
                if 'int' in binary_types and 'float' in binary_types:
                    for overload in overloads:
                        if not overload['is_unary'] and overload['arguments'][0]['type'] == 'int':
                            overload['arguments'][0]['match_expr'] = napi_match_expr(
                                'int', 0, allow_number_for_int=False
                            )
                grouped_operators.append({
                    'name': name,
                    'overloads': overloads,
                    'has_unary': any(overload['is_unary'] for overload in overloads),
                    'has_binary': any(not overload['is_unary'] for overload in overloads),
                })

            constants = []
            for constant in builtin_class.get('constants', []):
                constants.append({
                    **constant,
                    'cpp_value': constant_cpp_value(constant),
                })

            context = {
                'js_class_name': js_class_name,
                'js_math': class_name in MATH_TYPES,
                'class_name': class_name,
                'methods': methods,
                'vararg_methods': vararg_methods,
                'members': members,
                'constants': constants,
                'enums': builtin_class.get('enums', []),
                'operators': grouped_operators, # Changed structure!
                'constructors': constructors,
                'has_destructor': builtin_class.get('has_destructor', False),
                'indexing_return_type': builtin_class.get('indexing_return_type'),
                'is_iterable_array': class_name == 'Array' or (class_name.startswith('Packed') and class_name.endswith('Array')),
                'is_keyed': builtin_class.get('is_keyed', False),
                'vararg_methods': vararg_methods,
                'dependencies': sorted(list(dependencies)),
            }
            
            # Generate the files
            # Naming convention: snake_case_binding.gen.h and .cpp
            snake_name = to_snake_case(class_name)
            
            # Add snake_name to context for use in templates
            context['snake_name'] = snake_name
            context['generated_subdir'] = 'builtin'
            
            # Render Header
            header_rel_path = os.path.join('builtin', f"{snake_name}_binding.gen.h")
            context['header_include'] = header_rel_path.replace('\\', '/')
            header_file = header_rel_path
            self.render('builtin_binding.h.jinja2', context, header_file, 'include_dir')
            
            # Render Vararg Header if needed
            if vararg_methods:
                vararg_header_rel_path = os.path.join('builtin', f"{snake_name}_vararg_method.h")
                context['vararg_header_include'] = vararg_header_rel_path.replace('\\', '/')
                vararg_header_file = vararg_header_rel_path
                self.render('builtin_vararg_method.h.jinja2', context, vararg_header_file, 'include_dir')
            
            # Render Source
            source_rel_path = os.path.join('builtin', f"{snake_name}_binding.gen.cpp")
            source_file = source_rel_path
            self.render('builtin_binding.cpp.jinja2', context, source_file, 'src_dir')

    def generate_math_values(self, api_data):
        def argument_types(method):
            return [
                arg["type"] + ("?" if "default_value" in arg else "")
                for arg in method.get("arguments", [])
            ]

        variants = next(enum for enum in api_data["global_enums"] if enum["name"] == "Variant.Type")
        ids = {item["name"]: item["value"] for item in variants["values"]}
        type_ids = {name: ids["TYPE_" + name.upper()] for name in sorted(MATH_TYPES)}
        signatures = {}
        specs = {}
        for cls in api_data["builtin_classes"]:
            name = cls["name"]
            if name in VECTOR_TYPES:
                signatures[name] = {m["name"]: argument_types(m) for m in cls["methods"]}
            elif name in MATH_TYPES:
                specs[name] = {
                    "ctors": [argument_types(c) for c in cls["constructors"]],
                    "methods": {m["name"]: [argument_types(m), m["is_static"]] for m in cls["methods"]},
                    "ops": [
                        [builtin_operator_method_name(op["name"]), op.get("right_type")]
                        for op in cls["operators"] if op["name"] not in ("in", "not")
                    ],
                }

        root = Path(__file__).resolve().parent
        cpp = Path(os.environ.get("GODOT_CPP_DIR") or root.parent / "third/godot-cpp")
        colors = (cpp / "include/godot_cpp/variant/color_names.inc.hpp").read_text(encoding="utf-8")
        palette = {
            name.replace("_", ""): int(value, 16)
            for name, value in re.findall(r'"(\w+)",\s*Color::hex\(0x([0-9a-fA-F]+)\)', colors)
        }
        if not palette:
            raise ValueError("No named colors found in godot-cpp color_names.inc.hpp")
        try:
            source = subprocess.check_output(
                ["node", str(root / "compile_vectors.cjs")], cwd=root, encoding="utf-8"
            )
        except FileNotFoundError as exc:
            raise RuntimeError("Install Node.js 24 to generate Gode math bindings") from exc

        for token, data in (("__MATH_IDS__", type_ids), ("__MATH_SPEC__", specs), ("__PALETTE__", palette)):
            if source.count(token) != 1:
                raise ValueError(f"Expected a single {token} placeholder in the math bundle")
            source = source.replace(token, json.dumps(data, separators=(",", ":")))
        script = "(function() {\n" + source + "\nreturn makeVectors; })()"

        # Use separate array entries for the bundle to respect MSVC's limit on
        # the size of both individual and concatenated string literals.
        def literals(text, separator):
            return separator.join(json.dumps(text[i:i + 4000]) for i in range(0, len(text), 4000))

        signature_json = json.dumps(signatures, separators=(",", ":"))
        self.write_file_if_changed(
            os.path.join(self.output_dirs["include_dir"], "vector_source.gen.h"),
            "#pragma once\nstatic constexpr const char *vector_source[] = {\n"
            + literals(script, ",\n") + "};\nstatic constexpr char vector_signatures[] =\n"
            + literals(signature_json, "\n") + ";\n",
        )
