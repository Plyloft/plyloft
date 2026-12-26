//! A named pipe that behaves like the Mac's socket. What keeps it private:
//! only this user's account may open it, never from another computer; the name
//! is new for every terminal, is taken before the CLI starts, and has room for
//! one instance, so nobody can stand beside Plyloft under the same name; the
//! client checks that the process holding the name is the one it was given.
//!
//! Every wait is overlapped I/O with a deadline. `PIPE_NOWAIT` is only kept by
//! Windows for old programs, and a blocking read could not be given up.
use std::cell::Cell;
use std::io::{self, Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{
    LocalFree, ERROR_BROKEN_PIPE, ERROR_IO_INCOMPLETE, ERROR_IO_PENDING, ERROR_NO_DATA, ERROR_OPERATION_ABORTED,
    ERROR_PIPE_BUSY, ERROR_PIPE_CONNECTED, ERROR_PIPE_NOT_CONNECTED, HANDLE, INVALID_HANDLE_VALUE,
    WAIT_TIMEOUT,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows_sys::Win32::Security::{
    GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY,
    TOKEN_USER,
};
use windows_sys::Win32::Storage::FileSystem::{
    ReadFile, WriteFile, FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, FILE_READ_ATTRIBUTES,
    FILE_READ_DATA, FILE_WRITE_DATA, PIPE_ACCESS_DUPLEX, SECURITY_IDENTIFICATION, SYNCHRONIZE,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeClientProcessId,
    GetNamedPipeServerProcessId, PeekNamedPipe, WaitNamedPipeW, PIPE_READMODE_BYTE,
    PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE, PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, GetCurrentProcess, OpenProcessToken, WaitForSingleObject, INFINITE,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};

const PREFIX: &str = r"\\.\pipe\plyloft-connect-";
/// A whole reply (at most 48 KiB) is written without waiting for its reader.
const TO_CLIENT: u32 = 64 * 1024;
const TO_PLYLOFT: u32 = 128 * 1024;
/// While Plyloft turns another client away, the pipe is busy for a moment.
const BUSY: Duration = Duration::from_secs(5);
/// Read, write and look at the pipe. Not `FILE_GENERIC_WRITE`: on a pipe that
/// also allows creating another instance of it.
pub(crate) const CLIENT_RIGHTS: u32 = 0x0012_018b;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// What a Windows call that answers 0 on failure said.
fn check(ok: i32) -> io::Result<()> {
    if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

fn is(error: &io::Error, code: u32) -> bool {
    error.raw_os_error() == Some(code as i32)
}

fn raw(handle: &OwnedHandle) -> HANDLE {
    handle.as_raw_handle() as HANDLE
}

/// Plyloft's own account, as `S-1-…`.
pub(crate) fn user_sid() -> io::Result<String> {
    let mut token: HANDLE = null_mut();
    // SAFETY: the pseudo handle needs no closing; `token` is writable.
    check(unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) })?;
    // SAFETY: a handle just opened, owned from here.
    let token = unsafe { OwnedHandle::from_raw_handle(token as _) };
    // TOKEN_USER and the longest SID (68 bytes); u64 keeps it aligned.
    let mut buffer = [0u64; 32];
    let mut len = 0;
    // SAFETY: the buffer and its size match.
    check(unsafe {
        GetTokenInformation(raw(&token), TokenUser, buffer.as_mut_ptr().cast(), size_of_val(&buffer) as u32, &mut len)
    })?;
    let mut text: *mut u16 = null_mut();
    // SAFETY: the call filled a TOKEN_USER whose SID points into `buffer`.
    check(unsafe { ConvertSidToStringSidW((*buffer.as_ptr().cast::<TOKEN_USER>()).User.Sid, &mut text) })?;
    // SAFETY: a NUL-terminated string Windows allocated, freed once.
    unsafe {
        let len = (0..).take_while(|&i| *text.add(i) != 0).count();
        let sid = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
        LocalFree(text.cast());
        Ok(sid)
    }
}

struct Descriptor(PSECURITY_DESCRIPTOR);
impl Descriptor {
    /// Protected, with one entry: this account by its SID. `OWNER RIGHTS`
    /// would name the Administrators group when Plyloft runs elevated.
    fn this_user() -> io::Result<Self> {
        let sddl = wide(&format!("D:P(A;;{CLIENT_RIGHTS:#x};;;{})", user_sid()?));
        let mut descriptor = null_mut();
        // SAFETY: a NUL-terminated string and a writable out pointer.
        check(unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.as_ptr(), SDDL_REVISION_1, &mut descriptor, null_mut())
        })?;
        Ok(Self(descriptor))
    }
}
impl Drop for Descriptor {
    fn drop(&mut self) {
        // SAFETY: allocated by Windows for this value alone.
        unsafe { LocalFree(self.0) };
    }
}

