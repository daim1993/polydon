const fs = require("fs"),
  path = require("path"),
  os = require("os");
const run = require("util").promisify(require("child_process").execFile);
const Zip = require("adm-zip"),
  haven = require("./haven");
const sources = ["Poly Haven", "ambientCG", "Sketchfab", "Khronos"];
const files = new Map(),
  cache = new Map(),
  limit = 24;
const base =
  "https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/";
const safe = (id) => typeof id === "string" && /^[\w-]+$/.test(id);
async function fetchAsset(url, out) {
  if (
    !/^https:\/\/(ambientcg\.com|api\.sketchfab\.com|api\.polyhaven\.com|raw\.githubusercontent\.com)\//.test(
      url,
    )
  )
    throw Error("Unknown provider");
  const { stdout } = await run(
    "curl.exe",
    [
      "-q",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "-fsSL",
      "--connect-timeout",
      "6",
      "--max-time",
      out ? "120" : "14",
      "--max-filesize",
      out ? "268435456" : "24000000",
      "-A",
      "Polydon/1.0",
      ...(out ? ["-o", out] : []),
      url,
    ],
    { maxBuffer: 24e6, windowsHide: true },
  );
  return stdout;
}
async function json(url, ttl = 180000) {
  const old = cache.get(url);
  if (old?.expires > Date.now()) return old.request;
  const request = fetchAsset(url)
    .then(JSON.parse)
    .catch((e) => {
      cache.delete(url);
      throw e;
    });
  if (cache.size >= 32) cache.delete(cache.keys().next().value);
  cache.set(url, { expires: Date.now() + ttl, request });
  return request;
}
function page(list, offset) {
  return {
    list: list.slice(offset, offset + limit),
    next: offset + limit < list.length ? offset + limit : null,
  };
}
const matches = (q, s) =>
  q
    .toLowerCase()
    .split(/\s+/)
    .every((w) => s.toLowerCase().includes(w));
