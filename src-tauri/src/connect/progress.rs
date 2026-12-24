//! A delivery receipt alone never marks work as resumed or complete.
use super::*;

#[derive(Clone, Serialize)]
pub(super) struct Progress {
    pub(super) stage: String,
    pub(super) text: String,
    pub(super) at: i64,
    pub(super) note: String,
}

impl Room {
    pub(super) fn report(
        &mut self,
        from: &str,
        key: &str,
        stage: String,
        text: String,
    ) -> Result<String> {
        self.expire(now());
        let item = self
            .items
            .iter()
            .find(|x| {
                x.id == key && x.from == from && x.reportable && x.status == "approved" && !x.held
            })
            .ok_or("No delivered decision for this conversation.")?;
        let label = match (item.progress.is_empty(), stage.as_str()) {
            (true, "resumed") => "Resumed",
            (false, "completed") => "Completed",
            (_, "blocked") => "Blocked",
            _ => return Err("Report resumed once before completed, or report blocked.".into()),
        };
        let text = clean(&text, 2000)?;
        let to = item.to.clone();
        let body = format!(
            "Agent report · {label} · {} · {}\n{text}",
            item.id, item.revision
        );
        let note = self.post(from.to_owned(), to, body, String::new(), false, true)?;
        let item = self
            .items
            .iter_mut()
            .find(|x| x.id == key)
            .expect("reportable requests are retained");
        item.reportable = stage == "resumed";
        item.progress.push(Progress {
            stage,
            text,
            at: now(),
            note: note.clone(),
        });
        Ok(note)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{fixture, link};
    use super::*;
    #[test]
    fn only_the_acknowledged_requester_reports_once_to_original_reviewers() {
        let mut r = fixture();
        link(&mut r, "d", "a", None);
        let id = r
            .post(
                "d".into(),
                vec!["a".into()],
                "Question".into(),
                "task-1".into(),
                true,
                true,
            )
            .unwrap();
        let send = |r: &mut Room, who: &str, stage: &str| {
            r.report(who, &id, stage.into(), "synthetic".into())
        };
        r.items[0].status = "approved";
        assert!(send(&mut r, "d", "resumed").is_err());
        r.items[0].held = false;
        r.items[0].reportable = true;
        assert!(send(&mut r, "a", "resumed").is_err());
        assert!(send(&mut r, "d", "completed").is_err());
        send(&mut r, "d", "resumed").unwrap();
        assert_eq!(r.items[0].to, ["a"]);
        assert!(send(&mut r, "d", "resumed").is_err());
        let mut changed = r.clone();
        changed.invalidate("a");
        assert!(send(&mut changed, "d", "completed").is_err());
        send(&mut r, "d", "completed").unwrap();
        assert_eq!(r.items[2].progress.len(), 2);
        assert!(send(&mut r, "d", "blocked").is_err());
    }
}