/// One overlapped call. Windows writes into it until the call is over, so it
/// is never let go of before that.
struct Operation {
    pipe: Arc<OwnedHandle>,
    _event: OwnedHandle,
    overlapped: *mut OVERLAPPED,
    /// Windows still has it. Its own status word can't tell: a call refused
    /// at once may leave it at "pending", and waiting for that never ends.
    running: Cell<bool>,
}
// SAFETY: the allocation is this value's own and has no thread affinity.
unsafe impl Send for Operation {}

impl Operation {
    fn new(pipe: &Arc<OwnedHandle>) -> io::Result<Self> {
        // SAFETY: an unnamed manual-reset event, not signalled, not inheritable.
        let event = unsafe { CreateEventW(null(), 1, 0, null()) };
        if event.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: a valid handle just created, owned from here.
        let owned = unsafe { OwnedHandle::from_raw_handle(event as _) };
        let overlapped = Box::into_raw(Box::new(OVERLAPPED { hEvent: event, ..Default::default() }));
        Ok(Self { pipe: Arc::clone(pipe), _event: owned, overlapped, running: Cell::new(false) })
    }

    /// What the call answered when it was made: refused, over, or running.
    fn started(&self, ok: i32) -> io::Result<()> {
        match check(ok) {
            Err(error) if is(&error, ERROR_IO_PENDING) => {
                self.running.set(true);
                Ok(())
            }
            other => other,
        }
    }

    /// `None` while it is still running after `ms`.
    fn result(&self, ms: u32) -> Option<io::Result<u32>> {
        // SAFETY: the event lives as long as `self`.
        if unsafe { WaitForSingleObject(raw(&self._event), ms) } == WAIT_TIMEOUT {
            return None;
        }
        Some(self.take(0))
    }

    fn take(&self, wait: i32) -> io::Result<u32> {
        let mut count = 0;
        // SAFETY: the OVERLAPPED of a call made on this same handle.
        let result = check(unsafe { GetOverlappedResult(raw(&self.pipe), self.overlapped, &mut count, wait) });
        let over = !result.as_ref().is_err_and(|e| is(e, ERROR_IO_INCOMPLETE));
        self.running.set(self.running.get() && !over);
        result.map(|()| count)
    }

    /// Gives up. The call may have ended just before: its result counts then.
    fn cancel(&self) -> io::Result<u32> {
        // SAFETY: as above. Waiting is safe: a cancelled call always ends.
        unsafe { CancelIoEx(raw(&self.pipe), self.overlapped) };
        self.take(1)
    }
}
impl Drop for Operation {
    fn drop(&mut self) {
        if self.running.get() {
            let _ = self.cancel();
        }
        // SAFETY: made by `Box::into_raw`, and Windows is done with it.
        unsafe { drop(Box::from_raw(self.overlapped)) };
    }
}

struct Options {
    nonblocking: AtomicBool,
    /// Milliseconds; `INFINITE` for no limit.
    read: AtomicU32,
    write: AtomicU32,
    /// A write was given up half way: what follows it would be misread.
    torn: AtomicBool,
}

/// One end of a connected pipe, with the calls of a `UnixStream` that Connect
/// uses. Clones share their limits, as they do there.
pub struct Stream {
    pipe: Arc<OwnedHandle>,
    options: Arc<Options>,
    server: bool,
}

fn limit(timeout: Option<Duration>) -> io::Result<u32> {
    match timeout {
        None => Ok(INFINITE),
        Some(Duration::ZERO) => Err(io::ErrorKind::InvalidInput.into()),
        Some(t) => Ok(t.as_millis().clamp(1, u128::from(INFINITE - 1)) as u32),
    }
}

impl Stream {
    fn new(pipe: Arc<OwnedHandle>, server: bool) -> Self {
        let options = Options {
            nonblocking: AtomicBool::new(false),
            read: AtomicU32::new(INFINITE),
            write: AtomicU32::new(INFINITE),
            torn: AtomicBool::new(false),
        };
        Self { pipe, options: Arc::new(options), server }
    }

    pub fn try_clone(&self) -> io::Result<Self> {
        Ok(Self { pipe: Arc::clone(&self.pipe), options: Arc::clone(&self.options), server: self.server })
    }

