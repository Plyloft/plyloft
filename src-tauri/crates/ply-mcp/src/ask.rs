//! 1.187.0: Claude's hook for its own multiple-choice question
//! (`PreToolUse` on `AskUserQuestion`), for a session started with "Answer
//! Claude's questions in the Inbox" on. It carries the question to Plyloft
//! and, when the person answered there, the answer back.
//!
//! It decides nothing. Whatever goes wrong it prints nothing and ends well:
//! Claude then asks in the chat, as it does without a hook. It writes no log
//! and no error, since the question would be in it.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::Path;
use std::time::Duration;

const MAX_QUESTION: u64 = 256 * 1024;
const MAX_ANSWER: u64 = 512 * 1024;
/// Plyloft gives the question back well before this; Claude stops the hook at
/// 600 s.
const WAIT: Duration = Duration::from_secs(595);

pub fn run(socket: &Path) {
    let _ = carry(io::stdin().lock(), io::stdout().lock(), socket, WAIT);
}

fn carry(input: impl Read, mut output: impl Write, socket: &Path, wait: Duration) -> Option<()> {
    let mut text = Vec::new();
    input.take(MAX_QUESTION + 1).read_to_end(&mut text).ok()?;
    if text.len() as u64 > MAX_QUESTION {
        return None;
    }
    // On one line, whatever way Claude wrote it.
    let asked: serde_json::Value = serde_json::from_slice(&text).ok()?;
    let mut stream = ply_channel::connect(socket).ok()?;
    stream.set_read_timeout(Some(wait)).ok()?;
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(format!("{asked}\n").as_bytes()).ok()?;
    let mut line = String::new();
    BufReader::new(stream.try_clone().ok()?).take(MAX_ANSWER).read_line(&mut line).ok()?;
    let answer = line.strip_suffix('\n')?;
    // Never half an answer.
    serde_json::from_str::<serde_json::Value>(answer).ok()?.as_object()?;
    output.write_all(answer.as_bytes()).ok()?;
    output.flush().ok()?;
    // Claude has it: only now does Plyloft say so.
    stream.write_all(b"1").ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(reply: &'static [u8], input: &str) -> (String, String, Vec<u8>) {
        let listener = ply_channel::Listener::bind().unwrap();
        let path = listener.address().to_owned();
        let far = std::thread::spawn(move || {
            let mut stream = loop {
                match listener.accept() {
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(5)),
                    other => break other.unwrap(),
                }
            };
            stream.set_nonblocking(false).unwrap();
            let mut asked = String::new();
            BufReader::new(stream.try_clone().unwrap()).read_line(&mut asked).unwrap();
            stream.write_all(reply).unwrap();
            #[cfg(unix)]
            stream.shutdown(std::net::Shutdown::Write).unwrap();
            // A pipe has no half of its own to close.
            #[cfg(windows)]
            if !reply.ends_with(b"\n") {
                return (asked, Vec::new());
            }
            let mut ack = Vec::new();
            let _ = stream.read_to_end(&mut ack);
            (asked, ack)
        });
        let mut out = Vec::new();
        carry(input.as_bytes(), &mut out, &path, Duration::from_secs(5));
        let (asked, ack) = far.join().unwrap();
        (String::from_utf8(out).unwrap(), asked, ack)
    }

    #[test]
    fn the_answer_goes_out_whole_and_is_confirmed_after() {
        let (out, asked, ack) = with(b"{\"a\":1}\n", "{\n \"q\": \"x\"\n}");
        assert_eq!((out.as_str(), asked.as_str(), ack.as_slice()), ("{\"a\":1}", "{\"q\":\"x\"}\n", b"1".as_slice()));
    }

    #[test]
    fn a_question_given_back_or_a_broken_answer_prints_nothing() {
        for reply in [b"".as_slice(), b"{\"a\":", b"{\"a\":1}", b"no\n", b"[]\n"] {
            let (out, _, ack) = with(reply, "{}");
            assert_eq!((out.as_str(), ack.len()), ("", 0));
        }
    }

    #[test]
    fn with_plyloft_gone_it_prints_nothing() {
        let mut out = Vec::new();
        assert!(carry("{}".as_bytes(), &mut out, Path::new("/nonexistent/s"), Duration::from_secs(1)).is_none());
        assert!(carry("not json".as_bytes(), &mut out, Path::new("/nonexistent/s"), Duration::from_secs(1)).is_none());
        assert!(out.is_empty());
    }
}
