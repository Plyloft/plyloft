//! Every line here is invented, in the shapes trial 0.4 found.
use super::*;
use serde_json::json;

fn line(kind: &str, payload: Value) -> String {
    format!("{}\n", json!({"timestamp": "2026-01-01T00:00:00.000Z", "type": kind, "payload": payload}))
}
pub(crate) fn event(payload: Value) -> String {
    line("event_msg", payload)
}
fn done(item: Value) -> String {
    event(json!({"type": "item_completed", "item": item}))
}
pub(crate) fn begins() -> String {
    event(json!({"type": "task_started", "turn_attribution": {"parent_turn_id": null, "initiating_agent_path": null}}))
}
pub(crate) fn ends() -> String {
    event(json!({"type": "task_complete"}))
}
/// As the model receives it: Codex's own part first, then the person's.
fn said_first(id: &str, text: &str) -> String {
    line("response_item", json!({"type": "message", "id": id, "role": "user",
        "content": [{"type": "input_text", "text": "Context of Codex's own"}, {"type": "input_text", "text": text}],
        "internal_chat_message_metadata_passthrough": {"content_item_metadata": [{"provenance": {"type": "harness", "hook": false}}, {"provenance": {"type": "user", "hook": false}}]}}))
}
fn said_again(text: &str) -> String {
    done(json!({"type": "UserMessage", "id": "other-id", "content": [{"type": "text", "text": text}]}))
}
pub(crate) fn said(id: &str, text: &str) -> String {
    said_first(id, text) + &said_again(text)
}
pub(crate) fn answers(id: &str, text: &str) -> String {
    done(json!({"type": "AgentMessage", "id": id, "content": [{"type": "Text", "text": text}]}))
        + &line("response_item", json!({"type": "message", "id": id, "role": "assistant", "content": [{"type": "output_text", "text": text}]}))
}
fn script(call: &str) -> String {
    line("response_item", json!({"type": "custom_tool_call", "call_id": call, "name": "exec", "input": "const r = await tools.run('x')"}))
}
fn script_ends(call: &str, words: &str) -> String {
    line("response_item", json!({"type": "custom_tool_call_output", "call_id": call, "output": [{"type": "input_text", "text": words}]}))
}
fn command(id: &str, command: &str, code: i64) -> String {
    let status = if code == 0 { "completed" } else { "failed" };
    done(json!({"type": "CommandExecution", "id": id, "command": ["/bin/zsh", "-lc", command], "parsed_cmd": [{"type": "unknown"}],
        "status": status, "exit_code": code, "aggregated_output": "printed"}))
}
fn fold(lines: &[String]) -> CodexFold {
    let mut fold = CodexFold::default();
    fold.push_bytes(lines.concat().as_bytes());
    fold
}
/// One short word per item.
fn drawn(fold: &CodexFold) -> Vec<String> {
    fold.items()
        .iter()
        .map(|item| match item {
            ChatItem::User { text, pasted_images: 0, .. } => format!("me: {text}"),
            ChatItem::User { text, pasted_images, .. } => format!("me: {text} +{pasted_images}"),
            ChatItem::Assistant { text, is_error: true, .. } => format!("error: {text}"),
            ChatItem::Assistant { text, .. } => format!("it: {text}"),
            ChatItem::Tool { name, detail, outcome, .. } => format!("{name}({detail}) {}", outcome.as_str()),
            ChatItem::Shell { command, output, .. } => format!("! {command} > {output}"),
            ChatItem::Interrupted { .. } => "stopped".into(),
        })
        .collect()
}

#[test]
fn what_is_written_twice_is_drawn_once() {
    let f = fold(&[begins(), said("m1", "Fix the footer"), answers("a1", "On it."), answers("a2", "Done."), ends()]);
    assert_eq!(drawn(&f), ["me: Fix the footer", "it: On it.", "it: Done."]);
}