async function poly(q, type, offset) {
  let offline = false;
  try {
    const data = await json("https://api.polyhaven.com/assets", 3600000);
    for (const [id, a] of Object.entries(data))
      if (safe(id)) haven.catalog[id] = a;
  } catch {
    offline = true;
  }
  const list = [];
  for (const [id, a] of Object.entries(haven.catalog)) {
    const kind = ["HDRIs", "Materials", "Models"][a.type];
    if (
      (type === "All" || type === kind) &&
      matches(
        q,
        [id, a.name, ...(a.tags || []), ...(a.categories || [])].join(" "),
      )
    )
      list.push({
        key: id,
        id,
        name: a.name,
        kind,
        source: "Poly Haven",
        preview:
          "https://cdn.polyhaven.com/asset_img/thumbs/" +
          id +
          ".png?width=420&height=420",
        url: "https://polyhaven.com/a/" + id,
        license: "CC0",
        format: "1K",
      });
  }
  return { ...page(list, offset), offline };
}
async function sketch(q, type, cursor) {
  if (!["All", "Models"].includes(type)) return { list: [] };
  const params = new URLSearchParams({
    type: "models",
    downloadable: true,
    count: limit,
  });
  if (q) params.set("q", q);
  if (cursor) params.set("cursor", cursor);
  const data = await json("https://api.sketchfab.com/v3/search?" + params);
  const list = data.results
    .filter(
      (a) =>
        a.isDownloadable && !a.isAgeRestricted && /^[0-9a-f]{32}$/.test(a.uid),
    )
    .map((a) => {
      const thumbs = a.thumbnails.images.sort((a, b) => a.width - b.width);
      return {
        key: "sketchfab-" + a.uid,
        id: a.uid,
        name: a.name,
        kind: "Models",
        source: "Sketchfab",
        preview: (thumbs.find((t) => t.width >= 400) || thumbs.at(-1))?.url,
        url: /^https:\/\/sketchfab\.com\/3d-models\//.test(a.viewerUrl)
          ? a.viewerUrl
          : "https://sketchfab.com/models/" + a.uid,
        author: a.user.displayName || a.user.username,
        license: a.license?.label || "Check license on Sketchfab",
        external: true,
      };
    });
  return {
    list,
    next: data.next ? new URL(data.next).searchParams.get("cursor") : null,
  };
}
async function ambient(q, type, offset) {
  if (type === "Models") return { list: [] };
  const params = new URLSearchParams({
    type: { Materials: "Material", HDRIs: "HDRI" }[type] || "Material,HDRI",
    q,
    sort: "Popular",
    offset,
    limit,
    include: "downloadData,imageData",
  });
  const data = await json("https://ambientcg.com/api/v2/full_json?" + params);
  const list = [];
  for (const a of data.foundAssets) {
    const id = a.assetId;
    if (!safe(id) || !["Material", "HDRI"].includes(a.dataType)) continue;
    const file =
      a.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads.find(
        (d) => /^1K(-JPG)?$/i.test(d.attribute),
      );
    list.push({
      key: "ambientCG-" + id,
      id,
      name: a.displayName,
      source: "ambientCG",
      kind: a.dataType === "Material" ? "Materials" : "HDRIs",
      preview: a.previewImage?.["512-PNG"] || a.previewImage?.["256-PNG"],
      url: "https://ambientcg.com/a/" + id,
      license: "CC0",
      format: "1K",
      download: file?.downloadLink,
      external: !file,
    });
  }
  return {
    list,
    next: offset + limit < data.numberOfResults ? offset + limit : null,
  };
}
async function khronos(q, type, offset) {
  if (!["All", "Models"].includes(type)) return { list: [] };
  const data = await json(base + "model-index.json", 3600000);
  const list = data
    .filter(
      (a) =>
        safe(a.name) &&
        a.variants["glTF-Binary"] &&
        matches(q, [a.label, a.name, ...a.tags].join(" ")),
    )
    .map((a) => ({
      key: "Khronos-" + a.name,
      id: a.name,
      name: a.label,
      kind: "Models",
      source: "Khronos",
      preview: base + a.name + "/" + a.screenshot,
      download:
        base +
        a.name +
        "/glTF-Binary/" +
        encodeURIComponent(a.variants["glTF-Binary"]),
      url:
        "https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/" +
        a.name,
      format: "GLB",
      license:
        "See the model’s Legal section. Credits are saved with the file.",
    }));
  return page(list, offset);
}
async function search(source, q, type, cursor = 0) {
  if (
    !sources.includes(source) ||
    typeof q !== "string" ||
    q.length > 300 ||
    !["All", "Models", "Materials", "HDRIs"].includes(type)
  )
    throw Error("Invalid search");
  const result = await [poly, ambient, sketch, khronos][
    sources.indexOf(source)
  ](q, type, cursor);
  for (const item of result.list) {
    if (
      item.preview &&
      !/^https:\/\/(cdn\.polyhaven\.com|media\.sketchfab\.com|acg-media\.struffelproductions\.com|raw\.githubusercontent\.com)\//.test(
        item.preview,
      )
    )
      delete item.preview;
    files.set(item.key, item);
  }
  return result;
}
function unpack(archive, dir, a) {
  const zip = new Zip(archive);
  let total = 0,
    found = false;
  if (zip.getEntryCount() > 1000) throw Error("Too many files");
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    let n = entry.entryName.replaceAll("\\", "/");
    if (
      n
        .split("/")
        .some((x) => !x || x === "." || x === ".." || /[:*?"<>|]|[. ]$/.test(x))
    )
      throw Error("Invalid archive path");
    if (a.source === "ambientCG") {
      if (n === a.id + ".png") n = a.id + "_preview.png";
      else if (a.kind === "HDRIs" && /\.exr$/i.test(n)) {
        n = a.id + ".exr";
        found = true;
      } else if (
        a.kind === "Materials" &&
        /_(Color|NormalGL|Roughness|Metalness|Displacement|AmbientOcclusion|Opacity|Emission)\.jpg$/i.test(
          n,
        )
      ) {
        n = a.id + n.slice(n.lastIndexOf("_"));
        found = true;
      } else continue;
    } else {
      if (
        !/\.(glb|gltf|bin|obj|mtl|fbx|jpg|jpeg|png|webp|tga|txt|ktx2)$/i.test(n)
      )
        continue;
      if (/\.(glb|gltf|fbx|obj)$/i.test(n)) found = true;
    }
    total += entry.header.size;
    if (total > 536870912) throw Error("Archive exceeds 512 MB");
    const dest = path.resolve(dir, n);
    if (!dest.startsWith(path.resolve(dir) + path.sep))
      throw Error("Invalid destination");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.getData(), { flag: "wx" });
  }
  if (!found) throw Error("No supported asset in archive");
}
async function download(key, root, local) {
  const a = files.get(key);
  if (!a || !safe(key)) throw Error("Unknown asset");
  const dest = path.join(root, key);
  if (fs.existsSync(dest)) return;
  if (a.source === "Poly Haven") return haven.download(key, root);
  fs.mkdirSync(root, { recursive: true });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "polydon-online-"));
  const dir = path.join(temp, "files");
  fs.mkdirSync(dir);
  try {
    let credit = [a.name, a.author, a.source, a.url, a.license]
      .filter(Boolean)
      .join("\n");
    if (a.source === "ambientCG") {
      const archive = path.join(temp, "download.zip");
      await fetchAsset(a.download, archive);
      unpack(archive, dir, a);
    } else if (a.source === "Khronos") {
      const model = path.join(dir, a.id + ".glb");
      await fetchAsset(a.download, model);
      if (fs.readFileSync(model).subarray(0, 4).toString() !== "glTF")
        throw Error("GLB unavailable");
      credit += "\n\n" + (await fetchAsset(base + a.id + "/README.md"));
    } else if (a.source === "Sketchfab" && local) {
      if (/\.zip$/i.test(local)) unpack(local, dir, a);
      else if (/\.(fbx|glb)$/i.test(local))
        fs.copyFileSync(local, path.join(dir, path.basename(local)));
      else throw Error("Choose a ZIP, GLB or FBX file");
    } else throw Error("Open the provider page to download");
    fs.writeFileSync(path.join(dir, "Polydon-Credits.txt"), credit);
    try {
      fs.renameSync(dir, dest);
    } catch (e) {
      if (e.code !== "EXDEV") throw e;
      fs.cpSync(dir, dest, {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
module.exports = { search, download, files };
