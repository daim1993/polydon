const open = require("./test_app"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-remove-")),
  state = path.join(profile, "folders.json"),
  saved = () => JSON.parse(fs.readFileSync(state));
const roots = ["first", "second"].map((s, i) => {
  const dir = path.join(profile, s, "assets");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "check" + i + ".obj"), "v 0 0 0");
  return dir;
});
(async () => {
  await open(
    async ({ p, count }) => {
      await count(2);
      // Favorites and history from version 1 move over once.
      await p.evaluate((k) => (localStorage.favorites = JSON.stringify([k])), path.join(roots[0], "check0.obj"));
      await p.locator(".folderRow [data-view]").last().click();
      await p.waitForSelector("article:has-text('Check1')");
      await p.locator(".folderRow").last().hover();
      await p.locator(".folderRow .removeFolder").last().click();
      await p.waitForSelector("article:has-text('Check0')");
      assert.deepStrictEqual(saved(), roots.slice(0, 1));
      assert.equal(await p.locator(".folderRow").count(), 1);
    },
    { roots, profile },
  );
  const library = path.join(profile, "library.json");
  const data = JSON.parse(fs.readFileSync(library));
  data.migrated = false;
  fs.writeFileSync(library, JSON.stringify(data));
  await open(
    async ({ p, count }) => {
      await count(1);
      await p.click('[data-view="Favorites"]');
      await count(1);
      await p.click("#settings");
      await p.click('#modal button[title="Remove folder"]');
      await count(0);
      assert.deepStrictEqual(saved(), []);
    },
    { profile },
  );
  // Damaged files must not stop the app from opening.
  fs.writeFileSync(state, "[broken");
  fs.writeFileSync(library, "{broken");
  fs.writeFileSync(path.join(profile, "index.json"), "nope");
  await open(({ count }) => count(fs.readdirSync(require("./paths").starter).length), { profile });
  assert.equal(fs.readFileSync(library + ".damaged", "utf8"), "{broken");
  roots.forEach((dir, i) => assert.equal(fs.readFileSync(path.join(dir, "check" + i + ".obj"), "utf8"), "v 0 0 0"));
  console.log("Folder removal, migration, damaged files and originals passed");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
