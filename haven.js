const fs = require("fs"),
  path = require("path"),
  { promisify } = require("util"),
  exec = promisify(require("child_process").execFile);
const curl = async (url, ...args) => {
  if (
    !/^https:\/\/(api\.polyhaven\.com|dl\.polyhaven\.org|cdn\.polyhaven\.com)\//.test(
      url,
    )
  )
    throw Error("Unknown host");
  return (
    await exec(
      "curl.exe",
      [
        "--retry",
        "2",
        "-sSfL",
        "--max-time",
        "120",
        "-A",
        "Polydon/1.0",
        ...args,
        url,
      ],
      { maxBuffer: 32e6 },
    )
  ).stdout;
};
const catalog = JSON.parse(
  fs.readFileSync(path.join(__dirname, "catalog.json")),
);
async function download(id, root) {
  if (!Object.hasOwn(catalog, id)) throw Error("Unknown asset");
  const info = JSON.parse(await curl("https://api.polyhaven.com/files/" + id)),
    type = catalog[id].type;
  const dir = path.join(root, id),
    tmp = dir + ".pending";
  fs.mkdirSync(tmp, { recursive: true });
  async function get(item, name = path.basename(item.url)) {
    const file = path.resolve(tmp, name);
    if (!file.startsWith(path.resolve(tmp) + path.sep))
      throw Error("Invalid file");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await curl(item.url, "-o", file);
    if (
      item.md5 &&
      require("crypto")
        .createHash("md5")
        .update(fs.readFileSync(file))
        .digest("hex") !== item.md5
    )
      throw Error("Checksum failure");
  }
  const variant = (k) => info[k]?.["1k"];
  if (type === 2) {
    const model = variant("gltf")?.gltf;
    if (!model) throw Error("No 1K glTF");
    await get(model);
    for (const [name, file] of Object.entries(model.include || {}))
      await get(file, name);
  } else if (type === 1) {
    for (const k of [
      "Diffuse",
      "nor_gl",
      "Rough",
      "Metal",
      "AO",
      "Displacement",
    ]) {
      const f = variant(k)?.jpg || variant(k)?.png;
      if (f) await get(f);
    }
  } else await get(variant("hdri")?.hdr || variant("hdri")?.exr);
  await get(
    {
      url:
        "https://cdn.polyhaven.com/asset_img/thumbs/" +
        id +
        ".png?width=420&height=420",
    },
    id + "_preview.png",
  );
  fs.renameSync(tmp, dir);
}
module.exports = { catalog, download };
if (require.main === module) {
  const queue = process.argv[2] === "--starter"
    ? require("./starter.json").filter(id => !fs.existsSync(path.join("Starter",id)))
    : process.argv.slice(2);
  async function worker() {
    while (queue.length) {
      let id = queue.shift();
      try {
        await download(id, "Starter");
        console.log(id);
      } catch (e) {
        console.log(id, e.message.slice(0, 180));
        process.exitCode = 1;
      }
    }
  }
  for (let i = 0; i < 5; i++) worker();
}
