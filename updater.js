// Updates from the public releases repo. Files are checked against the SHA-512 in latest.yml.
const HOURS = 3600000;
class Updates {
  state = { status: "idle" };
  constructor(version, notify) {
    this.version = version;
    this.notify = notify;
  }
  set(state) {
    this.state = state;
    this.notify(this.info());
  }
  info() {
    return { current: this.version, available: !!this.updater, ...this.state };
  }
  // Only the installed app has an updater. Running from source stays as it is.
  attach(updater, automatic) {
    this.updater = updater;
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.allowDowngrade = false;
    updater.logger = null;
    updater.on("checking-for-update", () => this.set({ status: "checking" }));
    updater.on("update-not-available", () => this.set({ status: "current" }));
    updater.on("update-available", (i) => this.set({ status: "downloading", version: i.version, percent: 0 }));
    updater.on("download-progress", (p) => {
      const percent = Math.floor(p.percent);
      if (percent !== this.state.percent) this.set({ ...this.state, status: "downloading", percent });
    });
    updater.on("update-downloaded", (i) => this.set({ status: "ready", version: i.version }));
    // Being offline is normal, so this stays quiet unless the user asked.
    updater.on("error", (e) => {
      console.error("Update:", e.message);
      if (this.state.status !== "ready") this.set({ status: "failed" });
    });
    this.automatic(automatic);
  }
  automatic(on) {
    clearTimeout(this.first);
    clearInterval(this.timer);
    if (!on || !this.updater) return;
    this.first = setTimeout(() => this.check(), 8000);
    this.timer = setInterval(() => this.check(), 4 * HOURS);
    this.first.unref?.();
    this.timer.unref?.();
  }
  async check() {
    if (this.updater && !["checking", "downloading", "ready"].includes(this.state.status))
      await this.updater.checkForUpdates().catch(() => {}); // The error event has already reported it.
    return this.info();
  }
  install() {
    if (this.state.status === "ready") this.updater.quitAndInstall(true, true);
  }
}
module.exports = Updates;
