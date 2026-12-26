//! One read-only GitHub query per snapshot. Only the person configuring a
//! link supplies selectors. Neither agent text nor the Board drives a read.
use super::*;
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Requirement {
    pub repo: String,
    pub kind: String,
    pub sha: String,
    #[serde(default)]
    pub target: String,
}

#[derive(Clone, Serialize)]
pub(super) struct Evidence {
    pub rule: Requirement,
    pub state: &'static str,
    pub checked: i64,
}

impl Requirement {
    pub(super) fn valid(&self) -> bool {
        let slug = self.repo.split('/').collect::<Vec<_>>();
        let safe = |s: &str| {
            !s.is_empty()
                && s.len() <= 100
                && !s.starts_with(['-', '.'])
                && !s.ends_with('.')
                && !s.contains("..")
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        };
        slug.len() == 2
            && slug.iter().all(|v| safe(v))
            && self.sha.len() == 40
            && full_commit(&self.sha)
            && match self.kind.as_str() {
                "ci" => self.target.is_empty(),
                "branch" => {
                    self.target.len() <= 160
                        && self
                            .target
                            .split('/')
                            .all(|s| safe(s) && !s.ends_with(".lock"))
                }
                "merged" => self
                    .target
                    .parse::<i32>()
                    .is_ok_and(|n| n > 0 && n.to_string() == self.target),
                _ => false,
            }
    }
}

impl Evidence {
    pub fn pending(rule: Requirement) -> Self {
        Self {
            rule,
            state: "pending",
            checked: 0,
        }
    }
}

fn query(rules: &[Evidence]) -> Option<String> {
    let repo = &rules.first()?.rule.repo;
    if rules.len() > 8
        || rules
            .iter()
            .any(|e| !e.rule.valid() || !repo.eq_ignore_ascii_case(&e.rule.repo))
    {
        return None;
    }
    let (owner, name) = repo.split_once('/')?;
    let mut fields = String::new();
    for (i, e) in rules.iter().enumerate() {
        let r = &e.rule;
        let field = match r.kind.as_str() {
            "ci" => format!(
                r#"object(oid:"{}") {{ ... on Commit {{ oid statusCheckRollup {{ state contexts(first:1) {{ totalCount }} }} }} }}"#,
                r.sha
            ),
            "branch" => format!(
                r#"ref(qualifiedName:"refs/heads/{}") {{ name target {{ oid }} }}"#,
                r.target
            ),
            "merged" => format!(
                "pullRequest(number:{}) {{ number headRefOid merged mergeCommit {{ oid }} }}",
                r.target
            ),
            _ => return None,
        };
        fields.push_str(&format!(" c{i}: {field}"));
    }
    Some(format!(
        r#"query ConnectEvidence {{ repository(owner:"{owner}",name:"{name}") {{ nameWithOwner {fields} }} }}"#
    ))
}

fn read_state(r: &Requirement, v: &Value) -> &'static str {
    let same = |s: &Value| s.as_str().is_some_and(|id| id.eq_ignore_ascii_case(&r.sha));
    match r.kind.as_str() {
        "ci" if same(&v["oid"]) => {
            let rollup = &v["statusCheckRollup"];
            match rollup["state"].as_str() {
                Some("SUCCESS") if rollup["contexts"]["totalCount"].as_u64().unwrap_or(0) > 0 => {
                    "verified"
                }
                Some("PENDING" | "EXPECTED") => "pending",
                Some("FAILURE" | "ERROR") => "failed",
                _ => "unknown",
            }
        }
        "branch" if v["name"].as_str() == Some(&r.target) => {
            if same(&v["target"]["oid"]) {
                "verified"
            } else {
                "different"
            }
        }
        "merged"
            if v["number"]
                .as_u64()
                .is_some_and(|n| n.to_string() == r.target) =>
        {
            if !same(&v["headRefOid"]) {
                "different"
            } else if v["merged"] == false {
                "pending"
            } else if v["merged"] == true
                && v["mergeCommit"]["oid"].as_str().is_some_and(full_commit)
            {
                "verified"
            } else {
                "unknown"
            }
        }
        _ => "unknown",
    }
}

