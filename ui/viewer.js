import { T, load, release, studio, shapes, environment, canRender, maps, convert } from "./scene";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
export { canRender, shapes, convert };

function makeRenderer(extra) {
  const r = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance", ...extra });
  r.toneMapping = T.NeutralToneMapping;
  return r;
}
let checker;
function uvChecker() {
  if (checker) return checker;
  const c = document.createElement("canvas"),
    g = c.getContext("2d");
  c.width = c.height = 1024;
  g.font = "600 40px Inter, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      g.fillStyle = `hsl(${x * 45} ${(x + y) % 2 ? 55 : 30}% ${(x + y) % 2 ? 62 : 38}%)`;
      g.fillRect(x * 128, y * 128, 128, 128);
      g.fillStyle = "#ffffffd9";
      g.fillText("ABCDEFGH"[y] + (x + 1), x * 128 + 64, y * 128 + 66);
    }
  checker = new T.CanvasTexture(c);
  checker.colorSpace = T.SRGBColorSpace;
  checker.wrapS = checker.wrapT = T.RepeatWrapping;
  checker.anisotropy = 8;
  return checker;
}
const looks = {
  Clay: () => new T.MeshStandardMaterial({ color: 0xb9b4ae, roughness: 0.85 }),
  Color: (m) => new T.MeshBasicMaterial({ map: m.map, color: m.color, vertexColors: m.vertexColors, alphaTest: m.alphaTest, alphaMap: m.alphaMap }),
  Normals: (m) => new T.MeshNormalMaterial({ normalMap: m.normalMap, normalScale: m.normalScale }),
  UV: () => new T.MeshBasicMaterial({ map: uvChecker() }),
};

