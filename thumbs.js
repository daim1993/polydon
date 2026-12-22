// Thumbnails on disk, plus the colour and texture fingerprint behind "Find similar".
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const sharp = require("sharp");
sharp.cache({ memory: 32, files: 0, items: 16 });
sharp.concurrency(2);
const open = (file) =>
  sharp(file, { sequentialRead: true, limitInputPixels: 300000000 }).rotate();

const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
function lab(r, g, b) {
  const [x, y, z] = [
    (0.4124 * linear[r] + 0.3576 * linear[g] + 0.1805 * linear[b]) / 0.95047,
    0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b],
    (0.0193 * linear[r] + 0.1192 * linear[g] + 0.9505 * linear[b]) / 1.08883,
  ].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function colorName([l, a, b]) {
  const chroma = Math.hypot(a, b),
    hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  if (l < 16) return "black";
  if (chroma < 9) return l > 82 ? "white" : l < 24 ? "black" : "gray";
  if (hue >= 25 && hue < 100 && l < 58 && chroma < 48) return "brown";
  if (hue < 42 || hue >= 345) return l > 66 && chroma < 50 ? "pink" : "red";
  if (hue < 74) return "orange";
  if (hue < 105) return "yellow";
  if (hue < 165) return "green";
  if (hue < 225) return "teal";
  if (hue < 295) return "blue";
  return hue < 325 ? "purple" : "pink";
}
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));
async function look(file) {
  const N = 32;
  const px = await open(file).resize(N, N, { fit: "fill" }).ensureAlpha().toColourspace("srgb").raw().toBuffer();
  const points = [];
  for (let i = 0; i < N * N; i++)
    if (px[i * 4 + 3] > 127)
      points.push({
        x: i % N,
        y: (i / N) | 0,
        rgb: [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]],
        lab: lab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]),
      });
  if (!points.length) return { v: [], hex: [], colors: [] };
  // Where the colours sit: a 4x4 grid. What the colours are: a histogram. How busy it is: edges.
  const cells = Array.from({ length: 16 }, () => [0, 0, 0, 0]),
    histogram = Array(15).fill(0),
    edges = Array(8).fill(0),
    names = {},
    light = new Float64Array(N * N).fill(NaN);
  for (const p of points) {
    const c = cells[(p.y >> 3) * 4 + (p.x >> 3)];
    for (let k = 0; k < 3; k++) c[k] += p.lab[k];
    c[3]++;
    const chroma = Math.hypot(p.lab[1], p.lab[2]);
    if (chroma < 9) histogram[12 + Math.min(2, Math.floor(p.lab[0] / 34))]++;
    else histogram[Math.floor((((Math.atan2(p.lab[2], p.lab[1]) / Math.PI) * 180 + 360) % 360) / 30)]++;
    const name = colorName(p.lab);
    names[name] = (names[name] || 0) + 1;
    light[p.y * N + p.x] = p.lab[0];
  }
  for (let y = 0; y < N - 1; y++)
    for (let x = 0; x < N - 1; x++) {
      const i = y * N + x,
        dx = light[i + 1] - light[i],
        dy = light[i + N] - light[i],
        m = Math.hypot(dx, dy);
      if (m > 0) edges[Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * 7.999)] += m;
    }
  const n = points.length;
  const v = [
    ...cells.flatMap(([l, a, b, c]) => (c ? [(l / c) * 0.6, a / c / 2 + 64, b / c / 2 + 64] : [30, 64, 64])),
    ...histogram.map((h) => (h / n) * 255),
    ...edges.map((e) => (e / n) * 14),
  ].map(byte);
  // Palette: a small k-means over the visible pixels.
  let centers = [0.1, 0.35, 0.6, 0.85].map(
    (t) => [...points].sort((a, b) => a.lab[0] - b.lab[0])[Math.floor(t * (n - 1))].lab,
  );
  let groups;
  for (let round = 0; round < 6; round++) {
    groups = centers.map(() => []);
    for (const p of points) {
      let best = 0,
        near = Infinity;
      centers.forEach((c, i) => {
        const d = (c[0] - p.lab[0]) ** 2 + 2 * (c[1] - p.lab[1]) ** 2 + 2 * (c[2] - p.lab[2]) ** 2;
        if (d < near) [near, best] = [d, i];
      });
      groups[best].push(p);
    }
    centers = groups.map((g, i) =>
      g.length ? [0, 1, 2].map((k) => g.reduce((s, p) => s + p.lab[k], 0) / g.length) : centers[i],
    );
  }
  const hex = groups
    .filter((g) => g.length > n * 0.04)
    .sort((a, b) => b.length - a.length)
    .map((g) => "#" + [0, 1, 2].map((k) => byte(g.reduce((s, p) => s + p.rgb[k], 0) / g.length).toString(16).padStart(2, "0")).join(""));
  const colors = Object.entries(names)
    .filter(([, c]) => c > n * 0.2)
    .map(([name]) => name);
  return { v, hex, colors };
}