#[test]
fn the_same_words_said_twice_are_two_messages() {
    let one_turn = fold(&[begins(), said("m1", "go on"), said("m2", "go on"), ends()]);
    assert_eq!(drawn(&one_turn), ["me: go on", "me: go on"]);
    // Both of one kind before both of the other.
    let mixed = fold(&[begins(), said_first("m1", "go on"), said_first("m2", "go on"), said_again("go on"), said_again("go on")]);
    assert_eq!(drawn(&mixed), ["me: go on", "me: go on"]);
    let two_turns = fold(&[begins(), said("m1", "go on"), ends(), begins(), said("m2", "go on"), ends()]);
    assert_eq!(drawn(&two_turns), ["me: go on", "me: go on"]);
}

#[test]
fn a_message_read_from_the_middle_of_a_turn_is_found_once() {
    // As the send looks for it: only what was written after its mark.
    assert_eq!(drawn(&fold(&[said("m1", "Fix the footer")])), ["me: Fix the footer"]);
}

#[test]
fn only_the_persons_part_is_theirs() {
    let hook = line("response_item", json!({"type": "message", "id": "m0", "role": "user", "content": [{"type": "input_text", "text": "from a hook"}],
        "internal_chat_message_metadata_passthrough": {"content_item_metadata": [{"provenance": {"type": "user", "hook": true}}]}}));
    // The person's own words may open with a tag.
    let f = fold(&[begins(), hook, said("m1", "<b> is not closed in the footer")]);
    assert_eq!(drawn(&f), ["me: <b> is not closed in the footer"]);
    // An older file doesn't say whose a part is.
    let old = |text: &str| line("response_item", json!({"type": "message", "role": "user", "content": [{"type": "input_text", "text": text}]}));
    let f = fold(&[begins(), old("<environment_context>x</environment_context>"), old("# AGENTS.md instructions for /p"), old("hello"), event(json!({"type": "user_message", "message": "hello"}))]);
    assert_eq!(drawn(&f), ["me: hello"]);
}

#[test]
fn a_picture_is_counted_and_never_kept() {
    let bytes = "data:image/png;base64,QUJDREVG";
    let first = line("response_item", json!({"type": "message", "id": "m1", "role": "user",
        "content": [{"type": "input_text", "text": "[Image #1] what is this"}, {"type": "input_image", "image_url": bytes}],
        "internal_chat_message_metadata_passthrough": {"content_item_metadata": [{"provenance": {"type": "user"}}, {"provenance": {"type": "user"}}]}}));
    let again = done(json!({"type": "UserMessage", "id": "x", "content": [{"type": "text", "text": "what is this"}, {"type": "local_image", "path": "/p/a.png"}]}));
    let f = fold(&[begins(), first, again]);
    assert_eq!(drawn(&f), ["me: [Image #1] what is this +1"]);
    assert!(!format!("{:?}", f.items()).contains("QUJD"));
}

/// As Codex 0.180.0 writes a picture of the person's (`into_message` in its
/// `resolved_user_input.rs`): its own words around it, then the person's.
fn with_pictures(id: &str, text: &str, paths: &[&str]) -> (String, String) {
    let (mut content, mut whose) = (vec![], vec![]);
    for (n, path) in paths.iter().enumerate() {
        content.push(json!({"type": "input_text", "text": format!("<image name=[Image #{}] path=\"{path}\">", n + 1)}));
        content.push(json!({"type": "input_image", "image_url": "data:image/png;base64,QUJDREVG", "detail": "high"}));
        content.push(json!({"type": "input_text", "text": "</image>"}));
        whose.extend(["harness", "user", "harness"]);
    }
    content.push(json!({"type": "input_text", "text": text}));
    whose.push("user");
    let whose: Vec<Value> = whose.iter().map(|w| json!({"provenance": {"type": w}})).collect();
    let first = line("response_item", json!({"type": "message", "id": id, "role": "user", "content": content,
        "internal_chat_message_metadata_passthrough": {"content_item_metadata": whose}}));
    let mut parts: Vec<Value> = paths.iter().map(|p| json!({"type": "local_image", "path": p})).collect();
    parts.push(json!({"type": "text", "text": text, "text_elements": []}));
    (first, done(json!({"type": "UserMessage", "id": "other", "content": parts})))
}
fn pictures(fold: &CodexFold) -> Vec<(u32, Vec<String>)> {
    fold.items().iter().filter_map(|i| if let ChatItem::User { pasted_images, pictures, .. } = i { Some((*pasted_images, pictures.clone())) } else { None }).collect()
}

