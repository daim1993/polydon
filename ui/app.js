import { draw, icon, esc, btn } from "./icons";
import { Grid } from "./grid";
import { canRender, convert, createViewer, hover, renderThumbnail, shapes } from "./viewer";
const $ = (s, root = document) => root.querySelector(s),
  $$ = (s, root = document) => [...root.querySelectorAll(s)],
  api = window.api,
  modal = $("#modal"),
  area = $("#assets"),
  scroller = $("#scroll"),
  input = $("#query"),
  sort = $("#sort");
const glyph = { All: "layers", Models: "box", Materials: "blend", HDRIs: "sun" },
  single = { Models: "Model", Materials: "Material", HDRIs: "HDRI" },
  sources = ["Poly Haven", "ambientCG", "Sketchfab", "Khronos"],
  sorts = ["", "az", "za", "new", "size"];
const swatch = { red: "#d5493f", orange: "#e58a35", yellow: "#e3c545", green: "#5fa552", teal: "#3fa9a3", blue: "#4a7fd6", purple: "#8f5fd6", pink: "#e08fb0", brown: "#8a5f42", white: "#f1f1ee", gray: "#8d8f96", black: "#1b1b1e" };
const title = (s) => s.replace(/(^|[\s([])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()),
  leaf = (s) => s.split(/[\\/]/).filter(Boolean).pop() || s,
  number = (n) => n.toLocaleString("en-US"),
  plural = (n, s) => number(n) + " " + s + (n === 1 ? "" : "s"),
  bytes = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + " GB" : n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"),
  reason = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, "");
const stored = (k) => {
  try {
    return JSON.parse(localStorage[k] || "[]");
  } catch {
    return [];
  }
};

let roots = [],
  library = { collections: [], searches: {}, settings: {} },
  counts = { total: 0, roots: {}, collections: {} },
  view = { type: "all" },
  type = "All",
  filters = {},
  result = { ids: [], facets: {} },
  list = [], // Online results. Library results stay in the index and load as they scroll into view.
  cache = new Map(),
  selection = new Set(),
  focus = -1,
  revision = 0,
  dispose,
  closeMenu,
  leaving,
  stopHover,
  thumbVersion = 0,
  scanState = "",
  colorsLeft = 0;

const online = () => view.type === "online";
const at = (i) => (online() ? list[i] : cache.get(result.ids[i]));
const total = () => (online() ? list.length : result.ids.length);
const named = (v) =>
  ({ all: "All assets", favorites: "Favorites", recent: "Recent", duplicates: "Duplicates", similar: "Similar to " + (v.name || "") })[v.type] ||
  (v.type === "root" ? (leaf(v.value) === "Starter" ? "Starter library" : leaf(v.value)) : v.value);
const same = (a, b) => a.type === b.type && a.value === b.value;

const toast = $("output");
let toastTimer;
function notify(t, action, run) {
  const o = toast;
  o.hidden = false;
  o.textContent = t;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action;
    b.onclick = () => {
      o.hidden = true;
      run();
    };
    o.append(b);
  }
  // A dialog covers the page, so the message has to sit inside it.
  (modal.open ? modal : document.body).append(o);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (o.hidden = true), action ? 9000 : 4200);
}
window.onunhandledrejection = (e) => notify(reason(e.reason));

// ---------------------------------------------------------------- results
const grid = new Grid(scroller, area, { build: card, need: fetchRange });
let wanted = new Set();
function fetchRange(a, b) {
  if (online()) {
    const next = $("#more");
    if (!next.hidden && !next.disabled && b >= list.length && scroller.scrollTop > 0) next.click();
    return;
  }
  const ids = result.ids.slice(a, b).filter((id) => !cache.has(id) && !wanted.has(id));
  if (!ids.length) return;
  ids.forEach((id) => wanted.add(id));
  const { generation } = result;
  api.assets(generation, ids).then((r) => {
    if (generation !== result.generation) return;
    ids.forEach((id) => wanted.delete(id));
    if (r.stale) return refresh();
    r.assets.forEach((asset, n) => cache.set(ids[n], tidy(asset)));
    for (const [i, el] of grid.cards) if (el.classList.contains("skeleton") && at(i)) grid.refresh(i);
    if (cache.size > 6000) {
      const near = new Set(result.ids.slice(Math.max(0, a - 500), b + 500));
      for (const id of cache.keys()) if (!near.has(id)) cache.delete(id);
    }
  });
}
const tidy = (a) => ({ ...a, name: title(a.name) });
async function keysOf(indices) {
  const ids = indices.map((i) => result.ids[i]),
    missing = ids.filter((id) => !cache.has(id)),
    extra = new Map();
  for (let i = 0; i < missing.length; i += 1000) {
    const part = missing.slice(i, i + 1000),
      r = await api.assets(result.generation, part);
    if (r.stale) throw Error("The library changed. Select the assets again.");
    r.assets.forEach((a, n) => extra.set(part[n], a.key));
  }
  return ids.map((id) => cache.get(id)?.key || extra.get(id));
}
const chosen = () => (selection.size ? [...selection].sort((a, b) => a - b) : focus >= 0 ? [focus] : []);

async function refresh(keep = true) {
  if (online()) return;
  const r = ++revision,
    started = performance.now();
  const next = await api.query({
    q: input.value,
    kind: type === "All" ? "" : type,
    view: view.type,
    value: view.value || "",
    sort: sorts[sort.selectedIndex] || "",
    ext: filters.ext || "",
    res: Number(filters.res) || 0,
    color: filters.color || "",
    tag: filters.tag || "",
  });
  if (r !== revision) return;
  const key = keep && at(focus)?.key;
  if (next.generation !== result.generation || !keep) {
    cache = next.generation !== result.generation ? new Map() : cache;
    wanted = new Set();
  }
  result = next;
  result.took = performance.now() - started;
  selection.clear();
  focus = -1;
  if (key) focus = result.ids.findIndex((id) => cache.get(id)?.key === key);
  if (focus >= 0) selection.add(focus);
  area.classList.toggle("enter", !keep);
  grid.configure(Number(scale.value), 66);
  grid.reset(result.ids.length, !keep);
  if (!result.ids.length) empty();
  chrome();
}
function empty() {
  const q = input.value.trim(),
    active = Object.values(filters).some(Boolean) || type !== "All";
  const [head, text] = q || active
    ? ["No matches", "Try fewer words, or clear the filters."]
    : {
        favorites: ["No favorites yet", "Select an asset and press F to keep it here."],
        recent: ["Nothing recent", "Assets you open or drag will show up here."],
        collection: ["This collection is empty", "Right-click any asset and choose Add to collection."],
        duplicates: ["No duplicates", "Every asset in your library has different contents."],
        similar: ["Nothing similar yet", "Polydon is still reading colors from your previews."],
      }[view.type] || ["No assets here", "Add a folder with models, textures or HDRIs."];
  area.innerHTML = `<div class="empty">${icon("boxes")}<h2>${head}</h2><p>${text}</p>${
    q || active ? btn("clearAll", "", "Clear search and filters") : view.type === "all" ? btn("addFirst", "folder-plus", "Add folder") : ""
  }</div>`;
  if ($("#clearAll"))
    $("#clearAll").onclick = () => {
      input.value = "";
      filters = {};
      type = "All";
      refresh(false);
    };
  if ($("#addFirst")) $("#addFirst").onclick = addFolder;
  draw(area);
}

