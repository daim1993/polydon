const { _electron } = require("playwright-core");
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("node:assert/strict");
(async () => {
  const executablePath = path.resolve(process.argv[2]||"dist/win-unpacked/Polydon.exe");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),"polydon-installed-"));
  const env = {...process.env, POLYDON_TEST:profile};
  for (const key of Object.keys(env)) if (/^(path|node_path|cargo_home|rustup_home|electron_run_as_node)$/i.test(key)) delete env[key];
  env.Path=process.env.SystemRoot+"\\System32";
  const app=await _electron.launch({executablePath,cwd:profile,args:["--user-data-dir="+profile,...(process.env.CI?["--enable-unsafe-swiftshader"]:[])],env,timeout:60000});
  try{
    const p=await app.firstWindow();
    p.setDefaultTimeout(process.env.CI?90000:12000);
    p.on("pageerror",e=>console.error(e.message));
    assert(await app.evaluate(({app})=>app.isPackaged));
    await p.waitForSelector('#count:text-is("24")');
    await p.waitForFunction(()=>document.querySelector("article img.ready"));
    const root=await p.locator(".folderRow [data-view]").first().getAttribute("data-view");
    assert.equal(path.resolve(root),path.join(path.dirname(executablePath),"resources","Starter"));
    await p.fill("#query","mossy rock");
    await p.waitForSelector('#count:text-is("1")');
    await p.locator("article").dblclick();
    await p.waitForSelector("canvas");
    await p.keyboard.press("Escape");
    await p.fill("#query","mid century lounge");
    await p.waitForSelector('article:has-text("Mid Century Lounge")');
    await p.locator("article").dblclick();
    await p.waitForSelector("canvas");
    console.log("Verified packaged runtime, 24 bundled assets, thumbnail, Rust search, material and model previews.");
  } finally {await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