fn observe(checks: &mut [Evidence], snapshot: &Value, at: i64) {
    let repo = &snapshot["data"]["repository"];
    for (i, e) in checks.iter_mut().enumerate() {
        e.checked = at;
        e.state = if snapshot.get("errors").is_none()
            && repo["nameWithOwner"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(&e.rule.repo))
        {
            read_state(&e.rule, &repo[format!("c{i}")])
        } else {
            "unknown"
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn rule(kind: &str, target: &str) -> Requirement {
        Requirement {
            kind: kind.into(),
            target: target.into(),
            repo: "owner/lab".into(),
            sha: "a".repeat(40),
        }
    }
    #[test]
    fn exact_object_only_and_no_partial_success() {
        let mut set = vec![
            Evidence::pending(rule("ci", "")),
            Evidence::pending(rule("branch", "release/test")),
            Evidence::pending(rule("merged", "42")),
        ];
        let q = query(&set).unwrap();
        assert!(q.starts_with("query ConnectEvidence"));
        assert!(!q.contains("mutation"));
        assert!(q.contains("refs/heads/release/test"));
        let mut snapshot = json!({"data":{"repository":{"nameWithOwner":"Owner/Lab",
            "c0":{"oid":"a".repeat(40),"statusCheckRollup":{"state":"SUCCESS","contexts":{"totalCount":2}}},
            "c1":{"name":"release/test","target":{"oid":"a".repeat(40)}},
            "c2":{"number":42,"merged":true,"headRefOid":"a".repeat(40),"mergeCommit":{"oid":"b".repeat(40)}}
        }}});
        observe(&mut set, &snapshot, 1);
        assert!(set.iter().all(|v| v.state == "verified"));
        for field in [
            "/data/repository/c0/oid",
            "/data/repository/c1/target/oid",
            "/data/repository/c2/headRefOid",
        ] {
            let mut other = snapshot.clone();
            *other.pointer_mut(field).unwrap() = json!("b".repeat(40));
            observe(&mut set, &other, 2);
            assert_eq!(set.iter().filter(|v| v.state == "verified").count(), 2);
        }
        snapshot["data"]["repository"]["c0"]["statusCheckRollup"]["contexts"]["totalCount"] =
            json!(0);
        observe(&mut set, &snapshot, 3);
        assert_ne!(set[0].state, "verified");
        snapshot["errors"] = json!([{"message":"incomplete"}]);
        observe(&mut set, &snapshot, 4);
        assert!(set.iter().all(|v| v.state == "unknown" && v.checked == 4));
    }
    #[test]
    fn all_checks_and_all_opinions_then_fresh_snapshot_before_handoff() {
        use super::super::tests::{fixture, link};
        let mut r = fixture();
        link(&mut r, "d", "a", None);
        link(&mut r, "d", "f", None);
        r.edges[0].requirements = vec![rule("ci", "")];
        r.edges[1].requirements = vec![rule("merged", "42")];
        let ask = |r: &mut Room, agent, sha| {
            r.post(
                "d".into(),
                vec!["a".into(), "f".into()],
                "Question".into(),
                sha,
                true,
                agent,
            )
        };
        assert!(ask(&mut r, false, "b".repeat(40)).is_err());
        assert!(ask(&mut r, true, "latest".into()).is_err());
        let id = ask(&mut r, true, "b".repeat(40)).unwrap();
        assert_eq!(r.items[0].evidence.len(), 2);
        let decide = || Action::Decide {
            reason: None,
            id: id.clone(),
            approve: true,
        };
        let ok = json!({"data":{"repository":{"nameWithOwner":"owner/lab",
            "c0":{"oid":"a".repeat(40),"statusCheckRollup":{"state":"SUCCESS","contexts":{"totalCount":1}}},
            "c1":{"number":42,"merged":true,"headRefOid":"a".repeat(40),"mergeCommit":{"oid":"c".repeat(40)}}
        }}});
        let mut wrong = ok.clone();
        wrong["data"]["repository"]["c0"]["oid"] = json!("b".repeat(40));
        r.record_evidence(&id, "waiting", &ok, now());
        assert_eq!(r.items[0].status, "waiting");
        assert!(r.control(decide()).is_err());
        r.record_evidence(&id, "waiting", &wrong, now());
        for who in ["a", "f"] {
            r.items[0].received.push(who.into());
            r.review(&id, who.into(), true, "OK".into(), true).unwrap();
        }
        assert_eq!(r.items[0].status, "waiting");
        assert!(r.control(decide()).is_err());
        r.record_evidence(&id, "waiting", &ok, now());
        assert_eq!(r.items[0].status, "manual");
        assert!(!r.items[0].needs_read(now()));
        let mut removed = r.clone();
        removed.remove("a");
        removed.record_evidence(&id, "manual", &ok, now());
        assert_eq!(removed.items[0].status, "cancelled");
        r.control(decide()).unwrap();
        assert!(r.items[0].needs_read(now()));
        let mut taken = r.clone();
        taken.control(Action::Takeover { id: id.clone() }).unwrap();
        taken.record_evidence(&id, "approved", &ok, now());
        assert_eq!(taken.items[0].status, "manual");
        r.record_evidence(&id, "approved", &wrong, now());
        assert_eq!(r.items[0].status, "cancelled");
        assert!(!r.items[0].relayable);
        r.record_evidence(&id, "approved", &ok, now());
        assert_eq!(r.items[0].status, "cancelled");
    }

    #[test]
    fn no_bypass_for_delegated_conditions_and_no_reads_after_withdrawal() {
        use super::super::tests::{fixture, link};
        let mut r = fixture();
        let sha = "a".repeat(40);
        link(&mut r, "d", "a", Some(&sha));
        r.edges[0].requirements = vec![rule("ci", "")];
        let key = r
            .post(
                "d".into(),
                vec!["a".into()],
                "Review?".into(),
                sha,
                true,
                true,
            )
            .unwrap();
        assert!(r.items[0].delegated);
        r.items[0].received.push("a".into());
        r.review(&key, "a".into(), true, "OK".into(), true).unwrap();
        r.record_evidence(&key, "waiting", &Value::Null, now());
        assert_eq!(r.items[0].status, "waiting");
        assert_eq!(r.items[0].evidence[0].state, "unknown");
        assert!(!r.items[0].needs_read(now()));
        assert!(r.items[0].needs_read(now() + 60_000));
        r.control(Action::Cancel { id: key.clone() }).unwrap();
        assert!(!r.items[0].needs_read(now() + 60_000));
        assert!(r.edges[0].delegate.is_none());
    }

    #[test]
    fn only_member_selectors_that_fit_a_fixed_read() {
        for (kind, target) in [
            ("branch", "../main"),
            ("branch", "main\" }"),
            ("branch", "a/.lock"),
            ("merged", "1)"),
            ("merged", "0"),
            ("ci", "x"),
            ("merge", "2"),
        ] {
            assert!(query(&[Evidence::pending(rule(kind, target))]).is_none());
        }
        let mut r = rule("ci", "");
        r.repo = "foo/bar/other".into();
        assert!(!r.valid());
        r.repo = "foo/bar".into();
        assert!(query(&[Evidence::pending(r), Evidence::pending(rule("ci", ""))]).is_none());
    }
}

pub(super) static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
const SNAPSHOT_MS: i64 = 60_000;

impl Item {
    pub(super) fn verified(&self) -> bool {
        self.evidence.iter().all(|e| e.state == "verified")
    }

    pub(super) fn update_decision(&mut self) {
        if self.status == "waiting"
            && self.reviews.len() == self.to.len()
            && self.reviews.iter().all(|r| r.approve)
            && self.verified()
        {
            self.status = if self.delegated { "approved" } else { "manual" };
        }
    }

    fn needs_read(&self, t: i64) -> bool {
        self.open()
            && self.held
            && self.evidence.first().is_some_and(|e| {
                self.status == "approved"
                    || e.checked == 0
                    || t < e.checked
                    || t - e.checked >= SNAPSHOT_MS
            })
    }
}

#[cfg(any(target_os = "macos", windows))]
fn fetch(ws: &str, cwd: &str, checks: &[Evidence]) -> Option<Value> {
    use std::{path::Path, time::Duration};
    use tauri::Manager;
    // Never use an agent-provided repository or a fallback host. A changed
    // checkout, missing workspace or unreadable origin fails closed.
    let store = APP.get()?.try_state::<crate::workspace::WorkspaceStore>()?;
    let origin = || crate::review_base::origin_record_of(Path::new(cwd)).0;
    let slug = &checks.first()?.rule.repo;
    if !origin()?.eq_ignore_ascii_case(slug) {
        return None;
    }
    let account = || {
        store
            .snapshot()
            .workspaces
            .into_iter()
            .find(|w| w.id == ws)
            .map(|w| (w.cwd, w.github_account))
    };
    let before = account()?;
    let _scope = crate::github_account::enter_for_workspace(&store, ws);
    let gh = crate::doctor::require("gh").ok()?;
    let body = serde_json::json!({"query":query(checks)?}).to_string();
    let out = crate::github::gh_output_with_stdin(
        &gh,
        None,
        &[
            "api",
            "graphql",
            "--hostname",
            "github.com",
            "--method",
            "POST",
            "--input",
            "-",
        ],
        Duration::from_secs(10),
        &body,
    )
    .ok()?;
    if !out.status.success() || before != account()? || !origin()?.eq_ignore_ascii_case(slug) {
        return None;
    }
    serde_json::from_slice(&out.stdout).ok()
}

impl Room {
    fn record_evidence(&mut self, key: &str, before: &str, snapshot: &Value, at: i64) {
        self.expire(at);
        let Some(item) = self
            .items
            .iter_mut()
            .find(|x| x.id == key && x.held && x.open())
        else {
            return;
        };
        // A decision changed while the read was in flight. Its own handoff
        // must read again. An earlier approval never overrides a takeover.
        if item.status != before {
            return;
        }
        observe(&mut item.evidence, snapshot, at);
        if !item.verified() {
            if item.status == "approved" {
                item.close("cancelled");
            } else {
                item.status = "waiting";
            }
        } else {
            item.update_decision();
        }
        self.changed();
    }
}

#[cfg(any(target_os = "macos", windows))]
impl Hub {
    // Driven by the one already-waiting ask call. No polling thread and
    // no network access from a workspace view or from a message.
    pub(super) fn refresh_evidence(&self, ws: &str, key: &str) -> Option<u64> {
        let (before, cwd, checks) = {
            let rooms = self.0.lock();
            let Some(room) = rooms.get(ws) else {
                return None;
            };
            let Some(item) = room
                .items
                .iter()
                .find(|x| x.id == key && x.needs_read(now()))
            else {
                return None;
            };
            let Ok(peer) = room.active(&item.from) else {
                return None;
            };
            (item.status, peer.cwd.clone(), item.evidence.clone())
        };
        let snapshot = fetch(ws, &cwd, &checks).unwrap_or(Value::Null);
        if let Some(room) = self.0.lock().get_mut(ws) {
            room.record_evidence(key, before, &snapshot, now());
            if before == "approved"
                && room
                    .items
                    .iter()
                    .any(|x| x.id == key && x.status == "approved" && x.verified())
            {
                return Some(room.version);
            }
        }
        None
    }
}
