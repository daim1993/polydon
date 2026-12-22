//! Folder scanning: turns loose files into grouped assets.
use rayon::prelude::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, collections::HashMap, fs, path::Path, sync::LazyLock};
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct File {
    pub path: String,
    pub role: String,
    pub size: u64,
    pub ext: String,
}
#[derive(Serialize, Deserialize, Default, Debug, Clone, PartialEq)]
pub struct Asset {
    pub root: String,
    pub name: String,
    pub slug: String,
    pub kind: String,
    pub files: Vec<File>,
    pub preview: Option<String>,
    /// Image used for the card. Models without a preview are rendered in 3D instead.
    pub image: Option<String>,
    pub modified: u64,
    pub size: u64,
    /// Texture resolution in K, taken from file names. 0 when unknown.
    pub res: u32,
    /// Tags from the bundled catalog.
    pub auto: Vec<String>,
    #[serde(skip)]
    pub search: String,
    #[serde(skip)]
    pub lname: String,
}
impl Asset {
    pub fn key(&self) -> &str {
        &self.files[0].path
    }
    pub fn prepare(&mut self) {
        self.lname = self.name.to_lowercase();
        self.search = self.lname.clone();
        for part in self.auto.iter().chain(self.files.iter().map(|f| &f.path)) {
            self.search.push(' ');
            self.search.push_str(&part.to_lowercase());
        }
    }
}
#[derive(Default)]
pub struct Context {
    pub errors: AtomicUsize,
    pub found: AtomicUsize,
    pub catalog: HashMap<String, Vec<String>>,
}
static CHANNEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[ ._-]+)(base[ _-]?colou?r|colou?r|diffuse|diff|albedo|alb|col|normal(?:[ _-]?(?:gl|dx|opengl|directx))?|nor(?:_gl|_dx)?|nrm|roughness|rough|rgh|glossiness|gloss|metallic|metalness|metal|mtl|ao_roughness|ao|ambient[ _-]?occlusion|arm|orm|height|displacement|disp|bump|opacity|alpha|emission|emissive|preview|thumbnail|thumb|render)$").unwrap()
});
static RES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)[ ._-]+(?:[0-9]+k|512|1024|2048|4096|8192|16bit|8bit|jpg|png|var[0-9]+)$")
        .unwrap()
});
pub fn identify(stem: &str, ext: &str) -> Option<(String, &'static str)> {
    let mut name = stem.to_lowercase();
    let mut role = match ext {
        "fbx" | "obj" | "gltf" | "glb" | "blend" | "stl" | "ply" | "dae" | "abc" | "usd"
        | "usdz" | "usda" | "usdc" | "3ds" | "max" | "c4d" | "skp" => "Model",
        "hdr" | "exr" => "HDRI",
        "jpg" | "jpeg" | "png" | "webp" | "tga" | "tiff" | "tif" | "bmp" | "avif" => "Image",
        _ => return None,
    };
    loop {
        if let Some(m) = RES.find(&name) {
            name.truncate(m.start());
            continue;
        }
        if role == "Image" || ext == "exr" && role == "HDRI" {
            if let Some(c) = CHANNEL.captures(&name) {
                role = match &c[1] {
                    "preview" | "thumbnail" | "thumb" | "render" => "Preview",
                    "roughness" | "rough" | "rgh" => "Roughness",
                    "glossiness" | "gloss" => "Gloss",
                    "metallic" | "metalness" | "metal" | "mtl" => "Metallic",
                    "arm" | "orm" | "ao_roughness" => "Packed",
                    "ao" | "ambientocclusion" | "ambient_occlusion" | "ambient occlusion"
                    | "ambient-occlusion" => "AO",
                    "height" | "displacement" | "disp" | "bump" => "Height",
                    "opacity" | "alpha" => "Alpha",
                    "emission" | "emissive" => "Emission",
                    v if v.starts_with('n') => "Normal",
                    _ => "Base Color",
                };
                name.truncate(c.get(0).unwrap().start());
                continue;
            }
        }
        break;
    }
    Some((name, role))
}

