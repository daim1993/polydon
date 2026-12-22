// Favorites, tags, collections, saved searches and settings in one JSON file.
const fs = require("fs");
function read(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // Keep the damaged file for recovery instead of overwriting it.
    fs.copyFileSync(file, file + ".damaged");
    return fallback;
  }
}
function write(file, value) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(value));
  fs.renameSync(file + ".tmp", file);
}
const object = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const clean = (s, max = 60) => String(s).trim().replace(/\s+/g, " ").slice(0, max);
class Store {
  constructor(file, onChange) {
    this.file = file;
    this.onChange = onChange;
    const d = object(read(file, {}));
    const lists = (o) =>
      Object.fromEntries(Object.entries(object(o)).map(([k, v]) => [k, list(v)]));
    this.data = {
      favorites: list(d.favorites),
      recent: list(d.recent),
      tags: lists(d.tags),
      collections: lists(d.collections),
      searches: Object.fromEntries(
        Object.entries(object(d.searches)).filter(([, q]) => typeof q === "string"),
      ),
      settings: { watch: true, analyse: true, update: true, ...object(d.settings) },
      migrated: !!d.migrated,
    };
  }
  get meta() {
    const { favorites, recent, tags, collections } = this.data;
    return { favorites, recent, tags, collections };
  }
  async save() {
    write(this.file, this.data);
    await this.onChange(this.meta);
  }
  favorite(keys, on) {
    const all = new Set(this.data.favorites);
    for (const k of list(keys)) on ? all.add(k) : all.delete(k);
    this.data.favorites = [...all];
    return this.save();
  }
  tag(keys, add, remove) {
    add = list(add).map((t) => clean(t, 40).toLowerCase()).filter(Boolean);
    remove = new Set(list(remove));
    for (const k of list(keys)) {
      const tags = new Set([...(this.data.tags[k] || []), ...add].filter((t) => !remove.has(t)));
      if (tags.size) this.data.tags[k] = [...tags].sort();
      else delete this.data.tags[k];
    }
    return this.save();
  }
  collection(name, op, value) {
    const all = this.data.collections;
    name = clean(name);
    if (!name) throw Error("Name the collection");
    if (op === "add") all[name] = [...new Set([...(all[name] || []), ...list(value)])];
    else if (!Object.hasOwn(all, name)) throw Error("Collection not found");
    else if (op === "take") all[name] = all[name].filter((k) => !list(value).includes(k));
    else if (op === "delete") delete all[name];
    else if (op === "rename") {
      const to = clean(value);
      if (!to || Object.hasOwn(all, to)) throw Error("That name is taken");
      this.data.collections = Object.fromEntries(
        Object.entries(all).map(([k, v]) => [k === name ? to : k, v]),
      );
    }
    return this.save();
  }
  search(name, q) {
    name = clean(name);
    if (q === null) delete this.data.searches[name];
    else if (name) this.data.searches[name] = String(q).slice(0, 300);
    return this.save();
  }
  recent(key) {
    this.data.recent = key
      ? [key, ...this.data.recent.filter((k) => k !== key)].slice(0, 200)
      : [];
    return this.save();
  }
  setting(name, value) {
    this.data.settings[name] = value;
    return this.save();
  }
  // Version 1 kept favorites and history in the window's own storage.
  migrate({ favorites, recent }) {
    if (this.data.migrated) return;
    this.data.favorites = [...new Set([...this.data.favorites, ...list(favorites)])];
    this.data.recent = [...new Set([...this.data.recent, ...list(recent)])].slice(0, 200);
    this.data.migrated = true;
    return this.save();
  }
}
module.exports = { Store, read, write };
