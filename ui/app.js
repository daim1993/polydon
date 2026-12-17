import {
  createIcons,
  Search,
  FolderPlus,
  Minus,
  Square,
  X,
  RefreshCw,
  Image,
  LayoutGrid,
  List,
  ArrowDownUp,
  ChevronDown,
  Keyboard,
  Settings2,
  Box,
  Boxes,
  Heart,
  Globe,
  Sun,
  Folder,
  Plus,
  Clock3,
  Layers,
  Blend,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Download,
  ExternalLink,
  Grid2x2,
  Trash2,
  MousePointer2,
  Orbit,
  Cloud,
  GripVertical,
  Check,
} from "lucide";
import { preview, thumbnail, resetThumbnails } from "./viewer";
const $ = (s) => document.querySelector(s),
  api = window.api,
  modal = $("#modal"),
  area = $("#assets"),
  input = $("#query");
const icons = () =>
  createIcons({
    icons: {
      Search,
      FolderPlus,
      Minus,
      Square,
      X,
      RefreshCw,
      Image,
      LayoutGrid,
      List,
      ArrowDownUp,
      ChevronDown,
      Keyboard,
      Settings2,
      Box,
      Boxes,
      Heart,
      Globe,
      Sun,
      Folder,
      Plus,
      Clock3,
      Layers,
      Blend,
      ChevronLeft,
      ChevronRight,
      FolderOpen,
      Download,
      ExternalLink,
      Grid2x2,
      Trash2,
      MousePointer2,
      Orbit,
      Cloud,
      GripVertical,
      Check,
    },
  });
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (n) => '<i data-lucide="' + n + '"></i>',
  btn = (id, i, t = "") =>
    '<button id="' + id + '">' + icon(i) + esc(t) + "</button>";
const names = ["HDRIs", "Materials", "Models"],
  glyph = { All: "layers", Models: "box", Materials: "blend", HDRIs: "sun" },
  single = { Models: "Model", Materials: "Material", HDRIs: "HDRI" };
const title = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase()),
  leaf = (s) => s.split(/[\\/]/).pop() || s;
const size = (a) => a.files?.reduce((v, f) => v + f.size, 0) || 0,
  mb = (a) => (size(a) / 1048576).toFixed(1) + " MB";
const read = (k) => JSON.parse(localStorage[k] || "[]"),
  fav = new Set(read("favorites"));
let recent = read("recent"),
  items = [],
  roots = [],
  view = "All assets",
  type = "All",
  results = [],
  selected = -1,
  limit = 60,
  revision = 0,
  dispose,
  toastTimer,
  errors = 0;
const sources = ["Poly Haven", "ambientCG", "Sketchfab", "Khronos"];
const online = (v = view) => v === "All sources" || sources.includes(v);
let pages = {},
  pendingInput,
  onlineStatus = "";
function onlineBar() {
  $("#web").hidden = !online();
  $("#more").hidden = true;
  input.placeholder = online() ? "Search online assets…" : "Search assets...";
  $("#refresh").title = online() ? "Repeat search" : "Rescan folders";
  if (!online()) return;
  $("#web").innerHTML =
    "<span>Search beyond the library</span>" +
    ["Web", "Fab", "CGTrader", "TurboSquid"]
      .map((site) => "<button>" + site + icon("external-link") + "</button>")
      .join("");
  $("#web")
    .querySelectorAll("button")
    .forEach(
      (b) =>
        (b.onclick = () => api.webSearch(input.value.trim(), b.textContent)),
    );
}