    pub fn set_nonblocking(&self, on: bool) -> io::Result<()> {
        self.options.nonblocking.store(on, Ordering::SeqCst);
        Ok(())
    }

    pub fn set_read_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        self.options.read.store(limit(timeout)?, Ordering::SeqCst);
        Ok(())
    }

    pub fn set_write_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        self.options.write.store(limit(timeout)?, Ordering::SeqCst);
        Ok(())
    }

    /// Runs one call to its end, or to its limit. Never returns while Windows
    /// can still touch the caller's buffer.
    fn run(&self, limit: &AtomicU32, start: impl FnOnce(HANDLE, *mut OVERLAPPED) -> i32) -> io::Result<u32> {
        let nonblocking = self.options.nonblocking.load(Ordering::SeqCst);
        let ms = if nonblocking { 0 } else { limit.load(Ordering::SeqCst) };
        let operation = Operation::new(&self.pipe)?;
        operation.started(start(raw(&self.pipe), operation.overlapped))?;
        if let Some(result) = operation.result(ms) {
            return result;
        }
        operation.cancel().map_err(|error| {
            if !is(&error, ERROR_OPERATION_ABORTED) {
                error
            } else if nonblocking {
                io::ErrorKind::WouldBlock.into()
            } else {
                io::ErrorKind::TimedOut.into()
            }
        })
    }
}

impl Read for Stream {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        (&*self).read(buffer)
    }
}

impl Write for Stream {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        (&*self).write(buffer)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Read for &Stream {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let len = buffer.len().min(u32::MAX as usize) as u32;
        // SAFETY: `run` returns only once the call no longer uses `buffer`.
        match self.run(&self.options.read, |pipe, overlapped| unsafe {
            ReadFile(pipe, buffer.as_mut_ptr(), len, null_mut(), overlapped)
        }) {
            // Somebody wrote nothing. That is not the end of the stream.
            Ok(0) => Err(io::ErrorKind::Interrupted.into()),
            Ok(n) => Ok(n as usize),
            Err(e) if is(&e, ERROR_BROKEN_PIPE) || is(&e, ERROR_PIPE_NOT_CONNECTED) => Ok(0),
            Err(e) => Err(e),
        }
    }
}

impl Write for &Stream {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        if self.options.torn.load(Ordering::SeqCst) {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        let len = buffer.len().min(u32::MAX as usize) as u32;
        // SAFETY: as in `read`.
        self.run(&self.options.write, |pipe, overlapped| unsafe {
            WriteFile(pipe, buffer.as_ptr(), len, null_mut(), overlapped)
        })
        .map(|n| n as usize)
        .map_err(|e| {
            if matches!(e.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut) {
                self.options.torn.store(true, Ordering::SeqCst);
            }
            if is(&e, ERROR_PIPE_NOT_CONNECTED) { io::ErrorKind::BrokenPipe.into() } else { e }
        })
    }

    /// Nothing is held back here. `FlushFileBuffers` would wait for the reader.
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[derive(Default)]
struct Turn {
    waiting: Option<Operation>,
    /// The client accepted last, while somebody holds it.
    client: Weak<Options>,
    used: bool,
}

/// Never blocks in [`Listener::accept`]. It keeps the name for as long as it,
/// or the client it accepted, lives. One client at a time: the one accepted
/// before has to be dropped first.
pub struct Listener {
    pipe: Arc<OwnedHandle>,
    address: PathBuf,
    turn: Mutex<Turn>,
}

impl Listener {
    pub fn bind() -> io::Result<Self> {
        let name = format!("{PREFIX}{}-{}", std::process::id(), uuid::Uuid::new_v4().simple());
        let descriptor = Descriptor::this_user()?;
        let security = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: 0,
        };
        let wide_name = wide(&name);
        // SAFETY: the name, attributes and descriptor outlive the call.
        let pipe = unsafe {
            CreateNamedPipeW(
                wide_name.as_ptr(),
                PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                TO_CLIENT,
                TO_PLYLOFT,
                0,
                &security,
            )
        };
        if pipe == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: a valid handle just created, owned from here.
        let pipe = Arc::new(unsafe { OwnedHandle::from_raw_handle(pipe as _) });
        Ok(Self { pipe, address: name.into(), turn: Mutex::default() })
    }

    pub fn address(&self) -> &Path {
        &self.address
    }

