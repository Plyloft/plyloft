use super::*;

pub(super) fn fixture() -> Room {
    let mut room = Room {
        enabled: true,
        ..Default::default()
    };
    for key in ["a", "b", "d", "f"] {
        room.nodes.push(Peer {
            version: None, trial: false, trial_available: false, launcher: false,
            name: None,
            role: None,
            id: key.into(),
            pty: format!("pty-{key}"),
            account: match key {
                "b" => Some("secondary".into()),
                _ => None,
            },
            cwd: "/same".into(),
            provider: if key == "d" || key == "f" {
                "Codex".into()
            } else {
                "Claude".into()
            },
            paused: false,
            ready: true,
            orchestrator: false,
            capable: true,
            thread: Some(id()),
            pid: None,
            epoch: 0,
            pending_resume: false,
            resume_source: None,
        })
    }
    room
}
pub(super) fn link(room: &mut Room, a: &str, b: &str, delegate: Option<&str>) {
    room.control(Action::Link {
        requirements: vec![],
        from: a.into(),
        to: b.into(),
        both: true,
        topic: "Review?".into(),
        repeat: false,
        delegate: delegate.map(str::to_string),
    })
    .unwrap();
}
fn ask(room: &mut Room, a: &str, b: &[&str]) -> Result<String> {
    room.post(
        a.into(),
        b.iter().map(|p| p.to_string()).collect(),
        "Review?".into(),
        "1111111111111111111111111111111111111111".into(),
        true,
        true,
    )
}
fn vote(room: &mut Room, key: &str, peer: &str, yes: bool) -> Result<()> {
    room.item(key)?.received.push(peer.into());
    room.review(key, peer.into(), yes, "Review only".into(), true)
}
#[test]
fn same_folder_and_account_switch_never_transfer_authority() {
    let mut r = fixture();
    link(
        &mut r,
        "d",
        "a",
        Some("1111111111111111111111111111111111111111"),
    );
    let key = ask(&mut r, "d", &["a"]).unwrap();
    assert!(r
        .review(&key, "f".into(), true, "not mine".into(), true)
        .is_err());
    assert!(r
        .review(&key, "a".into(), true, "before receipt".into(), true)
        .is_err());
    assert!(r.items[0].delegated);
    assert!(r.edges[0].delegate.is_none());
    r.remove("a");
    assert_eq!(r.items[0].status, "cancelled");
    assert!(r.edges.is_empty());
    assert!(vote(&mut r, &key, "b", true).is_err());
    assert!(ask(&mut r, "d", &["b"]).is_err());
    assert_eq!(r.peer("b").unwrap().account.as_deref(), Some("secondary"));
}
#[test]
fn a_link_never_implies_a_reverse_or_cross_workspace_route() {
    let mut r = fixture();
    link(&mut r, "d", "a", None);
    r.edges[0].both = false;
    assert!(ask(&mut r, "d", &["a"]).is_err());
    assert!(r
        .post(
            "a".into(),
            vec!["d".into()],
            "note".into(),
            "".into(),
            false,
            false
        )
        .is_err());
    assert!(r
        .post(
            "d".into(),
            vec!["a".into()],
            "note".into(),
            "".into(),
            false,
            false
        )
        .is_ok());
    assert!(ask(&mut r, "d", &["outside"]).is_err());
    let hub = Hub::default();
    hub.0.lock().insert("one".into(), r);
    assert!(hub
        .apply("two", Action::View, None)
        .unwrap()
        .items
        .is_empty());
    assert!(hub
        .apply("one", Action::Enable { enabled: true }, Some(0))
        .is_err());
    hub.end("pty-d");
    assert!(hub
        .apply("one", Action::View, None)
        .unwrap()
        .edges
        .is_empty());
    hub.shutdown();
    assert!(hub.0.lock().is_empty());
}
#[test]
fn human_approval_requires_all_votes_and_a_veto_is_terminal() {
    let mut r = fixture();
    link(
        &mut r,
        "d",
        "a",
        Some("1111111111111111111111111111111111111111"),
    );
    link(&mut r, "d", "f", None);
    let key = ask(&mut r, "d", &["a", "f"]).unwrap();
    assert!(!r.items[0].delegated);
    let decide = || Action::Decide {
        reason: None,
        id: key.clone(),
        approve: true,
    };
    vote(&mut r, &key, "a", true).unwrap();
    assert!(vote(&mut r, &key, "a", true).is_err());
    assert!(r.control(decide()).is_err());
    vote(&mut r, &key, "f", false).unwrap();
    assert!(r.control(decide()).is_err());
    assert_eq!(r.items[0].status, "rejected");
    let k = ask(&mut r, "d", &["a", "f"]).unwrap();
    for p in ["a", "f"] {
        vote(&mut r, &k, p, true).unwrap();
    }
    assert_eq!(r.items[0].status, "manual");
    r.control(Action::Decide {
        reason: None,
        id: k,
        approve: true,
    })
    .unwrap();
    assert_eq!(r.items[0].status, "approved");
}
#[test]
fn circular_wait_blocked_but_bidirectional_edges_are_valid() {
    let mut r = fixture();
    for (a, b) in [("d", "a"), ("a", "b"), ("b", "d")] {
        link(&mut r, a, b, None)
    }
    let k = ask(&mut r, "d", &["a"]).unwrap();
    ask(&mut r, "a", &["b"]).unwrap();
    assert!(ask(&mut r, "b", &["d"]).unwrap_err().contains("Circular"));
    r.control(Action::Cancel { id: k }).unwrap();
    assert!(ask(&mut r, "b", &["d"]).is_ok());
}
#[test]
fn interruption_revokes_even_an_approved_but_undelivered_response() {
    for target in [
        "*", "a", "d", "edge", "edit", "exit", "expire", "cancel", "disable",
    ] {
        let mut r = fixture();
        link(
            &mut r,
            "d",
            "a",
            Some("1111111111111111111111111111111111111111"),
        );
        let k = ask(&mut r, "d", &["a"]).unwrap();
        vote(&mut r, &k, "a", true).unwrap();
        assert_eq!(r.items[0].status, "approved");
        match target {
            "exit" => r.remove("a"),
            "disable" => r.control(Action::Enable { enabled: false }).unwrap(),
            "cancel" => r.control(Action::Cancel { id: k.clone() }).unwrap(),
            "expire" => r.expire(now() + TTL + 1),
            "edit" => link(&mut r, "d", "a", None),
            t => {
                let id = if t == "edge" {
                    r.edges[0].id.clone()
                } else {
                    t.into()
                };
                for paused in [true, false] {
                    r.control(Action::Pause {
                        id: id.clone(),
                        paused,
                    })
                    .unwrap();
                }
            }
        }
        assert!(
            r.items
                .iter()
                .all(|i| matches!(i.status, "expired" | "cancelled")),
            "{target}"
        );
        assert!(vote(&mut r, &k, "a", true).is_err());
    }
}
#[test]
fn grants_are_directional_single_use_and_revision_scoped() {
    let mut r = fixture();
    link(
        &mut r,
        "d",
        "a",
        Some("1111111111111111111111111111111111111111"),
    );
    let key = r
        .post(
            "d".into(),
            vec!["a".into()],
            "other".into(),
            "v2".into(),
            true,
            true,
        )
        .unwrap();
    assert!(!r.items[0].delegated);
    r.control(Action::Cancel { id: key }).unwrap();
    let key = ask(&mut r, "d", &["a"]).unwrap();
    assert!(r.items[0].delegated);
    r.control(Action::Takeover { id: key.clone() }).unwrap();
    vote(&mut r, &key, "a", true).unwrap();
    assert_eq!(r.items[0].status, "manual");
    r.control(Action::Cancel { id: key }).unwrap();
    ask(&mut r, "d", &["a"]).unwrap();
    assert!(!r.items[0].delegated);
}
#[test]
fn bad_input_and_forged_decider_do_not_change_state() {
    let mut r = fixture();
    link(&mut r, "d", "a", None);
    let version = r.version;
    assert!(ask(&mut r, "d", &["a", "a"]).is_err());
    assert!(r
        .post(
            "d".into(),
            vec!["a".into()],
            "\x1b[2J".into(),
            "v".into(),
            true,
            true
        )
        .is_err());
    assert!(serde_json::from_str::<Action>(
        r#"{"op":"decide","id":"id","approve":true,"as":"member"}"#
    )
    .is_err());
    assert_eq!(version, r.version);
    assert!(!serde_json::to_string(&r).unwrap().contains(r#""thread""#));
}

#[test]
fn advisory_scope_and_provenance_are_explicit() {
    let mut r = fixture();
    let sha = "1".repeat(40);
    link(&mut r, "d", "a", Some(&sha));
    let k = r
        .post(
            "d".into(),
            vec!["a".into()],
            "Other work".into(),
            sha.clone(),
            true,
            true,
        )
        .unwrap();
    assert!(!r.items[0].delegated);
    assert_eq!(r.edges[0].delegate, Some(sha));
    r.control(Action::Cancel { id: k }).unwrap();
    let key = ask(&mut r, "d", &["a"]).unwrap();
    r.review(&key, "a".into(), true, "Verbal review".into(), false)
        .unwrap();
    assert_eq!(r.items[0].reviews[0].origin, "member");
    assert_eq!(r.items[0].status, "manual");
    assert!(!r.items[0].delegated);
    assert!(r
        .control(Action::Link {
            requirements: vec![],
            from: "d".into(),
            to: "a".into(),
            both: true,
            topic: "Topic".into(),
            repeat: false,
            delegate: Some("HEAD".into())
        })
        .is_err());
}

#[test]
fn old_view_cannot_approve_or_rearm_a_different_generation() {
    let hub = Hub::default();
    let mut r = fixture();
    link(&mut r, "a", "d", None);
    let version = r.version;
    let epoch = r.peer("a").unwrap().epoch;
    hub.0.lock().insert("test".into(), r);
    let paused = hub
        .apply(
            "test",
            Action::Pause {
                id: "*".into(),
                paused: true,
            },
            Some(version),
        )
        .unwrap();
    assert!(paused.peer("a").unwrap().epoch > epoch);
    assert!(hub
        .apply(
            "test",
            Action::Pause {
                id: "*".into(),
                paused: false
            },
            Some(version)
        )
        .is_err());
    hub.end("pty-a");
    assert!(hub.0.lock()["test"].edges.is_empty());
}

#[test]
fn automatic_rename_waits_for_both_sides_of_a_review_but_never_blocks_user_input() {
    let hub = Hub::default();
    let mut room = fixture();
    link(&mut room, "d", "b", None);
    let key = ask(&mut room, "d", &["b"]).unwrap();
    hub.0.lock().insert("test".into(), room);
    assert!(!hub.prepare_input("pty-d", false, true));
    assert!(!hub.prepare_input("pty-b", false, true));
    assert!(hub.prepare_input("pty-a", true, true));
    vote(hub.0.lock().get_mut("test").unwrap(), &key, "b", true).unwrap();
    for pty in ["pty-d", "pty-b"] {
        assert!(!hub.prepare_input(pty, true, true));
    }
    assert_eq!(hub.0.lock()["test"].items[0].status, "manual");
    hub.submitted("pty-b");
    assert_eq!(hub.0.lock()["test"].items[0].status, "cancelled");
    assert!(!hub.prepare_input("pty-b", false, true));
    // The transport releases the held request when it returns the cancellation.
    hub.0.lock().get_mut("test").unwrap().items[0].held = false;
    assert!(hub.prepare_input("pty-b", false, true));
}

#[test]
fn input_during_a_wait_cannot_reuse_a_vote_on_a_new_task() {
    for actor in ["d", "a"] {
        let hub = Hub::default();
        let mut room = fixture();
        link(&mut room, "d", "a", Some(&"1".repeat(40)));
        let key = ask(&mut room, "d", &["a"]).unwrap();
        hub.0.lock().insert("test".into(), room);
        hub.submitted("pty-a"); // start a receive turn
        hub.submitted("pty-f"); // independent session in this folder
        {
            let mut rooms = hub.0.lock();
            let r = rooms.get_mut("test").unwrap();
            vote(r, &key, "a", true).unwrap();
            assert_eq!(r.items[0].status, "approved");
        }
        hub.submitted(&format!("pty-{actor}"));
        let rooms = hub.0.lock();
        let item = &rooms["test"].items[0];
        assert_eq!(item.status, "cancelled");
    }
}

#[test]
fn revoked_manual_relays_do_not_revive_with_a_new_link_or_after_expiry() {
    for case in [
        "relink",
        "pause",
        "workspace",
        "mute",
        "expire",
        "sender",
        "reviewer",
        "edit",
    ] {
        let mut r = fixture();
        link(&mut r, "d", "a", None);
        let id = r
            .post(
                "d".into(),
                vec!["a".into()],
                "test".into(),
                "v1".into(),
                true,
                false,
            )
            .unwrap();
        vote(&mut r, &id, "a", true).unwrap();
        r.control(Action::Decide {
            reason: None,
            id: id.clone(),
            approve: true,
        })
        .unwrap();
        let check = || Action::CheckRelay { id: id.clone() };
        r.control(check()).unwrap();
        let edge = r.edges[0].id.clone();
        match case {
            "relink" => {
                r.control(Action::Unlink { id: edge }).unwrap();
                link(&mut r, "d", "a", None);
            }
            "edit" => link(&mut r, "d", "a", None),
            "expire" => r.expire(now() + TTL + 1),
            "sender" | "reviewer" => {
                let hub = Hub::default();
                hub.0.lock().insert("test".into(), r);
                hub.submitted(if case == "sender" { "pty-d" } else { "pty-a" });
                r = hub.0.lock().remove("test").unwrap();
            }
            _ => {
                let target = match case {
                    "workspace" => "*",
                    "mute" => "a",
                    _ => &edge,
                };
                for paused in [true, false] {
                    r.control(Action::Pause {
                        id: target.into(),
                        paused,
                    })
                    .unwrap();
                }
            }
        }
        assert_eq!(
            r.items[0].status, "approved",
            "the historical verdict stays"
        );
        assert!(!r.items[0].relayable, "{case}");
        assert!(r.control(check()).is_err(), "{case}");
    }
}

#[test]
fn manual_requests_are_bound_to_the_requesting_turn_too() {
    let hub = Hub::default();
    let mut r = fixture();
    link(&mut r, "d", "a", None);
    let id = r
        .post(
            "d".into(),
            vec!["a".into()],
            "test".into(),
            "v1".into(),
            true,
            false,
        )
        .unwrap();
    hub.0.lock().insert("test".into(), r);
    hub.submitted("pty-d");
    let mut r = hub.0.lock().remove("test").unwrap();
    assert_eq!(r.items[0].status, "cancelled");
    assert!(r
        .review(&id, "a".into(), true, "late".into(), false)
        .is_err());
}

#[test]
fn a_resumed_copy_stays_available_but_never_inherits_a_route() {
    let hub = Hub::default();
    let mut r = fixture();
    let b = r.nodes.iter_mut().find(|p| p.id == "b").unwrap();
    b.ready = false;
    b.pending_resume = true;
    link(&mut r, "d", "b", None);
    link(&mut r, "d", "a", None);
    ask(&mut r, "d", &["b"]).unwrap();
    let copy = id();
    hub.0.lock().insert("test".into(), r);
    hub.followed("pty-b", Some("secondary"), Some(&copy));
    {
        let rooms = hub.0.lock();
        let r = &rooms["test"];
        let b = r.peer("b").expect("the replacement can be linked again");
        assert_eq!(b.thread.as_ref(), Some(&copy));
        assert!(!b.ready && !b.pending_resume);
        assert_eq!(r.items[0].status, "cancelled");
        assert_eq!(r.edges.len(), 1);
        assert!(r.edges[0].pair("d", "a"));
    }
    // A later conversation change is not a second launch.
    hub.followed("pty-b", Some("secondary"), Some(&id()));
    assert!(hub.0.lock()["test"].peer("b").is_err());
}

#[test]
fn first_tool_can_identify_a_copy_before_the_title_poll() {
    let mut r = fixture();
    let b = r.nodes.iter_mut().find(|p| p.id == "b").unwrap();
    b.ready = false;
    b.pending_resume = true;
    let copy = id();
    assert!(r.observe_claude("b", Some("secondary"), &copy));
    assert!(!r.peer("b").unwrap().ready);
    r.nodes.iter_mut().find(|p| p.id == "b").unwrap().ready = true;
    link(&mut r, "d", "b", None);
    let version = r.version;
    let hub = Hub::default();
    hub.0.lock().insert("test".into(), r);
    // A delayed poll for this exact same copy must not undo the new link.
    hub.followed("pty-b", Some("secondary"), Some(&copy));
    let rooms = hub.0.lock();
    assert_eq!(rooms["test"].version, version);
    assert_eq!(rooms["test"].edges.len(), 1);
    assert!(rooms["test"].peer("b").unwrap().ready);
}

#[test]
fn an_unverified_resume_cannot_claim_another_account_or_a_second_conversation() {
    let mut r = fixture();
    let other = r.peer("a").unwrap().thread.clone().unwrap();
    let b = r.nodes.iter_mut().find(|p| p.id == "b").unwrap();
    let source = b.thread.clone().unwrap();
    b.ready = false;
    b.pending_resume = true;
    assert!(!r.observe_claude("b", None, &id()));
    assert!(!r.observe_claude("b", Some("secondary"), "malformed"));
    assert!(!r.observe_claude("b", Some("secondary"), &other));
    assert!(!r.observe_claude("d", None, &id()));
    assert!(!r.observe_claude("a", None, &id()));
    assert!(r.observe_claude("b", Some("secondary"), &source));
    assert!(!r.observe_claude("b", Some("secondary"), &id()));
    assert_eq!(r.peer("b").unwrap().thread.as_ref(), Some(&source));
}

#[test]
fn paused_receivers_must_listen_again_and_unrelated_ones_continue() {
    let mut r = fixture();
    r.listening.extend(["d".to_string(), "a".to_string()]);
    for paused in [true, false] {
        r.control(Action::Pause {
            id: "d".into(),
            paused,
        })
        .unwrap();
        assert!(!r.listening.contains("d"));
        assert!(r.listening.contains("a"));
    }
    r.control(Action::Pause {
        id: "*".into(),
        paused: true,
    })
    .unwrap();
    assert!(r.listening.is_empty());
}

#[test]
fn codex_reset_only_retires_the_exact_launch_and_revokes_its_pending_review() {
    let mut r = fixture();
    link(&mut r, "a", "d", None);
    link(&mut r, "a", "f", None);
    let key = ask(&mut r, "a", &["d"]).unwrap();
    let reset = |id: &str, pty: &str| Action::RetireCodex {
        id: id.into(),
        pty: pty.into(),
    };
    assert!(r.control(reset("d", "pty-f")).is_err());
    assert!(r.control(reset("a", "pty-a")).is_err());
    assert!(r.item(&key).is_ok());
    r.control(reset("d", "pty-d")).unwrap();
    assert!(r.peer("d").is_err());
    assert_eq!(r.items[0].status, "cancelled");
    assert!(vote(&mut r, &key, "d", true).is_err());
    assert!(ask(&mut r, "a", &["f"]).is_ok());
    assert!(r.control(reset("d", "pty-d")).is_err());
}

fn repeated() -> Room {
    let mut r = fixture();
    r.control(
        serde_json::from_value(serde_json::json!({
            "op":"link", "from":"d", "to":"a", "both":true, "topic":"Review?",
            "delegate":"1".repeat(40), "repeat":true
        }))
        .unwrap(),
    )
    .unwrap();
    r
}

#[test]
fn three_explicit_decisions_share_one_deadline_and_wait_for_each_ack() {
    let mut r = repeated();
    let until = r.edges[0].until;
    for left in (0..3).rev() {
        let key = ask(&mut r, "d", &["a"]).unwrap();
        assert_eq!(r.items[0].deadline, until);
        assert!(r.items[0].delegated);
        assert!(ask(&mut r, "d", &["a"]).is_err());
        assert_eq!(r.edges[0].remaining, left);
        vote(&mut r, &key, "a", true).unwrap();
        assert_eq!(r.items[0].status, "approved");
        r.items[0].held = false;
        r.changed();
        if left > 0 {
            assert!(ask(&mut r, "d", &["a"]).is_err());
        }
        r.acknowledge_decision(&key);
        r.changed();
    }
    let fourth = ask(&mut r, "d", &["a"]).unwrap();
    vote(&mut r, &fourth, "a", true).unwrap();
    assert_eq!(r.items[0].status, "manual");
    assert!(r.edges[0].delegate.is_none());
}

#[test]
fn interrupted_grant_never_renews_or_moves_to_another_session() {
    for case in [
        "reject",
        "takeover",
        "cancel",
        "uncertain",
        "manual",
        "expire",
        "revoke",
        "switch",
    ] {
        let mut r = repeated();
        let id = ask(&mut r, "d", &["a"]).unwrap();
        match case {
            "reject" => vote(&mut r, &id, "a", false).unwrap(),
            "takeover" => r.control(Action::Takeover { id }).unwrap(),
            "cancel" => r.control(Action::Cancel { id }).unwrap(),
            "manual" => r
                .review(&id, "a".into(), true, "member".into(), false)
                .unwrap(),
            "expire" => r.expire(r.edges[0].until),
            "uncertain" => {
                r.items[0].close("uncertain");
                r.changed();
            }
            "switch" => r.invalidate("a"),
            _ => {
                vote(&mut r, &id, "a", true).unwrap();
                r.control(Action::Revoke {
                    id: r.edges[0].id.clone(),
                })
                .unwrap();
                assert_eq!(r.items[0].status, "manual");
            }
        }
        assert_eq!(r.edges[0].remaining, 0, "{case}");
        assert!(r.edges[0].delegate.is_none());
        assert!(!r.items[0].delegated);
    }
}

#[test]
fn other_topics_commits_directions_and_groups_cannot_spend_repeat_grants() {
    let mut r = repeated();
    link(&mut r, "d", "b", None);
    for (from, to, text, sha) in [
        ("a", vec!["d"], "Review?", "1"),
        ("d", vec!["a", "b"], "Review?", "1"),
        ("d", vec!["a"], "Other", "1"),
        ("d", vec!["a"], "Review?", "2"),
    ] {
        let id = r
            .post(
                from.into(),
                to.into_iter().map(String::from).collect(),
                text.into(),
                sha.repeat(40),
                true,
                true,
            )
            .unwrap();
        assert!(!r.items[0].delegated);
        r.control(Action::Cancel { id }).unwrap();
        assert_eq!(r.edges[0].remaining, 3);
    }
}

#[test]
fn same_open_group_in_another_order_is_not_a_second_request() {
    for review in [true, false] {
        let mut room = fixture();
        link(&mut room, "d", "f", None);
        link(&mut room, "d", "a", None);
        let post = |room: &mut Room, to: &[&str]| {
            room.post(
                "d".into(),
                to.iter().map(|s| s.to_string()).collect(),
                "Same work".into(),
                "revision".into(),
                review,
                true,
            )
        };
        let id = post(&mut room, &["f", "a"]).unwrap();
        let before = room.version;
        assert!(post(&mut room, &["a", "f"]).is_err());
        assert_eq!(room.version, before);
        assert_eq!(room.items[0].to, ["f", "a"]);
        let other = post(&mut room, &["a"]).unwrap();
        room.control(Action::Cancel { id }).unwrap();
        assert!(room.item(&other).is_ok());
        assert!(post(&mut room, &["a", "f"]).is_ok());
    }
}

#[test]
fn competing_decisions_on_one_version_have_exactly_one_winner() {
    let hub = Hub::default();
    let mut room = fixture();
    link(&mut room, "d", "a", None);
    let id = ask(&mut room, "d", &["a"]).unwrap();
    vote(&mut room, &id, "a", true).unwrap();
    let version = room.version;
    hub.0.lock().insert("w".into(), room);
    let barrier = std::sync::Barrier::new(2);
    std::thread::scope(|scope| {
        let decide = |approve| {
            barrier.wait();
            hub.apply(
                "w",
                Action::Decide {
                    reason: None,
                    id: id.clone(),
                    approve,
                },
                Some(version),
            )
        };
        let positive = scope.spawn(move || decide(true));
        let negative = decide(false);
        let positive = positive.join().unwrap();
        assert_ne!(positive.is_ok(), negative.is_ok());
        let current = hub.apply("w", Action::View, None).unwrap();
        assert_eq!(current.version, version + 1);
        assert_eq!(
            current.items[0].status,
            if positive.is_ok() {
                "approved"
            } else {
                "rejected"
            }
        );
    });
}

#[test]
fn five_sessions_keep_the_other_pair_alive_in_every_order() {
    // All 6! schedules per interruption. A and F review D, while B and C
    // have an independent review in the same folder and secondary account.
    for interruption in ["switch", "end", "pause", "submit"] {
        for order in 0..720 {
            let hub = Hub::default();
            let mut r = fixture();
            let mut c = r.peer("b").unwrap().clone();
            c.id = "c".into();
            c.pty = "pty-c".into();
            c.thread = Some(id());
            r.nodes.push(c);
            for (from, to) in [("d", "a"), ("d", "f"), ("b", "c")] {
                link(&mut r, from, to, None);
            }
            let independent = ask(&mut r, "b", &["c"]).unwrap();
            let key = ask(&mut r, "d", &["a", "f"]).unwrap();
            assert!(ask(&mut r, "a", &["d"]).is_err());
            assert!(ask(&mut r, "d", &["f", "a"]).is_err());
            hub.0.lock().insert("w".into(), r);
            let mut choices = vec!["a", "f", "decision", "interrupt", "c", "retry"];
            let mut rank = order;
            let mut stopped = false;
            while !choices.is_empty() {
                let index = rank % choices.len();
                rank /= choices.len();
                match choices.swap_remove(index) {
                    "interrupt" => {
                        match interruption {
                            "switch" => hub.followed("pty-a", Some("secondary"), Some(&id())),
                            "end" => hub.end("pty-f"),
                            "submit" => hub.submitted("pty-d"),
                            _ => {
                                for paused in [true, false] {
                                    hub.0
                                        .lock()
                                        .get_mut("w")
                                        .unwrap()
                                        .control(Action::Pause {
                                            id: "a".into(),
                                            paused,
                                        })
                                        .unwrap();
                                }
                            }
                        }
                        stopped = true;
                    }
                    "decision" => {
                        let mut rooms = hub.0.lock();
                        let room = rooms.get_mut("w").unwrap();
                        let expected = room.items[0].status == "manual" && !stopped;
                        assert_eq!(
                            room.control(Action::Decide {
                                reason: None,
                                id: key.clone(),
                                approve: true
                            })
                            .is_ok(),
                            expected
                        );
                    }
                    "c" => {
                        vote(hub.0.lock().get_mut("w").unwrap(), &independent, "c", true).unwrap()
                    }
                    event => {
                        let mut rooms = hub.0.lock();
                        let room = rooms.get_mut("w").unwrap();
                        let by = if event == "retry" { "a" } else { event };
                        let expected =
                            !stopped && !room.items[0].reviews.iter().any(|v| v.by == by);
                        assert_eq!(
                            room.review(&key, by.into(), true, "OK".into(), false)
                                .is_ok(),
                            expected
                        );
                    }
                }
                let rooms = hub.0.lock();
                let x = &rooms["w"].items[0];
                assert_eq!(x.id, key);
                if stopped {
                    assert_eq!(x.status, "cancelled", "{interruption} order {order}");
                    assert!(!x.reportable && !x.relayable);
                } else if x.status == "approved" {
                    assert_eq!(x.reviews.len(), 2);
                }
            }
            assert_eq!(hub.0.lock()["w"].items[1].status, "manual");
        }
    }
}

#[test]
fn time_jump_retires_both_the_wait_and_the_undelivered_delegated_decision() {
    // The Mac may wake after multiple deadlines or with its clock corrected.
    // Exercise both halves of a link without sleeping or changing system time.
    for rewind in [false, true] {
        let mut r = repeated();
        r.set_standby("d", true).unwrap();
        let ticket = r.standby["d"].ticket.clone();
        r.standby_call("d", &ticket).unwrap();
        let old = ask(&mut r, "d", &["a"]).unwrap();
        vote(&mut r, &old, "a", true).unwrap();
        assert_eq!(r.items[0].status, "approved");
        assert!(r.items[0].held);
        let before = r.version;
        let t = if rewind {
            r.edges[0].until - TTL - 1
        } else {
            r.standby["d"].until.max(r.edges[0].until)
        };
        r.expire(t);
        assert!(r.version > before);
        assert_eq!(r.items[0].status, "expired");
        assert!(!r.items[0].reportable);
        assert!(!r.items[0].relayable);
        assert!(r.edges[0].delegate.is_none());
        assert!(r.standby.is_empty());

        // Simulate fresh explicit opt-ins. A late ticket and acknowledgement
        // from the previous window cannot consume or release their budget.
        r.set_standby("d", true).unwrap();
        let new_ticket = r.standby["d"].ticket.clone();
        r.standby_call("d", &new_ticket).unwrap();
        assert!(r.standby_call("d", &ticket).is_err());
        assert_eq!(r.take_standby("d", &ticket, "a"), None);
        assert_eq!(r.standby["d"].remaining, 6);
        let new = ask(&mut r, "d", &["a"]).unwrap();
        r.acknowledge_decision(&old);
        assert!(vote(&mut r, &old, "a", true).is_err());
        vote(&mut r, &new, "a", true).unwrap();
        assert_eq!(r.items[0].status, "manual");
        assert_eq!(r.items[1].status, "expired");
    }
}

#[test]
fn separate_topic_binds_the_exact_route_without_spending_other_grants() {
    let mut r = fixture();
    let sha = "a".repeat(40);
    link(&mut r, "d", "a", Some(&sha));
    let post = |room: &mut Room, from: &str, to: &str, topic: Option<&str>, rev: &str| {
        room.post_scoped(
            from.into(),
            vec![to.into()],
            "Can we test now?".into(),
            rev.into(),
            true,
            true,
            topic,
        )
    };
    assert!(post(&mut r, "d", "a", Some("Other"), &sha).is_err());
    assert!(r.items.is_empty());
    for (from, to, topic, rev) in [
        ("a", "d", Some("Review?"), &sha),
        ("d", "a", None, &sha),
        ("d", "a", Some("Review?"), &"b".repeat(40)),
    ] {
        let id = post(&mut r, from, to, topic, rev).unwrap();
        assert!(!r.items[0].delegated);
        r.control(Action::Cancel { id }).unwrap();
        assert_eq!(r.edges[0].remaining, 1);
    }
    let id = post(&mut r, "d", "a", Some("Review?"), &sha).unwrap();
    assert!(r.items[0].delegated);
    assert_eq!(r.items[0].text, "Can we test now?");
    vote(&mut r, &id, "a", true).unwrap();
    assert_eq!(r.items[0].status, "approved");
}
#[test]
fn names_and_roles_are_ephemeral_and_never_grant_links() {
    let mut r = fixture();
    r.control(Action::Names {
        names: HashMap::from([
            ("a".into(), Some("QA".into())),
            ("b".into(), Some("QA".into())),
        ]),
    })
    .unwrap();
    r.control(Action::Role {
        id: "a".into(),
        role: Some("Reviewer".into()),
    })
    .unwrap();
    assert!(ask(&mut r, "d", &["QA"]).is_err());
    assert!(ask(&mut r, "d", &["a"]).is_err());
    assert!(r
        .control(Action::Role {
            id: "b".into(),
            role: Some("line\nbreak".into())
        })
        .is_err());
    r.remove("a");
    assert!(r
        .control(Action::Role {
            id: "a".into(),
            role: Some("stale".into())
        })
        .is_err());
    assert!(r.peer("b").unwrap().role.is_none());
    r.control(Action::Enable { enabled: false }).unwrap();
    assert!(r.peer("b").unwrap().name.is_none());
}
#[test]
fn rejection_reasons_are_bounded_and_do_not_survive_revocation_for_delivery() {
    let mut r = fixture();
    link(&mut r, "d", "a", None);
    let id = ask(&mut r, "d", &["a"]).unwrap();
    let reject = |reason| Action::Decide {
        id: id.clone(),
        approve: false,
        reason: Some(reason),
    };
    assert!(r.control(reject("è".repeat(501))).is_err());
    assert_eq!(r.items[0].status, "waiting");
    r.control(reject("Update the rollback plan".into()))
        .unwrap();
    assert_eq!(
        r.items[0].reason.as_deref(),
        Some("Update the rollback plan")
    );
    r.break_edge(0);
    assert!(!r.items[0].held);
}

#[test]
fn trial_only_covers_new_canonical_patches() {
    assert!(trial_candidate("Claude", "2.1.355"));
    assert!(trial_candidate("Codex", "0.179.1"));
    assert!(!can_try("Claude", "2.1.353", false));
    for s in ["2.1.352", "2.1.0999", "2.1.+355", "2.1.355-rc", "2.1.355+1", "3.0.0", "2.1", "2.1.355.1", "2.1.355\n"] {
        assert!(!trial_candidate("Claude", s));
    }
    // On Windows nothing is inherited: what a Mac measured is tried there too.
    for (provider, version) in [("Claude", "2.1.353"), ("Claude", "2.1.358"), ("Codex", "0.178.0"), ("Codex", "0.179.0"), ("Codex", "0.180.0"), ("Codex", "0.180.1"), ("Claude", "2.2.0"), ("Codex", "0.181.0")] {
        assert!(can_try(provider, version, true), "{provider} {version}");
    }
    for (provider, version) in [("Claude", "2.1.352"), ("Claude", "3.0.0"), ("Codex", "0.177.9"), ("Codex", "1.0.0"), ("Codex", "0.180.0-rc")] {
        assert!(!can_try(provider, version, true), "{provider} {version}");
    }
    assert!(trial_candidate("Codex", "0.180.1"));
    assert!(!can_try("Codex", "0.180.0", false));
    // A later one is tried, never taken for measured.
    assert!(trial_candidate("Codex", "0.181.0") && trial_candidate("Claude", "2.2.0"));
    assert!(!transport::compatible("Codex", Some("0.181.0")) && !transport::compatible("Claude", Some("2.2.0")));
    assert!(!trial_candidate("Other", "0.179.1"));
}

#[cfg(any(target_os = "macos", windows))]
#[test]
fn trial_is_per_workspace_and_version_and_cannot_authorize_or_wake() {
    let hub = Hub::default();
    let mut r = fixture();
    r.nodes[0].version = Some("2.1.355".into());
    r.nodes[0].capable = false;
    r.nodes[0].ready = false;
    r.nodes[0].trial_available = true;
    hub.0.lock().insert("test".into(), r);
    let opt = |v:&str| Action::Trial { id:"a".into(), version:v.into() };
    assert!(hub.apply("test", opt("2.1.356"), Some(0)).is_err());
    let mut r = hub.apply("test", opt("2.1.355"), Some(0)).unwrap();
    assert!(hub.trial_allowed("test", "Claude", "2.1.355"));
    assert!(!hub.trial_allowed("other", "Claude", "2.1.355"));
    assert!(!hub.trial_allowed("test", "Claude", "2.1.356"));
    assert!(!r.nodes[0].capable);
    r.nodes[1].trial = true;
    link(&mut r, "b", "d", None);
    assert!(r.control(Action::Wake { id: r.edges[0].id.clone(), enabled: true }).is_err());
    for (from,to) in [("b","d"),("d","b")] {
        assert!(r.control(Action::Link { from:from.into(), to:to.into(), both:true,
            requirements:vec![], topic:"Review?".into(), delegate:Some("1".repeat(40)), repeat:false }).is_err());
    }
    r.control(Action::Enable { enabled:false }).unwrap();
    r.control(Action::Enable { enabled:true }).unwrap();
    assert!(r.trials.is_empty());
    assert!(r.nodes[1].thread.is_none() && r.nodes[1].resume_source.is_none());
    assert!(!r.nodes[1].capable && !r.nodes[1].ready);
}

#[test]
fn trial_reviews_cannot_consume_a_grant_and_a_veto_still_stops_work() {
    for yes in [true, false] {
        let mut r = fixture();
        link(&mut r, "d", "a", Some(&"1".repeat(40)));
        // Even a stale rule that predated the trial must not apply.
        r.nodes[0].trial = true;
        let key = ask(&mut r, "d", &["a"]).unwrap();
        vote(&mut r, &key, "a", yes).unwrap();
        assert!(!r.items[0].delegated);
        assert_eq!(r.items[0].status, if yes { "manual" } else { "rejected" });
        let result = r.control(Action::Decide { id: key, approve: true, reason: None });
        assert_eq!(result.is_ok(), yes);
    }
}

#[test]
fn codex_retirement_is_idempotent_and_cannot_remove_a_sibling() {
    let hub = Hub::default();
    let mut r = fixture();
    link(&mut r, "d", "a", None);
    ask(&mut r, "d", &["a"]).unwrap();
    hub.0.lock().insert("test".into(), r);
    for pty in ["pty-a", "pty-d", "pty-d"] {
        hub.retire_codex(pty);
    }
    let rooms = hub.0.lock();
    let r = &rooms["test"];
    assert_eq!(r.items[0].status, "cancelled");
    assert!(r.edges.is_empty());
    assert!(r.peer("a").is_ok() && r.peer("f").is_ok() && r.peer("d").is_err());
}

#[test]
fn fifteen_sessions_one_reviewer_independent_requests_and_expiry() {
    let mut r = fixture();
    r.nodes.truncate(1);
    let mut pending = Vec::new();
    for i in 1..=14 {
        let mut peer = r.nodes[0].clone();
        peer.id = format!("worker-{i}");
        peer.pty = format!("pty-{i}");
        peer.provider = if i % 2 == 0 { "Claude" } else { "Codex" }.into();
        peer.thread = Some(id());
        let who = peer.id.clone();
        r.nodes.push(peer);
        link(&mut r, &who, "a", None);
        pending.push(ask(&mut r, &who, &["a"]).unwrap());
    }
    assert_eq!((r.nodes.len(),r.edges.len(),r.items.len()), (15,14,14));
    assert_eq!(pending.iter().collect::<HashSet<_>>().len(),14);
    assert!(ask(&mut r, "a", &["worker-1"]).is_err());
    r.remove("worker-1");
    assert_eq!(r.items.iter().find(|x| x.id == pending[0]).unwrap().status, "cancelled");
    for key in pending.iter().skip(1).take(12).rev() {
        vote(&mut r, key, "a", true).unwrap();
        assert_eq!(r.item(key).unwrap().status, "manual");
        r.control(Action::Decide { id:key.clone(), approve:true, reason:None }).unwrap();
        assert!(r.control(Action::Decide { id:key.clone(), approve:true, reason:None }).is_err());
    }
    assert_eq!(r.items.iter().filter(|item| item.status == "approved").count(), 12);
    assert_eq!(r.items.iter().find(|x| x.id == pending[13]).unwrap().status, "waiting");
    r.expire(now() + TTL + 1);
    assert!(!r.items.iter().any(Item::open));
}

/// Said before Connect is on, and never of a CLI that works by hand anyway.
#[cfg(windows)]
#[test]
fn a_trial_is_announced_only_for_a_version_that_will_ask() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("node.exe"), "").unwrap();
    std::fs::write(dir.path().join("cli.js"), "").unwrap();
    let shim = "@ECHO off\r\nSETLOCAL\r\nSET \"_prog=node\"\r\n\"%_prog%\"  \"%dp0%\\cli.js\" %*\r\n";
    std::fs::write(dir.path().join("codex.cmd"), shim).unwrap();
    let at = |name: &str| Some(dir.path().join(name).to_str().unwrap().to_owned());
    let mut env = crate::shell_env::ShellEnv {
        claude_path: at("claude.exe"),
        claude_version: Some("2.1.359".into()),
        codex_path: at("codex.exe"),
        codex_version: Some("0.180.1".into()),
        ..Default::default()
    };
    assert_eq!(asks_trial(&env), ["Claude", "Codex"]);
    env.codex_path = at("codex.cmd");
    assert_eq!(asks_trial(&env), ["Claude"]);
    // Codex's own package, which can be told.
    let npm = compatibility::windows::npm::checks::Installed::here(dir.path());
    let was = std::mem::replace(&mut env.codex_path, Some(npm.cmd.to_str().unwrap().to_owned()));
    env.path = npm.path.clone();
    assert_eq!(asks_trial(&env), ["Claude", "Codex"]);
    env.codex_version = Some("0.180.0".into()); // proved there
    assert_eq!(asks_trial(&env), ["Claude"]);
    env.codex_path = was;
    // Proved there, too old to be tried, unknown.
    for version in [Some("2.1.358".into()), Some("2.1.200".into()), None] {
        env.claude_version = version;
        assert!(asks_trial(&env).is_empty());
    }
}