class Thumbs {
  queue = [];
  active = 0;
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
  }
  file(key, stamp, kind = "auto") {
    const name = crypto.createHash("sha1").update(kind + "|" + key + "|" + (kind === "auto" ? stamp : "")).digest("hex");
    return path.join(this.dir, name.slice(0, 2), name + ".webp");
  }
  has(asset) {
    return fs.existsSync(this.file(asset.key, 0, "custom")) || fs.existsSync(this.file(asset.key, asset.modified));
  }
  async get(asset) {
    for (const f of [this.file(asset.key, 0, "custom"), this.file(asset.key, asset.modified)])
      try {
        return await fs.promises.readFile(f);
      } catch {}
    if (!asset.image) return null;
    return new Promise((resolve) => {
      this.queue.push({ asset, resolve });
      this.pump();
    });
  }
  // Newest request first, so fast scrolling loads what is on screen now.
  async pump() {
    if (this.active >= 4 || !this.queue.length) return;
    const { asset, resolve } = this.queue.pop();
    while (this.queue.length > 240) this.queue.shift().resolve(null);
    this.active++;
    try {
      const data = await open(asset.image)
        .resize(512, 512, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82, effort: 1 })
        .toBuffer();
      resolve(data);
      await this.write(this.file(asset.key, asset.modified), data).catch((e) => console.error(e.message));
    } catch {
      resolve(null);
    } finally {
      this.active--;
      this.pump();
    }
  }
  async write(file, data) {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const temp = file + "." + crypto.randomUUID();
    await fs.promises.writeFile(temp, data);
    await fs.promises.rename(temp, file);
  }
  async put(asset, url, custom) {
    const m = /^data:image\/(?:webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(url);
    if (!m || m[1].length > 24e6) throw Error("Invalid image");
    const data = await sharp(Buffer.from(m[1], "base64"))
      .resize(512, 512, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer();
    const file = this.file(asset.key, asset.modified, custom ? "custom" : "auto");
    await this.write(file, data);
    return file;
  }
  // Drops the oldest thumbnails once the cache passes its limit.
  async trim(max = 1 << 30) {
    const files = [];
    let total = 0;
    for (const d of await fs.promises.readdir(this.dir)) {
      for (const f of await fs.promises.readdir(path.join(this.dir, d)).catch(() => [])) {
        const file = path.join(this.dir, d, f),
          s = await fs.promises.stat(file).catch(() => null);
        if (s) {
          files.push([s.mtimeMs, s.size, file]);
          total += s.size;
        }
      }
    }
    files.sort((a, b) => a[0] - b[0]);
    for (const [, size, file] of files) {
      if (total <= max) break;
      await fs.promises.rm(file, { force: true });
      total -= size;
    }
  }
}
module.exports = { Thumbs, look };
