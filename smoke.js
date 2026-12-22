const open = require("./test_app"),
  fs = require("fs"),
  path = require("path"),
  assert = require("assert");
open(async ({ app, p, tmp, count }) => {
  const card = (name) => p.locator("article", { hasText: name });
  const total = require("./paths").starter;
  const expected = fs.readdirSync(total).length;
  await count(expected);
  await p.waitForFunction(() => [...document.querySelectorAll("article")].slice(0, 10).every((el) => el.querySelector("img.ready")));
  await p.screenshot({ path: "screen.png", animations: "disabled" });
  await p.locator("strong svg").screenshot({ path: "ui/drag.png" });

  // Drag and drop, with the real drag replaced by a recorder.
  await app.evaluate(({ BrowserWindow, dialog }) => {
    const connector = process.mainModule.require("./connector");
    global.t = { files: [], installed: 0, sent: [] };
    BrowserWindow.getAllWindows()[0].webContents.startDrag = (d) => global.t.files.push(d.files || [d.file]);
    connector.ready = () => global.t.active;
    connector.running = () => true;
    connector.dropTarget = async () => global.t.target;
    connector.install = async () => void global.t.installed++;
    connector.deliver = (_, m) => (global.t.active ? (global.t.sent.push(m), "5.3") : null);
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  const state = () => app.evaluate(() => global.t);
  const set = (k, v) => app.evaluate((_, [k, v]) => void (global.t[k] = v), [k, v]);
  const chair = card("Mid Century");
  await chair.dispatchEvent("dragstart");
  await set("target", "blender.exe");
  await chair.dispatchEvent("dragstart");
  await p.waitForFunction(() => document.querySelector("output").textContent.includes("Installing"));
  await set("active", true);
  await chair.dispatchEvent("dragstart");
  await chair.dispatchEvent("dragstart", { shiftKey: true });
  let t = await state();
  assert.equal(t.installed, 1);
  assert.deepEqual(t.files.map((f) => path.extname(f[0])), [".gltf", ".gltf", ".polydon", ".gltf"]);
  const sent = JSON.parse(fs.readFileSync(t.files[2][0]));
  assert.equal(sent.kind, "Models");
  assert(sent.auto.includes("furniture"));
  // Materials must never reach Blender as loose images.
  await set("active", false);
  await card("Mossy Rock").dispatchEvent("dragstart");
  await card("Mossy Rock").dispatchEvent("dragstart", { shiftKey: true });
  t = await state();
  assert.deepEqual(t.files.slice(-2).map((f) => path.extname(f[0])), [".polydon", ".jpg"]);
  // Several cards leave together.
  await chair.click();
  await card("Vintage Video").click({ modifiers: ["Control"] });
  await card("Vintage Video").dispatchEvent("dragstart", { shiftKey: true });
  t = await state();
  assert.equal(t.files.at(-1).length, 2);
  await set("active", true);
  await p.click("#barBlend");
  await p.waitForFunction(() => document.querySelector("output").textContent.includes("Sent 2 assets"));
  t = await state();
  assert.equal(t.sent[0].assets.length, 2);
  await p.keyboard.press("Escape");

  // Search language and typo tolerance.
  await p.fill("#query", "mossy rock");
  await count(1);
  await p.fill("#query", "mosy");
  await count(1);
  await p.fill("#query", "tag:furniture -kind:hdri");
  await p.waitForFunction(() => Number(document.querySelector("#count").textContent) > 0 && document.querySelector("article").textContent.includes("Chair"));

  // Viewer: every look, every shape, keyboard and disposal.
  await p.fill("#query", "mossy rock");
  await count(1);
  await card("Mossy").dblclick();
  await p.waitForSelector("#display canvas");
  for (const shape of await p.locator("[data-shape]").all()) await shape.click();
  for (const key of ["1", "2", "3", "4", "5", "w", "r", "h"]) await p.keyboard.press(key);
  await p.locator("#depth").fill("0.5");
  await p.locator("#tiling").fill("3");
  await p.click("#toBlender");
  await p.waitForFunction(() => document.querySelector("output").textContent.includes("Sent 1 asset"));
  t = await state();
  assert.equal(t.sent[1].assets[0].tile, 3);
  await p.keyboard.press("Space");
  await p.waitForFunction(() => !document.querySelector("dialog").open);
  await p.fill("#query", "");
  await count(expected);
  await chair.dblclick();
  await p.waitForSelector("#display canvas");
  assert.match(await p.locator("#stats").textContent(), /Triangles6,148/);
  // Lighting from one of the library's own HDRIs.
  await p.click("#env");
  await p.locator("[data-e]", { hasText: "Venice" }).click();
  await p.waitForFunction(() => document.querySelector("#env").textContent.includes("Venice"));
  await p.keyboard.press("Escape");
  await p.waitForTimeout(1200);
  await p.screenshot({ path: "model.png" });
  await p.fill("#tagInput", "Hero");
  await p.keyboard.press("Enter");
  await p.waitForSelector('.chip[data-tag="hero"]');
  await p.click("#cover");
  await p.waitForFunction(() => document.querySelector("output").textContent.includes("Thumbnail updated"));
  await p.keyboard.press("ArrowRight");
  await p.waitForFunction(() => !document.querySelector(".info h2").textContent.includes("Mid Century"));
  await p.waitForSelector("#display canvas");
  await p.keyboard.press("Escape");

  // Favorites, collections, tags and filters.
  await chair.hover();
  await chair.locator(".heart").click();
  await p.click('[data-view="Favorites"]');
  await count(1);
  await p.click('[data-view="All assets"]');
  await count(expected);
  await chair.click();
  await p.keyboard.press("c");
  await p.locator(".menu button", { hasText: "New collection" }).click();
  await p.fill("#answer", "Living room");
  await p.keyboard.press("Enter");
  await p.click('[data-view="Living room"]');
  await count(1);
  await p.click("#rename");
  await p.fill("#answer", "Lounge");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => document.querySelector("h1").textContent === "Lounge");
  await count(1);
  await p.click("#drop");
  await p.click("#yes");
  await count(expected);
  await p.fill("#query", "tag:hero");
  await count(1);
  await p.fill("#query", "");
  await count(expected);
  await p.click("#filter");
  await p.locator('.menu [data-k="ext"][data-v="hdr"]').click();
  await p.waitForFunction(() => [...document.querySelectorAll("article")].every((a) => a.classList.contains("HDRIs")));
  await p.keyboard.press("Escape");
  await p.click('[data-clear="ext"]');
  await count(expected);

  // Colours are read in the background, then similar assets can be found.
  await p.waitForFunction(async () => (await window.api.query({ q: "color:brown" })).ids.length > 0);
  await card("Mossy").click({ button: "right" });
  await p.locator(".menu button", { hasText: "Find similar" }).click();
  await p.waitForFunction(() => document.querySelector("h1").textContent === "Similar to Mossy Rock");
  await p.waitForFunction(() => document.querySelectorAll("article").length > 1);
  await p.click("#back");
  await count(expected);

  // New files appear without pressing refresh. Exact copies are found.
  await app.evaluate(({ dialog }, tmp) => (dialog.showOpenDialog = async () => ({ filePaths: [tmp] })), path.join(tmp));
  const mine = path.join(tmp, "mine");
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mine, "teapot.obj"), "v 0 0 0\nv 1 0 0\nv 0 0 1\nf 1 2 3");
  await app.evaluate(({ dialog }, dir) => (dialog.showOpenDialog = async () => ({ filePaths: [dir] })), mine);
  await p.click(".add");
  await card("Teapot").waitFor();
  await p.waitForSelector("article img.ready"); // Rendered here, since it has no preview image.
  fs.copyFileSync(path.join(mine, "teapot.obj"), path.join(mine, "teapot copy.obj"));
  await card("Teapot Copy").waitFor();
  await p.click('[data-view="Duplicates"]');
  await count(2);

  // The index comes back by itself after a crash.
  await app.evaluate(() => process.mainModule.require("child_process").execSync(process.platform === "win32" ? "taskkill /f /im polydon.exe" : "pkill -9 -x polydon"));
  await p.waitForFunction(async () => (await window.api.counts().catch(() => ({}))).total > 2);
  console.log("Smoke test passed");
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