// ---------------------------------------------------------------- cards
function card(i) {
  const a = at(i),
    el = document.createElement("article");
  if (!a) {
    el.className = "skeleton";
    el.innerHTML = '<div class="art"></div><div class="desc"><b></b><div class="meta"></div></div>';
    return el;
  }
  const isOnline = online();
  el.className = a.kind + (selection.has(i) ? " selected" : "");
  el.dataset.i = i;
  el.draggable = !isOnline;
  if (area.classList.contains("enter")) el.style.animationDelay = Math.min(i, 12) * 14 + "ms";
  const facts = isOnline
    ? esc(a.source)
    : [a.kind === "Materials" ? plural(a.files.length, "map") : a.files[0].ext.toUpperCase(), a.res ? a.res + "K" : "", bytes(a.size)].filter(Boolean).join(" · ");
  el.innerHTML = `<div class="art ${a.kind}${(!a.preview && a.kind !== "HDRIs") || a.customThumb ? " flat" : ""}">${icon(glyph[a.kind])}</div>
    <div class="desc"><b title="${esc(a.name)}">${esc(a.name)}</b><div class="meta">${icon(glyph[a.kind])}<span>${facts}</span></div></div>
    <button class="heart${a.favorite ? " on" : ""}" title="${isOnline ? (a.external ? "Open on " + esc(a.source) : "Download") : "Favorite"}">${icon(isOnline ? (a.external ? "external-link" : "download") : "heart")}</button>`;
  if (a.source === "Sketchfab") {
    const by = document.createElement("small");
    by.textContent = by.title = a.author + " · " + a.license;
    $(".desc", el).append(by);
  }
  const art = $(".art", el),
    action = $(".heart", el);
  el.onclick = (e) => select(i, e);
  el.ondblclick = () => inspect(i);
  el.oncontextmenu = (e) => {
    e.preventDefault();
    if (isOnline) return;
    if (!selection.has(i)) select(i);
    assetMenu(e.clientX, e.clientY);
  };
  action.ondblclick = (e) => e.stopPropagation();
  action.onclick = (e) => {
    e.stopPropagation();
    if (!isOnline) favorite([i], !a.favorite);
    else if (a.external) inspect(i);
    else download(a, action);
  };
  if (isOnline) {
    if (a.preview) picture(art, a.preview);
  } else {
    el.ondragstart = (e) => dragOut(e, i);
    el.onpointerdown = (e) => {
      if (e.shiftKey && e.button === 0) shiftDrag(e, i);
    };
    thumbnail(a, art);
    el.onpointerenter = () => {
      if (library.settings.live === false || !canRender(a, 40)) return;
      clearTimeout(leaving);
      leaving = setTimeout(() => {
        stopHover?.();
        stopHover = hover(a, art);
      }, 260);
    };
    el.onpointerleave = () => {
      clearTimeout(leaving);
      stopHover?.();
      stopHover = null;
    };
  }
  draw(el);
  return el;
}
function picture(art, src, failed) {
  const img = new Image();
  img.draggable = false;
  img.decoding = "async";
  img.onload = () => img.classList.add("ready");
  img.onerror = () => {
    img.remove();
    failed?.();
  };
  img.src = src;
  $("svg", art)?.classList.add("behind");
  art.prepend(img);
}
const drawn = new Map();
function thumbnail(a, art) {
  if (a.image || a.modelThumb || a.customThumb)
    return picture(art, `polydon://thumb/?key=${encodeURIComponent(a.key)}&v=${a.modified}-${thumbVersion}`);
  if (drawn.has(a.key)) return picture(art, drawn.get(a.key));
  // Parsing a very large mesh would freeze the window, so those keep a badge until opened.
  if (!canRender(a, 48)) {
    const badge = document.createElement("small");
    badge.className = "format";
    badge.textContent = a.files[0].ext.toUpperCase() + " · " + bytes(a.size);
    return art.append(badge);
  }
  setTimeout(() => {
    if (!art.isConnected) return;
    renderThumbnail(a, () => art.isConnected).then(
      (url) => {
        if (!url) return;
        drawn.set(a.key, url);
        if (drawn.size > 200) drawn.delete(drawn.keys().next().value);
        a.modelThumb = true;
        if (art.isConnected) picture(art, url);
        api.storeThumb(a.key, url, false).catch((e) => console.warn(reason(e)));
      },
      (e) => console.warn("No thumbnail for", a.name, e.message),
    );
  }, 160);
}
function select(i, e = {}) {
  if (i < 0 || i >= total()) return;
  if (e.shiftKey && focus >= 0) {
    if (!e.ctrlKey) selection.clear();
    for (let n = Math.min(anchor, i); n <= Math.max(anchor, i); n++) selection.add(n);
  } else {
    if (e.ctrlKey || e.metaKey) selection.has(i) ? selection.delete(i) : selection.add(i);
    else {
      selection.clear();
      selection.add(i);
    }
    anchor = i;
  }
  focus = i;
  if (!e.type) grid.reveal(i);
  marks();
}
let anchor = 0;
function marks() {
  for (const [i, el] of grid.cards) el.classList.toggle("selected", selection.has(i));
  const bar = $("#bar"),
    n = online() ? 0 : selection.size;
  bar.hidden = n < 2;
  if (n < 2) return;
  bar.innerHTML = `<b>${number(n)} selected</b><span class="line"></span>${btn("barFav", "heart", "Favorite")}${btn("barTag", "tag", "Tag")}${btn("barAdd", "library", "Collect")}<span class="line"></span>${btn("barBlend", "send", "Blender")}${btn("barUnreal", "send", "Unreal")}${btn("barMax", "send", "3ds Max")}${btn("barLib", "package-open", "Export .blend")}<span class="line"></span>${btn("barClear", "x", "", "Clear selection")}`;
  $("#barFav").onclick = () => favorite(chosen(), true);
  $("#barTag").onclick = () => tagDialog();
  $("#barAdd").onclick = (e) => collectMenu(e.currentTarget.getBoundingClientRect());
  $("#barBlend").onclick = () => sendBlender();
  $("#barUnreal").onclick = () => sendUnreal();
  $("#barMax").onclick = () => sendMax();
  $("#barLib").onclick = () => exportBlend();
  $("#barClear").onclick = () => {
    selection.clear();
    marks();
  };
  draw(bar);
}
// With Shift held, the browser selects text instead of starting a drag, so this starts it by hand.
function shiftDrag(down, i) {
  const stop = () => ["pointermove", "pointerup", "dragstart"].forEach((n) => window.removeEventListener(n, watch, true));
  const watch = (e) => {
    if (e.type === "pointermove" && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6) return;
    stop();
    if (e.type === "pointermove") dragOut(e, i);
  };
  ["pointermove", "pointerup", "dragstart"].forEach((n) => window.addEventListener(n, watch, true));
}
function dragOut(e, i) {
  e.preventDefault();
  pressed = false; // Windows takes the mouse from here.
  if (!selection.has(i)) select(i);
  const items = [...selection].sort((a, b) => a - b).slice(0, 100).map(at).filter(Boolean);
  api.recent(at(i).key);
  api.drag(items.map((a) => ({ key: a.key })), !e.shiftKey && localStorage.bridge !== "no");
}

