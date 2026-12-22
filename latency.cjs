const { _electron } = require("playwright-core"),
  fs = require("fs"),
  path = require("path");
(async () => {
  const tmp = fs.mkdtempSync(
    path.join(require("os").tmpdir(), "polydon-latency-"),
  );
  fs.copyFileSync(
    path.join(process.env.APPDATA, "polydon", "folders.json"),
    path.join(tmp, "folders.json"),
  );
  const app = await _electron.launch({
    args: [".", "--user-data-dir=" + tmp],
    env: { ...process.env, POLYDON_TEST: tmp },
  });
  try {
    const p = await app.firstWindow();
    p.on("pageerror", (e) => console.log(e.message));
    await p.waitForSelector("article");
    await p.evaluate(() => {
      window.lag = 0;
      let last = performance.now();
      setInterval(() => {
        const t = performance.now();
        window.lag = Math.max(window.lag, t - last);
        last = t;
      }, 20);
    });
    await p.locator(".folderRow [data-view]").first().click();
    const total = await p.waitForTimeout(500).then(() => p.locator("#count").textContent());
    await p
      .locator("#query")
      .pressSequentially("unmatched-example-9fb2", { delay: 20 });
    await p.waitForSelector('#count:text-is("0")');
    await p.fill("#query", "");
    await p.waitForFunction(
      (n) => document.querySelector("#count").textContent === n,
      total,
    );
    await p.waitForTimeout(2800);
    console.log(
      "Local max interval ms",
      await p.evaluate(() => Math.round(window.lag)),
    );
    await app.evaluate(() => {
      process.mainModule.require("./online").search = async (s) => {
        if (s === "Sketchfab")
          await new Promise((done) => setTimeout(done, 4000));
        return { list: [{ name: "Wood", source: s, key: s, kind: "Models" }] };
      };
    });
    console.time("First online result");
    await p.click('[data-view="All sources"]');
    await p.waitForSelector('article:has-text("Wood")');
    console.timeEnd("First online result");
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
