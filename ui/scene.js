// Turns an asset into something Three.js can draw. Shared by the viewer, hover previews and thumbnails.
import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { TGALoader } from "three/addons/loaders/TGALoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
export { T };

const draco = new DRACOLoader().setDecoderPath("draco/").setWorkerLimit(2);
const gltf = () => new GLTFLoader().setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
const formats = new Set(["gltf", "glb", "obj", "fbx", "stl", "ply"]);
const lights = { hdr: HDRLoader, exr: EXRLoader };
const MB = 1048576;
export const canRender = (a, max = Infinity) => {
  const f = a.files[0];
  const bytes = a.files.filter((x) => ["Model", "HDRI", "Dependency"].includes(x.role)).reduce((s, x) => s + x.size, 0);
  if (a.kind === "Materials") return true;
  return bytes < max * MB && (a.kind === "HDRIs" ? !!lights[f.ext] : formats.has(f.ext));
};
const directx = (f) => /(_|-|\.|\b)(dx|directx)(_|-|\.|\b)|normaldx/i.test(f.path.split(/[\\/]/).pop());

async function texture(f, max, color) {
  let t;
  if (f.ext === "exr") t = await new EXRLoader().loadAsync(f.url);
  else if (f.ext === "tga") t = await new TGALoader().loadAsync(f.url);
  else {
    const blob = await (await fetch(f.url)).blob();
    let bitmap = await createImageBitmap(blob, { imageOrientation: "flipY", colorSpaceConversion: "none" });
    if (Math.max(bitmap.width, bitmap.height) > max) {
      const k = max / Math.max(bitmap.width, bitmap.height),
        big = bitmap;
      bitmap = await createImageBitmap(big, {
        resizeWidth: Math.round(big.width * k),
        resizeHeight: Math.round(big.height * k),
        resizeQuality: "high",
      });
      big.close();
    }
    t = new T.Texture(bitmap);
    t.flipY = false;
    t.needsUpdate = true;
  }
  if (color) t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
async function material(a, max) {
  const m = new T.MeshPhysicalMaterial({ roughness: 0.7 });
  const find = (role) => a.files.find((f) => f.role === role);
  const jobs = [];
  // One unreadable map should not hide the rest of the material.
  const use = (f, color, apply) =>
    f && jobs.push(texture(f, max, color).then(apply, (e) => console.warn("Could not read", f.path, e.message)));
  use(find("Base Color") || find("Image"), true, (t) => (m.map = t));
  const normals = a.files.filter((f) => f.role === "Normal");
  const normal = normals.find((f) => !directx(f)) || normals[0];
  use(normal, false, (t) => {
    m.normalMap = t;
    if (directx(normal)) m.normalScale.y = -1;
  });
  const packed = find("Packed");
  use(packed, false, (t) => {
    if (!find("AO")) m.aoMap = t;
    if (!find("Roughness")) [m.roughnessMap, m.roughness] = [t, 1];
    if (!find("Metallic")) [m.metalnessMap, m.metalness] = [t, 1];
  });
  use(find("Roughness"), false, (t) => ([m.roughnessMap, m.roughness] = [t, 1]));
  if (!find("Roughness") && !packed)
    use(find("Gloss"), false, (t) => {
      [m.roughnessMap, m.roughness] = [t, 1];
      m.onBeforeCompile = (s) =>
        (s.fragmentShader = s.fragmentShader.replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = 1.0 - roughnessFactor;",
        ));
    });
  use(find("Metallic"), false, (t) => ([m.metalnessMap, m.metalness] = [t, 1]));
  use(find("AO"), false, (t) => (m.aoMap = t));
  use(find("Emission"), true, (t) => {
    m.emissiveMap = t;
    m.emissive.set(0xffffff);
  });
  use(find("Alpha"), false, (t) => {
    m.alphaMap = t;
    m.alphaTest = 0.5;
    m.side = T.DoubleSide;
  });
  use(find("Height"), false, (t) => {
    m.displacementMap = t;
    m.displacementScale = 0;
  });
  await Promise.all(jobs);
  return m;
}
export const maps = (m) => Object.values(m).filter((v) => v?.isTexture);