// ---------------------------------------------------------------- page furniture
function chrome() {
  $("h1").textContent = named(view);
  $("#count").textContent = number(total());
  sidebar();
  const facets = result.facets || {};
  const kinds = facets.kind || {};
  $("#types").innerHTML = Object.entries(glyph)
    .map(([k, g]) => {
      const n = online() ? "" : k === "All" ? Object.values(kinds).reduce((a, b) => a + b, 0) : kinds[k] || 0;
      return `<button class="${type === k ? "active" : ""}" data-type="${k}">${icon(g)}${k}${n === "" ? "" : `<small>${number(n)}</small>`}</button>`;
    })
    .join("");
  $$("#types button").forEach((b) => (b.onclick = () => ((type = b.dataset.type), online() ? search(false) : refresh(false))));
  const chips = Object.entries(filters).filter(([, v]) => v);
  $("#chips").innerHTML =
    (online() ? "" : btn("filter", "sliders-horizontal", "Filters")) +
    chips
      .map(([k, v]) => `<button class="chip" data-clear="${k}" title="Remove filter">${k === "color" ? `<span class="dot" style="background:${swatch[v]}"></span>` : ""}${esc(k === "res" ? v + "K" : k === "ext" ? v.toUpperCase() : v)}${icon("x")}</button>`)
      .join("");
  $$("[data-clear]").forEach((b) => (b.onclick = () => (delete filters[b.dataset.clear], refresh(false))));
  if ($("#filter")) $("#filter").onclick = filterMenu;
  sort.options[0].textContent = online() ? "Featured" : input.value.trim() && !online() ? "Best match" : "Default";
  sort.options[3].disabled = sort.options[4].disabled = online();
  if (online() && sort.selectedIndex > 2) sort.selectedIndex = 0;
  $("#sortName").textContent = sort.selectedOptions[0].textContent;
  $("#save").hidden = online() || !input.value.trim();
  const head = $("#viewTools");
  head.innerHTML =
    view.type === "collection"
      ? btn("rename", "pencil", "", "Rename collection") + btn("drop", "trash-2", "", "Delete collection")
      : view.type === "similar"
        ? btn("back", "x", "Back to library")
        : "";
  if ($("#rename")) $("#rename").onclick = renameCollection;
  if ($("#drop"))
    $("#drop").onclick = () =>
      confirmDialog("Delete “" + view.value + "”?", "The assets in it stay in your library.", "Delete collection", async () => {
        library = await api.collection(view.value, "delete");
        go({ type: "all" });
      });
  if ($("#back")) $("#back").onclick = () => go({ type: "all" });
  status();
  marks();
  draw();
}
let onlineStatus = "";
function status() {
  const s = $("#status");
  s.classList.toggle("busy", !!scanState);
  s.textContent =
    scanState ||
    (online()
      ? onlineStatus
      : (counts.errors ? plural(counts.errors, "folder") + " unavailable · " : "") +
        plural(counts.total, "asset") +
        " indexed" +
        (result.fuzzy ? " · No exact match, showing close ones" : input.value.trim() ? ` · ${result.ms < 1 ? "under 1" : Math.round(result.ms)} ms` : ""));
  $("#reading").textContent = colorsLeft ? "Reading colors · " + number(colorsLeft) + " left" : "";
}
function sidebar() {
  const link = (v, i, n, label, extra = "") =>
    `<div class="navRow"><button data-go="${esc(JSON.stringify(v))}" data-view="${esc(v.value || named(v))}" class="${same(v, view) ? "active" : ""}" title="${esc(v.value || label || named(v))}">${icon(i)}<span>${esc(label || named(v))}</span><small>${n === undefined ? "" : number(n)}</small></button>${extra}</div>`;
  const head = (t, id, tip) => `<div class="title">${t}${id ? btn(id, "plus", "", tip) : ""}</div>`;
  const saved = Object.entries(library.searches);
  const top = $("nav").scrollTop;
  $("nav").innerHTML =
    head("Library") +
    link({ type: "all" }, "boxes", counts.total) +
    link({ type: "favorites" }, "heart", counts.favorites || 0) +
    link({ type: "recent" }, "clock-3") +
    link({ type: "duplicates" }, "copy") +
    head("Collections", "newCollection", "New collection") +
    library.collections.map((c) => link({ type: "collection", value: c }, "library", counts.collections[c] || 0)).join("") +
    (library.collections.length ? "" : '<p class="hint">Group assets for a project.</p>') +
    (saved.length
      ? head("Saved searches") +
        saved
          .map(([n, q]) => `<div class="navRow"><button data-search="${esc(n)}" title="${esc(q)}">${icon("bookmark")}<span>${esc(n)}</span><small></small></button><button class="removeFolder" data-forget="${esc(n)}" title="Delete saved search" aria-label="Delete ${esc(n)}">${icon("x")}</button></div>`)
          .join("")
      : "") +
    head("Folders", "plus", "Add folder") +
    roots
      .map((r) => link({ type: "root", value: r }, "folder", counts.roots[r] || 0, "", `<button class="removeFolder" data-remove="${esc(r)}" title="Remove folder from library" aria-label="Remove ${esc(leaf(r))} from library">${icon("x")}</button>`).replace('class="navRow"', 'class="navRow folderRow"'))
      .join("") +
    head("Online") +
    [["All sources", "globe"], ["Poly Haven", "boxes"], ["ambientCG", "blend"], ["Sketchfab", "box"], ["Khronos", "orbit"]].map(([v, i]) => link({ type: "online", value: v }, i)).join("");
  $("nav").scrollTop = top;
  $("#plus").onclick = addFolder;
  $("#newCollection").onclick = () => newCollection([]);
  $$("[data-go]").forEach((b) => (b.onclick = () => go(JSON.parse(b.dataset.go))));
  $$("[data-remove]").forEach((b) => (b.onclick = () => removeFolder(b.dataset.remove)));
  $$("[data-search]").forEach(
    (b) =>
      (b.onclick = () => {
        input.value = library.searches[b.dataset.search];
        go({ type: "all" }, true);
      }),
  );
  $$("[data-forget]").forEach((b) => (b.onclick = async () => ((library = await api.search(b.dataset.forget, null)), sidebar(), draw())));
}
async function go(next, keepSearch = false) {
  const stay = online() && next.type === "online";
  if (!stay && !keepSearch) input.value = "";
  view = next;
  type = "All";
  filters = {};
  onlineBar();
  if (online()) return search(false);
  if (next.type === "duplicates") {
    scanState = "Comparing files…";
    status();
    const r = await api.duplicates().finally(() => (scanState = ""));
    if (view !== next) return;
    await refresh(false);
    $("#note").hidden = false;
    $("#note").textContent = r.groups
      ? `${plural(r.copies, "extra copy").replace("copys", "copies")} in ${plural(r.groups, "group")} · ${bytes(r.wasted)} could be freed. Copies sit next to each other. Use Reveal in Explorer to clean up.`
      : "Compared every file by its contents.";
    if (r.skipped) $("#note").textContent += " " + plural(r.skipped, "file") + " skipped because " + (r.skipped === 1 ? "it is" : "they are") + " not on this PC.";
    return;
  }
  return refresh(false);
}

// ---------------------------------------------------------------- menus
function popover(html, x, y, cls = "") {
  closeMenu?.();
  const el = document.createElement("div");
  el.className = "menu " + cls;
  el.innerHTML = html;
  (modal.open ? modal : document.body).append(el);
  draw(el);
  // Fixed positions inside an open dialog still use the window as their origin.
  const w = el.offsetWidth,
    h = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
  el.style.top = Math.max(8, y + h > innerHeight - 8 ? innerHeight - h - 8 : y) + "px";
  const close = () => {
    window.removeEventListener("pointerdown", away, true);
    el.remove();
    if (closeMenu === close) closeMenu = null;
  };
  const away = (e) => !el.contains(e.target) && close();
  window.addEventListener("pointerdown", away, true);
  closeMenu = close;
  return el;
}
function menu(items, x, y) {
  const el = popover(
    items.map((m, i) => (m ? `<button data-n="${i}" ${m.off ? "disabled" : ""}>${icon(m.icon)}<span>${esc(m.label)}</span>${m.key ? `<kbd>${m.key}</kbd>` : ""}</button>` : "<hr>")).join(""),
    x,
    y,
  );
  $$("[data-n]", el).forEach(
    (b) =>
      (b.onclick = () => {
        closeMenu();
        items[b.dataset.n].run();
      }),
  );
  $("button", el)?.focus();
}
function assetMenu(x, y) {
  const list = chosen(),
    one = list.length === 1,
    a = at(focus);
  if (!a) return;
  menu(
    [
      one && { icon: "scan-eye", label: "Open preview", key: "Space", run: () => inspect(focus) },
      { icon: "heart", label: a.favorite ? "Remove from favorites" : "Add to favorites", key: "F", run: () => favorite(list, !a.favorite) },
      { icon: "tag", label: "Edit tags…", key: "T", run: tagDialog },
      { icon: "library", label: "Add to collection…", key: "C", run: () => collectMenu({ left: x, bottom: y }) },
      view.type === "collection" && {
        icon: "minus",
        label: "Remove from this collection",
        run: async () => {
          library = await api.collection(view.value, "take", await keysOf(list));
          await recount();
          refresh();
        },
      },
      null,
      { icon: "send", label: "Send to Blender", key: "B", run: () => sendBlender() },
      { icon: "send", label: "Send to Unreal", key: "U", run: () => sendUnreal() },
      { icon: "send", label: "Send to 3ds Max", key: "M", run: () => sendMax() },
      { icon: "package-open", label: one ? "Export as .blend…" : "Export as Blender library…", run: () => exportBlend() },
      null,
      one && { icon: "sparkles", label: "Find similar", key: "S", run: () => similar(a) },
      one && { icon: "folder-open", label: "Reveal in Explorer", run: () => api.reveal(a.key) },
      { icon: "copy", label: one ? "Copy path" : "Copy paths", run: async () => (await api.copy((await keysOf(list)).join("\n")), notify("Copied")) },
    ].filter((m) => m !== false),
    x,
    y,
  );
}
// Colours may have been read since the card was drawn.
async function freshen(a) {
  const [fresh] = await api.resolve([a.key]);
  if (!fresh) throw Error("This asset is no longer in the library");
  return Object.assign(a, tidy(fresh));
}
async function similar(a) {
  if (modal.open) modal.close();
  if (!(await freshen(a)).hex?.length) return notify("Polydon has not read this preview yet. Try again in a moment.");
  go({ type: "similar", value: a.key, name: a.name });
}
function filterMenu() {
  const f = result.facets,
    group = (name, k, list) => (list.length ? `<h3>${name}</h3><div class="options">${list.join("")}</div>` : ""),
    option = (k, v, label, n) => `<button data-k="${k}" data-v="${esc(v)}" class="${String(filters[k]) === String(v) ? "active" : ""}">${label}<small>${number(n)}</small></button>`;
  const by = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);
  const r = $("#filter").getBoundingClientRect();
  const el = popover(
    group("Color", "color", Object.keys(swatch).filter((c) => f.color?.[c]).map((c) => `<button class="swatch ${filters.color === c ? "active" : ""}" data-k="color" data-v="${c}" title="${title(c)} · ${number(f.color[c])}" aria-label="${title(c)}"><span style="background:${swatch[c]}"></span></button>`)) +
      group("Format", "ext", by(f.ext).slice(0, 16).map(([v, n]) => option("ext", v, v.toUpperCase(), n))) +
      group("Resolution", "res", Object.entries(f.res || {}).map(([v, n]) => option("res", v, v + "K", n))) +
      group("Tag", "tag", (f.tag || []).slice(0, 28).map(([v, n]) => option("tag", v, esc(v), n))) || "<p>No filters fit these results.</p>",
    r.left,
    r.bottom + 6,
    "filters",
  );
  const mine = closeMenu;
  $$("[data-k]", el).forEach(
    (b) =>
      (b.onclick = async () => {
        const { k, v } = b.dataset;
        if (String(filters[k]) === v) delete filters[k];
        else filters[k] = v;
        await refresh(false);
        if (closeMenu === mine) filterMenu();
      }),
  );
}
function collectMenu(r) {
  menu(
    [
      ...library.collections.map((c) => ({ icon: "library", label: c, run: () => collect(c) })),
      library.collections.length ? null : false,
      { icon: "plus", label: "New collection…", run: async () => newCollection(await keysOf(chosen())) },
    ].filter((x) => x !== false),
    r.left,
    r.bottom + 4,
  );
}
async function collect(name) {
  const keys = await keysOf(chosen());
  library = await api.collection(name, "add", keys);
  await recount();
  notify("Added " + plural(keys.length, "asset") + " to " + name);
}