function fetchResults(q, r, more, draw) {
  const targets = view === "All sources" ? sources : [view];
  if (!more) pages = {};
  const waiting = new Set(
    targets.filter((s) => !more || pages[s]?.next != null),
  );
  const all = more ? results.slice() : [],
    seen = new Set(all.map((a) => a.key));
  const status = () => "Searching " + [...waiting].join(", ") + "…";
  $("#status").textContent = status();
  $("#more").hidden = true;
  if (!waiting.size) return draw(all);
  return Promise.all(
    [...waiting].map(async (source) => {
      let data;
      try {
        data = await api.online(source, q, type, pages[source]?.next ?? 0);
      } catch {
        data = { failed: true, list: [] };
      }
      if (revision !== r) return;
      pages[source] = {
        next: data.next,
        failed: data.failed,
        offline: data.offline,
      };
      waiting.delete(source);
      for (const item of data.list) {
        if (!seen.has(item.key)) {
          seen.add(item.key);
          all.push(item);
        }
      }
      const failures = targets.filter((s) => pages[s]?.failed);
      onlineStatus = waiting.size
        ? status()
        : failures.length
          ? "Unavailable · " + failures.join(", ")
          : pages["Poly Haven"]?.offline
            ? "Poly Haven · cached catalog"
            : all.length + " online results";
      $("#more").hidden =
        !!waiting.size || !targets.some((s) => pages[s]?.next != null);
      $("#status").textContent = onlineStatus;
      if (all.length || !waiting.size) draw(all);
    }),
  );
}
function notify(t) {
  const o = $("output");
  o.hidden = false;
  o.textContent = t;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (o.hidden = true), 3600);
}
window.onunhandledrejection = (e) => notify(e.reason.message);
api.onConnector(notify);
const curated =
  "mid_century_lounge_chair mossy_rock venice_sunset vintage_video_camera potted_plant_02 rusty_metal_02 desk_lamp_arm_01 misty_pines marble_01 metal_toolbox brown_leather modern_arm_chair_01 kloppenheim_06 brick_wall_001 ceramic_vase_02 old_wood_floor studio_small_08 boulder_01 denim_fabric periwinkle_plant kiara_1_dawn wooden_barrel vintage_oil_lamp concrete_wall_004".split(
    " ",
  );
const rank = (a) => {
  const i = curated.indexOf(a.slug);
  return i < 0 ? -1 : i;
};
let scanVersion = 0;
async function scan() {
  const version = ++scanVersion;
  $("#status").textContent = "Indexing…";
  const r = await api.scan();
  if (version !== scanVersion) return;
  roots = r.roots;
  errors = r.errors;
  items = r.assets.map((a, index) => ({
    ...a,
    index,
    key: a.files[0].path,
    slug: leaf(a.files[0].path.split("\\").slice(0, -1).join("\\")),
    name: title(a.name),
  }));
  if (
    !roots.includes(view) &&
    !online() &&
    !["All assets", "Favorites", "Recent"].includes(view)
  )
    view = "All assets";
  await render();
}

