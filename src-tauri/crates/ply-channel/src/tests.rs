//! What Connect relies on, the same on both systems.
use super::*;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::thread;
use std::time::{Duration, Instant};

const LIMIT: Duration = Duration::from_secs(5);

fn accept(listener: &Listener) -> Stream {
    let began = Instant::now();
    loop {
        match listener.accept() {
            Ok(stream) => return stream,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                assert!(began.elapsed() < LIMIT, "nobody came");
                thread::sleep(Duration::from_millis(5));
            }
            Err(e) => panic!("{e}"),
        }
    }
}

#[test]
fn a_line_each_way_then_the_end() {
    let listener = Listener::bind().unwrap();
    assert_eq!(listener.accept().err().unwrap().kind(), ErrorKind::WouldBlock);
    let address = listener.address().to_owned();
    let client = thread::spawn(move || {
        let mut stream = connect(&address).unwrap();
        stream.write_all(b"hello\n").unwrap();
        let mut answer = String::new();
        BufReader::new(stream).read_line(&mut answer).unwrap();
        answer
    });
    let mut stream = accept(&listener);
    stream.set_nonblocking(false).unwrap();
    // The client stays connected when the listener goes.
    drop(listener);
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    assert_eq!(line, "hello\n");
    stream.write_all(b"welcome\n").unwrap();
    assert_eq!(client.join().unwrap(), "welcome\n");
    line.clear();
    assert_eq!(reader.read_line(&mut line).unwrap(), 0);
    assert!(disconnected(&stream));
}

#[test]
fn both_ends_know_the_process_at_the_other() {
    let (client, server) = pair().unwrap();
    assert_eq!(peer_pid(&client), Some(std::process::id()));
    assert_eq!(peer_pid(&server), Some(std::process::id()));
}

#[test]
fn a_client_turned_away_does_not_use_up_the_channel() {
    let listener = Listener::bind().unwrap();
    let mut first = connect(listener.address()).unwrap();
    first.set_read_timeout(Some(LIMIT)).unwrap();
    drop(accept(&listener));
    let address = listener.address().to_owned();
    let second = thread::spawn(move || connect(&address).unwrap().write_all(b"second\n").unwrap());
    let mut line = String::new();
    BufReader::new(accept(&listener)).read_line(&mut line).unwrap();
    assert_eq!(line, "second\n");
    second.join().unwrap();
    assert_eq!(first.read(&mut [0; 8]).unwrap(), 0);
}

#[test]
fn a_wait_ends_at_its_limit_and_loses_nothing() {
    let (mut client, mut server) = pair().unwrap();
    client.set_read_timeout(Some(Duration::from_millis(60))).unwrap();
    let began = Instant::now();
    let error = client.read(&mut [0; 8]).unwrap_err();
    assert!(matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut));
    assert!(began.elapsed() >= Duration::from_millis(40) && began.elapsed() < LIMIT);
    client.set_nonblocking(true).unwrap();
    assert_eq!(client.read(&mut [0; 8]).unwrap_err().kind(), ErrorKind::WouldBlock);
    client.set_nonblocking(false).unwrap();
    // Many short waits against a slow writer: every byte arrives, in order.
    client.set_read_timeout(Some(Duration::from_millis(1))).unwrap();
    let writer = thread::spawn(move || {
        for n in 0..200u8 {
            server.write_all(&[n]).unwrap();
            thread::sleep(Duration::from_micros(700));
        }
    });
    let (mut all, began) = (vec![], Instant::now());
    while all.len() < 200 {
        assert!(began.elapsed() < LIMIT * 2);
        let mut some = [0; 3];
        match client.read(&mut some) {
            Ok(n) => all.extend_from_slice(&some[..n]),
            Err(e) => assert!(matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted)),
        }
    }
    writer.join().unwrap();
    assert_eq!(all, (0..200).collect::<Vec<u8>>());
}

#[test]
fn a_waiting_read_does_not_hold_up_a_write() {
    let (client, mut server) = pair().unwrap();
    let mut reader = client.try_clone().unwrap();
    let waiting = thread::spawn(move || {
        let mut one = [0; 1];
        reader.read_exact(&mut one).unwrap();
        one[0]
    });
    thread::sleep(Duration::from_millis(50));
    let mut client = client;
    client.write_all(b"x").unwrap();
    let mut one = [0; 1];
    server.read_exact(&mut one).unwrap();
    server.write_all(b"y").unwrap();
    assert_eq!((one[0], waiting.join().unwrap()), (b'x', b'y'));
}

#[test]
fn the_other_end_leaving_is_seen_without_reading() {
    let (client, server) = pair().unwrap();
    assert!(!disconnected(&server));
    drop(client);
    assert!(disconnected(&server));
}
