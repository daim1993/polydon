// Opens Polydon with a throwaway profile for the tests.
const { _electron } = require("playwright-core"),
  fs = require("fs"),
  os = require("os"),
  path = require("path");
module.exports = async (test, { roots, profile } = {}) => {
  const tmp = profile || fs.mkdtempSync(path.join(os.tmpdir(), "polydon-test-"));
  if (roots) fs.writeFileSync(path.join(tmp, "folders.json"), JSON.stringify(roots));
  const software = process.env.CI ? ["--enable-unsafe-swiftshader"] : [];
  const linux = process.platform === "linux" ? ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [];
  const app = await _electron.launch({
    args: [".", "--user-data-dir=" + tmp, ...software, ...linux],
    env: { ...process.env, POLYDON_TEST: tmp },
  });
  const errors = [];
  try {
    const p = await app.firstWindow();
    p.setDefaultTimeout(process.platform === "linux" || process.env.CI ? 120000 : 20000); // Software rendering is slow.
    app.process().stderr.on("data", (d) => /Update:/.test(d) && console.log("main:", String(d).slice(0, 300).trim()));
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => m.type() === "error" && !m.text().includes("404") && console.log("console:", m.text().slice(0, 200)));
    const count = (n) => p.waitForFunction((n) => document.querySelector("#count").textContent === n, String(n));
    await test({ app, p, tmp, count });
    if (errors.length) throw Error("Page errors: " + errors.join(" | "));
  } catch (e) {
    // Leaves a picture of the moment it went wrong.
    await app.windows()[0]?.screenshot({ path: path.join(os.tmpdir(), "polydon-failure.png") }).catch(() => {});
    throw e;
  } finally {
    await app.close();
  }
};
