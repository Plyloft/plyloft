//! 1.186.0: one value Plyloft can't read in `settings.json` no longer resets
//! every other setting.
//!
//! When the file is JSON but not settings, each value is tried on its own:
//! what reads is kept, down to the single field or list entry, and only the
//! rest goes back to its default. The file as it was is copied aside first,
//! and the window says once what was reset (`sayRecoveredSettings`). A file
//! that isn't JSON still starts from the defaults, and is said too.
//! `SettingsStore::new_read_only_strict` never comes here.

use crate::settings::Settings;
use serde::Serialize;
use serde_json::{Map, Value};

/// What this launch reset.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsRecovery {
    /// Everything went back to its default.
    pub all: bool,
    /// Else the dotted path of each value that did, never the value.
    pub fields: Vec<String>,
    /// Where the file as it was is kept; `None` when it couldn't be.
    pub kept_as: Option<String>,
}

/// The settings of `bytes`, with the paths of the values that couldn't be
/// read. `None`: not a JSON object.
pub(crate) fn recover(bytes: &[u8]) -> Option<(Value, Vec<String>)> {
    let found: Value = serde_json::from_slice(bytes).ok()?;
    let defaults = serde_json::to_value(Settings::default()).ok()?;
    let mut lost = Vec::new();
    let kept = keep(&found, Some(&defaults), "", &mut lost, &|v| serde_json::from_value::<Settings>(v).is_ok())?;
    kept.is_object().then_some((kept, lost))
}

/// As much of `found` as `reads` accepts, or `None` when nothing of it does.
/// `reads` judges a value in its place, everything around it already good.
fn keep(
    found: &Value,
    default: Option<&Value>,
    path: &str,
    lost: &mut Vec<String>,
    reads: &dyn Fn(Value) -> bool,
) -> Option<Value> {
    if reads(found.clone()) {
        return Some(found.clone());
    }
    let here = |key: &str| if path.is_empty() { key.to_string() } else { format!("{path}.{key}") };
    match found {
        Value::Object(fields) => {
            let base = match default {
                Some(Value::Object(base)) => base.clone(),
                _ => Map::new(),
            };
            // An object that needs a value it doesn't have goes as a whole.
            if !reads(Value::Object(base.clone())) {
                lost.push(path.to_string());
                return None;
            }
            let mut kept = base;
            for (key, value) in fields {
                let part = keep(value, kept.get(key).cloned().as_ref(), &here(key), lost, &|v| {
                    let mut with = kept.clone();
                    with.insert(key.clone(), v);
                    reads(Value::Object(with))
                });
                if let Some(part) = part {
                    kept.insert(key.clone(), part);
                }
            }
            Some(Value::Object(kept))
        }
        Value::Array(items) if reads(Value::Array(Vec::new())) => {
            let mut kept: Vec<Value> = Vec::new();
            for (i, value) in items.iter().enumerate() {
                let part = keep(value, None, &here(&i.to_string()), lost, &|v| {
                    let mut with = kept.clone();
                    with.push(v);
                    reads(Value::Array(with))
                });
                kept.extend(part);
            }
            Some(Value::Array(kept))
        }
        _ => {
            lost.push(path.to_string());
            None
        }
    }
}

