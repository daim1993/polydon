// Talks to the Rust index. Restarts it if it ever stops.
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const paths = require("./paths");
class Engine extends EventEmitter {
  waiting = new Map();
  next = 0;
  crashes = 0;
  constructor(boot) {
    super();
    this.boot = boot;
    this.open();
  }
  open() {
    const child = (this.child = spawn(paths.indexer, [], { windowsHide: true }));
    child.stdin.on("error", () => {});
    child.stderr.on("data", (d) => console.error(String(d).trim()));
    require("readline")
      .createInterface({ input: child.stdout })
      .on("line", (line) => {
        const { id, ...data } = JSON.parse(line);
        if (data.event) return this.emit(data.event, data);
        const job = this.waiting.get(id);
        this.waiting.delete(id);
        data.error ? job?.reject(Error(data.error)) : job?.resolve(data);
      });
    let ended = false;
    this.alive = true;
    const end = (reason) => {
      if (ended) return;
      ended = true;
      this.alive = false;
      for (const job of this.waiting.values()) job.reject(Error("Index stopped"));
      this.waiting.clear();
      if (this.closing) return;
      console.error("Index stopped", reason);
      if (++this.crashes > 3) return this.emit("failed");
      setTimeout(() => {
        if (this.closing) return;
        this.open();
        this.emit("restarted");
      }, 300);
    };
    child.on("error", end);
    child.on("close", end);
    this.ready = this.boot(this.send.bind(this));
    this.ready.catch((e) => console.error(e.message));
  }
  send(cmd, data) {
    return new Promise((resolve, reject) => {
      if (!this.alive) return reject(Error("Index unavailable"));
      const id = ++this.next;
      this.waiting.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ cmd, id, ...data }) + "\n");
    });
  }
  async ask(cmd, data) {
    for (let i = 0; !this.alive && !this.closing && i < 20; i++) await new Promise((r) => setTimeout(r, 100));
    await this.ready;
    return this.send(cmd, data);
  }
  close() {
    this.closing = true;
    this.child.kill();
  }
}
module.exports = Engine;