/// It left Connect on purpose, and the window has to be able to say so.
#[test]
fn a_claude_that_changed_conversation_is_named_until_its_terminal_closes() {
    let hub = Hub::default();
    hub.0.lock().insert("w".into(), fixture());
    hub.0.lock().insert("other".into(), Room { enabled: true, ..Default::default() });
    let left = |ws: &str| serde_json::to_value(&hub.0.lock()[ws]).unwrap()["left"].clone();
    let same = hub.0.lock()["w"].peer("a").unwrap().thread.clone().unwrap();
    hub.followed("pty-a", None, Some(&same));
    assert_eq!(left("w"), serde_json::json!([]));
    let before = hub.0.lock()["w"].version;
    hub.followed("pty-a", None, Some(&id()));
    assert!(hub.0.lock()["w"].peer("a").is_err() && hub.0.lock()["w"].version > before);
    assert_eq!(left("w"), serde_json::json!(["pty-a"]));
    assert_eq!(left("other"), serde_json::json!([]));
    hub.end("pty-a");
    assert_eq!(left("w"), serde_json::json!([]));
    // A moment without a conversation may only be the end; one after it isn't.
    hub.followed("pty-b", Some("secondary"), None);
    assert_eq!(left("w"), serde_json::json!([]));
    hub.followed("pty-b", Some("secondary"), Some(&id()));
    assert_eq!(left("w"), serde_json::json!(["pty-b"]));
}
