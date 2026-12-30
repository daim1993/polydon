// 3ds Max: installs the connector, prepares files Max can read, and hands them over.
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const sharp = require("sharp");
const paths = require("./paths");
const natives = new Set(["fbx", "obj", "stl"]);
const pictures = new Set(["jpg", "jpeg", "png", "tga", "tif", "tiff", "bmp", "exr", "hdr"]);
const directx = (file) => /(_|-|\.|\b)(dx|directx)(_|-|\.|\b)|normaldx/i.test(path.basename(file));

// Max keeps settings in %LOCALAPPDATA%\Autodesk\3dsMax\2026 - 64bit\ENU. The folder appears after its first start.
function folders(base = process.env.LOCALAPPDATA) {
  const root = path.join(base || "", "Autodesk", "3dsMax");
  const list = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch {
      return [];
    }
  };
  return list(root)
    .filter((name) => Number(name.slice(0, 4)) >= 2022)
    .flatMap((name) =>
      list(path.join(root, name))
        .filter((language) => /^[A-Z]{3}$/.test(language))
        .map((language) => ({ version: name.slice(0, 4), dir: path.join(root, name, language, "scripts") })),
    );
}
const script = (dir) => path.join(dir, "polydon", "polydon_max.py");
const starter = (dir) => path.join(dir, "startup", "polydon.ms");
function install(base) {
  const found = folders(base);
  for (const { dir } of found) {
    fs.mkdirSync(path.dirname(script(dir)), { recursive: true });
    fs.mkdirSync(path.dirname(starter(dir)), { recursive: true });
    fs.copyFileSync(path.join(paths.scripts, "polydon_max.py"), script(dir));
    fs.writeFileSync(
      starter(dir),
      '-- Starts the Polydon connector.\r\n(\r\n\tlocal f = (getDir #userScripts) + "\\\\polydon\\\\polydon_max.py"\r\n\tif doesFileExist f do python.ExecuteFile f\r\n)\r\n',
    );
  }
  return [...new Set(found.map((f) => f.version))].sort();
}
// Keeps an installed connector in step with this version of Polydon.
function refresh(base) {
  const source = fs.readFileSync(path.join(paths.scripts, "polydon_max.py"));
  for (const { dir } of folders(base))
    if (fs.existsSync(starter(dir)) && fs.existsSync(script(dir)) && !fs.readFileSync(script(dir)).equals(source))
      fs.writeFileSync(script(dir), source);
}
const installed = (base) => folders(base).some(({ dir }) => fs.existsSync(starter(dir)));