// ---------------------------------------------------------------- small dialogs
function open(html, wide = false) {
  dispose?.();
  dispose = null;
  closeMenu?.();
  stopHover?.();
  if (modal.contains(toast)) document.body.append(toast);
  modal.className = wide ? "wide" : "";
  modal.innerHTML = html;
  draw(modal);
  if (!modal.open) modal.showModal();
  if (!toast.hidden) modal.append(toast);
  // Start on the dialog itself, not on its first button.
  modal.focus();
  if ($("#close")) $("#close").onclick = () => modal.close();
}
modal.onclose = () => {
  closeMenu?.();
  dispose?.();
  dispose = null;
  viewing = null;
  document.body.append(toast);
  modal.innerHTML = "";
};
modal.onmousedown = (e) => {
  const r = modal.getBoundingClientRect();
  if (e.target === modal && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) modal.close();
};
const heading = (t) => `<div class="row"><h2>${esc(t)}</h2>${btn("close", "x", "", "Close")}</div>`;
function ask(head, label, value, action, run) {
  open(`${heading(head)}<form><label class="field"><span>${esc(label)}</span><input id="answer" maxlength="60" autocomplete="off" value="${esc(value)}"></label><p class="error"></p><button class="primary">${esc(action)}</button></form>`);
  $("#answer").select();
  $("form", modal).onsubmit = async (e) => {
    e.preventDefault();
    const v = $("#answer").value.trim();
    if (!v) return;
    try {
      await run(v);
      modal.close();
    } catch (err) {
      $(".error", modal).textContent = reason(err);
    }
  };
}
function confirmDialog(head, text, action, run) {
  open(`${heading(head)}<p>${esc(text)}</p>${btn("yes", "", action)}`);
  $("#yes").className = "primary danger";
  $("#yes").onclick = () => {
    modal.close();
    run();
  };
}
const newCollection = (keys) =>
  ask("New collection", "Name", "", "Create collection", async (name) => {
    library = await api.collection(name, "add", keys);
    await recount();
    if (keys.length) notify("Added " + plural(keys.length, "asset") + " to " + name);
    else go({ type: "collection", value: name.replace(/\s+/g, " ") });
  });
const renameCollection = () =>
  ask("Rename collection", "Name", view.value, "Rename", async (name) => {
    if (name === view.value) return;
    library = await api.collection(view.value, "rename", name);
    await recount();
    go({ type: "collection", value: name.replace(/\s+/g, " ") });
  });
$("#save").onclick = () =>
  ask("Save search", "Name", input.value.trim().slice(0, 60), "Save", async (name) => {
    library = await api.search(name, input.value.trim());
    chrome();
    notify("Saved. Find it in the sidebar.");
  });
async function tagDialog() {
  const list = chosen();
  if (!list.length) return;
  const keys = await keysOf(list),
    known = list.map(at).filter(Boolean),
    shared = [...new Set(known.flatMap((a) => a.tags))].sort();
  ask(keys.length === 1 ? "Tags for " + known[0].name : "Tag " + plural(keys.length, "asset"), "Add tags, separated by commas", "", "Add tags", async (v) => {
    await setTags(keys, v.split(","), []);
    notify("Tagged " + plural(keys.length, "asset"));
  });
  if (shared.length) {
    $(".field", modal).insertAdjacentHTML("afterend", `<div class="tags">${shared.map((t) => `<button type="button" class="chip" data-tag="${esc(t)}" title="Remove tag">${esc(t)}${icon("x")}</button>`).join("")}</div>`);
    $$("[data-tag]", modal).forEach(
      (b) =>
        (b.onclick = async () => {
          await setTags(keys, [], [b.dataset.tag]);
          b.remove();
        }),
    );
    draw(modal);
  }
}
async function setTags(keys, add, remove) {
  await api.tag(keys, add, remove);
  await reload(keys);
}
// Fetches changed assets again without moving the page.
async function reload(keys) {
  const set = new Set(keys);
  for (const [id, a] of cache) if (set.has(a.key)) cache.delete(id);
  await recount();
  const { generation } = result;
  const ids = [...grid.cards.keys()].map((i) => result.ids[i]).filter((id) => !cache.has(id));
  if (!online() && ids.length) {
    const r = await api.assets(generation, ids);
    if (!r.stale && generation === result.generation) r.assets.forEach((a, n) => cache.set(ids[n], tidy(a)));
    for (const [i, el] of grid.cards) if (el.classList.contains("skeleton") || set.has(at(i)?.key)) grid.refresh(i);
  }
}
async function recount() {
  counts = { ...(await api.counts()), errors: counts.errors };
  sidebar();
  draw($("nav"));
}
async function favorite(list, on) {
  const keys = await keysOf(list);
  await api.favorite(keys, on);
  for (const i of list) {
    const a = at(i);
    if (a) a.favorite = on;
    const h = grid.cards.get(i)?.querySelector(".heart");
    h?.classList.toggle("on", on);
  }
  await recount();
  if (view.type === "favorites" && !modal.open) refresh();
}

