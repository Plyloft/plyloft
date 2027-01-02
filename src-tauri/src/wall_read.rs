//! The Wall: the cards and the copies of projects not opened yet, only
//! what its list needs (`src/lib/wallItems.ts` has the rules). It writes
//! nothing: neither the board (`KanbanStore::peek`), nor the registry of the
//! copies, nor git's index. Git runs once a copy, so it is asked for on
//! demand, never on a beat.
//!
//! One project an answer, one at a time ([`TURN`]). What touches a project's
//! folders runs on a thread of its own that nobody waits for past a limit: a
//! network disk that went away leaves its copies not known, and holds neither
//! the next project nor the rest of Plyloft.

use crate::copies::{CopyEntry, CopyPr, CopyState};
use crate::copy_git::GitArgs;
use crate::kanban::{IntakeStatus, KanbanCard, KanbanColumnId, KanbanStore, ReviewStatus, ShipStatus, VerifyStatus};
use crate::project_config::ProjectConfigStore;
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};
use tauri::State;

/// For all the copies of one project together.
const GIT_BUDGET: Duration = Duration::from_secs(10);
/// To find their folders. A disk that takes longer isn't there.
const FOLDERS: Duration = Duration::from_secs(1);
/// Git started, and killed at the end of its budget.
const WHOLE: Duration = Duration::from_secs(12);
/// Only whether there is something is wanted: of a longer list its end is kept.
const MAX_OUTPUT: usize = 64 * 1024;
/// The list of all the files a copy commits. Past this it isn't known.
const MAX_INDEX: usize = 32 * 1024 * 1024;

/// Named as on `KanbanCard`: the window reads both alike.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Card {
    id: String,
    title: String,
    column_id: KanbanColumnId,
    archived: bool,
    intake_status: IntakeStatus,
    ship_status: ShipStatus,
    review_status: Option<ReviewStatus>,
    pr_url: Option<String>,
    pr: Option<Pr>,
    pr_review: Option<PrReview>,
    worktree_path: Option<String>,
    linked_run_id: Option<String>,
    linked_swarm_id: Option<String>,
    builder: Option<Builder>,
    build_both: Option<Both>,
    /// The card itself, without its long texts, once it was started: its page
    /// says its state from it, and so does its tile.
    whole: Option<Box<KanbanCard>>,
    /// Its branch as git has it, for one whose review approved it. Absent: not
    /// asked, or git couldn't say.
    tip: Option<Tip>,
}

/// Named as `ReviewTipFacts` in the window.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Tip {
    branch_tip: String,
    commits_since_review: Option<u32>,
}

#[derive(Debug, Serialize)]
struct Pr {
    number: u64,
    state: crate::pr_status::PrState,
}

