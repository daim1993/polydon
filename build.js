// Builds the Rust index and the interface. With --if-needed, only what changed since the last build.
const { execFileSync } = require("child_process"),
  path = require("path"),
  fs = require("fs");
process.chdir(__dirname);
const paths = require("./paths");
const windows = process.platform === "win32";
const newest = (...items) =>
  Math.max(
    0,
    ...items.map((f) => {
      if (!fs.existsSync(f)) return 0;
      const s = fs.statSync(f);
      return s.isDirectory() ? newest(...fs.readdirSync(f).map((n) => path.join(f, n))) : s.mtimeMs;
    }),
  );
const always = !process.argv.includes("--if-needed");
const stale = (outputs, ...sources) => always || outputs.some((f) => !fs.existsSync(f) || newest(f) < newest(...sources));

const bin = path.join(require("os").homedir(), ".cargo", "bin");
process.env.PATH = bin + path.delimiter + process.env.PATH;
const engine = stale([paths.indexer], "src/main.rs", "src/scan.rs", "src/query.rs", "Cargo.toml");
const target = windows && stale([paths.dropTarget], "src/bin/drop_target.rs");
if (engine || target) {
  console.log("Building the index. The first time takes about a minute…");
  // The drag observer uses Windows calls, so other systems build the index alone.
  execFileSync("cargo", ["build", "--release", ...(windows ? [] : ["--bin", "polydon"])], { stdio: "inherit" });
  // Cargo leaves a file untouched when nothing in it changed.
  const now = new Date();
  for (const f of [paths.indexer, paths.dropTarget]) if (fs.existsSync(f)) fs.utimesSync(f, now, now);
}
const ui = ["app.js", "grid.js", "icons.js", "fbx.js", "scene.js", "viewer.js"].map((f) => path.join("ui", f));
if (stale([path.join("ui", "bundle.js")], ...ui))
  require("esbuild").buildSync({
    entryPoints: ["ui/app.js"],
    bundle: true,
    minify: true,
    outfile: "ui/bundle.js",
  });
if (!fs.existsSync("ui/draco"))
  fs.cpSync("node_modules/three/examples/jsm/libs/draco/gltf", "ui/draco", { recursive: true });
