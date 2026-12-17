const api = require("./online"),
  fs = require("fs"),
  assert = require("assert");
const root = fs.mkdtempSync(
  require("path").join(require("os").tmpdir(), "polydon-online-test-"),
);
console.log(root);
Promise.all(
  [
    ["Poly Haven", "wood"],
    ["ambientCG", "wood"],
    ["ambientCG", "night", "HDRIs"],
    ["Sketchfab", "chair"],
    ["Khronos", "avocado"],
  ].map(async ([source, q, type = "All"]) => {
    const { list, next } = await api.search(source, q, type);
    console.log(source, list.length, next, list[0]);
    assert(list.length);
    if (next) {
      const page = await api.search(source, q, type, next);
      assert(page.list.length && page.list[0].key !== list[0].key);
    }
    if (source === "Sketchfab" || source === "Poly Haven") return;
    await api.download(list[0].key, root);
  }),
)
  .then(() => {
    let r = JSON.parse(
      require("child_process").execFileSync("target/release/polydon.exe", {
        input: JSON.stringify({ roots: [root] }) + "\n",
      }),
    );
    console.log(r.assets.map((a) => [a.name, a.kind, a.files.length]));
    assert.equal(r.assets.length, 3);
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