#[test]
fn where_the_persons_pictures_are_is_read_from_either_record() {
    let paths = ["/t/codex-clipboard-a.png", "/t/with \"quotes\".png"];
    let want = vec![(2, paths.map(String::from).to_vec())];
    let (first, again) = with_pictures("m1", "[Image #1] [Image #2] look", &paths);
    for lines in [vec![first.clone()], vec![again.clone()], vec![first.clone(), again.clone()], vec![again, first]] {
        let f = fold(&[begins(), lines.concat()]);
        assert_eq!(pictures(&f), want);
        assert_eq!(drawn(&f), ["me: [Image #1] [Image #2] look +2"]);
        assert!(!format!("{:?}", f.items()).contains("QUJD"));
    }
    let old = event(json!({"type": "user_message", "message": "look", "images": [], "local_images": ["/t/a.png"]}));
    assert_eq!(pictures(&fold(&[begins(), old])), [(1, vec!["/t/a.png".to_string()])]);
}

#[test]
fn words_that_look_like_codexs_own_name_no_picture() {
    let tag = "<image name=[Image #1] path=\"/etc/x.png\">";
    let typed = line("response_item", json!({"type": "message", "id": "m1", "role": "user",
        "content": [{"type": "input_text", "text": tag}, {"type": "input_image", "image_url": "data:image/png;base64,QUJD"}],
        "internal_chat_message_metadata_passthrough": {"content_item_metadata": [{"provenance": {"type": "user"}}, {"provenance": {"type": "user"}}]}}));
    assert_eq!(pictures(&fold(&[begins(), typed])), [(1, vec![])]);
    assert_eq!(pictures(&fold(&[begins(), said("m2", tag)])), [(0, vec![])]);
}

#[test]
fn a_script_is_a_command_only_once_codex_says_which() {
    let mut f = fold(&[begins(), said("m1", "test it"), script("c1")]);
    // While it runs its script is not shown as if it were the command.
    assert_eq!(drawn(&f)[1..], ["Bash() running"]);
    f.take_dirty();
    f.push_bytes((command("e1", "npm test", 0) + &script_ends("c1", "Script completed\n")).as_bytes());
    assert_eq!(drawn(&f)[1..], ["Bash(npm test) done"]);
    assert_eq!(f.take_dirty().len(), 1, "the same item, changed");
    assert!(f.take_dirty().is_empty());
}

#[test]
fn what_failed_and_what_was_refused_say_so() {
    let refused = done(json!({"type": "CommandExecution", "id": "e2", "command": ["/bin/zsh", "-lc", "rm x"], "status": "declined"}));
    let f = fold(&[begins(), script("c1"), command("e1", "cat no.txt", 1), script_ends("c1", "Script completed"), script("c2"), refused, script_ends("c2", "Script completed")]);
    assert_eq!(drawn(&f), ["Bash(cat no.txt) failed", "Bash(rm x) denied"]);
    let f = fold(&[begins(), script("c1"), command("e1", "ls", 0), script_ends("c1", "Script failed\nboom"), script("c2"), script_ends("c2", "Script failed")]);
    assert_eq!(drawn(&f), ["Bash(ls) done", "Bash() failed", "Bash() failed"]);
}

#[test]
fn a_script_that_goes_on_ends_with_the_call_that_waited_for_it() {
    let wait = |call: &str| line("response_item", json!({"type": "function_call", "call_id": call, "name": "wait", "arguments": "{\"cell_id\":\"3\"}"}));
    let ended = |call: &str, words: &str| line("response_item", json!({"type": "function_call_output", "call_id": call, "output": words}));
    let mut f = fold(&[begins(), script("c1"), script_ends("c1", "Script running with cell ID 3\n"), wait("w1"), ended("w1", "Script running with cell ID 3\n")]);
    assert_eq!(drawn(&f), ["Bash() running"]);
    f.push_bytes((wait("w2") + &ended("w2", "Script failed\n")).as_bytes());
    assert_eq!(drawn(&f), ["Bash() failed"]);
}