static KRES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)(?:^|[ ._-])([0-9]{1,2})k(?:[ ._-]|$)").unwrap());
static PRES: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:^|[ ._-])(1024|2048|4096|8192)(?:[ ._-]|$)").unwrap());
fn resolution(stem: &str) -> u32 {
    if let Some(c) = KRES.captures(stem) {
        return c[1].parse().unwrap_or(0);
    }
    PRES.captures(stem)
        .map_or(0, |c| c[1].parse::<u32>().unwrap_or(0) / 1024)
}
fn stem(path: &Path) -> String {
    path.file_stem().unwrap_or_default().to_string_lossy().into()
}
fn leaf(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().to_lowercase()
}
fn finish(a: &mut Asset, ctx: &Context) {
    a.size = a.files.iter().map(|f| f.size).sum();
    a.res = a
        .files
        .iter()
        .map(|f| resolution(&stem(Path::new(&f.path))))
        .max()
        .unwrap_or(0);
    a.image = a.preview.clone().or_else(|| {
        (a.kind == "Materials")
            .then(|| a.files.iter().find(|f| matches!(f.role.as_str(), "Base Color" | "Image")))
            .flatten()
            .map(|f| f.path.clone())
    });
    let parent = Path::new(a.key()).parent().map(leaf).unwrap_or_default();
    if let Some(tags) = ctx.catalog.get(&a.slug).or_else(|| ctx.catalog.get(&parent)) {
        a.auto = tags.clone();
    }
    a.prepare();
}

