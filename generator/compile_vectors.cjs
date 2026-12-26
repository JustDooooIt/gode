const fs = require("node:fs");
const path = require("node:path");
const bundled = path.resolve(__dirname, "../example/addons/gode/tsc/lib/typescript.js");
const read = file => fs.readFileSync(path.join(__dirname, file + ".ts"), "utf8");
const source = read("vectors").replace("/* MATH_MODULES */", () =>
    ["math_values", "geometry", "rotations", "transforms", "projection", "color", "okhsl"].map(read).join("\n"));
// Static CI can generate bindings before the project's TS compiler is installed.
const {stripTypeScriptTypes} = require("node:module");
if (!fs.existsSync(bundled) && stripTypeScriptTypes) {
    process.stdout.write(stripTypeScriptTypes(source));
} else {
    const ts = require(fs.existsSync(bundled) ? bundled : "typescript");
    const result = ts.transpileModule(source, {
        fileName: "vectors.ts", reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleDetection: ts.ModuleDetectionKind.Legacy, removeComments: true }
    });
    if (result.diagnostics.length) throw Error(result.diagnostics.map(d => d.messageText).join("\n"));
    process.stdout.write(result.outputText);
}
