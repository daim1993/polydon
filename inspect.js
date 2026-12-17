let fs = require("fs"),
  assets = JSON.parse(
    require("child_process").execFileSync("target/release/polydon.exe", {
      input:
        JSON.stringify({ roots: [require("path").resolve("Starter")] }) + "\n",
    }),
  ).assets;
for (let a of assets) console.log(a.name, a.kind, a.files.length, !!a.preview);
for (let a of assets.filter((a) =>
  ["mossy rock", "mid century lounge chair", "venice sunset"].includes(a.name),
))
  fs.writeFileSync(a.kind + ".tmp", JSON.stringify(a));
