//! Polydon's index. Reads one JSON request per line and answers with the same id.
mod query;
mod scan;
use query::{Library, Look, Looks, Meta, Query};
use rayon::prelude::*;
use scan::{Asset, Context};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{self, BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc, Mutex, RwLock},
    thread,
    time::{Duration, Instant},
};
use xxhash_rust::xxh3::Xxh3;

#[derive(Default)]
struct Index {
    generation: u64,
    assets: Vec<Asset>,
    by_key: HashMap<String, u32>,
}
#[derive(Default)]
struct State {
    index: RwLock<Arc<Index>>,
    meta: RwLock<Meta>,
    looks: RwLock<Looks>,
    order: RwLock<HashMap<String, usize>>,
    catalog: RwLock<HashMap<String, Vec<String>>>,
    duplicates: RwLock<Vec<Vec<String>>>,
    cache: RwLock<Option<PathBuf>>,
    scanning: Mutex<()>,
    cloud: Mutex<HashSet<String>>,
}
fn send(value: &Value) {
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{value}");
    let _ = out.flush();
}
fn store<T: serde::Serialize>(path: &Path, value: &T) -> io::Result<()> {
    let temp = path.with_extension("tmp");
    let mut out = BufWriter::new(fs::File::create(&temp)?);
    serde_json::to_writer(&mut out, value)?;
    out.into_inner()?.sync_all()?;
    fs::rename(temp, path)
}
fn load<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_reader(BufReader::new(fs::File::open(path).ok()?)).ok()
}
fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str).map(Into::into).collect()
}
fn scan_all(roots: &[String], ctx: &Context) -> Vec<Asset> {
    let mut seen = HashSet::new();
    let mut assets: Vec<_> =
        roots.par_iter().map(|r| scan::scan(Path::new(r), r, ctx)).collect::<Vec<_>>().into_iter().flatten().collect();
    assets.retain(|a| seen.insert(a.key().to_owned()));
    assets
}
impl State {
    fn install(&self, assets: Vec<Asset>) -> (u64, bool) {
        let mut slot = self.index.write().unwrap();
        if slot.generation > 0 && slot.assets == assets {
            return (slot.generation, false);
        }
        let by_key = assets.iter().enumerate().map(|(i, a)| (a.key().to_owned(), i as u32)).collect();
        let generation = slot.generation + 1;
        *slot = Arc::new(Index { generation, assets, by_key });
        (generation, true)
    }
    fn file(&self, name: &str) -> Option<PathBuf> {
        self.cache.read().unwrap().as_ref().map(|d| d.join(name))
    }
    /// Opens the saved index so the library shows before the first scan ends.
    fn start(&self, req: &Value) -> Value {
        *self.cache.write().unwrap() = req["cache"].as_str().map(PathBuf::from);
        *self.catalog.write().unwrap() = serde_json::from_value(req["catalog"].clone()).unwrap_or_default();
        *self.order.write().unwrap() = strings(&req["order"]).into_iter().enumerate().map(|(i, s)| (s, i)).collect();
        if let Some(looks) = self.file("looks.json").and_then(|f| load(&f)) {
            *self.looks.write().unwrap() = looks
        }
        let roots: HashSet<_> = strings(&req["roots"]).into_iter().collect();
        if let Some(mut assets) = self.file("index.json").and_then(|f| load::<Vec<Asset>>(&f)) {
            assets.retain(|a| !a.files.is_empty() && roots.contains(&a.root));
            assets.par_iter_mut().for_each(Asset::prepare);
            if !assets.is_empty() {
                self.install(assets);
            }
        }
        json!({"count":self.index.read().unwrap().assets.len()})
    }
    fn scan(&self, roots: Vec<String>) -> Value {
        let _one = self.scanning.lock().unwrap();
        let began = Instant::now();
        let ctx = Context { catalog: self.catalog.read().unwrap().clone(), ..Default::default() };
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        let assets = thread::scope(|s| {
            let ctx = &ctx;
            s.spawn(move || {
                while rx.recv_timeout(Duration::from_millis(250)) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                    send(&json!({"event":"progress","count":ctx.found.load(Ordering::Relaxed)}))
                }
            });
            let assets = scan_all(&roots, ctx);
            drop(tx);
            assets
        });
        let (generation, changed) = self.install(assets);
        let index = self.index.read().unwrap().clone();
        if changed {
            if let Some(path) = self.file("index.json") {
                if let Err(e) = store(&path, &index.assets) {
                    eprintln!("Could not save the index: {e}")
                }
            }
        }
        json!({"count":index.assets.len(),"errors":ctx.errors.load(Ordering::Relaxed),"generation":generation,
            "changed":changed,"ms":began.elapsed().as_millis() as u64})
    }
    fn with<T>(&self, f: impl FnOnce(&Index, &Library) -> T) -> T {
        let index = self.index.read().unwrap().clone();
        let (meta, looks) = (self.meta.read().unwrap(), self.looks.read().unwrap());
        let (order, duplicates) = (self.order.read().unwrap(), self.duplicates.read().unwrap());
        f(
            &index,
            &Library {
                assets: &index.assets,
                by_key: &index.by_key,
                meta: &meta,
                looks: &looks,
                order: &order,
                duplicates: &duplicates,
            },
        )
    }
    fn describe(lib: &Library, i: usize) -> Value {
        let a = &lib.assets[i];
        let key = a.key();
        let mut v = json!(a);
        v["key"] = key.into();
        v["favorite"] = lib.meta.favorites.contains(key).into();
        v["tags"] = json!(lib.meta.tags.get(key).cloned().unwrap_or_default());
        v["hex"] = json!(lib.looks.get(key).map(|l| &l.hex));
        v
    }
    fn assets(&self, req: &Value) -> Value {
        self.with(|index, lib| {
            if req["generation"].as_u64() != Some(index.generation) {
                return json!({"stale":true});
            }
            let ids = req["ids"].as_array().into_iter().flatten().filter_map(Value::as_u64);
            let list: Vec<_> =
                ids.filter(|&i| (i as usize) < lib.assets.len()).map(|i| Self::describe(lib, i as usize)).collect();
            json!({"assets":list})
        })
    }
    fn get(&self, keys: &[String]) -> Value {
        self.with(|_, lib| {
            json!({"assets":keys.iter().filter_map(|k| lib.by_key.get(k)).map(|&i| Self::describe(lib, i as usize)).collect::<Vec<_>>()})
        })
    }
    fn counts(&self) -> Value {
        self.with(|index, lib| {
            let mut roots = HashMap::<&str, u32>::new();
            for a in lib.assets {
                *roots.entry(&a.root).or_default() += 1
            }
            let present = |k: &&String| lib.by_key.contains_key(*k);
            let collections: HashMap<_, _> =
                lib.meta.collections.iter().map(|(n, l)| (n, l.iter().filter(present).count())).collect();
            json!({"total":lib.assets.len(),"generation":index.generation,"roots":roots,
                "favorites":lib.meta.favorites.iter().filter(present).count(),"collections":collections})
        })
    }
    /// Finds files with identical contents: same size, then same ends, then same full hash.
    fn find_duplicates(&self) -> Value {
        let began = Instant::now();
        let index = self.index.read().unwrap().clone();
        let mut sizes = HashMap::<(u64, u64, &str), Vec<&Asset>>::new();
        for a in &index.assets {
            let f = &a.files[0];
            if f.size > 0 {
                sizes.entry((f.size, a.size, &f.ext)).or_default().push(a)
            }
        }
        let skipped = std::sync::atomic::AtomicUsize::new(0);
        let mut groups: Vec<Vec<&Asset>> = sizes
            .into_values()
            .filter(|g| g.len() > 1)
            .collect::<Vec<_>>()
            .into_par_iter()
            .flat_map(|g| {
                let split = |g: Vec<_>, full| {
                    let mut by = HashMap::<u128, Vec<&Asset>>::new();
                    for a in g {
                        match digest(Path::new(Asset::key(a)), full) {
                            Some(h) => by.entry(h).or_default().push(a),
                            None => {
                                skipped.fetch_add(1, Ordering::Relaxed);
                            }
                        }
                    }
                    by.into_values().filter(|g| g.len() > 1).collect::<Vec<_>>()
                };
                split(g, false).into_iter().flat_map(|g| split(g, true)).collect::<Vec<_>>()
            })
            .collect();
        groups.sort_by_key(|g| std::cmp::Reverse((g[0].files[0].size * (g.len() as u64 - 1), g[0].key())));
        let wasted: u64 = groups.iter().map(|g| g[0].files[0].size * (g.len() as u64 - 1)).sum();
        let keys: Vec<Vec<String>> = groups.iter().map(|g| g.iter().map(|a| a.key().to_owned()).collect()).collect();
        let result = json!({"groups":keys.len(),"copies":keys.iter().map(|g| g.len() - 1).sum::<usize>(),
            "wasted":wasted,"skipped":skipped.load(Ordering::Relaxed),"ms":began.elapsed().as_millis() as u64});
        *self.duplicates.write().unwrap() = keys;
        result
    }
    /// Images that have not been analysed yet. Cloud placeholders stay in the cloud.
    fn pending(&self, limit: usize) -> Value {
        self.with(|_, lib| {
            let mut cloud = self.cloud.lock().unwrap();
            let (mut list, mut left) = (vec![], 0);
            for a in lib.assets {
                let Some(image) = &a.image else { continue };
                if lib.looks.get(a.key()).is_some_and(|l| l.stamp == a.modified) || cloud.contains(image) {
                    continue;
                }
                if list.len() == limit {
                    left += 1
                } else if fs::metadata(image).is_ok_and(|m| online_only(&m)) {
                    cloud.insert(image.clone());
                } else {
                    list.push(json!({"key":a.key(),"image":image,"stamp":a.modified}))
                }
            }
            json!({"list":list,"left":left})
        })
    }
    fn answer(&self, req: &Value) -> Value {
        match req["cmd"].as_str().unwrap_or_default() {
            "start" => self.start(req),
            "scan" => self.scan(strings(&req["roots"])),
            "meta" => {
                *self.meta.write().unwrap() = Meta::deserialize_or_default(&req["meta"]);
                json!({})
            }
            "query" => {
                let began = Instant::now();
                let query: Query = serde_json::from_value(req["query"].clone()).unwrap_or_default();
                let mut r = self.with(|index, lib| {
                    let mut r = lib.run(&query);
                    r["generation"] = index.generation.into();
                    r
                });
                r["ms"] = json!(began.elapsed().as_micros() as f64 / 1000.0);
                r
            }
            "assets" => self.assets(req),
            "get" => self.get(&strings(&req["keys"])),
            "counts" => self.counts(),
            "duplicates" => self.find_duplicates(),
            "pending" => self.pending(req["limit"].as_u64().unwrap_or(32) as usize),
            "look" => {
                let items: HashMap<String, Look> = serde_json::from_value(req["items"].clone()).unwrap_or_default();
                self.looks.write().unwrap().extend(items);
                json!({})
            }
            "save" => {
                let index = self.index.read().unwrap().clone();
                let mut looks = self.looks.write().unwrap();
                if !index.assets.is_empty() {
                    looks.retain(|k, _| index.by_key.contains_key(k));
                }
                let ok = self.file("looks.json").is_some_and(|f| store(&f, &*looks).is_ok());
                json!({"saved":ok})
            }
            other => json!({"error":format!("Unknown command {other}")}),
        }
    }
}
trait OrDefault: Sized {
    fn deserialize_or_default(v: &Value) -> Self;
}
impl OrDefault for Meta {
    fn deserialize_or_default(v: &Value) -> Self {
        serde_json::from_value(v.clone()).unwrap_or_default()
    }
}
/// Reading a cloud placeholder would download it, so those are skipped.
#[cfg(windows)]
fn online_only(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes() & (0x1000 | 0x40000 | 0x400000) != 0
}
#[cfg(not(windows))]
fn online_only(_: &fs::Metadata) -> bool {
    false
}
fn digest(path: &Path, full: bool) -> Option<u128> {
    const EDGE: u64 = 65536;
    if online_only(&fs::metadata(path).ok()?) {
        return None;
    }
    let mut file = fs::File::open(path).ok()?;
    let mut hash = Xxh3::new();
    let mut buffer = vec![0; if full { 1 << 20 } else { EDGE as usize }];
    if full {
        loop {
            match file.read(&mut buffer).ok()? {
                0 => break,
                n => hash.update(&buffer[..n]),
            }
        }
    } else {
        let size = file.metadata().ok()?.len();
        for start in [0, size.saturating_sub(EDGE)] {
            file.seek(SeekFrom::Start(start)).ok()?;
            buffer.clear();
            Read::by_ref(&mut file).take(EDGE).read_to_end(&mut buffer).ok()?;
            hash.update(&buffer);
        }
    }
    Some(hash.digest128())
}
fn main() {
    let state = Arc::new(State::default());
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(req) = serde_json::from_str::<Value>(&line) else { continue };
        // One-shot form used by the command line scripts.
        if req["cmd"].is_null() {
            let ctx = Context::default();
            let assets = scan_all(&strings(&req["roots"]), &ctx);
            send(&json!({"assets":assets,"errors":ctx.errors.load(Ordering::Relaxed)}));
            continue;
        }
        let state = state.clone();
        let slow = matches!(req["cmd"].as_str(), Some("scan" | "duplicates"));
        let work = move || {
            let mut r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| state.answer(&req)))
                .unwrap_or_else(|_| json!({"error":"Index error"}));
            r["id"] = req["id"].clone();
            send(&r)
        };
        // Long jobs run aside so search keeps answering.
        if slow {
            thread::spawn(work);
        } else {
            work()
        }
    }
}