// The full-size viewer. Returns controls for the toolbar.
export function createViewer(a, el, start = {}) {
  const opt = { look: "Final", wire: false, spin: false, floor: true, backdrop: false, exposure: 1, angle: 0, env: null, shape: "Sphere", tile: 1, depth: 0, balls: true, ...start };
  const isLight = a.kind === "HDRIs";
  let dead = false,
    data,
    envTexture,
    envFor = null,
    mixer,
    action,
    dirty = 2,
    envJob = 0;
  const renderer = makeRenderer();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.VSMShadowMap;
  if (isLight) renderer.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(36, 1, 0.01, 100),
    clock = new T.Timer(),
    wire = new T.MeshBasicMaterial({ color: 0xb79dff, wireframe: true, transparent: true, opacity: 0.55 });
  const key = new T.DirectionalLight(0xffffff, 1.6);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -2.4, right: 2.4, top: 2.4, bottom: -2.4, near: 0.1, far: 12 });
  key.shadow.radius = 9;
  key.shadow.blurSamples = 20;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  const ground = new T.Mesh(new T.CircleGeometry(6, 64).rotateX(-Math.PI / 2), new T.ShadowMaterial({ opacity: 0.36 }));
  ground.receiveShadow = true;
  const controls = new OrbitControls(cam, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.autoRotateSpeed = 1.4;
  controls.addEventListener("change", () => (dirty = 2));
  const home = () => {
    cam.position.set(...(isLight ? (opt.balls ? [0, 0.5, 8.2] : [0, 0, 0.01]) : a.kind === "Materials" ? [1.7, 1.35, 4.7] : [2.35, 1.45, 3.55]));
    controls.target.set(0, 0, 0);
    controls.enablePan = !isLight;
    controls.enableZoom = !isLight || opt.balls;
    controls.minDistance = isLight && !opt.balls ? 0 : 0.4;
    controls.maxDistance = 14;
    cam.fov = isLight && !opt.balls ? 72 : 36;
    cam.updateProjectionMatrix();
    controls.update();
    dirty = 2;
  };
  const balls = new T.Group();
  if (isLight)
    [
      [-2.15, { color: 0xffffff, metalness: 1, roughness: 0 }],
      [0, { color: 0x808080, roughness: 1 }],
      [2.15, { color: 0xffffff, roughness: 0.28 }],
    ].forEach(([x, m]) => {
      const b = new T.Mesh(new T.SphereGeometry(0.92, 128, 96), new T.MeshStandardMaterial(m));
      b.position.x = x;
      balls.add(b);
    });

  function applyLook() {
    data?.object?.traverse((o) => {
      if (!o.isMesh) return;
      const original = (o.userData.original ??= o.material);
      if (o.material !== original) [o.material].flat().forEach((m) => m.dispose());
      const make = looks[opt.look];
      const swap = (m) => {
        const n = make(m);
        n.side = m.side;
        if (m.displacementMap && opt.depth && !n.isMeshBasicMaterial)
          Object.assign(n, { displacementMap: m.displacementMap, displacementScale: m.displacementScale });
        return n;
      };
      o.material = make ? (Array.isArray(original) ? original.map(swap) : swap(original)) : original;
      for (const m of [o.material].flat()) {
        m.polygonOffset = opt.wire;
        m.polygonOffsetFactor = m.polygonOffsetUnits = 1;
        m.needsUpdate = true;
      }
    });
  }
  function applyShape() {
    if (!data?.surface) return;
    const [g, u, v] = shapes[opt.shape]();
    data.object.geometry.dispose();
    data.object.geometry = g;
    g.computeBoundingBox();
    const s = g.boundingBox.getSize(new T.Vector3()),
      k = 1.25 / Math.max(1, s.length() / 2);
    data.group.scale.setScalar(opt.shape === "Sphere" ? 1.25 : k);
    data.floor = (-s.y / 2) * data.group.scale.x;
    data.repeat = [u, v];
  }
  function applySurface() {
    if (!data?.surface) return;
    for (const t of maps(data.surface)) t.repeat.set(data.repeat[0] * opt.tile, data.repeat[1] * opt.tile);
    data.surface.displacementScale = opt.depth * 0.22;
    data.surface.displacementBias = -opt.depth * 0.11;
    uvChecker().repeat.set(data.repeat[0] * opt.tile, data.repeat[1] * opt.tile);
  }
  function applyLight() {
    const env = isLight ? data?.env : envTexture;
    scene.environment = env || studio(renderer);
    scene.environmentRotation.y = scene.backgroundRotation.y = opt.angle;
    scene.background = isLight || (opt.backdrop && env) ? env : null;
    scene.backgroundBlurriness = isLight ? 0 : 0.32;
    renderer.toneMappingExposure = opt.exposure;
    const dir = env?.userData.sun?.clone() || new T.Vector3(1.6, 2.6, 1.5);
    if (env) dir.applyEuler(new T.Euler(0, opt.angle, 0));
    dir.y = Math.max(dir.y, 0.45);
    key.position.copy(dir.normalize().multiplyScalar(6));
    key.intensity = env ? 1.1 : 1.5;
    key.castShadow = opt.floor;
    ground.visible = opt.floor && !isLight;
    ground.position.y = (data?.floor ?? -1) - 0.004 - opt.depth * 0.11;
    controls.autoRotate = opt.spin;
    balls.visible = opt.balls;
  }
  async function loadEnv() {
    const job = ++envJob;
    if (envFor === opt.env) return;
    const next = opt.env ? await environment(opt.env.files[0]) : null;
    if (dead || job !== envJob) return next?.dispose();
    envTexture?.dispose();
    envTexture = next;
    envFor = opt.env;
  }
  function draw() {
    renderer.autoClear = true;
    renderer.render(scene, cam);
    if (opt.wire && data?.group) {
      const { background } = scene;
      scene.background = null;
      ground.visible = false;
      renderer.autoClear = false;
      scene.overrideMaterial = wire;
      renderer.render(scene, cam);
      scene.overrideMaterial = null;
      scene.background = background;
      ground.visible = opt.floor;
    }
  }
  const observer = new ResizeObserver(() => {
    if (!el.clientWidth) return;
    cam.aspect = el.clientWidth / el.clientHeight;
    cam.updateProjectionMatrix();
    renderer.setSize(el.clientWidth, el.clientHeight, false);
    draw();
  });
  const frame = () => {
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    controls.update(dt);
    if (action && !action.paused) {
      mixer.update(dt);
      dirty = 2;
    }
    if (dirty > 0) {
      dirty--;
      draw();
    }
  };
  function apply() {
    applyLight();
    applySurface();
    dirty = 2;
  }
  const ready = (async () => {
    const loaded = await load(a, 4096, opt.shape);
    if (dead) {
      release(loaded.group, loaded.env);
      throw Error("Closed");
    }
    data = loaded;
    if (data.group) {
      data.object.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        o.frustumCulled = false;
        for (const m of [o.material].flat()) maps(m).forEach((t) => (t.anisotropy = 8));
      });
      applyShape();
      scene.add(data.group, key, ground);
    } else scene.add(balls);
    if (data.clips?.length) {
      mixer = new T.AnimationMixer(data.object);
      play(0);
    }
    if (opt.env) await loadEnv().catch(() => (opt.env = null));
    if (dead) throw Error("Closed");
    applyLook();
    home();
    apply();
    el.replaceChildren(renderer.domElement);
    observer.observe(el);
    renderer.setAnimationLoop(frame);
    return data;
  })();
  ready.catch(() => {
    if (!dead) stop();
  });
  function play(i) {
    action?.stop();
    action = mixer.clipAction(data.clips[i]).reset().play();
  }
  function stop() {
    if (dead) return;
    dead = true;
    observer.disconnect();
    controls.dispose();
    renderer.setAnimationLoop(null);
    mixer?.stopAllAction();
    release(data?.group, data?.env, envTexture, ground, balls);
    wire.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return {
    opt,
    ready,
    home,
    play,
    dispose: stop,
    pause: () => (action.paused = !action.paused),
    async set(name, value) {
      opt[name] = value;
      if (!data) return;
      if (name === "env") await loadEnv();
      if (dead) return;
      if (name === "shape") applyShape();
      if (name === "balls") home();
      apply();
      if (["look", "wire", "depth"].includes(name)) applyLook();
    },
    capture(width, height, type = "image/png") {
      const size = renderer.getSize(new T.Vector2()),
        ratio = renderer.getPixelRatio(),
        aspect = cam.aspect;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      cam.aspect = width / height;
      cam.updateProjectionMatrix();
      draw();
      const url = renderer.domElement.toDataURL(type, 0.92);
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
      renderer.setPixelRatio(ratio);
      renderer.setSize(size.x, size.y, false);
      draw();
      return url;
    },
  };
}

