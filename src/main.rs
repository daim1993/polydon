use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{self, BufRead},
    path::{Path, PathBuf},
    sync::LazyLock,
};
#[derive(Serialize, Debug)]
struct File {
    path: PathBuf,
    role: String,
    size: u64,
    ext: String,
}
#[derive(Serialize, Default, Debug)]
struct Asset {
    root: PathBuf,
    name: String,
    kind: String,
    files: Vec<File>,
    preview: Option<PathBuf>,
    modified: u64,
    #[serde(skip)]
    search: String,
}
static CHANNEL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(?:^|[ ._-]+)(base[ _-]?colou?r|colou?r|diffuse|diff|albedo|alb|col|normal(?:[ _-]?(?:gl|dx|opengl|directx))?|nor(?:_gl|_dx)?|nrm|roughness|rough|rgh|glossiness|gloss|metallic|metalness|metal|mtl|ao_roughness|ao|ambient[ _-]?occlusion|arm|orm|height|displacement|disp|bump|opacity|alpha|emission|emissive|preview|thumbnail|thumb|render)$").unwrap()
});
static RES: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)[ ._-]+(?:[0-9]+k|512|1024|2048|4096|8192|16bit|8bit|jpg|png|var[0-9]+)$")
        .unwrap()
});
fn identify(stem: &str, ext: &str) -> Option<(String, &'static str)> {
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
fn scan(
    dir: &Path,
    root: &Path,
    assets: &mut Vec<Asset>,
    seen: &mut HashSet<PathBuf>,
    errors: &mut usize,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        *errors += 1;
        return;
    };
    let mut groups = BTreeMap::new();
    let mut children = vec![];
    let mut sidecars = vec![];
    for e in entries.flatten() {
        let path = e.path();
        let Ok(t) = e.file_type() else { continue };
        if t.is_dir() {
            if !e.file_name().to_string_lossy().ends_with(".pending") {
                children.push(path)
            }
            continue;
        }
        if !t.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        if ext == "bin" || ext == "mtl" {
            sidecars.push(path);
            continue;
        }
        let Some((mut key, role)) = identify(
            &path.file_stem().unwrap_or_default().to_string_lossy(),
            &ext,
        ) else {
            continue;
        };
        if key.is_empty() {
            key = dir
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase()
        }
        let a = groups.entry(key.clone()).or_insert_with(|| Asset {
            root: root.to_owned(),
            name: key.replace(['_', '-'], " "),
            ..Default::default()
        });
        if role == "Preview" {
            a.preview = Some(path);
            continue;
        }
        let Ok(meta) = e.metadata() else { continue };
        a.modified = a.modified.max(
            meta.modified()
                .ok()
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs()),
        );
        a.files.push(File {
            path,
            role: role.into(),
            ext,
            size: meta.len(),
        })
    }
    for path in sidecars {
        if let Some((key, _)) = identify(
            &path.file_stem().unwrap_or_default().to_string_lossy(),
            "obj",
        ) {
            if let Some(a) = groups.get_mut(&key) {
                if a.files.iter().any(|f| f.role == "Model") {
                    a.files.push(File {
                        size: path.metadata().map(|m| m.len()).unwrap_or(0),
                        role: "Dependency".into(),
                        ext: path.extension().unwrap().to_string_lossy().into(),
                        path,
                    })
                }
            }
        }
    }
    let start = assets.len();
    for mut a in groups.into_values() {
        a.files.sort_by_key(|f| match f.role.as_str() {
            "Model" | "HDRI" => 0,
            "Base Color" => 1,
            "Image" => 2,
            _ => 3,
        });
        let Some(first) = a.files.first() else {
            continue;
        };
        if !seen.insert(first.path.clone()) {
            continue;
        }
        a.kind = match first.role.as_str() {
            "Model" => "Models",
            "HDRI" => "HDRIs",
            _ => "Materials",
        }
        .into();
        if a.kind == "Models" && a.preview.is_none() {
            a.preview = a
                .files
                .iter()
                .find(|f| f.role == "Image")
                .map(|f| f.path.clone())
        }
        assets.push(a)
    }
    let end = assets.len();
    for child in children {
        let offset = assets.len();
        scan(&child, root, assets, seen, errors);
        if matches!(
            child
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase()
                .as_str(),
            "textures" | "maps" | "materials" | "texture"
        ) {
            let mut i = offset;
            while i < assets.len() {
                let n = &assets[i].name;
                let models: Vec<_> = (start..end)
                    .filter(|&j| assets[j].kind == "Models")
                    .collect();
                if let Some(&j) = models
                    .iter()
                    .find(|&&j| models.len() == 1 || n.starts_with(&assets[j].name))
                {
                    if assets[i].kind == "Materials" {
                        let sub = assets.remove(i);
                        assets[j].files.extend(sub.files);
                        continue;
                    }
                }
                i += 1
            }
        }
    }
    // Sketchfab's glTF archives commonly use the generic name scene.gltf.
    if dir
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .starts_with("sketchfab-")
    {
        let path = dir.join("Polydon-Credits.txt");
        if let Ok(meta) = path.symlink_metadata() {
            if meta.is_file() && meta.len() < 65536 {
                if let Ok(text) = fs::read_to_string(&path) {
                    for model in assets[start..].iter_mut().filter(|a| a.kind == "Models") {
                        if let Some(title) = text.lines().next().filter(|s| !s.trim().is_empty()) {
                            model.name = title.to_owned();
                        }
                        model.files.push(File {
                            path: path.clone(),
                            role: "Credits".into(),
                            size: meta.len(),
                            ext: "txt".into(),
                        });
                    }
                }
            }
        }
    }
}
fn main() {
    let mut assets = vec![];
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(req) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(roots) = req["roots"].as_array() {
            assets.clear();
            let mut seen = HashSet::new();
            let mut errors = 0;
            for s in roots.iter().filter_map(Value::as_str) {
                let root = Path::new(s);
                scan(root, root, &mut assets, &mut seen, &mut errors)
            }
            for a in &mut assets {
                a.search = format!(
                    "{} {} {}",
                    a.name,
                    a.kind,
                    a.files
                        .iter()
                        .map(|f| f.path.to_string_lossy())
                        .collect::<Vec<_>>()
                        .join(" ")
                )
                .to_lowercase()
            }
            println!("{}", json!({"assets":assets,"errors":errors}))
        } else {
            let q = req["q"].as_str().unwrap_or("").to_lowercase();
            let ids: Vec<_> = assets
                .iter()
                .enumerate()
                .filter(|(_, a)| q.split_whitespace().all(|w| a.search.contains(w)))
                .map(|(i, _)| i)
                .collect();
            println!("{}", json!(ids))
        }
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