// ---------------------------------------------------------------- Blender and Unreal
const LIMIT = 500;
async function batch(keys) {
  keys ??= await keysOf(chosen());
  if (!keys.length) throw Error("Select an asset first");
  if (keys.length > LIMIT) throw Error("Send up to " + LIMIT + " assets at a time");
  return keys;
}
async function sendBlender(keys, options) {
  keys = await batch(keys);
  const r = await api.sendBlender(keys, options);
  if (r.sent) return notify(`Sent ${plural(r.sent, "asset")} to Blender ${r.version}`);
  if (r.outdated) return notify("Update the Blender connector, then restart Blender once.", "Update", () => api.installConnector());
  if (r.running) return notify("Blender is open but the connector isn’t active yet.", "Install", () => api.installConnector());
  notify("Open Blender first, or export a .blend file.", "Export", () => exportBlend(keys, options));
}
async function exportBlend(keys, options) {
  keys = await batch(keys);
  notify("Building the Blender file…");
  try {
    const r = await api.blender(keys, options);
    if (!r) return (toast.hidden = true);
    notify(r.failed.length ? `Exported ${r.count - r.failed.length} of ${r.count}. Skipped ${r.failed[0]}` : "Exported " + plural(r.count, "asset"));
  } catch (e) {
    notify(reason(e) === "Blender was not found" ? "Blender was not found under Program Files / Blender Foundation." : "Export failed. Check the source files and your Blender version.");
  }
}
async function sendUnreal(keys, options, drop) {
  keys = await batch(keys);
  notify("Looking for Unreal…");
  const r = await api.sendUnreal(keys, options, drop);
  if (r.found)
    return notify(r.failed.length ? `Imported ${r.done} into ${r.project}. Skipped ${r.failed[0]}` : `Imported ${plural(r.done, "asset")} into ${r.project} under Content / Polydon${r.placed ? ", and placed in the level" : ""}`);
  open(`${heading("Connect Unreal")}<p>${r.problem ? esc(r.problem) + "." : "No open Unreal project answered."} Set this up once per project:</p>
    <ol><li>Edit → Plugins: turn on <b>Python Editor Script Plugin</b> and restart Unreal.</li><li>Edit → Project Settings → Python: turn on <b>Enable Remote Execution</b>.</li><li>Keep the project open and send again.</li></ol>
    ${btn("again", "send", "Try again")}<p>Or paste this into Unreal’s Output Log, with the box set to Cmd:</p>${btn("copyCommand", "copy", "Copy import command")}`);
  $("#again").className = "primary";
  $("#again").onclick = () => (modal.close(), sendUnreal(keys, options, drop));
  $("#copyCommand").onclick = async () => (await api.copy(r.command), notify("Copied"));
}

async function sendMax(keys, options, drop) {
  keys = await batch(keys);
  notify("Preparing for 3ds Max…");
  const parts = {};
  for (const a of await api.resolve(await api.maxNeeds(keys)))
    try {
      parts[a.key] = await convert(a);
    } catch (e) {
      console.warn("Could not convert", a.name, e.message);
    }
  const r = await api.sendMax(keys, options, parts, drop);
  if (r.sent) return notify(r.failed.length ? `Sent ${r.sent} to 3ds Max. Skipped ${r.failed[0]}` : `Sent ${plural(r.sent, "asset")} to 3ds Max ${r.version}`);
  if (r.installed) return notify(r.running ? "Restart 3ds Max once so the connector can start." : "Open 3ds Max first.");
  notify("3ds Max needs the Polydon connector.", "Install", installMax);
}
async function installMax() {
  const versions = await api.installMax();
  notify(versions.length ? `Connector installed for 3ds Max ${versions.join(", ")}. Restart 3ds Max once.` : "No 3ds Max 2022 or newer found. Start 3ds Max once, then try again.");
}

// ---------------------------------------------------------------- viewer
let viewing = null,
  opened;
const remembered = { env: null, floor: true, exposure: 1 };
let environments;
async function lights() {
  if (!environments) {
    const r = await api.query({ kind: "HDRIs", sort: "" });
    const found = await api.assets(r.generation, r.ids.slice(0, 60));
    environments = (found.assets || []).map(tidy).filter((a) => canRender(a, 90));
  }
  return environments;
}
async function inspect(i) {
  if (i < 0 || i >= total()) return;
  if (!at(i)) await keysOf([i]).then(() => fetchRange(i, i + 1));
  for (let n = 0; !at(i) && n < 40; n++) await new Promise((r) => setTimeout(r, 25));
  const a = at(i);
  if (!a) return;
  select(i);
  if (online()) return inspectOnline(i, a);
  const opening = (opened = {});
  await freshen(a);
  if (opening !== opened) return;
  api.recent(a.key);
  const model = a.kind === "Models",
    mat = a.kind === "Materials",
    sky = a.kind === "HDRIs";
  open(
    `<div class="detail"><div class="stage"><div id="display"><div class="loading"><span></span>Loading ${single[a.kind].replace("Mod", "mod").replace("Mat", "mat")}</div></div>
      <div class="tools top" hidden>
        ${sky ? "" : `<div class="group">${["Final", "Clay", "Color", "Normals", "UV"].map((l) => `<button data-look="${l}" class="${l === "Final" ? "active" : ""}">${l}</button>`).join("")}</div>`}
        ${sky ? "" : `<div class="group">${btn("wire", "grid-3x3", "", "Wireframe (W)")}</div>`}
        ${mat ? `<div class="group">${Object.keys(shapes).map((s) => `<button data-shape="${s}" class="${s === "Sphere" ? "active" : ""}">${s}</button>`).join("")}</div>` : ""}
      </div>
      <div class="tools side" hidden>
        ${sky ? "" : `<label>${icon("sun")}<input type="range" id="angle" min="-3.14" max="3.14" step="0.01" value="0" aria-label="Light direction" title="Light direction"></label>`}
        <label>${icon("lightbulb")}<input type="range" id="exposure" min="-3" max="3" step="0.05" value="0" aria-label="Exposure" title="Exposure"></label>
        ${mat ? `<label>${icon("layout-grid")}<input type="range" id="tiling" min="0.5" max="8" step="0.5" value="1" aria-label="Tiling" title="Tiling"></label>` : ""}
        ${mat && a.files.some((f) => f.role === "Height") ? `<label>${icon("layers")}<input type="range" id="depth" min="0" max="1" step="0.01" value="0" aria-label="Displacement" title="Displacement"></label>` : ""}
      </div>
      <div class="tools bottom">
        ${btn("prev", "chevron-left", "", "Previous")}
        <span class="extra" hidden>
        ${sky ? btn("balls", "circle-dot", "Test spheres") : btn("env", "globe", "Studio", "Lighting")}
        ${btn("spin", "rotate-cw", "", "Turntable (R)")}
        ${btn("home", "house", "", "Reset view (H)")}
        ${btn("shot", "camera", "", "Save image")}
        ${btn("cover", "image-plus", "", "Use this view as thumbnail")}
        </span>
        ${btn("next", "chevron-right", "", "Next")}
      </div>
      <div class="tools clips" hidden></div>
    </div><div class="info">${infoPanel(a)}</div></div>`,
    true,
  );
  const step = (n) => inspect((i + n + total()) % total());
  $("#prev").onclick = () => step(-1);
  $("#next").onclick = () => step(1);
  wireInfo(a, i);
  if (!canRender(a)) return fallback(a, a.files[0].ext.toUpperCase() + " files can’t be shown in 3D here");
  const v = createViewer(a, $("#display"), { ...(sky ? {} : remembered), angle: 0 });
  viewing = v;
  dispose = v.dispose;
  const on = (id, name, fn) => {
    const el = $("#" + id);
    if (el) el.oninput = () => v.set(name, fn ? fn(+el.value) : +el.value);
  };
  on("angle", "angle");
  on("exposure", "exposure", (x) => (remembered.exposure = 2 ** x));
  $("#exposure").value = Math.log2(v.opt.exposure);
  on("tiling", "tile");
  on("depth", "depth");
  const pick = (attribute, name) =>
    $$(`[data-${attribute}]`, modal).forEach(
      (b) =>
        (b.onclick = () => {
          $$(`[data-${attribute}]`, modal).forEach((x) => x.classList.toggle("active", x === b));
          v.set(name, b.dataset[attribute]);
        }),
    );
  pick("look", "look");
  pick("shape", "shape");
  const toggle = (id, name) => {
    const b = $("#" + id);
    if (!b) return;
    b.classList.toggle("active", !!v.opt[name]);
    b.onclick = () => {
      v.set(name, !v.opt[name]);
      b.classList.toggle("active", v.opt[name]);
    };
  };
  toggle("wire", "wire");
  toggle("spin", "spin");
  toggle("balls", "balls");
  $("#home").onclick = v.home;
  $("#shot").onclick = async () => {
    const box = $("#display"),
      k = 3840 / box.clientWidth;
    if (await api.saveImage(a.name, v.capture(3840, Math.round(box.clientHeight * k)))) notify("Image saved");
  };
  $("#cover").onclick = async () => {
    await api.storeThumb(a.key, v.capture(1024, 776, "image/webp"), true);
    thumbVersion++;
    a.customThumb = true;
    drawn.delete(a.key);
    grid.refresh(i);
    notify("Thumbnail updated");
  };
  if ($("#env")) {
    const label = () => ($("#env").lastChild.textContent = v.opt.env ? v.opt.env.name : "Studio");
    label();
    $("#env").onclick = async () => {
      const list = await lights(),
        r = $("#env").getBoundingClientRect();
      const el = popover(
        `<h3>Lighting</h3><div class="envs"><button data-e="-1" class="${v.opt.env ? "" : "active"}"><span class="studio"></span>Studio</button>${list
          .map((h, n) => `<button data-e="${n}" class="${v.opt.env?.key === h.key ? "active" : ""}"><img src="polydon://thumb/?key=${encodeURIComponent(h.key)}&v=${h.modified}">${esc(h.name)}</button>`)
          .join("")}</div><label class="row">Show the surroundings<input type="checkbox" id="backdrop" ${v.opt.backdrop ? "checked" : ""}></label><label class="row">Floor shadow<input type="checkbox" id="floor" ${v.opt.floor ? "checked" : ""}></label>`,
        r.left - 120,
        r.top - 380,
        "light",
      );
      el.style.top = Math.max(8, r.top - el.offsetHeight - 10) + "px";
      $("#backdrop").onchange = (e) => v.set("backdrop", (remembered.backdrop = e.target.checked));
      $("#floor").onchange = (e) => v.set("floor", (remembered.floor = e.target.checked));
      $$("[data-e]", el).forEach(
        (b) =>
          (b.onclick = async () => {
            const env = list[b.dataset.e] || null;
            $$("[data-e]", el).forEach((x) => x.classList.toggle("active", x === b));
            try {
              await v.set("env", env);
              remembered.env = env;
            } catch {
              notify("Could not read that HDRI");
              v.set("env", null);
            }
            if ($("#env")) label();
          }),
      );
    };
  }
  let data;
  try {
    data = await v.ready;
  } catch (e) {
    if (viewing !== v) return;
    console.warn(e);
    return fallback(a, "This file couldn’t be opened in 3D");
  }
  if (viewing !== v) return;
  $$(".tools[hidden]:not(.clips), .extra", modal).forEach((t) => (t.hidden = false));
  if (data.stats) {
    const s = data.stats,
      z = data.size;
    const dims = [z.x, z.y, z.z].map((n) => (n >= 100 ? Math.round(n) : +n.toPrecision(2))).join(" × ");
    $("#stats").innerHTML = (
      model
        ? [["Triangles", number(s.triangles)], ["Vertices", number(s.vertices)], ["Parts", s.meshes], ["Materials", s.materials], ["Textures", s.textures ? s.textures + (s.largest ? " · " + s.largest + " px" : "") : "None"], ["Size", dims + (/gl/.test(a.files[0].ext) ? " m" : "")]]
        : [["Textures", s.textures], ["Largest", s.largest + " px"]]
    )
      .map(([k, n]) => `<div><small>${k}</small><b>${n}</b></div>`)
      .join("");
  } else $("#stats").innerHTML = `<div><small>Resolution</small><b>${data.env.image.width} × ${data.env.image.height}</b></div>`;
  if (data.clips?.length) {
    const box = $(".clips", modal);
    box.hidden = false;
    box.innerHTML = btn("pause", "pause", "", "Pause animation") + `<select aria-label="Animation">${data.clips.map((c, n) => `<option value="${n}">${esc(c.name || "Animation " + (n + 1))}</option>`).join("")}</select>`;
    $("select", box).onchange = (e) => v.play(+e.target.value);
    $("#pause").onclick = () => $("#pause").classList.toggle("active", v.pause());
    draw(box);
  }
}
function fallback(a, text) {
  const d = $("#display");
  if (!d) return;
  const src = a.previewUrl || (a.kind === "Materials" && a.files[0].url);
  d.innerHTML = (src ? `<img src="${esc(src)}" alt="">` : "") + `<div class="caption">${esc(text)}</div>`;
}
const infoPanel = (a) => `
  <div class="row"><span class="kind ${a.kind}">${icon(glyph[a.kind])}${single[a.kind]}</span>${btn("close", "x", "", "Close")}</div>
  <h2>${esc(a.name)}</h2><p class="sub">${bytes(a.size)}${a.res ? " · " + a.res + "K" : ""} · ${esc(leaf(a.root) === "Starter" ? "Starter library" : leaf(a.root))}</p>
  <div id="stats"></div>
  ${a.hex?.length ? `<div class="palette">${a.hex.map((h) => `<button data-hex="${h}" style="background:${h}" title="Copy ${h}" aria-label="Copy ${h}"></button>`).join("")}</div>` : ""}
  <div class="title">Tags</div><div class="tags">${a.tags.map((t) => `<button class="chip" data-tag="${esc(t)}" title="Remove tag">${esc(t)}${icon("x")}</button>`).join("")}${a.auto.slice(0, 8).map((t) => `<button class="chip auto" data-find="${esc(t)}" title="Find assets tagged ${esc(t)}">${esc(t)}</button>`).join("")}<input id="tagInput" placeholder="Add tag" maxlength="40" aria-label="Add tag"></div>
  <div class="title">Files (${a.files.length})</div>
  <div class="files">${a.files.map((f) => `<div class="entry">${icon("grip-vertical")}<span draggable="true" title="${esc(f.path)}">${esc(leaf(f.path))}<br><small>${esc(f.role)} · ${bytes(f.size)}</small></span><button title="Reveal in Explorer">${icon("folder-open")}</button></div>`).join("")}</div>
  <div class="push"></div>
  <div class="actions">${btn("toBlender", "send", "Send to Blender")}<div>${btn("toUnreal", "send", "Unreal")}${btn("toMax", "send", "3ds Max")}</div><div>${btn("export", "package-open", ".blend")}${btn("alike", "sparkles", "Find similar")}</div>${btn("like", "heart", a.favorite ? "Favorited" : "Favorite")}</div>`;