// One small renderer does thumbnails and hover previews, one job at a time.
let small,
  chain = Promise.resolve();
function stage(data, r) {
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(32, 1.32, 0.01, 100);
  if (data.env) {
    scene.background = data.env;
    cam.fov = 70;
  } else {
    scene.environment = studio(r);
    const light = new T.DirectionalLight(0xffffff, 1.4);
    light.position.set(2, 3, 2);
    scene.add(data.group, light);
  }
  const turn = (t) => {
    const s = t * Math.PI * 2 + 0.58;
    if (data.env) {
      cam.position.set(0, 0, 0);
      cam.lookAt(Math.cos(s), 0.06, Math.sin(s));
    } else {
      cam.position.set(Math.sin(s) * 3.95, 1.45, Math.cos(s) * 3.95);
      cam.lookAt(0, 0, 0);
    }
    cam.updateProjectionMatrix();
    r.render(scene, cam);
  };
  return turn;
}
const queue = (job) => (chain = chain.then(job, job));
const shared = () => (small ??= makeRenderer());
export function renderThumbnail(a, wanted = () => true) {
  return queue(async () => {
    if (!wanted()) return null;
    const r = shared(),
      data = await load(a, 1024);
    try {
      r.setPixelRatio(1);
      r.setSize(512, 388);
      stage(data, r)(0);
      return r.domElement.toDataURL("image/webp", 0.9);
    } finally {
      release(data.group, data.env);
    }
  });
}
// Spins the asset inside its card. Moving the mouse sideways turns it.
export function hover(a, el) {
  let live = true,
    clear;
  queue(async () => {
    if (!live) return;
    const r = shared(),
      data = await load(a, 512);
    const end = () => {
      r.setAnimationLoop(null);
      release(data.group, data.env);
      r.domElement.remove();
      el.classList.remove("live");
    };
    if (!live || !el.isConnected) return end();
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.setSize(el.clientWidth, el.clientHeight);
    const turn = stage(data, r);
    let at = 0,
      goal = 0,
      mouse = null;
    const move = (e) => {
      const x = e.offsetX / el.clientWidth;
      if (mouse !== null) goal += (x - mouse) * (data.env ? 0.6 : 1);
      mouse = x;
    };
    const last = { t: performance.now() };
    turn(0);
    el.append(r.domElement);
    el.classList.add("live");
    el.addEventListener("pointermove", move);
    await new Promise((done) => {
      clear = done;
      r.setAnimationLoop(() => {
        const now = performance.now();
        goal += (now - last.t) * 0.00004;
        last.t = now;
        at += (goal - at) * 0.12;
        turn(at);
        if (!el.isConnected) done();
      });
    });
    el.removeEventListener("pointermove", move);
    end();
  }).catch((e) => console.warn("No live preview", e.message));
  return () => {
    live = false;
    clear?.();
  };
}
