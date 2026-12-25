//! What only the Windows pipe has to prove. They need Windows to run.
use super::*;
use windows_sys::Win32::Foundation::{ERROR_ACCESS_DENIED, GENERIC_READ, GENERIC_WRITE};
use windows_sys::Win32::Security::Authorization::{
    ConvertSecurityDescriptorToStringSecurityDescriptorW, GetSecurityInfo, SE_KERNEL_OBJECT,
};
use windows_sys::Win32::Security::DACL_SECURITY_INFORMATION;

fn create(name: &str, flags: u32) -> io::Result<OwnedHandle> {
    let name = wide(name);
    // SAFETY: a NUL-terminated name and default attributes.
    let pipe = unsafe {
        CreateNamedPipeW(name.as_ptr(), PIPE_ACCESS_DUPLEX | flags, PIPE_TYPE_BYTE, 1, 512, 512, 0, null())
    };
    if pipe == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: a valid handle just created.
    Ok(unsafe { OwnedHandle::from_raw_handle(pipe as _) })
}

fn text(descriptor: &Descriptor) -> String {
    let mut text = null_mut();
    // SAFETY: a valid descriptor; the string Windows allocates is freed once.
    unsafe {
        check(ConvertSecurityDescriptorToStringSecurityDescriptorW(descriptor.0, SDDL_REVISION_1, DACL_SECURITY_INFORMATION, &mut text, null_mut())).unwrap();
        let len = (0..).take_while(|&i| *text.add(i) != 0).count();
        let sddl = String::from_utf16_lossy(std::slice::from_raw_parts(text, len));
        LocalFree(text.cast());
        sddl
    }
}

fn dacl(pipe: &OwnedHandle) -> String {
    let mut descriptor = null_mut();
    // SAFETY: a writable out pointer, freed by `Descriptor`.
    let error = unsafe {
        GetSecurityInfo(raw(pipe), SE_KERNEL_OBJECT, DACL_SECURITY_INFORMATION, null_mut(), null_mut(), null_mut(), null_mut(), &mut descriptor)
    };
    assert_eq!(error, 0);
    text(&Descriptor(descriptor))
}

#[test]
fn only_this_account_and_never_a_new_instance() {
    let listener = Listener::bind().unwrap();
    let sddl = dacl(&listener.pipe);
    assert!(sddl.starts_with("D:P"), "{sddl}");
    assert_eq!(sddl.matches("(A;").count(), 1, "{sddl}");
    assert_eq!(sddl, text(&Descriptor::this_user().unwrap()));
    assert!(user_sid().unwrap().starts_with("S-1-"));
    // FILE_CREATE_PIPE_INSTANCE is the same bit as FILE_APPEND_DATA.
    assert_eq!(CLIENT_RIGHTS & 0x4, 0);
    // So an ordinary client, which asks for it, is refused.
    let greedy = std::fs::OpenOptions::new().access_mode(GENERIC_READ | GENERIC_WRITE).open(listener.address());
    assert!(is(&greedy.unwrap_err(), ERROR_ACCESS_DENIED));
}

#[test]
fn nobody_can_stand_under_the_same_name() {
    let listener = Listener::bind().unwrap();
    let name = listener.address().to_str().unwrap().to_owned();
    assert!(create(&name, 0).is_err());
    assert!(create(&name, FILE_FLAG_FIRST_PIPE_INSTANCE).is_err());
    // Nor while a client is being turned away.
    let client = connect(&listener.address).unwrap();
    drop(listener.accept().unwrap());
    let _ = listener.accept();
    assert!(create(&name, 0).is_err());
    // And with the listener gone, while its client is still served.
    drop(client);
    let client = connect(&listener.address).unwrap();
    let served = listener.accept().unwrap();
    drop(listener);
    assert!(create(&name, 0).is_err());
    drop((client, served));
    assert!(create(&name, FILE_FLAG_FIRST_PIPE_INSTANCE).is_ok());
}

#[test]
fn not_reached_over_the_network_name_of_this_computer() {
    let listener = Listener::bind().unwrap();
    let remote = listener.address().to_str().unwrap().replacen(r"\\.\", r"\\localhost\", 1);
    assert!(std::fs::OpenOptions::new()
        .access_mode(FILE_READ_DATA | FILE_WRITE_DATA)
        .open(remote)
        .is_err());
    assert_eq!(listener.accept().err().unwrap().kind(), io::ErrorKind::WouldBlock);
}

#[test]
fn a_client_speaks_only_to_the_process_it_was_given() {
    // The name of another process, held by this one.
    let name = format!("{PREFIX}{}-{}", std::process::id() + 4, uuid::Uuid::new_v4().simple());
    let _impostor = create(&name, 0).unwrap();
    assert_eq!(connect(Path::new(&name)).err().unwrap().kind(), io::ErrorKind::PermissionDenied);
    for other in [r"\\.\pipe\other", r"\\server\pipe\plyloft-connect-8-0", r"C:\file", "plyloft-connect-8-0"] {
        assert_eq!(connect(Path::new(other)).err().unwrap().kind(), io::ErrorKind::InvalidInput, "{other}");
    }
}

#[test]
fn a_whole_reply_needs_no_reader_and_more_never_waits() {
    let (_client, mut server) = pair().unwrap();
    server.set_nonblocking(true).unwrap();
    server.write_all(&vec![b'x'; 48 * 1024]).unwrap();
    let began = Instant::now();
    let error = server.write_all(&vec![b'x'; 1024 * 1024]).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::WouldBlock);
    assert!(began.elapsed() < Duration::from_secs(1));
    // What was cut can't be followed by something that looks whole.
    assert_eq!(server.write(b"more").unwrap_err().kind(), io::ErrorKind::BrokenPipe);
}

#[test]
fn one_client_at_a_time() {
    let listener = Listener::bind().unwrap();
    let mut client = connect(&listener.address).unwrap();
    let mut served = listener.accept().unwrap();
    // Asking again never cuts off the one being served.
    assert_eq!(listener.accept().err().unwrap().kind(), io::ErrorKind::WouldBlock);
    served.write_all(b"x").unwrap();
    let mut one = [0; 1];
    client.read_exact(&mut one).unwrap();
    assert_eq!(&one, b"x");
}

#[test]
fn a_wait_for_a_client_can_be_dropped() {
    for _ in 0..200 {
        let listener = Listener::bind().unwrap();
        assert!(listener.accept().is_err());
    }
}
