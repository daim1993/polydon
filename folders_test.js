const { _electron } = require("playwright-core"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-remove-")),
  state = path.join(tmp, "folders.json");
const roots = ["first", "second"].map((s, i) => {
  const dir = path.join(tmp, s, "assets");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "check" + i + ".obj"), "v 0 0 0");
  return dir;
});
fs.writeFileSync(state, JSON.stringify(roots));
async function launch(test) {
  const app = await _electron.launch({
    args: [".", "--user-data-dir=" + tmp],
    env: { ...process.env, POLYDON_TEST: tmp },
  });
  try {
    const p = await app.firstWindow();
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await test(p);
    assert.deepStrictEqual(errors, []);
  } finally {
    await app.close();
  }
}
(async () => {
  await launch(async (p) => {
    await p.waitForSelector('#count:text-is("2")');
    await p.locator(".folderRow [data-view]").last().click();
    await p.waitForSelector("article:has-text('Check1')");
    await p.locator(".folderRow .removeFolder").last().click();
    await p.waitForSelector("article:has-text('Check0')");
    assert.deepStrictEqual(
      JSON.parse(fs.readFileSync(state)),
      roots.slice(0, 1),
    );
    assert.equal(await p.locator(".folderRow").count(), 1);
    await p.click("#settings");
    await p.click('#modal button[title="Remove folder"]');
    await p.waitForSelector('#count:text-is("0")');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(state)), []);
  });
  await launch(async (p) => {
    await p.waitForSelector('#count:text-is("0")');
    assert.equal(await p.locator(".folderRow").count(), 0);
  });
  roots.forEach((dir, i) =>
    assert.equal(
      fs.readFileSync(path.join(dir, "check" + i + ".obj"), "utf8"),
      "v 0 0 0",
    ),
  );
  console.log("Folder removal, restart and original files passed");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