// Textures stay in Polydon's data folder, because the Max scene keeps pointing at them.
class Textures {
  constructor(dir) {
    this.dir = dir;
  }
  async save(name, input, change) {
    const hash = crypto.createHash("sha1").update(name + "|");
    if (typeof input === "string") {
      const s = await fs.promises.stat(input);
      hash.update(input + s.size + s.mtimeMs);
    } else hash.update(input);
    const file = path.join(this.dir, `${hash.digest("hex").slice(0, 16)}_${name}.png`);
    if (!fs.existsSync(file)) {
      await fs.promises.mkdir(this.dir, { recursive: true });
      const temp = file + "." + crypto.randomUUID();
      await change(sharp(input, { limitInputPixels: 300000000 })).png({ compressionLevel: 4 }).toFile(temp);
      await fs.promises.rename(temp, file);
    }
    return file;
  }
  // Max has no simple way to use one channel of an image, so each becomes its own file.
  channel(input, index, name, invert = false) {
    return this.save(name, input, (s) => {
      const one = s.toColourspace("srgb").ensureAlpha().extractChannel(index);
      return invert ? one.negate() : one;
    });
  }
  // Files Max can open are used where they are.
  plain(input, name = "map") {
    if (typeof input === "string" && pictures.has(path.extname(input).slice(1).toLowerCase())) return input;
    return this.save(name, input, (s) => s);
  }
}
async function materialLook(asset, textures) {
  const find = (...roles) => {
    for (const role of roles) {
      const f = asset.files.find((f) => f.role === role && (pictures.has(f.ext) || f.ext === "webp"));
      if (f) return f.path;
    }
  };
  const normals = asset.files.filter((f) => f.role === "Normal"),
    normal = (normals.find((f) => directx(f.path)) || normals[0])?.path,
    packed = find("Packed"),
    gloss = find("Gloss");
  const map = async (file, name) => (file ? textures.plain(file, name) : undefined);
  const maps = {
    base: await map(find("Base Color", "Image"), "base"),
    normal: await map(normal, "normal"),
    height: await map(find("Height"), "height"),
    metallic: await map(find("Metallic"), "metallic"),
    roughness: await map(find("Roughness"), "roughness"),
    cutout: await map(find("Alpha"), "cutout"),
    glow: await map(find("Emission"), "glow"),
  };
  if (!maps.roughness && gloss) maps.roughness = await textures.channel(gloss, 0, "roughness", true);
  if (packed) {
    maps.roughness ??= await textures.channel(packed, 1, "roughness");
    maps.metallic ??= await textures.channel(packed, 2, "metallic");
  }
  return { maps, directx: !!normal && directx(normal), roughness: 0.7, metallic: 0 };
}
const converted = (asset) => asset.kind === "Models" && ["gltf", "glb"].includes(asset.files[0].ext);

// `parts` comes from the window, which reads glTF files and returns FBX with a list of materials.
async function prepare(asset, parts, textures, folder) {
  const { name, kind, tile } = asset,
    first = asset.files[0];
  const entry = { name, kind, tile, file: first.path };
  if (kind === "HDRIs") return entry;
  if (kind === "Materials") return { ...entry, look: await materialLook(asset, textures) };
  if (!converted(asset)) {
    if (!natives.has(first.ext)) throw Error(first.ext.toUpperCase() + " files can’t be opened by 3ds Max");
    if (asset.files.some((f) => f.role === "Base Color")) entry.look = await materialLook(asset, textures);
    return entry;
  }
  if (!parts) throw Error("The model could not be converted");
  const beside = path.dirname(first.path),
    safe = name.replace(/[^\w .-]/g, "_").slice(0, 60);
  entry.file = path.join(folder, `polydon-${crypto.randomUUID()}`, safe + ".fbx");
  await fs.promises.mkdir(path.dirname(entry.file));
  await fs.promises.writeFile(entry.file, parts.fbx);
  entry.size = parts.size;
  entry.materials = {};
  const image = (i) => {
    const m = i !== null && i !== undefined && parts.images[i];
    if (!m) return null;
    return m.bytes ? Buffer.from(m.bytes) : path.resolve(beside, m.uri);
  };
  for (const [key, m] of Object.entries(parts.materials)) {
    const maps = {};
    const label = key.replace(/[^\w-]/g, "_");
    const base = image(m.base),
      surface = image(m.surface),
      normal = image(m.normal),
      glow = image(m.glow);
    if (base) maps.base = await textures.plain(base, label + "_base");
    if (base && m.cutout) maps.cutout = await textures.channel(base, 3, label + "_cutout");
    if (surface) {
      maps.roughness = await textures.channel(surface, 1, label + "_roughness");
      if (m.metallic > 0) maps.metallic = await textures.channel(surface, 2, label + "_metallic");
    }
    if (normal) maps.normal = await textures.plain(normal, label + "_normal");
    if (glow) maps.glow = await textures.plain(glow, label + "_glow");
    entry.materials[key] = {
      name: key.replace(/^PD\w*?_/, ""),
      color: m.color,
      roughness: m.roughness,
      metallic: m.metallic,
      directx: false,
      maps,
    };
  }
  return entry;
}
module.exports = { install, refresh, installed, folders, Textures, prepare, converted };
