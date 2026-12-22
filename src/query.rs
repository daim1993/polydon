//! Search language, filters, facets and ranking.
use crate::scan::Asset;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Meta {
    pub favorites: HashSet<String>,
    pub tags: HashMap<String, Vec<String>>,
    pub collections: HashMap<String, Vec<String>>,
    pub recent: Vec<String>,
}
#[derive(Serialize, Deserialize, Clone)]
pub struct Look {
    pub stamp: u64,
    pub v: Vec<u8>,
    pub hex: Vec<String>,
    pub colors: Vec<String>,
}
pub type Looks = HashMap<String, Look>;

#[derive(Debug, PartialEq)]
enum Test {
    Text(String),
    Tag(String),
    Ext(String),
    Kind(String),
    Folder(String),
    Color(String),
    Res(char, u64),
    Size(char, u64),
    Favorite,
    Untagged,
}
#[derive(Debug, PartialEq)]
pub struct Term {
    not: bool,
    test: Test,
}
fn compare(op: char, a: u64, b: u64) -> bool {
    match op {
        '>' => a > b,
        '<' => a < b,
        'g' => a >= b,
        'l' => a <= b,
        _ => a == b,
    }
}
fn number(s: &str) -> Option<(char, u64)> {
    let (op, rest) = if let Some(r) = s.strip_prefix(">=") {
        ('g', r)
    } else if let Some(r) = s.strip_prefix("<=") {
        ('l', r)
    } else if s.starts_with(['>', '<']) {
        (s.chars().next()?, &s[1..])
    } else {
        ('=', s)
    };
    let digits = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
    let unit = match &rest[digits..] {
        "gb" | "g" => 1073741824.0,
        "mb" | "m" => 1048576.0,
        "kb" => 1024.0,
        "" | "k" | "b" => 1.0,
        _ => return None,
    };
    Some((op, (rest[..digits].parse::<f64>().ok()? * unit) as u64))
}
pub fn parse(q: &str) -> Vec<Term> {
    let mut words = vec![];
    let (mut word, mut quoted) = (String::new(), false);
    for c in q.to_lowercase().chars() {
        if c == '"' {
            quoted = !quoted
        } else if c.is_whitespace() && !quoted {
            words.push(std::mem::take(&mut word))
        } else {
            word.push(c)
        }
    }
    words.push(word);
    let mut out = vec![];
    for w in words {
        let (not, w) = match w.strip_prefix('-') {
            Some(r) if !r.is_empty() => (true, r),
            _ => (false, w.as_str()),
        };
        if w.is_empty() {
            continue;
        }
        let special = w.split_once(':').filter(|(_, v)| !v.is_empty()).and_then(|(k, v)| {
            let s = v.to_string();
            Some(match k {
                "tag" => Test::Tag(s),
                "ext" | "format" => Test::Ext(s),
                "kind" | "type" => Test::Kind(s.trim_end_matches('s').into()),
                "in" | "folder" => Test::Folder(s),
                "color" | "colour" => Test::Color(if v == "grey" { "gray".into() } else { s }),
                "res" => number(v).map(|(o, n)| Test::Res(o, n))?,
                "size" => number(v).map(|(o, n)| Test::Size(if o == '=' { 'g' } else { o }, n))?,
                "is" if v.starts_with("fav") => Test::Favorite,
                "is" if v == "untagged" => Test::Untagged,
                _ => return None,
            })
        });
        out.push(Term { not, test: special.unwrap_or_else(|| Test::Text(w.into())) })
    }
    out
}
/// Whether a and b are within `max` typing slips: insert, delete, replace or swap.
fn close(a: &str, b: &str, max: usize) -> bool {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if a.len().abs_diff(b.len()) > max {
        return false;
    }
    let mut older = vec![0; b.len() + 1];
    let mut last: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut row = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            let change = (a[i - 1] != b[j - 1]) as usize;
            row[j] = (last[j - 1] + change).min(last[j] + 1).min(row[j - 1] + 1);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                row[j] = row[j].min(older[j - 2] + 1)
            }
        }
        older = std::mem::replace(&mut last, row);
    }
    last[b.len()] <= max
}
pub struct Library<'a> {
    pub assets: &'a [Asset],
    pub by_key: &'a HashMap<String, u32>,
    pub meta: &'a Meta,
    pub looks: &'a Looks,
    pub order: &'a HashMap<String, usize>,
    pub duplicates: &'a [Vec<String>],
}
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Query {
    q: String,
    kind: String,
    view: String,
    value: String,
    sort: String,
    ext: String,
    res: u32,
    color: String,
    tag: String,
}
impl Library<'_> {
    fn tags<'b>(&'b self, a: &'b Asset) -> impl Iterator<Item = &'b String> {
        self.meta.tags.get(a.key()).into_iter().flatten().chain(&a.auto)
    }
    fn matches(&self, a: &Asset, t: &Term, fuzzy: bool) -> bool {
        let hit = match &t.test {
            Test::Text(w) => {
                a.search.contains(w.as_str())
                    || self.meta.tags.get(a.key()).is_some_and(|t| t.iter().any(|t| t.contains(w.as_str())))
                    || fuzzy && !t.not && {
                        let max = match w.chars().count() {
                            0..=3 => 0,
                            4..=7 => 1,
                            _ => 2,
                        };
                        max > 0
                            && (a.lname.split_whitespace().any(|x| close(w, x, max))
                                || self.tags(a).any(|x| close(w, x, max)))
                    }
            }
            Test::Tag(w) => self.tags(a).any(|x| x.to_lowercase() == *w),
            Test::Ext(w) => a.files.iter().any(|f| f.ext == *w),
            Test::Kind(w) => a.kind.to_lowercase().trim_end_matches('s') == w,
            Test::Folder(w) => a.key().to_lowercase().contains(w.as_str()),
            Test::Color(w) => self.looks.get(a.key()).is_some_and(|l| l.colors.contains(w)),
            Test::Res(o, n) => a.res > 0 && compare(*o, a.res as u64, *n),
            Test::Size(o, n) => compare(*o, a.size, *n),
            Test::Favorite => self.meta.favorites.contains(a.key()),
            Test::Untagged => !self.meta.tags.contains_key(a.key()),
        };
        hit != t.not
    }
    fn score(&self, a: &Asset, terms: &[Term]) -> u32 {
        let mut total = 0;
        for t in terms.iter().filter(|t| !t.not) {
            if let Test::Text(w) = &t.test {
                total += if a.lname == *w {
                    120
                } else if a.lname.split_whitespace().any(|x| x == w) {
                    90
                } else if a.lname.starts_with(w.as_str()) {
                    70
                } else if a.lname.contains(w.as_str()) {
                    50
                } else if self.tags(a).any(|x| x == w) {
                    30
                } else {
                    0
                }
            }
        }
        total
    }
    /// Closest assets of the same kind, by colour layout, palette and surface detail.
    pub fn similar(&self, key: &str) -> Vec<u32> {
        let (Some(look), Some(&own)) = (self.looks.get(key), self.by_key.get(key)) else {
            return vec![];
        };
        let kind = &self.assets[own as usize].kind;
        let mut found: Vec<(u32, u32)> = self
            .assets
            .par_iter()
            .enumerate()
            .filter(|(i, a)| *i as u32 != own && a.kind == *kind)
            .filter_map(|(i, a)| {
                let v = &self.looks.get(a.key())?.v;
                (v.len() == look.v.len())
                    .then(|| (v.iter().zip(&look.v).map(|(a, b)| a.abs_diff(*b) as u32).sum(), i as u32))
            })
            .collect();
        found.sort_unstable();
        let mut ids = vec![own];
        ids.extend(found.into_iter().take(120).map(|x| x.1));
        ids
    }
    fn view(&self, q: &Query) -> (Vec<u32>, bool) {
        let keys = |list: &mut dyn Iterator<Item = &String>| -> Vec<u32> {
            list.filter_map(|k| self.by_key.get(k).copied()).collect()
        };
        match q.view.as_str() {
            "favorites" => {
                let mut v = keys(&mut self.meta.favorites.iter());
                v.sort_unstable();
                (v, false)
            }
            "recent" => (keys(&mut self.meta.recent.iter()), true),
            "collection" => (keys(&mut self.meta.collections.get(&q.value).into_iter().flatten()), true),
            "similar" => (self.similar(&q.value), true),
            "duplicates" => (keys(&mut self.duplicates.iter().flatten()), true),
            "root" => (
                (0..self.assets.len() as u32).filter(|&i| self.assets[i as usize].root == q.value).collect(),
                false,
            ),
            _ => ((0..self.assets.len() as u32).collect(), false),
        }
    }
    pub fn run(&self, q: &Query) -> Value {
        let terms = parse(&q.q);
        let (base, ordered) = self.view(q);
        let search = |fuzzy| -> Vec<u32> {
            base.par_iter()
                .copied()
                .filter(|&i| terms.iter().all(|t| self.matches(&self.assets[i as usize], t, fuzzy)))
                .collect()
        };
        let mut hits = if terms.is_empty() { base.clone() } else { search(false) };
        let has_text = terms.iter().any(|t| matches!(t.test, Test::Text(_)));
        let fuzzy = hits.is_empty() && has_text;
        if fuzzy {
            hits = search(true)
        }
        // Each facet counts what it would show if its own filter were cleared.
        let (mut kinds, mut exts, mut ress, mut colors, mut tags) = (
            HashMap::<&str, u32>::new(),
            HashMap::<&str, u32>::new(),
            HashMap::<u32, u32>::new(),
            HashMap::<&str, u32>::new(),
            HashMap::<&str, u32>::new(),
        );
        let mut ids = Vec::with_capacity(hits.len());
        let mut size = 0;
        for &i in &hits {
            let a = &self.assets[i as usize];
            let own = self.looks.get(a.key()).map_or(&[][..], |l| &l.colors);
            let ok = [
                q.kind.is_empty() || q.kind == "All" || a.kind == q.kind,
                q.ext.is_empty() || a.files[0].ext == q.ext,
                q.res == 0 || a.res == q.res,
                q.color.is_empty() || own.contains(&q.color),
                q.tag.is_empty() || self.tags(a).any(|t| *t == q.tag),
            ];
            let others = |n: usize| ok.iter().enumerate().all(|(j, &v)| v || j == n);
            if others(0) {
                *kinds.entry(&a.kind).or_default() += 1
            }
            if others(1) {
                *exts.entry(&a.files[0].ext).or_default() += 1
            }
            if others(2) && a.res > 0 {
                *ress.entry(a.res).or_default() += 1
            }
            if others(3) {
                for c in own {
                    *colors.entry(c).or_default() += 1
                }
            }
            if others(4) {
                for t in self.tags(a).collect::<HashSet<_>>() {
                    *tags.entry(t).or_default() += 1
                }
            }
            if ok.iter().all(|&v| v) {
                size += a.size;
                ids.push(i)
            }
        }
        let asset = |i: &u32| &self.assets[*i as usize];
        match q.sort.as_str() {
            "az" => ids.par_sort_by(|a, b| asset(a).lname.cmp(&asset(b).lname)),
            "za" => ids.par_sort_by(|a, b| asset(b).lname.cmp(&asset(a).lname)),
            "new" => ids.par_sort_by_key(|i| std::cmp::Reverse(asset(i).modified)),
            "size" => ids.par_sort_by_key(|i| std::cmp::Reverse(asset(i).size)),
            _ if has_text => ids.par_sort_by_cached_key(|i| std::cmp::Reverse(self.score(asset(i), &terms))),
            _ if !ordered => ids.sort_by_cached_key(|i| self.order.get(&asset(i).slug).map_or(0, |n| n + 1)),
            _ => {}
        }
        let mut tags: Vec<_> = tags.into_iter().collect();
        tags.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        tags.truncate(60);
        json!({"ids":ids,"fuzzy":fuzzy && !hits.is_empty(),"size":size,
            "facets":{"kind":kinds,"ext":exts,"res":ress,"color":colors,"tag":tags}})
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::scan::File;
    fn asset(name: &str, kind: &str, ext: &str, size: u64, res: u32, auto: &[&str]) -> Asset {
        let mut a = Asset {
            name: name.into(),
            slug: name.replace(' ', "_"),
            kind: kind.into(),
            root: "r".into(),
            size,
            res,
            auto: auto.iter().map(|s| s.to_string()).collect(),
            files: vec![File { path: format!("/lib/{name}.{ext}"), role: String::new(), size, ext: ext.into() }],
            ..Default::default()
        };
        a.prepare();
        a
    }
    fn ask(q: &str, extra: Value) -> Vec<String> {
        let assets = vec![
            asset("oak chair", "Models", "gltf", 5 << 20, 1, &["furniture"]),
            asset("steel chair", "Models", "fbx", 50 << 20, 4, &["furniture", "metal"]),
            asset("red brick", "Materials", "jpg", 9 << 20, 4, &["wall"]),
            asset("chairman portrait", "Materials", "png", 1 << 20, 0, &[]),
        ];
        let by_key = assets.iter().enumerate().map(|(i, a)| (a.key().to_string(), i as u32)).collect();
        let mut meta = Meta::default();
        meta.tags.insert("/lib/red brick.jpg".into(), vec!["hero".into()]);
        meta.favorites.insert("/lib/oak chair.gltf".into());
        let look = |c: &str, v: u8| Look { stamp: 0, v: vec![v; 4], hex: vec![], colors: vec![c.into()] };
        let looks = Looks::from([
            ("/lib/oak chair.gltf".into(), look("brown", 9)),
            ("/lib/steel chair.fbx".into(), look("gray", 30)),
            ("/lib/red brick.jpg".into(), look("red", 80)),
        ]);
        let lib = Library { assets: &assets, by_key: &by_key, meta: &meta, looks: &looks, order: &HashMap::new(), duplicates: &[] };
        let mut query = extra;
        query["q"] = q.into();
        let r = lib.run(&serde_json::from_value(query).unwrap());
        r["ids"].as_array().unwrap().iter().map(|i| assets[i.as_u64().unwrap() as usize].name.clone()).collect()
    }
    #[test]
    fn language() {
        let none = || json!({});
        assert_eq!(ask("chair", none()), ["oak chair", "steel chair", "chairman portrait"]);
        assert_eq!(ask("chair -steel kind:model", none()), ["oak chair"]);
        assert_eq!(ask("tag:furniture ext:fbx", none()), ["steel chair"]);
        assert_eq!(ask("tag:hero", none()), ["red brick"]);
        assert_eq!(ask("hero", none()), ["red brick"]);
        assert_eq!(ask("res:>=4k size:>10mb", none()), ["steel chair"]);
        assert_eq!(ask("color:red", none()), ["red brick"]);
        assert_eq!(ask("is:fav", none()), ["oak chair"]);
        assert_eq!(ask("\"oak chair\"", none()), ["oak chair"]);
        assert_eq!(ask("chiar", none()).len(), 2, "swapped letters");
        assert_eq!(ask("furnitrue", none()).len(), 2, "typo tolerance");
        assert_eq!(ask("", json!({"kind":"Materials","color":"red"})), ["red brick"]);
        assert_eq!(ask("", json!({"view":"similar","value":"/lib/oak chair.gltf"})), ["oak chair", "steel chair"]);
        assert_eq!(ask("", json!({"sort":"size"}))[0], "steel chair");
        // Broken or odd input must stay a plain text search.
        for odd in ["size:", "res:abc", "\"", "-", ":", "size:>", "ключ:значение", "size:>é"] {
            ask(odd, none());
        }
    }
}