function wireInfo(a, i) {
  const opts = () => ({ tile: viewing?.opt.tile, rotation: viewing?.opt.angle });
  $("#toBlender").className = "primary";
  $("#toBlender").onclick = () => sendBlender([a.key], opts());
  $("#toUnreal").onclick = () => sendUnreal([a.key], opts());
  $("#toMax").onclick = () => sendMax([a.key], opts());
  $("#export").onclick = () => exportBlend([a.key], opts());
  $("#alike").onclick = () => similar(a);
  $("#like").classList.toggle("on", a.favorite);
  $("#like").onclick = async () => {
    await favorite([i], !a.favorite);
    $("#like").classList.toggle("on", a.favorite);
    $("#like").lastChild.textContent = a.favorite ? "Favorited" : "Favorite";
  };
  $$("[data-hex]").forEach((b) => (b.onclick = async () => (await api.copy(b.dataset.hex), notify("Copied " + b.dataset.hex))));
  $$(".entry", modal).forEach((row, j) => {
    $("span", row).ondragstart = (e) => {
      e.preventDefault();
      api.drag([{ key: a.key, file: a.files[j].path }], false);
    };
    $("button", row).onclick = () => api.reveal(a.key, a.files[j].path);
  });
  const redraw = async (add, remove) => {
    await setTags([a.key], add, remove);
    a.tags = [...new Set([...a.tags, ...add.map((t) => t.trim().toLowerCase())])].filter((t) => t && !remove.includes(t)).sort();
    const top = $(".info").scrollTop,
      stats = $("#stats").innerHTML;
    $(".info").innerHTML = infoPanel(a);
    $("#stats").innerHTML = stats;
    draw($(".info"));
    $("#close").onclick = () => modal.close();
    wireInfo(a, i);
    $(".info").scrollTop = top;
    if (add.length) $("#tagInput").focus();
  };
  $$("[data-tag]", modal).forEach((b) => (b.onclick = () => redraw([], [b.dataset.tag])));
  $$("[data-find]", modal).forEach(
    (b) =>
      (b.onclick = () => {
        modal.close();
        const t = b.dataset.find;
        input.value = "tag:" + (/\s/.test(t) ? `"${t}"` : t);
        go({ type: "all" }, true);
      }),
  );
  $("#tagInput").onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && e.target.value.trim()) redraw(e.target.value.split(","), []);
    if (e.key === "Escape") e.target.blur();
  };
}

