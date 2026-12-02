// A driver for the transport check (`web/scripts/transport-native.ts`, P5.3):
// it holds one of the app's media transports (src/transport.rs) and answers
// one command a line on stdin, so that Node can stand it against a real
// mediasoup Router. Fields are tab-separated; payloads are hex.
//
//   open UFRAG PWD CANDIDATES FINGERPRINT  -> ok LOCAL_FINGERPRINT
//   sender SSRC                            -> ok
//   send PAYLOAD TIME                      -> ok
//   receiver SSRC                          -> ok
//   restart UFRAG PWD                      -> ok
//   close                                  -> ok
//
// CANDIDATES are socket addresses joined by `,`. What happens on the
// transport's thread is printed as it happens, apart from the answers:
//
//   state N                                (1 connected, 2 disconnected, 3 closed)
//   packet SSRC SEQ TIME PAYLOAD
//
// A failure answers `err MESSAGE`.
use std::io::{self, BufRead, Write};
use std::sync::{Arc, Mutex};

use hollerkey_mls::Error;
use hollerkey_mls::transport::{self, Packet, Remote, Sink, State, Transport};

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex(text: &str) -> Result<Vec<u8>, Error> {
    if !text.len().is_multiple_of(2) {
        return Err(Error("odd hex".into()));
    }
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).map_err(|_| Error("bad hex".into())))
        .collect()
}

fn number<T: std::str::FromStr>(text: &str) -> Result<T, Error> {
    text.parse()
        .map_err(|_| Error(format!("`{text}` is not a number")))
}

#[derive(Clone)]
struct Printer(Arc<Mutex<io::Stdout>>);

impl Printer {
    fn line(&self, text: &str) {
        let mut out = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _ = writeln!(out, "{text}");
        let _ = out.flush();
    }
}

impl Sink for Printer {
    fn packet(&self, packet: Packet<'_>) {
        self.line(&format!(
            "packet\t{}\t{}\t{}\t{}",
            packet.ssrc,
            packet.seq,
            packet.time,
            hex(packet.payload)
        ));
    }

    fn state(&self, state: State) {
        self.line(&format!("state\t{}", state as u32));
    }
}

fn run(
    transport: &mut Option<Transport>,
    printer: &Printer,
    fields: &[&str],
) -> Result<String, Error> {
    let live = |transport: &Option<Transport>| -> Result<(), Error> {
        transport
            .as_ref()
            .map(|_| ())
            .ok_or_else(|| Error("no transport".into()))
    };
    match fields {
        ["open", ufrag, pwd, candidates, fingerprint] => {
            let candidates = candidates
                .split(',')
                .filter(|one| !one.trim().is_empty())
                .map(transport::parse_candidate)
                .collect::<Result<Vec<_>, _>>()?;
            let digest = transport::fingerprint_bytes(fingerprint)
                .ok_or_else(|| Error("bad fingerprint".into()))?;
            let remote = Remote {
                ufrag: (*ufrag).into(),
                pwd: (*pwd).into(),
                candidates,
                fingerprint: ("sha-256".into(), digest),
            };
            let opened = Transport::open(remote, printer.clone())?;
            let mine = transport::fingerprint_text(opened.fingerprint().1);
            *transport = Some(opened);
            Ok(mine)
        }
        ["stats"] => {
            live(transport)?;
            let live_t = transport.as_ref().unwrap();
            let proto = match live_t.active_protocol() {
                Some(transport::CandidateProto::Udp) => "udp",
                Some(transport::CandidateProto::Tcp) => "tcp",
                None => "none",
            };
            let rtt = live_t.rtt_ms().map_or(-1, |ms| ms as i64);
            Ok(format!("{proto}\t{rtt}"))
        }
        ["sender", ssrc] => {
            live(transport)?;
            transport.as_ref().unwrap().add_sender(number(ssrc)?)?;
            Ok(String::new())
        }
        ["send", payload, time] => {
            live(transport)?;
            transport
                .as_ref()
                .unwrap()
                .send(&unhex(payload)?, number(time)?, false)?;
            Ok(String::new())
        }
        ["receiver", ssrc] => {
            live(transport)?;
            transport.as_ref().unwrap().add_receiver(number(ssrc)?);
            Ok(String::new())
        }
        ["restart", ufrag, pwd] => {
            live(transport)?;
            transport
                .as_ref()
                .unwrap()
                .restart_ice((*ufrag).into(), (*pwd).into())?;
            Ok(String::new())
        }
        ["close"] => {
            *transport = None;
            Ok(String::new())
        }
        _ => Err(Error(format!("unknown command {fields:?}"))),
    }
}

fn main() {
    let printer = Printer(Arc::new(Mutex::new(io::stdout())));
    let mut transport = None;
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let fields: Vec<&str> = line.split('\t').collect();
        match run(&mut transport, &printer, &fields) {
            Ok(answer) if answer.is_empty() => printer.line("ok"),
            Ok(answer) => printer.line(&format!("ok\t{answer}")),
            Err(error) => printer.line(&format!("err\t{}", error.0.replace('\n', " "))),
        }
    }
}
