const { _electron } = require("playwright-core"),
  fs = require("fs"),
  assert = require("assert");
(async () => {
  const tmp = fs.mkdtempSync(
    require("path").join(require("os").tmpdir(), "polydon-"),
  );
  const app = await _electron.launch({
    args: [".", "--user-data-dir=" + tmp],
    env: { ...process.env, POLYDON_TEST: tmp },
  });
  try {
    const p = await app.firstWindow();
    p.on("pageerror", (e) => console.log("ERROR", e.message));
    p.on("console", (m) => {
      if (m.type() !== "info") console.log(m.text().slice(0, 220));
    });
    await p.waitForSelector("article", { timeout: 8000 });
    await p.waitForFunction(() =>
      [...document.querySelectorAll("article img")]
        .slice(0, 10)
        .every((img) => img.naturalWidth > 0),
    );
    await p.screenshot({ path: "screen.png", animations: "disabled" });
    await p.locator("strong svg").screenshot({ path: "ui/drag.png" });
    assert.equal(await p.locator("article").count(), 24);
    await app.evaluate(({ BrowserWindow, dialog }) => {
      const connector = process.mainModule.require("./connector");
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      global.dragTest = { files: [], installed: 0 };
      wc.startDrag = ({ file }) => global.dragTest.files.push(file);
      connector.ready = () => global.dragTest.active;
      connector.running = () => true;
      connector.dropTarget = async () => global.dragTest.target;
      connector.install = async () => {
        global.dragTest.installed++;
      };
      dialog.showMessageBox = async () => ({ response: 0 });
    });
    const card = p.locator("article").first();
    await card.dispatchEvent("dragstart");
    await app.evaluate(() => {
      global.dragTest.target = "blender.exe";
    });
    await card.dispatchEvent("dragstart");
    await p.waitForFunction(() =>
      document.querySelector("output").textContent.includes("Installing"),
    );
    await app.evaluate(() => {
      global.dragTest.active = true;
    });
    await card.dispatchEvent("dragstart");
    await card.dispatchEvent("dragstart", { shiftKey: true });
    const drags = await app.evaluate(() => global.dragTest);
    assert.equal(drags.installed, 1);
    assert.deepEqual(
      drags.files.map((x) => require("path").extname(x)),
      [".gltf", ".gltf", ".polydon", ".gltf"],
    );
    assert.equal(JSON.parse(fs.readFileSync(drags.files[2])).kind, "Models");
    fs.unlinkSync(drags.files[2]);
    await p.fill("#query", "mossy rock");
    await p.waitForSelector('#count:text-is("1")');
    await app.evaluate(() => { global.dragTest.active = false; });
    await card.dispatchEvent("dragstart");
    await card.dispatchEvent("dragstart",{shiftKey:true});
    const [material, image] = await app.evaluate(()=>global.dragTest.files.slice(-2));
    assert(material.endsWith(".polydon"));
    assert(image.endsWith(".jpg"));
    assert.equal(JSON.parse(fs.readFileSync(material)).kind,"Materials");
    fs.unlinkSync(material);
    await p.locator("article").first().dblclick();
    await p.waitForSelector("canvas", { timeout: 5000 });
    await p.keyboard.press("Tab");
    assert(await p.locator(".tiled").count());
    await p.keyboard.press("Escape");
    await p.fill("#query", "");
    await p.waitForSelector('#count:text-is("24")');
    await p.locator("article").first().dblclick();
    await p.waitForTimeout(1100);
    await p.screenshot({ path: "model.png" });
    assert(await p.locator("canvas").count());
    await p.keyboard.press("ArrowRight");
    await p.keyboard.press("ArrowRight");
    await p.waitForSelector("canvas", { timeout: 5000 });
    await p.keyboard.press("Escape");
    await p.click("text=Poly Haven");
    await p.waitForSelector("article .heart[title=Download]");
    if (process.env.TEST_DOWNLOAD) {
      await p.fill("#query", "venice sunset");
      await p
        .locator("article")
        .filter({ hasText: "Venice Sunset" })
        .first()
        .locator(".heart")
        .click();
      await p.waitForSelector('#count:text-is("25")', { timeout: 45000 });
    }
    await p.click("text=All assets");
    await p.locator("article .heart").first().click();
    await p.click("text=Favorites");
    assert.equal(await p.locator("article").count(), 1);
    await p.click("#settings");
    assert(await p.locator("#bridge").count());
    await p.click("#close");
    await app.evaluate(({ dialog }, tmp) => {
      dialog.showOpenDialog = async () => ({ filePaths: [tmp] });
    }, tmp);
    fs.writeFileSync(
      require("path").join(tmp, "teapot.obj"),
      "v 0 0 0\nv 1 0 0\nv 0 0 1\nf 1 2 3",
    );
    await p.click(".add");
    await p.waitForSelector("text=Teapot", { timeout: 5000 });
    console.log("Passed");
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
