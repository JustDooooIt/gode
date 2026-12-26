const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");

// Code generation runs before the addon compiler is packaged. Always use the
// same compiler path, even when a previous build has already populated tsc/.
if (!stripTypeScriptTypes) {
    throw new Error("Gode binding generation requires Node.js with stripTypeScriptTypes (use Node.js 24).");
}
const read = file => fs.readFileSync(path.join(__dirname, file + ".ts"), "utf8");
const modules = ["math_values", "geometry", "rotations", "transforms", "projection", "color", "okhsl"];
const source = read("vectors").replace("/* MATH_MODULES */", () => modules.map(read).join("\n"));
if (require.main === module) {
    process.stdout.write(stripTypeScriptTypes(source));
} else {
    module.exports = source;
}