// ---------------------------------------------------------------- online libraries
let pages = {};
function onlineBar() {
  $("#web").hidden = !online();
  $("#more").hidden = true;
  $("#note").hidden = true;
  input.placeholder = online() ? "Search online assets…" : "Search, or try tag:wood color:red res:4k";
  $("#refresh").title = online() ? "Repeat search" : "Rescan folders";
  if (!online()) return;
  $("#web").innerHTML = "<span>Search beyond the library</span>" + ["Web", "Fab", "CGTrader", "TurboSquid"].map((site) => `<button>${site}${icon("external-link")}</button>`).join("");
  $$("#web button").forEach((b) => (b.onclick = () => api.webSearch(input.value.trim(), b.textContent)));
}
async function search(more) {
  const r = ++revision,
    q = input.value.trim(),
    targets = view.value === "All sources" ? sources : [view.value];
  if (!more) {
    pages = {};
    list = [];
    selection.clear();
    focus = -1;
    result = { ids: [], facets: {} };
    onlineStatus = "";
    grid.configure(Number(scale.value), ["All sources", "Sketchfab"].includes(view.value) ? 88 : 66);
    grid.reset(0);
    area.innerHTML = '<div class="empty">Searching online libraries…</div>';
    chrome();
    $("#count").textContent = "…";
  }
  const waiting = new Set(targets.filter((s) => !more || pages[s]?.next != null)),
    seen = new Set(list.map((a) => a.key));
  $("#more").disabled = true;
  await Promise.all(
    [...waiting].map(async (source) => {
      const data = await api.online(source, q, type, pages[source]?.next ?? 0).catch(() => ({ failed: true, list: [] }));
      if (r !== revision) return;
      pages[source] = data;
      waiting.delete(source);
      const fresh = data.list.filter((a) => !seen.has(a.key) && seen.add(a.key));
      const first = !list.length;
      list.push(...fresh);
      if (sort.selectedIndex) {
        list.sort((a, b) => a.name.localeCompare(b.name) * (sort.selectedIndex === 2 ? -1 : 1));
        grid.reset(list.length, false);
      } else if (first && list.length) grid.reset(list.length);
      else if (fresh.length) grid.grow(list.length);
      const failures = targets.filter((s) => pages[s]?.failed);
      onlineStatus = waiting.size
        ? "Searching " + [...waiting].join(", ") + "…"
        : failures.length
          ? "Unavailable · " + failures.join(", ")
          : pages["Poly Haven"]?.offline
            ? "Poly Haven · cached catalog"
            : number(list.length) + " online results";
      if (!list.length && !waiting.size) {
        area.innerHTML = `<div class="empty">${icon("globe")}<h2>${failures.length ? "Couldn’t connect" : "No matches"}</h2><p>${failures.length ? "Check your connection, then repeat the search." : "Try another word or source."}</p></div>`;
        draw(area);
      }
      $("#count").textContent = number(list.length);
      $("#more").hidden = !!waiting.size || !targets.some((s) => pages[s]?.next != null);
      $("#more").disabled = false;
      status();
    }),
  );
}
async function download(a, b) {
  const old = b.innerHTML;
  b.disabled = true;
  b.classList.add("working");
  b.textContent = "…";
  try {
    const folder = await api.download(a.key);
    if (!folder) {
      b.disabled = false;
      b.innerHTML = old;
      return;
    }
    if (modal.open) modal.close();
    input.value = "";
    await scan();
    await go({ type: "all" });
    const downloads = await api.query({ q: `in:"${leaf(folder)}"` });
    const i = result.ids.indexOf(downloads.ids[0]);
    if (i >= 0) select(i);
    notify("Added " + a.name);
  } catch {
    b.disabled = false;
    b.textContent = "Retry";
    b.title = "Could not add file. Check the format or try the provider page.";
    if (modal.open && $("#onlineError")) $("#onlineError").textContent = b.title;
    else notify(b.title);
  }
}
function inspectOnline(i, a) {
  open(
    `<div class="detail"><div class="stage"><div id="display">${a.preview ? `<img src="${esc(a.preview)}" alt="">` : ""}</div><div class="tools bottom">${btn("prev", "chevron-left", "", "Previous")}${btn("next", "chevron-right", "", "Next")}</div></div>
    <div class="info"><div class="row"><span class="kind ${a.kind}">${icon(glyph[a.kind])}${single[a.kind]}</span>${btn("close", "x", "", "Close")}</div><h2>${esc(a.name)}</h2><p class="sub">${esc(a.source)}${a.format ? " · " + esc(a.format) : ""}</p>${a.author ? `<b>By ${esc(a.author)}</b>` : ""}<p>${esc(a.license)}</p>
    ${btn("source", "external-link", a.external ? "Download on " + a.source : "View source")}
    ${a.source === "Sketchfab" ? "<p>Sign in on Sketchfab and download GLB, FBX or a glTF ZIP. Then import it here to save the model and credits together.</p>" + btn("get", "folder-plus", "Import downloaded file") : a.external ? "" : btn("get", "download", "Download")}
    <p id="onlineError" class="error"></p></div></div>`,
    true,
  );
  $("#prev").onclick = () => inspect((i + total() - 1) % total());
  $("#next").onclick = () => inspect((i + 1) % total());
  $("#source").onclick = () => api.provider(a.key);
  $(a.external ? "#source" : "#get").classList.add("primary");
  if ($("#get")) $("#get").onclick = () => download(a, $("#get"));
}