    /// `WouldBlock` while nobody is there.
    pub fn accept(&self) -> io::Result<Stream> {
        let mut turn = self.turn.lock().unwrap_or_else(|p| p.into_inner());
        if turn.client.strong_count() > 0 {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        if turn.used {
            // The client before was turned away or left. The name stays ours.
            // SAFETY: the server end this listener owns.
            check(unsafe { DisconnectNamedPipe(raw(&self.pipe)) })?;
            turn.used = false;
        }
        if turn.waiting.is_none() {
            let operation = Operation::new(&self.pipe)?;
            // SAFETY: the operation keeps the OVERLAPPED until the call ends.
            match operation.started(unsafe { ConnectNamedPipe(raw(&self.pipe), operation.overlapped) }) {
                Err(e) if is(&e, ERROR_PIPE_CONNECTED) => return Ok(self.accepted(turn)),
                Err(e) if is(&e, ERROR_NO_DATA) => {
                    // It came and left before being seen.
                    turn.used = true;
                    return Err(io::ErrorKind::WouldBlock.into());
                }
                started => started?,
            }
            turn.waiting = Some(operation);
        }
        match turn.waiting.as_ref().and_then(|operation| operation.result(0)) {
            None => Err(io::ErrorKind::WouldBlock.into()),
            Some(result) => {
                turn.waiting = None;
                result?;
                Ok(self.accepted(turn))
            }
        }
    }

    fn accepted(&self, mut turn: MutexGuard<'_, Turn>) -> Stream {
        let stream = Stream::new(Arc::clone(&self.pipe), true);
        turn.client = Arc::downgrade(&stream.options);
        turn.used = true;
        stream
    }
}

/// The process a [`Listener`]'s address names; `None` for any other pipe.
fn owner(address: &str) -> Option<u32> {
    let (pid, id) = address.strip_prefix(PREFIX)?.split_once('-')?;
    let ours = id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit());
    ours.then(|| pid.parse().ok()).flatten()
}

pub fn connect(address: &Path) -> io::Result<Stream> {
    let name = address.to_str().unwrap_or_default();
    let owner = owner(name).ok_or(io::ErrorKind::InvalidInput)?;
    let wide_name = wide(name);
    let deadline = Instant::now() + BUSY;
    let file = loop {
        let opened = std::fs::OpenOptions::new()
            .access_mode(FILE_READ_DATA | FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | SYNCHRONIZE)
            .share_mode(0)
            .custom_flags(FILE_FLAG_OVERLAPPED)
            // The other end may learn who this is, never act as this user.
            .security_qos_flags(SECURITY_IDENTIFICATION)
            .open(name);
        match opened {
            Err(e) if is(&e, ERROR_PIPE_BUSY) => {
                let left = deadline.saturating_duration_since(Instant::now()).as_millis() as u32;
                // 0 would ask for the pipe's own default wait.
                // SAFETY: a NUL-terminated name.
                if left == 0 || unsafe { WaitNamedPipeW(wide_name.as_ptr(), left) } == 0 {
                    return Err(e);
                }
            }
            other => break other?,
        }
    };
    let stream = Stream::new(Arc::new(file.into()), false);
    // Before a word is said: the name may have passed to somebody else.
    if peer_pid(&stream) != Some(owner) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(stream)
}

/// Two connected ends, for tests.
pub fn pair() -> io::Result<(Stream, Stream)> {
    let listener = Listener::bind()?;
    let client = connect(listener.address())?;
    Ok((client, listener.accept()?))
}

/// The process that opened the other end (not one it handed the pipe to).
pub fn peer_pid(stream: &Stream) -> Option<u32> {
    let mut pid = 0;
    let pipe = raw(&stream.pipe);
    // SAFETY: a pipe handle and a writable pid.
    let ok = unsafe {
        if stream.server {
            GetNamedPipeClientProcessId(pipe, &mut pid)
        } else {
            GetNamedPipeServerProcessId(pipe, &mut pid)
        }
    };
    (ok != 0 && pid > 4).then_some(pid)
}

/// Whether the other end is gone, or spoke out of turn: only asked while a
/// call is in flight, when it has nothing to say.
pub fn disconnected(stream: &Stream) -> bool {
    let mut waiting = 0;
    // SAFETY: nothing is read; only the count is written.
    let ok = unsafe { PeekNamedPipe(raw(&stream.pipe), null_mut(), 0, null_mut(), &mut waiting, null_mut()) };
    ok == 0 || waiting > 0
}

#[cfg(test)]
#[path = "pipe_tests.rs"]
mod tests;
