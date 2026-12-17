const {execFileSync}=require("child_process"), path=require("path")
const temp=require("fs").mkdtempSync(path.join(require("os").tmpdir(),"polydon-picker-"))
require("./inspect")
const result=execFileSync(require("./connector").installedBlenders()[0],[
  "--factory-startup","--disable-autoexec","--enable-event-simulate",
  "--window-geometry","0","0","900","650","--python-exit-code","1",
  "--python",path.resolve("picker_test.py")
],{env:{...process.env,TEMP:temp,TMP:temp},windowsHide:true,timeout:30000,encoding:"utf8",stdio:["ignore","pipe","inherit"]})
console.log(result)
require('assert')(result.includes("PICKER_PASSED"))