// ---------------------------------------------------------------- folders
async function scan() {
  scanState = "Scanning…";
  status();
  try {
    const r = await api.scan();
    roots = r.roots;
    environments = null;
    counts = { ...(await api.counts()), errors: r.errors };
    if (view.type === "root" && !roots.includes(view.value)) view = { type: "all" };
    return r;
  } finally {
    scanState = "";
    status();
  }
}
async function addFolder() {
  const r = await api.folder();
  if (!r.added) return;
  roots = r.roots;
  await scan();
  await go({ type: "root", value: r.added });
}
async function removeFolder(root) {
  if (!roots.includes(root)) return;
  roots = await api.remove(root);
  if (modal.open) modal.close();
  notify("Removed " + leaf(root) + " from the library. Files kept on disk.");
  await scan();
  if (!online()) await go(view.type === "root" ? { type: "all" } : view);
  else sidebar();
}
// Rebuilding the cards under a pressed mouse button would lose the drag that is about to start.
let pressed = false;
window.addEventListener("pointerdown", () => (pressed = true), true);
for (const n of ["pointerup", "pointercancel", "blur"]) window.addEventListener(n, () => (pressed = false), true);
async function released() {
  for (let i = 0; pressed && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
}
api.on(async (name, data) => {
  if (name === "notice") notify(data);
  if (name === "update") showUpdate(data);
  if (name === "dropped") await (data.app === "max" ? sendMax : sendUnreal)(data.keys, {}, { title: data.title, x: data.x, y: data.y });
  if (name === "progress") {
    scanState = "Scanning · " + number(data.count) + " found";
    status();
  }
  if (name === "analysis") {
    colorsLeft = data.left;
    status();
    // Colours arrive while people browse, so refresh the filters once they are complete.
    if (!data.left) {
      await released();
      if (!online() && !modal.open && !closeMenu) refresh();
    }
  }
  if (name === "changed") {
    scanState = "";
    environments = null;
    counts = { ...(await api.counts()), errors: data.errors };
    await released();
    if (!online() && !modal.open) await refresh();
    else sidebar(), draw($("nav"));
  }
});

let update = {};
const updateText = (u) =>
  !u.available
    ? "Updates arrive in the installed app. This copy runs from source."
    : { checking: "Checking…", current: "You have the latest version.", downloading: `Downloading ${u.version} · ${u.percent || 0}%`, ready: `Version ${u.version} is ready.`, failed: "Couldn’t reach the update server. Polydon will try again later." }[u.status] || "Checks when Polydon opens, and every few hours.";
function showUpdate(u) {
  const announce = u.status === "ready" && update.status !== "ready";
  update = u;
  const b = $("#updateReady");
  b.hidden = u.status !== "ready";
  b.title = "Restart to install version " + u.version;
  if ($("#updateText")) {
    $("#updateText").textContent = updateText(u);
    $("#updateNow").hidden = !u.available;
    $("#updateNow").disabled = ["checking", "downloading"].includes(u.status);
    $("#updateNow").textContent = u.status === "ready" ? "Restart and update" : "Check for updates";
  }
  if (announce) notify(`Polydon ${u.version} is ready.`, "Restart now", () => api.update("install"));
}
$("#updateReady").onclick = () => api.update("install");
api.update().then(showUpdate);

// ---------------------------------------------------------------- controls
let pendingInput;
input.oninput = () => {
  revision++;
  clearTimeout(pendingInput);
  $("#more").hidden = true;
  pendingInput = setTimeout(() => (online() ? search(false) : refresh(false)), online() ? 300 : 60);
};
$("#more").onclick = () => search(true);
sort.onchange = () => (online() ? search(false) : refresh(false));
$(".add").onclick = addFolder;
$("#refresh").onclick = async () => {
  if (online()) return search(false);
  await scan();
  await refresh();
};
$$("[data-win]").forEach((b) => (b.onclick = () => api.window(b.dataset.win)));
for (let id of ["grid", "list"])
  $("#" + id).onclick = () => {
    grid.rows = id === "list";
    area.classList.toggle("rows", grid.rows);
    $("#grid").classList.toggle("active", !grid.rows);
    $("#list").classList.toggle("active", grid.rows);
    grid.columns = 0;
    grid.layout();
  };
const scale = $("#scale");
scale.value = localStorage.scale || 215;
scale.oninput = () => {
  localStorage.scale = scale.value;
  area.classList.remove("enter");
  grid.configure(Number(scale.value), grid.text || 66);
};
grid.configure(Number(scale.value), 66);
$("#help").onclick = () => {
  const table = (rows) => rows.map(([k, v]) => `<div class="keys"><span>${k.split(" ").map((x) => `<kbd>${esc(x)}</kbd>`).join("")}</span>${esc(v)}</div>`).join("");
  open(
    `${heading("Shortcuts and search")}<div class="two"><div><h3>Library</h3>${table([["Ctrl F", "Search"], ["Space", "Open or close preview"], ["← ↑ → ↓", "Move"], ["Ctrl A", "Select all"], ["F", "Favorite"], ["T", "Tag"], ["C", "Add to collection"], ["S", "Find similar"], ["B", "Send to Blender"], ["U", "Send to Unreal"], ["M", "Send to 3ds Max"]])}
    <h3>In the viewer</h3>${table([["1 – 5", "Final, clay, color, normals, UV"], ["W", "Wireframe"], ["R", "Turntable"], ["H", "Reset view"]])}</div>
    <div><h3>Search</h3>${[["oak chair", "Both words"], ["-metal", "Leave out a word"], ["tag:wood", "By tag"], ["color:brown", "By main color"], ["ext:fbx", "By format"], ["kind:material", "By type"], ["res:>=4k", "4K textures and up"], ["size:>50mb", "Large assets"], ["in:kitchen", "By folder name"], ["is:favorite", "Your favorites"]].map(([k, v]) => `<div class="keys"><button class="example" data-q="${esc(k)}">${esc(k)}</button>${v}</div>`).join("")}<p>Combine them freely. Small typos are fine. Save a search with the bookmark in the search box.</p></div></div>`,
  );
  modal.classList.add("medium");
  $$("[data-q]").forEach(
    (b) =>
      (b.onclick = () => {
        modal.close();
        input.value = b.dataset.q;
        go({ type: "all" }, true);
      }),
  );
};
$("#settings").onclick = () => {
  const check = (id, label, text, on) => `<label class="setting"><span><b>${label}</b><small>${text}</small></span><input type="checkbox" id="${id}" ${on ? "checked" : ""}></label>`;
  open(
    `${heading("Preferences")}<h3>Folders</h3><p>Removing a folder from the library leaves its files on disk.</p>${roots.map((r) => `<div class="entry"><span title="${esc(r)}">${esc(r)}</span><button title="Remove folder">${icon("trash-2")}</button></div>`).join("")}
    <h3>Library</h3>${check("watchSet", "Watch folders", "Rescan when files change on disk.", library.settings.watch)}${check("analyseSet", "Read colors from previews", "Needed for color filters and Find similar.", library.settings.analyse)}${check("liveSet", "Live 3D on hover", "Spin assets inside their cards.", library.settings.live !== false)}${btn("clear", "clock-3", "Clear recent history")}
    <h3>Updates</h3>${check("updateSet", "Update automatically", "Download new versions and install them when Polydon closes.", library.settings.update)}<div class="setting"><span><b>Polydon ${esc(update.current || "")}</b><small id="updateText"></small></span><button id="updateNow"></button></div>
    <h3>Blender, Unreal and 3ds Max</h3><p>Drag a card into any of them. Models land in the scene, and materials go onto an object. Hold Shift to drag the original files instead.</p>${check("bridge", "Live drag and drop", "Sets up Blender on the first drop.", localStorage.bridge !== "no")}<p>Restart Blender or 3ds Max once after installing its connector. Unreal needs no install, only two settings that Polydon shows on the first drop.</p><div class="pair">${btn("installConnector", "download", "Blender connector")}${btn("installMax", "download", "3ds Max connector")}${btn("addon", "folder-open", "", "Show connector files")}</div>`,
  );
  showUpdate(update);
  $("#updateNow").onclick = () => api.update(update.status === "ready" ? "install" : "check");
  $("#addon").onclick = () => api.addon();
  $("#installConnector").onclick = () => api.installConnector();
  $("#installMax").onclick = installMax;
  $("#bridge").onchange = (e) => (localStorage.bridge = e.target.checked ? "yes" : "no");
  for (const [id, name] of [["watchSet", "watch"], ["analyseSet", "analyse"], ["liveSet", "live"], ["updateSet", "update"]]) $("#" + id).onchange = async (e) => (library = await api.setting(name, e.target.checked));
  $$(".entry button", modal).forEach((b, i) => {
    const root = roots[i];
    b.onclick = () => removeFolder(root);
  });
  $("#clear").onclick = async () => {
    library = await api.recent(null);
    modal.close();
    if (view.type === "recent") refresh(false);
  };
};
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && closeMenu) {
    e.preventDefault();
    return closeMenu();
  }
  if (e.ctrlKey && e.key === "f" && !modal.open) {
    e.preventDefault();
    input.focus();
    return input.select();
  }
  if (e.target === input) {
    if (["Escape", "Enter"].includes(e.key)) input.blur();
    return;
  }
  if (closeMenu) {
    const all = $$(".menu button:not(:disabled)");
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      all[(all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
    }
    return;
  }
  if (e.target.matches("input:not([type=range]):not([type=checkbox]), select") || (modal.open && !$(".detail"))) return;
  const press = (s) => (e.preventDefault(), $(s)?.click());
  if (e.ctrlKey) {
    if (e.key === "a" && !modal.open && !online()) {
      e.preventDefault();
      selection = new Set(result.ids.keys());
      if (focus < 0) focus = 0;
      marks();
    }
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    return modal.open ? modal.close() : inspect(Math.max(focus, 0));
  }
  if (modal.open) {
    if (e.target.type === "range") return;
    if (e.key === "ArrowRight") return press("#next");
    if (e.key === "ArrowLeft") return press("#prev");
    if (online()) return;
    if (/^[1-5]$/.test(e.key)) return $$("[data-look]")[e.key - 1]?.click();
    const map = { w: "#wire", r: "#spin", h: "#home", b: "#toBlender", u: "#toUnreal", m: "#toMax", s: "#alike", f: "#like" };
    if (map[e.key]) press(map[e.key]);
    return;
  }
  const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: grid.columns, ArrowUp: -grid.columns }[e.key];
  if (move) {
    e.preventDefault();
    if (focus < 0) return select(0);
    const i = focus + move;
    if (i >= 0 && i < total()) {
      if (e.shiftKey) {
        select(i, { shiftKey: true });
        grid.reveal(i);
      } else select(i);
    }
    return;
  }
  if (e.key === "Escape") {
    selection.clear();
    return marks();
  }
  if (online() || !chosen().length) return;
  const run = {
    f: () => favorite(chosen(), !at(focus)?.favorite),
    t: tagDialog,
    c: () => collectMenu((grid.cards.get(focus) || scroller).getBoundingClientRect()),
    b: () => sendBlender(),
    u: () => sendUnreal(),
    m: () => sendMax(),
    s: () => at(focus) && similar(at(focus)),
  }[e.key];
  if (run) {
    e.preventDefault();
    run();
  }
});
draw();
(async () => {
  onlineBar();
  const b = await api.boot();
  ({ roots, library, counts } = b);
  if (!library.migrated) library = await api.migrate({ favorites: stored("favorites"), recent: stored("recent") });
  // Show the saved library right away, then check the disk for changes.
  if (counts.total) await refresh(false);
  else chrome();
  const before = counts.total,
    r = await scan();
  await refresh(!!before && !r.changed);
})();
