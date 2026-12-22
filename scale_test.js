// Builds a large pretend library and measures how the real window copes. Default: 100,000 assets.
const open = require("./test_app"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  assert = require("assert");
const N = Number(process.argv[2]) || 100000;
const words = "oak steel brass chair lamp brick marble moss fabric leather rust stone tile sofa table plant barrel crate shelf glass".split(" ");
const root = path.join(os.tmpdir(), "polydon-scale-" + N);
if (!fs.existsSync(path.join(root, "done"))) {
  console.log("Creating", N, "assets…");
  for (let i = 0; i < N; i++) {
    const dir = path.join(root, "pack" + Math.floor(i / 5000), "set" + Math.floor(i / 100));
    if (i % 100 === 0) fs.mkdirSync(dir, { recursive: true });
    const name = `${words[i % 20]}_${words[Math.floor(i / 20) % 20]}_${i}`;
    if (i % 4) for (const map of ["diff", "nor_gl", "rough"]) fs.writeFileSync(path.join(dir, `${name}_${map}_4k.jpg`), "");
    else fs.writeFileSync(path.join(dir, name + ".max"), String(i));
  }
  fs.writeFileSync(path.join(root, "done"), "");
}
const time = async (label, job) => {
  const t = performance.now();
  await job();
  const ms = Math.round(performance.now() - t);
  console.log(label.padEnd(34), ms, "ms");
  return ms;
};
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-scale-profile-"));
  const all = N.toLocaleString("en-US");
  await open(
    async ({ p, count }) => {
      await p.setDefaultTimeout(120000);
      await time("First launch to full library", () => count(all));
      await p.evaluate(() => {
        window.lag = 0;
        let last = performance.now();
        setInterval(() => {
          const t = performance.now();
          window.lag = Math.max(window.lag, t - last);
          last = t;
        }, 16);
      });
      await time("Search", async () => {
        await p.fill("#query", "oak chair");
        await p.waitForFunction((a) => ![a, "0"].includes(document.querySelector("#count").textContent), all);
      });
      await time("Clear search", async () => {
        await p.fill("#query", "");
        await count(all);
      });
      await p.evaluate(async () => {
        const s = document.querySelector("#scroll");
        for (let i = 0; i <= 60; i++) {
          s.scrollTop = (s.scrollHeight * i) / 60;
          await new Promise(requestAnimationFrame);
        }
      });
      await p.waitForFunction(() => document.querySelectorAll("article:not(.skeleton)").length > 5);
      const cards = await p.locator("article").count();
      assert(cards < 120, cards + " cards in the page");
      await p.keyboard.press("Escape"); // Leave the search box first.
      await time("Select everything", () => p.keyboard.press("Control+a"));
      assert.equal(await p.locator("#bar b").textContent(), all + " selected");
      console.log("Longest pause".padEnd(34), await p.evaluate(() => Math.round(window.lag)), "ms, with", cards, "cards in the page");
    },
    { roots: [root], profile },
  );
  await open(({ count }) => time("Next launch to full library", () => count(all)), { profile });
  console.log("Scale test passed");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
