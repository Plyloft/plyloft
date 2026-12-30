//! What an agent or a person wrote, as Connect takes it. The tool bridge and
//! the app read it the same way and refuse it in the same words.

/// Windows' line ends, and a progress line's `\r`, as `\n`: output a command
/// printed is quoted with them.
pub fn lines(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

/// `what`: how the refusal calls it. The limit counts what is kept.
pub fn said(what: &str, text: &str, limit: usize) -> Result<String, String> {
    let text = lines(text);
    let text = text.trim();
    if text.is_empty() {
        return Err(format!("The {what} is empty. Write it and try again."));
    }
    if text.len() > limit {
        return Err(format!("The {what} has {} bytes and can have at most {limit}. Shorten it and try again.", text.len()));
    }
    // An escape sequence could steer the terminal the text is shown in.
    if let Some((at, c)) = text.char_indices().find(|(_, c)| c.is_control() && !matches!(c, '\n' | '\t')) {
        let line = text[..at].matches('\n').count() + 1;
        return Err(format!("Terminal control characters can’t be in the {what} (U+{:04X}, line {line}). Remove them and try again.", c as u32));
    }
    Ok(text.to_owned())
}