async function removeFolder(root) {
  if (!roots.includes(root)) return;
  const remaining = await api.remove(root);
  scanVersion++;
  revision++;
  roots = remaining;
  if (view === root) {
    view = "All assets";
    input.value = "";
    type = "All";
  }
  if (modal.open) modal.close();
  items = items.filter((a) => roots.includes(a.root));
  sidebar();
  icons();
  notify("Removed " + leaf(root) + " from the library. Files kept on disk.");
  await scan();
}
function sidebar() {
  const totals = new Map();
  for (const asset of items)
    totals.set(asset.root, (totals.get(asset.root) || 0) + 1);

  const links = (list) =>
    list
      .map(
        ([v, i, n, t]) =>
          '<button data-view="' +
          esc(v) +
          '" class="' +
          (view === v ? "active" : "") +
          '" title="' +
          esc(v) +
          '">' +
          icon(i) +
          "<span>" +
          esc(t || v) +
          "</span><small>" +
          (n ?? "") +
          "</small></button>",
      )
      .join("");
  $("nav").innerHTML =
    '<div class="title">Library</div>' +
    links([
      ["All assets", "boxes", items.length],
      ["Favorites", "heart", items.filter((a) => fav.has(a.key)).length],
      ["Recent", "clock-3"],
    ]) +
    '<div class="title">Folders' +
    btn("plus", "plus") +
    "</div>" +
    links(
      roots.map((r) => [
        r,
        "folder",
        totals.get(r) || 0,
        leaf(r) === "Starter" ? "Starter library" : leaf(r),
      ]),
    ) +
    '<div class="title">Online</div>' +
    links([
      ["All sources", "globe"],
      ["Poly Haven", "boxes"],
      ["ambientCG", "blend"],
      ["Sketchfab", "box"],
      ["Khronos", "orbit"],
    ]);

  $("#plus").onclick = add;
  for (const b of document.querySelectorAll("nav [data-view]")) {
    const root = b.dataset.view;
    if (!roots.includes(root)) continue;
    const row = document.createElement("div");
    row.className = "folderRow";
    b.replaceWith(row);
    const remove = document.createElement("button");
    remove.className = "removeFolder";
    remove.title = "Remove folder from library";
    remove.setAttribute("aria-label", "Remove " + leaf(root) + " from library");
    remove.innerHTML = icon("x");
    remove.onclick = () => removeFolder(root);
    row.append(b, remove);
  }

  document
    .querySelectorAll("[data-view]")
    .forEach((b) => (b.onclick = () => go(b.dataset.view)));
}
function go(v) {
  const keep = online() && online(v);
  view = v;
  if (!keep) input.value = "";
  type = "All";
  render();
}
async function add() {
  const path = await api.folder();
  if (path) {
    view = path;
    type = "All";
    input.value = "";
    await scan();
  }
}
async function render(more = false) {
  clearTimeout(pendingInput);
  const oldScroll = $("#scroll").scrollTop,
    oldLimit = limit;
  let r = ++revision,
    q = input.value.trim(),
    arr = items;
  onlineBar();
  if (online()) {
    sidebar();
    $("h1").textContent = view;
    if (!more) {
      results = [];
      selected = -1;
      limit = 0;
      $("#count").textContent = "…";
      resetThumbnails();
      area.innerHTML = '<div class="empty">Searching online libraries…</div>';
    }
    icons();
    return fetchResults(q, r, more, paint);
  } else {
    if (q) {
      const ids = await api.search(q);
      if (r !== revision) return;
      arr = ids.map((i) => items[i]).filter(Boolean);
    }
    if (view === "Favorites") arr = arr.filter((a) => fav.has(a.key));
    if (view === "Recent")
      arr = arr
        .filter((a) => recent.includes(a.key))
        .sort((a, b) => recent.indexOf(a.key) - recent.indexOf(b.key));
    if (roots.includes(view)) arr = arr.filter((a) => a.root === view);
  }
  paint(arr);
  function paint(arr) {
    if (r !== revision) return;
    // Providers finish independently. Keep existing cards and selection in place.
    if (online() && results.length && $("#sort").selectedIndex === 0) {
      const previousLength = results.length;
      results = arr.slice();
      $("#count").textContent = results.length;
      if (limit === previousLength && limit < results.length) append();
      return;
    }
    results = arr.filter((a) => type === "All" || a.kind === type);
    const sort = $("#sort");
    sort.options[0].textContent = online() ? "Featured" : "Default";
    sort.options[3].disabled = sort.options[4].disabled = online();
    if (online() && sort.selectedIndex > 2) sort.selectedIndex = 0;
    const compare = [
      view === "Recent" || online() ? null : (a, b) => rank(a) - rank(b),
      (a, b) => a.name.localeCompare(b.name),
      (a, b) => b.name.localeCompare(a.name),
      (a, b) => b.modified - a.modified,
      (a, b) => size(b) - size(a),
    ][sort.selectedIndex];
    if (compare) results.sort(compare);
    $("#sortName")?.remove();
    sort.insertAdjacentHTML(
      "beforebegin",
      '<span id="sortName">' + sort.selectedOptions[0].textContent + "</span>",
    );
    sidebar();
    $("h1").textContent =
      leaf(view) === "Starter" ? "Starter library" : leaf(view);
    $("#count").textContent = results.length;
    $("#types").innerHTML = Object.entries(glyph)
      .map(
        ([k, v]) =>
          '<button class="' +
          (type === k ? "active" : "") +
          '">' +
          icon(v) +
          k +
          "</button>",
      )
      .join("");
    for (let b of $("#types").children)
      b.onclick = () => {
        type = b.textContent;
        render();
      };
    $("#status").textContent = online()
      ? onlineStatus
      : errors
        ? errors + " folders unavailable"
        : items.length + " assets indexed";
    selected = -1;
    limit = 0;
    resetThumbnails();
    area.innerHTML = "";
    $("#scroll").scrollTop = 0;
    if (!results.length)
      area.innerHTML =
        '<div class="empty">' +
        icon("boxes") +
        "<h2>" +
        (q ? "No matches" : "No assets here") +
        "</h2>Try another filter or add an asset folder.</div>";
    append();
    if (more) {
      while (limit < Math.min(oldLimit + 60, results.length)) append();
      $("#scroll").scrollTop = oldScroll;
    }
  }
}
function append() {
  let stop = Math.min(results.length, limit + 60);
  for (; limit < stop; limit++) {
    const a = results[limit],
      el = document.createElement("article"),
      i = limit,
      src = online() ? a.preview : null;
    el.className = a.kind;
    el.draggable = !online();
    el.style.animationDelay = Math.min(i, 10) * 16 + "ms";
    el.innerHTML =
      '<div class="art ' +
      a.kind +
      (!a.preview ? " flat" : "") +
      '">' +
      (src
        ? '<img draggable="false" loading="lazy" src="' + esc(src) + '">'
        : icon(glyph[a.kind])) +
      '</div><div class="desc"><b>' +
      esc(a.name) +
      '</b><div class="meta">' +
      icon(glyph[a.kind]) +
      single[a.kind] +
      " &nbsp;·&nbsp; " +
      (online()
        ? esc(a.source)
        : a.kind === "Materials"
          ? a.files.length + " file" + (a.files.length === 1 ? "" : "s")
          : a.files[0].ext.toUpperCase()) +
      '</div></div><button title="' +
      (online()
        ? a.external
          ? "Open on " + esc(a.source)
          : "Download"
        : "Favorite") +
      '" class="heart ' +
      (fav.has(a.key) ? "on" : "") +
      '">' +
      icon(online() ? (a.external ? "external-link" : "download") : "heart") +
      "</button>";
    if (a.source === "Sketchfab") {
      const by = document.createElement("small");
      by.textContent = a.author + " · " + a.license;
      by.title = by.textContent;
      el.querySelector(".desc").append(by);
    }
    el.onclick = () => select(i);
    el.ondblclick = () => inspect(i);
    if (!online())
      el.ondragstart = (e) =>
        drag(e, a, a.key, !e.shiftKey && localStorage.bridge !== "no");
    el.querySelector("button").onclick = async (e) => {
      e.stopPropagation();
      if (!online()) {
        fav.has(a.key) ? fav.delete(a.key) : fav.add(a.key);
        localStorage.favorites = JSON.stringify([...fav]);
        el.querySelector("button").classList.toggle("on", fav.has(a.key));
        if (view === "Favorites") render();
        else {
          sidebar();
          icons();
        }
      } else if (a.external) inspect(i);
      else download(a, el.querySelector("button"));
    };
    area.append(el);
    if (!online()) thumbnail(a, el.firstChild);
  }
  icons();
}
function select(i) {
  if (!results[i]) return;
  while (i >= limit) append();
  $(".selected")?.classList.remove("selected");
  selected = i;
  area.children[i].classList.add("selected");
  area.children[i].scrollIntoView({ block: "nearest" });
}
function remember(a) {
  recent = [a.key, ...recent.filter((k) => k !== a.key)].slice(0, 100);
  localStorage.recent = JSON.stringify(recent);
}
function drag(e, a, file, bridge = false) {
  e.preventDefault();
  remember(a);
  api.drag(file, bridge);
}
async function download(a, b) {
  const old = b.innerHTML;
  b.disabled = true;
  b.textContent = "…";
  try {
    const folder = await api.download(a.key);
    if (!folder) {
      b.disabled = false;
      b.innerHTML = old;
      return;
    }
    modal.close();
    view = "All assets";
    input.value = "";
    type = "All";
    await scan();
    let i = results.findIndex((x) => x.key.startsWith(folder));
    if (i >= 0) select(i);
    notify("Added " + a.name);
  } catch {
    b.disabled = false;
    b.textContent = "Retry";
    b.title = "Could not add file. Check the format or try the provider page.";
    if (modal.open && $("#onlineError"))
      $("#onlineError").textContent = b.title;
    else notify(b.title);
  }
}
function open(html, wide = false) {
  dispose?.();
  dispose = null;
  modal.classList.toggle("wide", wide);
  modal.innerHTML = html;
  icons();
  modal.showModal();
  $("#close").onclick = () => modal.close();
}
modal.onclose = () => {
  dispose?.();
  dispose = null;
  modal.innerHTML = "";
};
modal.onclick = (e) => {
  if (e.target === modal && e.clientX < modal.getBoundingClientRect().left)
    modal.close();
};
function inspect(i) {
  const a = results[i];
  if (!a) return;
  select(i);
  if (!online()) remember(a);
  open(
    '<div class="detail"><div class="stage"><div id="display"></div><div class="buttons">' +
      btn("prev", "chevron-left") +
      (a.kind === "Materials" && !online()
        ? btn("tile", "grid-2x2", "Tile")
        : "") +
      btn("next", "chevron-right") +
      '</div></div><div class="info"><div class="row">' +
      single[a.kind] +
      btn("close", "x") +
      "</div><h2>" +
      esc(a.name) +
      "</h2>" +
      (online()
        ? "<p>" +
          esc(a.source) +
          (a.format ? " · " + esc(a.format) : "") +
          "</p>" +
          (a.author ? "<b>By " + esc(a.author) + "</b>" : "") +
          "<p>" +
          esc(a.license) +
          "</p>" +
          btn(
            "source",
            "external-link",
            a.external ? "Download on " + a.source : "View source",
          ) +
          (a.source === "Sketchfab"
            ? "<p>Sign in on Sketchfab and download GLB, FBX or a glTF ZIP. Then import it here to save the model and credits together.</p>" +
              btn("get", "folder-plus", "Import downloaded file")
            : a.external
              ? ""
              : btn("get", "download", "Download")) +
          '<p id="onlineError"></p>'
        : "<p>" +
          mb(a) +
          " · " +
          esc(leaf(a.root)) +
          '</p><div class="title">Files (' +
          a.files.length +
          ")</div>" +
          a.files
            .map(
              (f) =>
                '<div class="entry">' +
                icon("grip-vertical") +
                '<span draggable="true" title="' +
                esc(f.path) +
                '">' +
                esc(leaf(f.path)) +
                "<br><small>" +
                esc(f.role) +
                " · " +
                f.ext.toUpperCase() +
                '</small></span><button title="Reveal in Explorer">' +
                icon("folder-open") +
                "</button></div>",
            )
            .join("") +
          '<div class="push"></div>' +
          btn("export", "box", "Export to Blender") +
          '<p id="tip">Drag a file to another application.</p>') +
      "</div></div>",
    true,
  );
  $("#prev").onclick = () => inspect((i + results.length - 1) % results.length);
  $("#next").onclick = () => inspect((i + 1) % results.length);
  if (online()) {
    if (a.preview)
      $("#display").innerHTML = '<img src="' + esc(a.preview) + '">';
    $("#source").onclick = () => api.provider(a.key);
    $(a.external ? "#source" : "#get").classList.add("primary");
    if ($("#get")) $("#get").onclick = () => download(a, $("#get"));
    return;
  }
  document.querySelectorAll(".entry").forEach((row, j) => {
    row.querySelector("span").ondragstart = (e) => drag(e, a, a.files[j].path);
    row.querySelector("button").onclick = () => api.reveal(a.files[j].path);
  });
  const b = $("#export");
  b.className = "primary";
  b.onclick = async () => {
    b.disabled = true;
    b.textContent = "Preparing…";
    try {
      await api.blender(a.key);
      b.textContent = "Export to Blender";
    } catch {
      $("#tip").textContent =
        "Export failed. Check Blender installation and source format.";
      b.textContent = "Retry export";
    } finally {
      b.disabled = false;
    }
  };
  dispose = preview(a, $("#display"), $("#tile"));
}
$("#scroll").onscroll = (e) => {
  const x = e.target;
  if (
    x.scrollTop + x.clientHeight > x.scrollHeight - 400 &&
    limit < results.length
  )
    append();
};
input.oninput = () => {
  resetThumbnails();
  revision++;
  clearTimeout(pendingInput);
  $("#more").hidden = true;
  pendingInput = setTimeout(() => render(), online() ? 300 : 95);
};
$("#more").onclick = () => render(true);
$("#sort").onchange = () => render();
$(".add").onclick = add;
$("#refresh").onclick = () => (online() ? render() : scan());
for (let b of document.querySelectorAll("[data-win]"))
  b.onclick = () => api.window(b.dataset.win);
