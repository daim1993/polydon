const { execFileSync } = require("child_process"),
  path = require("path"),
  fs = require("fs");
const bin = path.join(require("os").homedir(), ".cargo", "bin");
process.env.PATH = bin + path.delimiter + process.env.PATH;
execFileSync("cargo", ["build", "--release"], { stdio: "inherit" });
require("esbuild").buildSync({
  entryPoints: ["ui/app.js"],
  bundle: true,
  outfile: "ui/bundle.js",
  sourcemap: false,
});