#[derive(Debug, Serialize)]
struct PrReview {
    number: u64,
    state: crate::pr_status::PrState,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Builder {
    vendor: String,
    /// Absent: Main, as on the card.
    account: Option<String>,
    model: Option<String>,
    claude_session_id: Option<String>,
    pty_id: Option<String>,
    session_lost: bool,
    lost_on_restart: bool,
    started_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Both {
    started_at: i64,
    /// One was picked: the card's Builder goes on alone.
    outcome: Option<crate::build_both::BuildBothOutcome>,
    lanes: Vec<Lane>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Lane {
    lane: String,
    vendor: String,
    model: Option<String>,
    pty_id: Option<String>,
    session_lost: bool,
    worktree_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Copy {
    id: String,
    name: String,
    path: String,
    state: CopyState,
    created_at: i64,
    card_id: Option<String>,
    pr: Option<CopyPr>,
    /// Its folder is there.
    present: bool,
    /// Something in it is nowhere else. `None`: git couldn't say.
    undelivered: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRead {
    workspace_id: String,
    /// `None`: they couldn't be read. The project's own page says why.
    cards: Option<Vec<Card>>,
    copies: Option<Vec<Copy>>,
}

/// No state comes from these texts, only from whether the notes are there.
fn without_texts(mut c: KanbanCard) -> KanbanCard {
    c.notes = c.notes.filter(|n| !n.trim().is_empty()).map(|_| "…".into());
    c.knowledge = None;
    c.dispatch_prompt = None;
    c.verify_intent = None;
    c.gh_raw_remainder = None;
    c.gh_last_read = None;
    c.intake_history.clear();
    c.attachments.clear();
    if let Some(builder) = c.builder.as_mut() {
        builder.correction_texts.clear();
        if let Some(review) = builder.review.as_mut() {
            review.builder_handoff = None;
            review.checklist.clear();
            review.findings.iter_mut().chain(&mut review.non_blocking).for_each(|f| f.body.clear());
        }
    }
    c
}

/// A card whose branch git is asked for.
struct Branch {
    card: String,
    path: PathBuf,
    /// The commit its last review read.
    reviewed: Option<String>,
}

fn branch(c: &KanbanCard) -> Option<Branch> {
    let review = c.builder.as_ref()?.review.as_ref()?;
    let approved = c.verify_status == VerifyStatus::Passed && review.status == "done" && review.verdict.as_deref() == Some("approve");
    let path = c.worktree_path.as_ref().filter(|_| approved && !c.archived)?;
    Some(Branch { card: c.id.clone(), path: path.into(), reviewed: crate::builder::last_completed_review_revision(c) })
}

/// As `builder::review_tip_facts`, within the time left.
fn tip(b: &Branch, until: Instant) -> Option<Tip> {
    let line = |args: &[&str]| {
        let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
        let out = crate::worktrees::run_bounded_output_capped(&mut reads(&b.path, args), left, MAX_OUTPUT).ok().filter(|o| o.status.success())?;
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    };
    let branch_tip = line(&["rev-parse", "--verify", "HEAD"])?;
    let commits_since_review = match &b.reviewed {
        Some(from) if *from == branch_tip => Some(0),
        Some(from) => line(&["rev-list", "--count", &format!("{from}..{branch_tip}"), "--"]).and_then(|n| n.parse().ok()),
        None => None,
    };
    Some(Tip { branch_tip, commits_since_review })
}

fn card(c: KanbanCard) -> Card {
    let started = c.builder.is_some() || c.build_both.is_some() || c.pr_url.is_some();
    Card {
        whole: started.then(|| Box::new(without_texts(c.clone()))),
        tip: None,
        id: c.id,
        title: c.title,
        column_id: c.column_id,
        archived: c.archived,
        intake_status: c.intake_status,
        ship_status: c.ship_status,
        review_status: c.review_status,
        pr_url: c.pr_url,
        pr: c.pr.map(|p| Pr { number: p.number, state: p.state }),
        pr_review: c.pr_review.map(|p| PrReview { number: p.number, state: p.state }),
        worktree_path: c.worktree_path,
        linked_run_id: c.linked_run_id,
        linked_swarm_id: c.linked_swarm_id,
        builder: c.builder.map(|b| Builder {
            vendor: b.vendor,
            account: b.account,
            model: b.model,
            claude_session_id: b.claude_session_id,
            pty_id: b.pty_id,
            session_lost: b.session_lost,
            lost_on_restart: b.lost_on_restart,
            started_at: b.started_at,
        }),
        build_both: c.build_both.map(|b| Both {
            started_at: b.started_at,
            outcome: b.outcome,
            lanes: b
                .lanes
                .into_iter()
                .map(|l| Lane {
                    lane: l.lane,
                    vendor: l.vendor,
                    model: l.model,
                    pty_id: l.pty_id,
                    session_lost: l.session_lost,
                    worktree_path: l.worktree_path,
                })
                .collect(),
        }),
    }
}

/// Only commands that read. Without the automatic refresh `git diff` leaves
/// the index as it is (the optional locks alone don't stop it), and without `core.fsmonitor` no
/// program the repository names runs to list the changes.
fn reads(at: &Path, args: &[&str]) -> std::process::Command {
    let mut command = crate::platform::git_command_from_afar(at);
    command
        .args(["-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"])
        .git_args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        // A partial clone would download what is missing.
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_TERMINAL_PROMPT", "0");
    command
}

/// Whether git has anything to say.
fn says(at: &Path, args: &[&str], until: Instant) -> Option<bool> {
    let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
    let (out, dropped) = crate::worktrees::run_bounded_output_tail(&mut reads(at, args), left, MAX_OUTPUT).ok()?;
    // Cut, it starts again after a new line, and a `-z` list has none: what
    // is left of it can be empty.
    out.status.success().then(|| dropped > 0 || !out.stdout.is_empty())
}

/// What `copies::changed_files` and `copies::saved_commits` count, as a yes
/// or a no.
fn undelivered(path: &Path, base: &str, until: Instant) -> Option<bool> {
    let base = if base.trim().is_empty() { "HEAD" } else { base.trim() };
    let says = |args: &[&str]| says(path, args, until);
    // It compares the content of a file with another time, and starts no
    // program set up to show differences. With `--quiet`
    // git gives up one or the other.
    if says(&["diff", "--numstat", "--no-renames", base, "--"])? {
        return Some(true);
    }
    if says(&["ls-files", "--others", "--exclude-standard", "--directory", "--no-empty-directory", "-z"])? {
        return Some(true);
    }
    if says(&["rev-list", "--max-count=1", &format!("{base}..HEAD"), "--not", "--remotes"])? {
        return Some(true);
    }
    // In a copy git doesn't look for changes inside a submodule (`git_args`).
    if has_submodules(path, until)? { None } else { Some(false) }
}

/// Whether another repository is checked out in one of the folders the copy
/// commits as such, named in `.gitmodules` or not. `None`: git couldn't say.
fn has_submodules(path: &Path, until: Instant) -> Option<bool> {
    let left = until.checked_duration_since(Instant::now()).filter(|d| !d.is_zero())?;
    let mut command = reads(path, &["ls-files", "--stage", "-z"]);
    let out = crate::worktrees::run_bounded_output_capped(&mut command, left, MAX_INDEX).ok().filter(|o| o.status.success())?;
    let links = crate::copy_git::submodule_links(&String::from_utf8_lossy(&out.stdout));
    Some(links.iter().any(|(folder, _)| path.join(folder).join(".git").symlink_metadata().is_ok()))
}

struct Folder {
    present: bool,
    /// It still leads to its project. If not, no git runs there and what it
    /// holds isn't known.
    linked: bool,
}

fn copy(c: CopyEntry, Folder { present, linked }: Folder, until: Instant) -> Copy {
    let path = Path::new(&c.path);
    // With an open pull request, or as a card's copy, the answer changes nothing.
    let ask = present && linked && !c.pr_open() && !c.is_a_card();
    let undelivered = if ask { undelivered(path, &c.base_commit, until) } else { None };
    Copy {
        id: c.id,
        name: c.name,
        path: c.path,
        state: c.state,
        created_at: c.created_at,
        card_id: c.card_id,
        pr: c.pr,
        present,
        undelivered,
    }
}

/// Not `copies::load`, which sets a registry it can't read aside.
fn active_copies(registry_dir: &Path) -> Option<Vec<CopyEntry>> {
    let bytes = match std::fs::read(crate::copies::registry_path(registry_dir)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(Vec::new()),
        Err(_) => return None,
    };
    let file = crate::copies::parse(&bytes).ok()?;
    Some(file.copies.into_iter().filter(|c| c.state == CopyState::Active).collect())
}

/// The projects whose folders are being looked at, also by a thread nobody
/// waits for any more: a second one would hang beside it.
static LOOKING: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
static TURN: Mutex<()> = Mutex::new(());

/// The copies (`None`: not known), and the branch of each of these cards that
/// git could tell, by the card's id. `is_there` is `Path::is_dir`, but for the
/// tests.
fn folders(registry_dir: &Path, branches: Vec<Branch>, is_there: impl Fn(&Path) -> bool + Send + 'static) -> (Option<Vec<Copy>>, HashMap<String, Tip>) {
    let entries = active_copies(registry_dir);
    let known = entries.is_some();
    let entries = entries.unwrap_or_default();
    if entries.is_empty() && branches.is_empty() {
        return (known.then(Vec::new), HashMap::new());
    }
    let Some((copies, tips)) = look(registry_dir, entries, branches, is_there) else { return (None, HashMap::new()) };
    (known.then_some(copies), tips)
}

fn look(
    registry_dir: &Path,
    entries: Vec<CopyEntry>,
    branches: Vec<Branch>,
    is_there: impl Fn(&Path) -> bool + Send + 'static,
) -> Option<(Vec<Copy>, HashMap<String, Tip>)> {
    let key = registry_dir.to_path_buf();
    if !LOOKING.lock().get_or_insert_default().insert(key.clone()) {
        return None;
    }
    let ((there, found), (done, read)) = (channel(), channel());
    let from = Instant::now();
    let looking = key.clone();
    let started = std::thread::Builder::new().name("wall-read".into()).spawn(move || {
        let look = |path: &Path| {
            let present = is_there(path);
            // Every file `git_command` reads before its git starts: a disk
            // that is gone is found out here, within `FOLDERS`.
            Folder { present, linked: present && crate::copy_git::may_start(path).is_ok() }
        };
        let folders: Vec<Folder> = entries.iter().map(|c| look(Path::new(&c.path))).collect();
        let branches: Vec<Branch> = branches.into_iter().filter(|b| look(&b.path).linked).collect();
        // Nobody waits any more: no git.
        if there.send(()).is_ok() {
            let until = Instant::now() + GIT_BUDGET;
            let all: Vec<Copy> = entries.into_iter().zip(folders).map(|(c, f)| copy(c, f, until)).collect();
            let tips = branches.into_iter().filter_map(|b| tip(&b, until).map(|t| (b.card, t))).collect();
            let _ = done.send((all, tips));
        }
        LOOKING.lock().get_or_insert_default().remove(&looking);
    });
    if started.is_err() {
        LOOKING.lock().get_or_insert_default().remove(&key);
        return None;
    }
    found.recv_timeout(FOLDERS).ok()?;
    read.recv_timeout(WHOLE.saturating_sub(from.elapsed())).ok()
}

fn read(boards: &KanbanStore, registry_dir: &Path, workspace_id: &str) -> ProjectRead {
    let cards = boards.peek(workspace_id);
    let branches = cards.iter().flatten().filter_map(branch).collect();
    let (copies, mut tips) = folders(registry_dir, branches, |path| path.is_dir());
    let cards = cards.map(|cards| cards.into_iter().filter(|c| !c.archived).map(|c| Card { tip: tips.remove(&c.id), ..card(c) }).collect());
    ProjectRead { workspace_id: workspace_id.to_string(), cards, copies }
}

#[tauri::command(async)]
pub fn wall_read(boards: State<'_, KanbanStore>, configs: State<'_, ProjectConfigStore>, workspace_id: String) -> ProjectRead {
    let _turn = TURN.lock();
    read(&boards, &configs.workspace_dir(&workspace_id), &workspace_id)
}

#[cfg(test)]
#[path = "wall_read_tests.rs"]
mod tests;