for (let id of ["grid", "list"])
  $("#" + id).onclick = () => {
    area.classList.toggle("rows", id === "list");
    $("#grid").classList.toggle("active", id === "grid");
    $("#list").classList.toggle("active", id === "list");
  };
const scale = $("#scale");
scale.value = localStorage.scale || 215;
scale.oninput = () => {
  localStorage.scale = scale.value;
  document.body.style.setProperty("--size", scale.value + "px");
};
scale.oninput();
$("#help").onclick = () =>
  open(
    '<div class="row"><h2>Keyboard shortcuts</h2>' +
      btn("close", "x") +
      "</div>" +
      [
        "Ctrl F|Search",
        "Space|Open or close preview",
        "← →|Previous or next asset",
        "Tab|Tile material in preview",
        "Esc|Close",
      ]
        .map(
          (s) =>
            '<div class="row"><kbd>' +
            s.split("|")[0] +
            "</kbd>" +
            s.split("|")[1] +
            "</div>",
        )
        .join("") +
      "<p>Double-click an asset to inspect files or export a Blender scene. Drag a card to use its primary file.</p>",
  );
$("#settings").onclick = () => {
  open(
    '<div class="row"><h2>Preferences</h2>' +
      btn("close", "x") +
      "</div><p>Removing a folder from the library leaves its files on disk.</p>" +
      roots
        .map(
          (r) =>
            '<div class="entry"><span title="' +
            esc(r) +
            '">' +
            esc(r) +
            '</span><button title="Remove folder">' +
            icon("trash-2") +
            "</button></div>",
        )
        .join("") +
      btn("clear", "clock-3", "Clear recent history") +
      "<h2>Blender drag and drop</h2><p>Drop an asset card on Blender to install the connector automatically. Restart Blender once. Drop a material card into the 3D viewport in Object Mode, then click a mesh with the eyedropper. Esc cancels. Hold Shift while starting a drag to send the original file to other apps.</p>" +
      btn("installConnector", "download", "Install connector now") +
      btn("addon", "folder-open", "Show add-on file") +
      '<label class="row">Automatic Blender connector<input type="checkbox" id="bridge"></label>',
  );
  $("#addon").onclick = () => api.addon();
  $("#installConnector").onclick = () => api.installConnector();
  $("#bridge").checked = localStorage.bridge !== "no";
  $("#bridge").onchange = (e) =>
    (localStorage.bridge = e.target.checked ? "yes" : "no");

  modal.querySelectorAll(".entry button").forEach((b, i) => {
    const root = roots[i];
    b.onclick = () => removeFolder(root);
  });
  $("#clear").onclick = () => {
    recent = [];
    localStorage.recent = "[]";
    modal.close();
    render();
  };
};
window.onkeydown = (e) => {
  if (e.ctrlKey && e.key === "f" && !modal.open) {
    e.preventDefault();
    input.focus();
    input.select();
    return;
  }
  if (e.target === input) {
    if (["Escape", "Enter"].includes(e.key)) input.blur();
    return;
  }
  if (modal.open && !$(".detail")) return;
  if (e.key === "Tab" && $("#tile")) {
    e.preventDefault();
    $("#tile").click();
  }
  if (e.code === "Space") {
    e.preventDefault();
    modal.open ? modal.close() : inspect(Math.max(selected, 0));
  }
  if (["ArrowRight", "ArrowLeft"].includes(e.key)) {
    e.preventDefault();
    const i = selected + (e.key === "ArrowRight" ? 1 : -1);
    modal.open ? inspect(i) : select(i);
  }
};
icons();
api.roots().then((value) => {
  roots = value;
  sidebar();
  icons();
  scan();
});