pub fn scan(dir: &Path, root: &str, ctx: &Context) -> Vec<Asset> {
    let mut assets = walk(dir, root, ctx);
    assets.par_iter_mut().for_each(|a| finish(a, ctx));
    assets
}
fn walk(dir: &Path, root: &str, ctx: &Context) -> Vec<Asset> {
    let Ok(entries) = fs::read_dir(dir) else {
        ctx.errors.fetch_add(1, Ordering::Relaxed);
        return vec![];
    };
    let mut groups: BTreeMap<String, Asset> = BTreeMap::new();
    let mut children = vec![];
    let mut sidecars = vec![];
    for e in entries.flatten() {
        let path = e.path();
        let Ok(t) = e.file_type() else { continue };
        if t.is_dir() {
            let name = e.file_name().to_string_lossy().to_lowercase();
            if !name.ends_with(".pending") && !matches!(name.as_str(), ".git" | "node_modules" | "$recycle.bin") {
                children.push(path)
            }
            continue;
        }
        // A name that is not valid Unicode can't be sent to the interface.
        let (true, Some(text)) = (t.is_file(), path.to_str().map(str::to_owned)) else {
            continue;
        };
        let ext = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
        if ext == "bin" || ext == "mtl" {
            sidecars.push((path, text, ext));
            continue;
        }
        let Some((mut key, role)) = identify(&stem(&path), &ext) else {
            continue;
        };
        if key.is_empty() {
            key = leaf(dir)
        }
        let a = groups.entry(key.clone()).or_insert_with(|| Asset {
            root: root.to_owned(),
            name: key.replace(['_', '-'], " "),
            slug: key,
            ..Default::default()
        });
        if role == "Preview" {
            a.preview = Some(text);
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        a.modified = a.modified.max(
            meta.modified()
                .ok()
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs()),
        );
        a.files.push(File { path: text, role: role.into(), ext, size: meta.len() })
    }
    for (path, text, ext) in sidecars {
        let Some((key, _)) = identify(&stem(&path), "obj") else { continue };
        if let Some(a) = groups.get_mut(&key) {
            if a.files.iter().any(|f| f.role == "Model") {
                a.files.push(File {
                    size: path.metadata().map(|m| m.len()).unwrap_or(0),
                    role: "Dependency".into(),
                    ext,
                    path: text,
                })
            }
        }
    }
    let mut assets = vec![];
    for mut a in groups.into_values() {
        a.files.sort_by(|a, b| {
            let rank = |f: &File| match f.role.as_str() {
                "Model" | "HDRI" => 0,
                "Base Color" => 1,
                "Image" => 2,
                _ => 3,
            };
            rank(a).cmp(&rank(b)).then_with(|| a.path.cmp(&b.path))
        });
        let Some(first) = a.files.first() else { continue };
        a.kind = match first.role.as_str() {
            "Model" => "Models",
            "HDRI" => "HDRIs",
            _ => "Materials",
        }
        .into();
        if a.kind == "Models" && a.preview.is_none() {
            a.preview = a.files.iter().find(|f| f.role == "Image").map(|f| f.path.clone())
        }
        assets.push(a)
    }
    ctx.found.fetch_add(assets.len(), Ordering::Relaxed);
    children.sort();
    let scanned: Vec<_> = children.par_iter().map(|c| walk(c, root, ctx)).collect();
    let models: Vec<usize> = (0..assets.len()).filter(|&i| assets[i].kind == "Models").collect();
    let mut nested = vec![];
    for (child, found) in children.iter().zip(scanned) {
        let textures = matches!(leaf(child).as_str(), "textures" | "maps" | "materials" | "texture");
        for sub in found {
            // The longest matching name wins, so chair_big_diff goes to chair_big and not chair.
            let owner = (textures && sub.kind == "Materials")
                .then(|| {
                    if models.len() == 1 {
                        return Some(models[0]);
                    }
                    models
                        .iter()
                        .copied()
                        .filter(|&j| sub.name.starts_with(&assets[j].name))
                        .max_by_key(|&j| assets[j].name.len())
                })
                .flatten();
            match owner {
                Some(j) => assets[j].files.extend(sub.files),
                None => nested.push(sub),
            }
        }
    }
    assets.extend(nested);
    // Sketchfab's glTF archives commonly use the generic name scene.gltf.
    if leaf(dir).starts_with("sketchfab-") {
        credits(dir, &mut assets);
    }
    assets
}
fn credits(dir: &Path, assets: &mut [Asset]) {
    let path = dir.join("Polydon-Credits.txt");
    let Ok(meta) = path.symlink_metadata() else { return };
    if !meta.is_file() || meta.len() >= 65536 {
        return;
    }
    let (Ok(text), Some(file)) = (fs::read_to_string(&path), path.to_str()) else {
        return;
    };
    for model in assets.iter_mut().filter(|a| a.kind == "Models") {
        if let Some(title) = text.lines().next().filter(|s| !s.trim().is_empty()) {
            model.name = title.to_owned();
        }
        model.files.push(File {
            path: file.to_owned(),
            role: "Credits".into(),
            size: meta.len(),
            ext: "txt".into(),
        });
    }
}
#[test]
fn grouping() {
    for (file, role) in [
        ("Oak_BaseColor_4K", "Base Color"),
        ("Oak_2k_nor_gl", "Normal"),
        ("Oak_AO_roughness", "Packed"),
        ("Oak_Metallic", "Metallic"),
        ("Oak_preview", "Preview"),
    ] {
        assert_eq!(identify(file, "png"), Some(("oak".into(), role)))
    }
    assert!(identify("random", "exe").is_none())
}
#[test]
fn resolutions() {
    for (name, k) in [("Oak_BaseColor_4K", 4), ("oak_16k_diff", 16), ("oak_2048_rough", 2), ("oak", 0), ("item_1024", 1)] {
        assert_eq!(resolution(name), k, "{name}")
    }
}
#[test]
fn textures_follow_the_longest_model_name() {
    let dir = std::env::temp_dir().join(format!("polydon-scan-{}", std::process::id()));
    fs::create_dir_all(dir.join("textures")).unwrap();
    for f in ["chair.obj", "chair_big.obj", "textures/chair_diff.png", "textures/chair_big_diff.png"] {
        fs::write(dir.join(f), "x").unwrap();
    }
    let found = scan(&dir, dir.to_str().unwrap(), &Context::default());
    fs::remove_dir_all(&dir).unwrap();
    assert_eq!(found.len(), 2);
    for a in found {
        assert_eq!(a.files.len(), 2, "{a:?}");
        assert!(a.files[1].path.contains(&format!("{}_diff", a.slug)));
    }
}
