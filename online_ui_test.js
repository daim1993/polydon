const { _electron } = require("playwright-core"),
  fs = require("fs"),
  path = require("path"),
  assert = require("assert");
(async () => {
  const tmp = fs.mkdtempSync(
    path.join(require("os").tmpdir(), "polydon-search-"),
  );
  const app = await _electron.launch({
    args: [".", "--user-data-dir=" + tmp],
    env: { ...process.env, POLYDON_TEST: tmp },
  });
  try {
    const p = await app.firstWindow();
    p.on("pageerror", (e) => console.log(e));
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 160));
    });
    await p.click('[data-view="All sources"]');
    await p.fill("#query", "wood");
    await p.waitForSelector('article:has-text("Sketchfab")');
    await p.waitForSelector('article:has-text("ambientCG")');
    await p.waitForSelector('article:has-text("Poly Haven")');
    await p.waitForTimeout(1600);
    await p.screenshot({ path: "online.png", animations: "disabled" });
    console.log("Online", await p.locator("#count").textContent());
    await p.click('[data-view="Sketchfab"]');
    await p.fill("#query", "chair");
    await p.waitForSelector('article:has-text("Chair")');
    await p.click("#more");
    await p.waitForFunction(
      () => Number(document.querySelector("#count").textContent) > 24,
    );
    await p.locator("article").first().dblclick();
    assert(await p.locator("#source").isVisible());
    const modelName = await p.locator(".info h2").textContent();
    const file = path.join(tmp, "fixture.zip");
    const zip = new (require("adm-zip"))();
    zip.addFile("test.obj", Buffer.from("v 0 0 0\nv 1 0 0\nv 0 0 1\nf 1 2 3"));
    zip.writeZip(file);
    await app.evaluate(
      ({ dialog }, file) =>
        (dialog.showOpenDialog = async () => ({ filePaths: [file] })),
      file,
    );
    await p.click("#get");
    await p.waitForSelector("article.selected");
    await p.fill("#query", modelName);
    await p.waitForSelector('#count:text-is("1")');
    assert(
      fs
        .readFileSync(
          path.join(
            tmp,
            "Polydon",
            fs.readdirSync(path.join(tmp, "Polydon"))[0],
            "Polydon-Credits.txt",
          ),
          "utf8",
        )
        .includes("Sketchfab"),
    );
    console.log("Sketchfab import fixture passed");
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
