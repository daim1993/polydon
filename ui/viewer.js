import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
const loaders = {
  gltf: GLTFLoader,
  glb: GLTFLoader,
  obj: OBJLoader,
  fbx: FBXLoader,
  stl: STLLoader,
  ply: PLYLoader,
  hdr: HDRLoader,
  exr: EXRLoader,
};
async function setup(a, renderer) {
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(42, 1, 0.01, 1000),
    f = a.files[0];
  const hdr = a.kind === "HDRIs",
    mat = a.kind === "Materials";
  cam.position.set(0, 0, 4);
  if (hdr) {
    const t = await new loaders[f.ext]().loadAsync(f.url);
    t.mapping = T.EquirectangularReflectionMapping;
    scene.background = t;
    cam.position.z = 0.01;
    cam.fov = 78;
  } else {
    let model;
    if (mat) {
      const m = new T.MeshStandardMaterial({ roughness: 0.7 });
      for (let [role, prop] of Object.entries({
        "Base Color": "map",
        Normal: "normalMap",
        Roughness: "roughnessMap",
        Metallic: "metalnessMap",
        AO: "aoMap",
      })) {
        const file =
          a.files.find((x) => x.role === role) || (prop === "map" ? f : null);
        if (!file) continue;
        const t = await new T.TextureLoader().loadAsync(file.url);
        if (prop === "map") t.colorSpace = T.SRGBColorSpace;
        if (prop === "metalnessMap") m.metalness = 1;
        if (prop === "roughnessMap") m.roughness = 1;
        t.wrapS = t.wrapT = T.RepeatWrapping;
        m[prop] = t;
      }
      model = new T.Mesh(new T.SphereGeometry(1, 128, 80), m);
    } else {
      if (!loaders[f.ext]) throw Error("Unsupported format");
      const data = await new loaders[f.ext]().loadAsync(f.url);
      model = data.scene || data;
      if (model.isBufferGeometry)
        model = new T.Mesh(
          model,
          new T.MeshStandardMaterial({
            vertexColors: !!model.attributes.color,
          }),
        );
    }
    const box = new T.Box3().setFromObject(model),
      radius = box.getBoundingSphere(new T.Sphere()).radius || 1;
    model.position.sub(box.getCenter(new T.Vector3()));
    const group = new T.Group();
    group.add(model);
    group.scale.setScalar(1.25 / radius);
    scene.add(group);
    if (!mat) cam.position.set(2, 1.3, 3.35);
    const pm = new T.PMREMGenerator(renderer),
      room = new RoomEnvironment();
    const rt = pm.fromScene(room);
    room.dispose();
    pm.dispose();
    scene.environment = rt.texture;
    scene.userData.rt = rt;
  }
  return { scene, cam };
}
function cleanup(scene) {
  scene.background?.dispose();
  scene.userData.rt?.dispose();
  scene.traverse((o) => {
    o.geometry?.dispose();
    for (let m of [o.material].flat().filter(Boolean)) {
      for (let k of Object.values(m)) if (k?.isTexture) k.dispose();
      m.dispose();
    }
  });
}
export function preview(a, el, tile) {
  let dead = false,
    scene,
    controls,
    renderer,
    observer;
  el.textContent = "Loading preview…";
  const src =
    a.files.find((f) => f.role === "Base Color")?.url || a.files[0].url;
  if (tile)
    tile.onclick = () => {
      const on = tile.textContent === "Tile";
      tile.textContent = on ? "3D view" : "Tile";
      el.style.backgroundImage = on ? 'url("' + src + '")' : "none";
      el.classList.toggle("tiled", on);
    };
  async function init() {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    const loaded = await setup(a, renderer);
    scene = loaded.scene;
    if (dead) {
      cleanup(scene);
      renderer.dispose();
      return;
    }
    const cam = loaded.cam;
    el.replaceChildren(renderer.domElement);
    controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.enableZoom = a.kind !== "HDRIs";
    observer = new ResizeObserver(() => {
      cam.aspect = el.clientWidth / el.clientHeight;
      cam.updateProjectionMatrix();
      renderer.setSize(el.clientWidth, el.clientHeight, false);
    });
    observer.observe(el);
    renderer.setAnimationLoop(() => {
      controls.update();
      renderer.render(scene, cam);
    });
  }
  init().catch((e) => {
    console.warn(e);
    renderer?.dispose();
    if (dead) return;
    el.textContent = "Interactive preview unavailable";
    if (a.preview || a.kind === "Materials") {
      const img = new Image();
      img.src = a.preview || src;
      el.replaceChildren(img);
    }
  });
  return () => {
    dead = true;
    observer?.disconnect();
    controls?.dispose();
    renderer?.setAnimationLoop(null);
    if (scene) {
      cleanup(scene);
      renderer.dispose();
    }
  };
}

const cache = new Map(),
  pending = new WeakMap(),
  queue = new Set();
let active = 0,
  modelActive = false,
  renderer,
  timer;
function put(el, src) {
  if (!src || !el.isConnected) return;
  const img = new Image();
  img.draggable = false;
  img.decoding = "async";
  img.src = src;
  el.replaceChildren(img);
}
async function renderModel(a) {
  renderer ??= new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(360, 280);
  const { scene, cam } = await setup(a, renderer);
  try {
    cam.aspect = 360 / 280;
    cam.updateProjectionMatrix();
    cam.lookAt(0, 0, 0);
    renderer.render(scene, cam);
    return renderer.domElement.toDataURL("image/webp", 0.85);
  } finally {
    cleanup(scene);
  }
}
async function run(el, { asset, key }) {
  const model = !asset.hasImage;
  active++;
  if (model) modelActive = true;
  try {
    const src =
      cache.get(key) ||
      (model
        ? await renderModel(asset)
        : await window.api.thumbnail(asset.key));
    if (src) {
      cache.set(key, src);
      if (cache.size > 180) cache.delete(cache.keys().next().value);
      put(el, src);
    }
  } catch {
    // A missing file or unsupported format keeps its type icon.
  } finally {
    active--;
    if (model) modelActive = false;
    pump();
  }
}
function pump() {
  for (const el of queue) {
    if (active >= 2) return;
    const task = pending.get(el);
    if (!el.isConnected) {
      queue.delete(el);
      continue;
    }
    if (!task.asset.hasImage && modelActive) continue;
    queue.delete(el);
    observer.unobserve(el);
    run(el, task);
  }
}
const observer = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) queue.add(e.target);
    else queue.delete(e.target);
  }
  clearTimeout(timer);
  timer = setTimeout(pump, 85);
});
export function resetThumbnails() {
  observer.disconnect();
  queue.clear();
  clearTimeout(timer);
}
export function thumbnail(asset, el) {
  const file = asset.files[0];
  // Large meshes can block the UI for seconds when parsed by Three.js.
  if (!asset.hasImage && (!loaders[file.ext] || file.size > 8 * 1024 * 1024)) {
    const badge = document.createElement("small");
    badge.className = "format";
    badge.textContent =
      file.ext.toUpperCase() + " · " + (file.size / 1048576).toFixed(1) + " MB";
    el.append(badge);
    return;
  }
  const key = asset.key + "|" + asset.modified + "|" + file.size;
  if (cache.has(key)) return put(el, cache.get(key));
  pending.set(el, { asset, key });
  observer.observe(el);
}