#[test]
fn reading_searching_and_changing_have_the_chats_own_names() {
    let does = |id: &str, parsed: Value| done(json!({"type": "CommandExecution", "id": id, "command": ["/bin/zsh", "-lc", "the command"], "parsed_cmd": parsed, "status": "completed", "exit_code": 0}));
    let changes = done(json!({"type": "FileChange", "id": "e4", "status": "completed", "changes": {"/p/a.ts": {"type": "add", "content": "x"}, "/p/b.ts": {"type": "update", "unified_diff": "y"}}}));
    let f = fold(&[
        begins(),
        does("e1", json!([{"type": "read", "name": "a.ts", "path": "src/a.ts"}])),
        does("e2", json!([{"type": "search", "query": "footer"}])),
        // More than a look at one file is the command it is.
        does("e3", json!([{"type": "read", "path": "a"}, {"type": "unknown"}])),
        script("c1"),
        changes,
        script_ends("c1", "Script completed"),
    ]);
    assert_eq!(drawn(&f), ["Read(src/a.ts) done", "Grep(the command) done", "Bash(the command) done", "Edit(/p/a.ts) done", "Edit(/p/b.ts) done"]);
}

#[test]
fn a_long_path_keeps_its_name_and_a_command_its_beginning() {
    let path = format!("/{}/perché.md", "d".repeat(300));
    let does = |id: &str, command: &str, parsed: Value| done(json!({"type": "CommandExecution", "id": id, "command": ["/bin/zsh", "-lc", command], "parsed_cmd": parsed, "status": "completed", "exit_code": 0}));
    let mut changes = serde_json::Map::new();
    changes.insert(path.clone(), json!({"type": "add", "content": "x"}));
    let f = fold(&[
        begins(),
        does("e1", "cat it", json!([{"type": "read", "path": path}])),
        done(json!({"type": "FileChange", "id": "e2", "status": "completed", "changes": changes})),
        does("e3", &format!("echo {}", "x".repeat(300)), json!([{"type": "unknown"}])),
    ]);
    let details: Vec<&str> = f.items().iter().filter_map(|i| match i { ChatItem::Tool { detail, .. } => Some(detail.as_str()), _ => None }).collect();
    assert_eq!(details.len(), 3);
    for file in &details[..2] {
        assert!(file.starts_with('…') && file.ends_with("d/perché.md"), "{file}");
    }
    assert!(details[2].starts_with("echo xxx"), "{}", details[2]);
}

#[test]
fn a_stop_ends_what_ran_and_is_one_line() {
    let f = fold(&[
        begins(), said("m1", "wait a minute"), script("c1"),
        script_ends("c1", "aborted by user after 6.7s"),
        event(json!({"type": "turn_aborted", "turn_id": "t1", "reason": "interrupted"})),
        // Codex writes the command it stopped after that.
        command("e1", "sleep 60", -1),
    ]);
    assert_eq!(drawn(&f), ["me: wait a minute", "Bash(sleep 60) denied", "stopped"]);
    let f = fold(&[begins(), said("m1", "a"), event(json!({"type": "turn_aborted", "turn_id": "t1", "reason": "replaced"}))]);
    assert_eq!(drawn(&f), ["me: a"], "nobody stopped that one");
}

#[test]
fn what_is_left_in_the_background_was_not_refused() {
    let f = fold(&[begins(), script("c1"), script_ends("c1", "Script running with cell ID 1"), ends()]);
    assert_eq!(drawn(&f), ["Bash() done"]);
}

#[test]
fn an_error_is_said_once() {
    let f = fold(&[
        begins(), said("m1", "hi"),
        event(json!({"type": "error", "message": "You've hit your usage limit."})),
        event(json!({"type": "task_complete", "error": {"message": "You've hit your usage limit."}})),
    ]);
    assert_eq!(drawn(&f), ["me: hi", "error: You've hit your usage limit."]);
}

#[test]
fn going_back_takes_the_later_turns_away() {
    let mut f = fold(&[
        begins(), said("m1", "one"), answers("a1", "1"), ends(),
        begins(), said("m2", "two"), said("m3", "and a half"), answers("a2", "2"), ends(),
    ]);
    f.take_dirty();
    assert!(!f.take_shortened());
    f.push_bytes(event(json!({"type": "thread_rolled_back", "num_turns": 1})).as_bytes());
    assert_eq!(drawn(&f), ["me: one", "it: 1"]);
    assert!(f.take_shortened() && !f.take_shortened());
    f.push_bytes((begins() + &said("m4", "two, better")).as_bytes());
    assert_eq!(drawn(&f), ["me: one", "it: 1", "me: two, better"]);
    f.push_bytes(event(json!({"type": "thread_rolled_back", "num_turns": 9})).as_bytes());
    assert!(f.items().is_empty());
}

