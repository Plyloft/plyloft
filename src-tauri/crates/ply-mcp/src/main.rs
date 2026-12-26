use ply_mcp::{parse_launch_args, serve, PROTOCOL_VERSION, SERVER_NAME, SERVER_VERSION};
use std::io::{self, BufReader};

#[cfg(target_os = "macos")]
mod ask;
// On Windows only its tests, over the named pipe: nothing there starts it.
#[cfg(any(target_os = "macos", all(test, windows)))]
#[cfg_attr(windows, allow(dead_code))]
mod connect;

const USAGE: &str = "\
Usage: ply-mcp --config-dir <absolute-path> \
[--workspace-id <id>] [--project-cwd <absolute-path>]\n       \
ply-mcp --connect <absolute-socket-path> (macOS)\n       \
ply-mcp --ask <absolute-socket-path> (macOS)";

struct StderrLogger;

impl log::Log for StderrLogger {
    fn enabled(&self, metadata: &log::Metadata<'_>) -> bool {
        metadata.level() <= log::Level::Warn
    }

    fn log(&self, record: &log::Record<'_>) {
        if self.enabled(record.metadata()) {
            eprintln!("ply-mcp: {}", record.args());
        }
    }

    fn flush(&self) {}
}

static STDERR_LOGGER: StderrLogger = StderrLogger;

fn main() {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    if arguments == ["--version"] || arguments == ["-V"] {
        println!("{SERVER_NAME} {SERVER_VERSION} protocol {PROTOCOL_VERSION}");
        return;
    }
    if arguments.iter().any(|argument| argument == "--help") {
        println!("{USAGE}");
        return;
    }
    if arguments.first().map(String::as_str) == Some("--connect") {
        let result = run_connect(&arguments[1..]);
        if let Err(error) = result {
            eprintln!("ply-mcp: {error}");
            std::process::exit(2);
        }
        return;
    }
    // Claude's hook for a question answered in the Inbox: it never fails, so
    // that the question is asked in the chat instead.
    if arguments.first().map(String::as_str) == Some("--ask") {
        #[cfg(target_os = "macos")]
        if let [_, socket] = arguments.as_slice() {
            ask::run(std::path::Path::new(socket));
        }
        return;
    }
    let config = match parse_launch_args(arguments) {
        Ok(config) => config,
        Err(error) => {
            eprintln!("ply-mcp: {error}\n{USAGE}");
            std::process::exit(2);
        }
    };
    let context = match config.server_context() {
        Ok(context) => context,
        Err(error) => {
            eprintln!("ply-mcp: {error}");
            std::process::exit(2);
        }
    };

    let _ = log::set_logger(&STDERR_LOGGER).map(|()| log::set_max_level(log::LevelFilter::Warn));
    let stdin = io::stdin();
    let stdout = io::stdout();
    if let Err(error) = serve(BufReader::new(stdin.lock()), stdout.lock(), &context) {
        eprintln!("ply-mcp: {error}");
        std::process::exit(1);
    }
}

fn run_connect(arguments: &[String]) -> Result<(), String> {
    let [path] = arguments else {
        return Err("--connect requires one absolute socket path".into());
    };
    if !std::path::Path::new(path).is_absolute() {
        return Err("--connect requires an absolute socket path".into());
    }
    #[cfg(target_os = "macos")]
    return connect::run(std::path::Path::new(path));
    #[cfg(not(target_os = "macos"))]
    return Err("Connect is available only on macOS".into());
}