// Shapes for looking at a material, with how often the texture repeats around each.
export const shapes = {
  Sphere: () => [new T.SphereGeometry(1, 320, 200), 2, 1],
  Cube: () => [new RoundedBoxGeometry(1.5, 1.5, 1.5, 24, 0.09), 1, 1],
  Plane: () => [new T.PlaneGeometry(2.6, 2.6, 300, 300).rotateX(-Math.PI / 2), 1, 1],
  Cylinder: () => [new T.CylinderGeometry(0.8, 0.8, 1.8, 256, 160), 3, 1],
  Cloth: () => {
    const g = new T.PlaneGeometry(2.5, 2.1, 220, 200);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        drop = (1.05 - p.getY(i)) / 2.1;
      p.setX(i, x * (1 - 0.13 * drop * drop));
      p.setZ(i, (0.05 + 0.13 * drop) * Math.sin(x * 7.4 + Math.sin(x * 2.3 + 1) * 1.5) + 0.04 * drop * Math.sin(x * 16 + drop * 3));
    }
    g.computeVertexNormals();
    return [g, 1, 1];
  },
  Knot: () => [new T.TorusKnotGeometry(0.66, 0.25, 420, 72), 6, 1],
};

const standard = (vertexColors) => new T.MeshStandardMaterial({ color: 0x85878f, roughness: 0.55, vertexColors, side: T.DoubleSide });
// FBX and OBJ loaders return before their textures arrive. This waits for them.
function tracker() {
  const manager = new T.LoadingManager();
  let open = 0,
    done;
  const { itemStart, itemEnd } = manager;
  manager.itemStart = (u) => (open++, itemStart(u));
  manager.itemEnd = (u) => (itemEnd(u), --open || done?.());
  const settled = () =>
    open && Promise.race([new Promise((r) => (done = r)), new Promise((r) => setTimeout(r, 15000))]);
  return { manager, settled };
}
async function model(a, max) {
  const f = a.files[0],
    { manager, settled } = tracker();
  let data,
    clips = [];
  if (f.ext === "gltf" || f.ext === "glb") {
    const file = await gltf().loadAsync(f.url);
    clips = file.animations;
    data = file.scene;
  } else if (f.ext === "obj") {
    const loader = new OBJLoader(manager);
    const lib = a.files.find((x) => x.ext === "mtl");
    if (lib) {
      const slash = lib.url.lastIndexOf("/") + 1;
      try {
        const m = await new MTLLoader(manager).setResourcePath(lib.url.slice(0, slash)).loadAsync(lib.url);
        m.preload();
        loader.setMaterials(m);
      } catch (e) {
        console.warn("Could not read", lib.path, e.message);
      }
    }
    data = await loader.loadAsync(f.url);
  } else if (f.ext === "fbx") {
    data = await new FBXLoader(manager).loadAsync(f.url);
    clips = data.animations;
  } else {
    const g = await new (f.ext === "stl" ? STLLoader : PLYLoader)().loadAsync(f.url);
    if (!g.attributes.normal) g.computeVertexNormals();
    // These formats have no up axis of their own. Most tools write them Z-up.
    data = new T.Group().add(new T.Mesh(g.rotateX(-Math.PI / 2), standard(!!g.attributes.color)));
  }
  await settled();
  // Give loose texture sets to models that came without any texture.
  const meshes = [];
  data.traverse((o) => o.isMesh && meshes.push(o));
  const bare = meshes.every((o) => ![o.material].flat().some((m) => m && maps(m).length));
  if (f.ext !== "gltf" && f.ext !== "glb" && bare && a.files.some((x) => x.role === "Base Color") && meshes.some((o) => o.geometry.attributes.uv)) {
    const m = await material(a, max);
    m.displacementMap = null;
    for (const o of meshes) o.material = m;
  }
  return { object: data, clips };
}
export async function environment(f) {
  const t = await new lights[f.ext]().loadAsync(f.url);
  t.mapping = T.EquirectangularReflectionMapping;
  t.userData.sun = sun(t);
  return t;
}
// Direction of the brightest spot, so shadows fall away from the real light.
function sun(t) {
  const { data, width, height } = t.image,
    half = t.type === T.HalfFloatType,
    n = data.length / (width * height),
    step = Math.max(1, Math.floor(width / 256));
  const cells = new Map();
  let best = [0, 0, 0];
  for (let y = 0; y < height; y += step)
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * n;
      let l = data[i] * 0.21 + data[i + 1] * 0.72 + data[i + 2] * 0.07;
      if (half) l = T.DataUtils.fromHalfFloat(data[i + 1]);
      const v = y / height;
      const key = ((x / width) * 48) | 0,
        row = (v * 24) | 0,
        id = row * 48 + key;
      const sum = (cells.get(id) || 0) + l * Math.sin(v * Math.PI);
      cells.set(id, sum);
      if (sum > best[0]) best = [sum, (key + 0.5) / 48, (row + 0.5) / 24];
    }
  // Loaded rows run from the top of the sky unless the texture is flipped.
  const phi = (t.flipY ? best[2] : 1 - best[2]) * Math.PI,
    theta = (best[1] - 0.5) * 2 * Math.PI;
  return new T.Vector3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
}
const rooms = new WeakMap();
export function studio(renderer) {
  if (!rooms.has(renderer)) {
    const generator = new T.PMREMGenerator(renderer),
      room = new RoomEnvironment();
    rooms.set(renderer, generator.fromScene(room, 0.03).texture);
    room.dispose();
    generator.dispose();
  }
  return rooms.get(renderer);
}
export function measure(object) {
  const s = { triangles: 0, vertices: 0, meshes: 0 },
    materials = new Set(),
    textures = new Set();
  object.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    s.meshes++;
    s.vertices += g.attributes.position?.count || 0;
    s.triangles += (g.index ? g.index.count : g.attributes.position?.count || 0) / 3;
    for (const m of [o.material].flat().filter(Boolean)) {
      materials.add(m);
      maps(m).forEach((t) => textures.add(t.source));
    }
  });
  const largest = Math.max(0, ...[...textures].map((t) => t.data?.width || 0));
  return { ...s, triangles: Math.round(s.triangles), materials: materials.size, textures: textures.size, largest };
}
// Centres the asset, scales it to a radius of 1.25 and stands it on y = 0 of `floor`.
export async function load(a, max = 4096, shape = "Sphere") {
  if (a.kind === "HDRIs") return { env: await environment(a.files[0]) };
  let object,
    clips = [],
    surface;
  if (a.kind === "Materials") {
    surface = await material(a, max);
    const [g, u, v] = shapes[shape]();
    object = new T.Mesh(g, surface);
    maps(surface).forEach((t) => t.repeat.set(u, v));
  } else ({ object, clips } = await model(a, max));
  object.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(object, true),
    size = box.getSize(new T.Vector3()),
    center = box.getCenter(new T.Vector3());
  const radius = box.getBoundingSphere(new T.Sphere()).radius || 1;
  const inner = new T.Group().add(object),
    group = new T.Group().add(inner);
  inner.position.copy(center).negate();
  group.scale.setScalar(1.25 / radius);
  return { group, object, clips, surface, size, floor: (-size.y / 2) * (1.25 / radius), stats: measure(object) };
}
export function release(...objects) {
  for (const root of objects.filter(Boolean)) {
    if (root.isTexture) {
      root.dispose();
      continue;
    }
    root.traverse((o) => {
      o.geometry?.dispose();
      o.skeleton?.dispose();
      for (const m of [o.userData.original || o.material].flat().filter(Boolean)) {
        for (const t of maps(m)) {
          t.dispose();
          t.source.data?.close?.();
        }
        m.dispose();
      }
    });
  }
}