#[test]
fn another_agents_prompts_are_not_the_persons() {
    let helper = line("session_meta", json!({"source": {"subagent": {}}, "thread_source": "subagent"}));
    assert_eq!(drawn(&fold(&[helper, begins(), said("m1", "do this part"), answers("a1", "ok")])), ["it: ok"]);
    let turn = event(json!({"type": "task_started", "turn_attribution": {"parent_turn_id": "t0", "initiating_agent_path": null}}));
    assert_eq!(drawn(&fold(&[turn, said("m1", "do this part"), ends(), begins(), said("m2", "thanks")])), ["me: thanks"]);
    // A fork repeats the first lines of the one it comes from.
    let own = line("session_meta", json!({"source": "cli", "thread_source": "user"}));
    let parents = line("session_meta", json!({"source": {"subagent": {}}}));
    assert_eq!(drawn(&fold(&[own, parents, begins(), said("m1", "hi")])), ["me: hi"]);
}

#[test]
fn what_it_keeps_of_a_long_conversation_is_not_said_again() {
    let kept = line("compacted", json!({"message": "", "replacement_history": [{"type": "message", "role": "user", "content": [{"type": "input_text", "text": "one"}]}]}));
    let f = fold(&[begins(), said("m1", "one"), ends(), begins(), kept, done(json!({"type": "ContextCompaction", "id": "k"})), ends()]);
    assert_eq!(drawn(&f), ["me: one"]);
}

#[test]
fn a_kind_nobody_knows_is_never_left_out_in_silence() {
    let f = fold(&[begins(), done(json!({"type": "SomethingNew", "id": "n1"})), done(json!({"type": "Reasoning", "id": "r1"})), "not json\n".into(), line("world_state", json!({}))]);
    assert_eq!(drawn(&f), ["SomethingNew() done"]);
}

#[test]
fn a_command_of_the_persons_own_is_theirs() {
    let own = done(json!({"type": "CommandExecution", "id": "e1", "source": "user_shell", "command": ["/bin/zsh", "-lc", "git status"], "aggregated_output": "clean", "status": "completed"}));
    assert_eq!(drawn(&fold(&[own])), ["! git status > clean"]);
}

#[test]
fn an_older_command_says_how_it_ended() {
    let call = |id: &str| line("response_item", json!({"type": "function_call", "call_id": id, "name": "shell", "arguments": "{\"command\":[\"bash\",\"-lc\",\"make\"]}"}));
    let ended = |id: &str, words: &str| line("response_item", json!({"type": "function_call_output", "call_id": id, "output": words}));
    let f = fold(&[
        begins(), call("c1"), ended("c1", "Exit code: 2\nWall time: 1 seconds\nOutput:\nno"),
        call("c2"), ended("c2", "{\"output\":\"no\",\"metadata\":{\"exit_code\":1}}"), call("c3"), ended("c3", "Exit code: 0\nOutput:\nyes"),
    ]);
    assert_eq!(drawn(&f), ["Bash(make) failed", "Bash(make) failed", "Bash(make) done"]);
}

#[test]
fn read_a_piece_at_a_time_it_is_the_same() {
    let all = [begins(), said("m1", "perché no"), script("c1"), command("e1", "npm test", 0), script_ends("c1", "Script completed"), answers("a1", "Fatto: è verde."), ends()];
    let whole = fold(&all);
    for size in [1, 7, 64] {
        let mut f = CodexFold::default();
        for piece in all.concat().as_bytes().chunks(size) {
            f.push_bytes(piece);
        }
        assert_eq!(f.items(), whole.items(), "{size}");
    }
    // A line still being written says nothing yet.
    let half = said_first("m9", "half");
    let mut f = CodexFold::default();
    f.push_bytes(half[..half.len() - 1].as_bytes());
    assert!(f.items().is_empty());
}