/// Given once per launch: what was reset, for the window to say.
#[tauri::command]
pub fn settings_recovered(store: tauri::State<'_, crate::settings::SettingsStore>) -> Option<SettingsRecovery> {
    store.take_recovery()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::SettingsStore;
    use serde_json::json;
    use std::path::Path;

    const FILE: &str = "settings.json";

    fn customised() -> Value {
        let mut v = serde_json::to_value(Settings::default()).unwrap();
        v["identity"]["userEmail"] = json!("ada@example.com");
        v["terminals"]["scrollbackLines"] = json!(1234);
        v["editor"]["wordWrap"] = json!(true);
        v["shell"]["pathOverride"] = json!("/opt/x");
        v["laterKey"] = json!({ "a": 1 });
        // As this Plyloft writes it.
        let read: Settings = serde_json::from_value(v).unwrap();
        serde_json::to_value(read).unwrap()
    }

    fn open(dir: &Path, v: &Value) -> SettingsStore {
        std::fs::write(dir.join(FILE), serde_json::to_vec(v).unwrap()).unwrap();
        SettingsStore::new(dir.to_path_buf()).unwrap()
    }

    /// Every number, and every value not set (some are numbers).
    fn leaves(v: &Value, at: &str, out: &mut Vec<String>) {
        match v {
            Value::Object(m) => m.iter().for_each(|(k, v)| leaves(v, &format!("{at}/{k}"), out)),
            Value::Number(_) | Value::Null => out.push(at.to_string()),
            _ => {}
        }
    }

    #[test]
    fn a_bad_number_anywhere_costs_only_itself() {
        let good = customised();
        let mut paths = Vec::new();
        leaves(&good, "", &mut paths);
        assert!(paths.iter().any(|p| p == "/terminals/scrollbackLines"), "{paths:?}");
        for path in &paths {
            for bad in [json!(-1), json!(2.5), json!("x")] {
                let mut file = good.clone();
                *file.pointer_mut(path).unwrap() = bad.clone();
                let bytes = serde_json::to_vec(&file).unwrap();
                let (kept, lost) = recover(&bytes).unwrap();
                let dotted = path[1..].replace('/', ".");
                if lost.is_empty() {
                    assert_eq!(kept, file, "{path} = {bad}");
                    continue;
                }
                assert_eq!(lost, vec![dotted], "{path} = {bad}");
                let mut want = good.clone();
                *want.pointer_mut(path).unwrap() =
                    serde_json::to_value(Settings::default()).unwrap().pointer(path).cloned().unwrap_or(Value::Null);
                assert_eq!(kept, want, "{path} = {bad}: everything else stays");
            }
        }
    }

    #[test]
    fn the_file_is_kept_aside_the_rest_is_saved_and_it_is_said_once() {
        let dir = tempfile::tempdir().unwrap();
        let mut file = customised();
        file["terminals"]["scrollbackLines"] = json!("x");
        file["appearance"] = json!(7);
        let store = open(dir.path(), &file);
        let now = serde_json::to_value(store.snapshot()).unwrap();
        let defaults = serde_json::to_value(Settings::default()).unwrap();
        assert_eq!(now["identity"]["userEmail"], "ada@example.com");
        assert_eq!(now["laterKey"], json!({ "a": 1 }));
        assert_eq!(now["terminals"]["scrollbackLines"], defaults["terminals"]["scrollbackLines"]);
        assert_eq!(now["appearance"], defaults["appearance"]);
        let said = store.take_recovery().unwrap();
        assert!(!said.all);
        assert_eq!(said.fields, ["appearance", "terminals.scrollbackLines"]);
        assert_eq!(std::fs::read(said.kept_as.unwrap()).unwrap(), serde_json::to_vec(&file).unwrap());
        assert_eq!(store.take_recovery(), None);
        // The next launch reads it as it is.
        let again = SettingsStore::new(dir.path().to_path_buf()).unwrap();
        assert_eq!(again.take_recovery(), None);
        assert_eq!(serde_json::to_value(again.snapshot()).unwrap(), now);
    }

    #[test]
    fn what_is_not_json_starts_over_and_is_said() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(FILE), "{\"appearance\":").unwrap();
        let store = SettingsStore::new(dir.path().to_path_buf()).unwrap();
        let said = store.take_recovery().unwrap();
        assert!(said.all && said.fields.is_empty());
        assert_eq!(std::fs::read_to_string(said.kept_as.unwrap()).unwrap(), "{\"appearance\":");
    }

    #[test]
    fn the_strict_reader_still_refuses_and_touches_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let mut file = customised();
        file["terminals"]["scrollbackLines"] = json!("x");
        let bytes = serde_json::to_vec(&file).unwrap();
        std::fs::write(dir.path().join(FILE), &bytes).unwrap();
        assert!(SettingsStore::new_read_only_strict(dir.path().to_path_buf()).is_err());
        assert_eq!(std::fs::read(dir.path().join(FILE)).unwrap(), bytes);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