// For 3ds Max: the model as FBX, plus what each glTF material is made of.
export async function convert(a) {
  const { writeFbx } = await import("./fbx");
  const file = await gltf().loadAsync(a.files[0].url),
    { parser, scene } = file,
    { json } = parser;
  try {
    const names = new Map();
    const { text, size } = writeFbx(scene, (m) => {
      const i = parser.associations.get(m)?.materials;
      const name = "PD" + (i ?? "x") + "_" + (m.name || "Material").replace(/[^\p{L}\p{N} _.-]/gu, "_").slice(0, 40);
      if (i !== undefined) names.set(name, i);
      return name;
    });
    const images = {};
    const use = async (t) => {
      const texture = t && json.textures?.[t.index];
      if (!texture) return null;
      const i = texture.source ?? texture.extensions?.EXT_texture_webp?.source;
      const image = json.images?.[i];
      if (!image) return null;
      if (!(i in images))
        images[i] =
          image.bufferView !== undefined
            ? { bytes: new Uint8Array(await parser.getDependency("bufferView", image.bufferView)) }
            : image.uri.startsWith("data:")
              ? { bytes: new Uint8Array(await (await fetch(image.uri)).arrayBuffer()) }
              : { uri: decodeURIComponent(image.uri) };
      return i;
    };
    const materials = {};
    for (const [name, i] of names) {
      const m = json.materials[i],
        p = m.pbrMetallicRoughness || {};
      materials[name] = {
        color: p.baseColorFactor || [1, 1, 1, 1],
        metallic: p.metallicFactor ?? 1,
        roughness: p.roughnessFactor ?? 1,
        emissive: m.emissiveFactor || [0, 0, 0],
        cutout: !!m.alphaMode && m.alphaMode !== "OPAQUE",
        base: await use(p.baseColorTexture),
        surface: await use(p.metallicRoughnessTexture),
        normal: await use(m.normalTexture),
        glow: await use(m.emissiveTexture),
      };
    }
    return { fbx: text, size, materials, images };
  } finally {
    release(scene);
  }
}
