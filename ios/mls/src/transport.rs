// The app's media transport (P5.3): one of the two WebRTC transports a client
// keeps on the voice service's mediasoup Router (signalling.ts,
// `transport.create`), carrying audio frames that the app has already sealed
// with SFrame. It is str0m (sans-IO WebRTC) in RTP mode through its direct
// API: no SDP, the remote ICE credentials, candidates and DTLS fingerprint
// taken from the service's answer, ICE controlling (mediasoup is ICE-lite) and
// DTLS client, SRTP keyed from DTLS.
//
// What it carries it never reads: a payload handed to `send` is an SFrame
// ciphertext and goes out as it is, and a payload that arrives is handed back
// as it came, for the app to open or drop (SFrameKeyStore). There is no codec
// here and no key: the transport cannot send anything the app did not seal.
//
// No RTP header extension is ever written or asked for. The audio-level
// extension would tell the server who is speaking, and the service refuses a
// producer that names it (media.ts); the others are of no use to a listener.
//
// Each transport has one UDP socket, connected to the media server's address,
// and one thread that reads it and keeps str0m's clock. Sending happens on the
// caller's thread under the same lock.
use std::net::{IpAddr, SocketAddr, UdpSocket};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use str0m::crypto::Fingerprint;
use str0m::format::Codec;
use str0m::media::{Frequency, MediaKind, Mid, Pt};
use str0m::net::{Protocol, Receive};
use str0m::rtp::{ExtensionMap, RtpWrite, SeqNo, Ssrc};
use str0m::{Candidate, Event, IceConnectionState, IceCreds, Input, Output, Rtc, RtcError};

use crate::Error;

/// Opus, as the voice service's Router names it (media.ts, `MEDIA_CODECS`):
/// what a producer declares and what a consumer receives.
pub const OPUS_PT: u8 = 111;

/// The longest a receiving thread sleeps between looks at the socket, so a
/// timeout str0m moves earlier while sending is seen within this long.
const MOST_WAIT: Duration = Duration::from_millis(10);

/// The media server's side of a transport, from `transport.create`'s answer.
pub struct Remote {
    pub ufrag: String,
    pub pwd: String,
    /// Its UDP candidates. TCP ones are not used yet.
    pub candidates: Vec<SocketAddr>,
    /// `sha-256` and the digest, from `dtlsParameters.fingerprints`.
    pub fingerprint: (String, Vec<u8>),
}

/// What happened to a transport, for the app.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    /// ICE and DTLS are up: frames go and come.
    Connected = 1,
    /// ICE lost its path: the app asks for `transport.restart`.
    Disconnected = 2,
    /// The transport ended (DTLS closed, or a failure). It will not come back.
    Closed = 3,
}

/// A packet that arrived: the stream it came on, its RTP sequence number and
/// timestamp, and its payload as it came.
pub struct Packet<'a> {
    pub ssrc: u32,
    pub seq: u64,
    pub time: u32,
    pub marker: bool,
    pub payload: &'a [u8],
}

/// Where a transport tells the app what arrived and what happened. It is
/// called on the transport's own thread, never while its lock is held.
pub trait Sink: Send + 'static {
    fn packet(&self, packet: Packet<'_>);
    fn state(&self, state: State);
}

struct Sender {
    ssrc: Ssrc,
    seq: u64,
}

struct Inner {
    rtc: Rtc,
    local: SocketAddr,
    sender: Option<Sender>,
    // Receivers by SSRC, each under a mid of its own.
    receivers: Vec<(u32, Mid)>,
    next_mid: u32,
    connected: bool,
}

pub struct Transport {
    inner: Arc<Mutex<Inner>>,
    socket: Arc<UdpSocket>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    fingerprint: Fingerprint,
}

fn rtc_error(error: RtcError) -> Error {
    Error(format!("transport: {error}"))
}

fn io_error(error: std::io::Error) -> Error {
    Error(format!("transport socket: {error}"))
}

/// The DTLS fingerprint as mediasoup writes it: upper-case hex, colon-separated.
pub fn fingerprint_text(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

/// The digest from mediasoup's text, or None if it is not hex pairs with colons.
pub fn fingerprint_bytes(text: &str) -> Option<Vec<u8>> {
    text.split(':')
        .map(|pair| {
            (pair.len() == 2)
                .then(|| u8::from_str_radix(pair, 16).ok())
                .flatten()
        })
        .collect()
}

fn lock(inner: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    inner
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Transport {
    /// Opens a transport to the media server, which starts ICE and DTLS at once.
    /// The local fingerprint (`fingerprint()`) goes back to the service with
    /// `transport.connect`, role `client`.
    pub fn open(remote: Remote, sink: impl Sink) -> Result<Self, Error> {
        let target = *remote
            .candidates
            .first()
            .ok_or_else(|| Error("transport: the media server gave no UDP candidate".into()))?;
        let any: IpAddr = if target.is_ipv4() {
            std::net::Ipv4Addr::UNSPECIFIED.into()
        } else {
            std::net::Ipv6Addr::UNSPECIFIED.into()
        };
        let socket = UdpSocket::bind((any, 0)).map_err(io_error)?;
        // Connected, so the address the media server sees us from is known
        // exactly, and nothing from anywhere else is read.
        socket.connect(target).map_err(io_error)?;
        let local = socket.local_addr().map_err(io_error)?;

        let now = Instant::now();
        let mut config = Rtc::builder()
            .set_rtp_mode(true)
            .set_crypto_provider(Arc::new(crate::crypto::provider()))
            .clear_codecs()
            .set_extension_map(ExtensionMap::empty())
            .set_stats_interval(None);
        config.codec_config().add_config(
            Pt::new_with_value(OPUS_PT),
            None,
            Codec::Opus,
            Frequency::FORTY_EIGHT_KHZ,
            Some(2),
            Default::default(),
        );
        let mut rtc = config.build(now);
        rtc.add_local_candidate(
            Candidate::host(local, "udp").map_err(|error| Error(format!("transport: {error}")))?,
        );
        rtc.add_remote_candidate(
            Candidate::host(target, "udp").map_err(|error| Error(format!("transport: {error}")))?,
        );
        let fingerprint;
        {
            let mut direct = rtc.direct_api();
            direct.set_ice_controlling(true);
            direct.set_remote_ice_credentials(IceCreds {
                ufrag: remote.ufrag,
                pass: remote.pwd,
            });
            direct.set_remote_fingerprint(Fingerprint {
                hash_func: remote.fingerprint.0,
                bytes: remote.fingerprint.1,
            });
            fingerprint = direct.local_dtls_fingerprint().clone();
            direct.start_dtls(true).map_err(rtc_error)?;
        }

        let inner = Arc::new(Mutex::new(Inner {
            rtc,
            local,
            sender: None,
            receivers: Vec::new(),
            next_mid: 0,
            connected: false,
        }));
        let socket = Arc::new(socket);
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut held = lock(&inner);
            drive(&mut held, &socket, &mut Vec::new())?;
        }
        let thread = {
            let (inner, socket, stop) = (inner.clone(), socket.clone(), stop.clone());
            std::thread::Builder::new()
                .name("hollerkey-transport".into())
                .spawn(move || run(&inner, &socket, &stop, &sink))
                .map_err(io_error)?
        };
        Ok(Transport {
            inner,
            socket,
            stop,
            thread: Some(thread),
            fingerprint,
        })
    }

    /// This side's DTLS fingerprint: (`sha-256`, the digest).
    pub fn fingerprint(&self) -> (&str, &[u8]) {
        (&self.fingerprint.hash_func, &self.fingerprint.bytes)
    }

    /// Declares the one stream this transport sends, under `ssrc` (the
    /// producer's `encodings[0].ssrc`).
    pub fn add_sender(&self, ssrc: u32) -> Result<(), Error> {
        let mut inner = lock(&self.inner);
        if inner.sender.is_some() {
            return Err(Error("transport: it already sends".into()));
        }
        let mid = Mid::from("a");
        let mut direct = inner.rtc.direct_api();
        direct.declare_media(mid, MediaKind::Audio);
        direct.declare_stream_tx(ssrc.into(), None, mid, None);
        // Starts the sequence numbers somewhere no one can guess, as RFC 3550 asks.
        let seq = u64::from(fastrand_u16());
        inner.sender = Some(Sender {
            ssrc: ssrc.into(),
            seq,
        });
        Ok(())
    }

    /// Sends one sealed frame, with its RTP timestamp (48 kHz samples).
    pub fn send(&self, payload: &[u8], time: u32, marker: bool) -> Result<(), Error> {
        let mut inner = lock(&self.inner);
        if !inner.connected {
            // Not yet: a frame before DTLS has nowhere to go. Dropped, as a lost packet is.
            return Ok(());
        }
        let Some(sender) = inner.sender.as_mut() else {
            return Err(Error("transport: it does not send".into()));
        };
        let (ssrc, seq) = (sender.ssrc, sender.seq);
        sender.seq += 1;
        let now = Instant::now();
        let mut direct = inner.rtc.direct_api();
        let stream = direct
            .stream_tx(&ssrc)
            .ok_or_else(|| Error("transport: no stream to send on".into()))?;
        stream.write_rtp(
            RtpWrite::new(
                Pt::new_with_value(OPUS_PT),
                SeqNo::from(seq),
                time,
                now,
                payload,
            )
            .marker(marker)
            .nackable(false),
        );
        drive(&mut inner, &self.socket, &mut Vec::new())
    }

    /// Expects a stream (a consumer's `encodings[0].ssrc`).
    pub fn add_receiver(&self, ssrc: u32) {
        let mut inner = lock(&self.inner);
        if inner.receivers.iter().any(|(one, _)| *one == ssrc) {
            return;
        }
        inner.next_mid += 1;
        let mid = Mid::from(format!("r{}", inner.next_mid).as_str());
        let mut direct = inner.rtc.direct_api();
        direct.declare_media(mid, MediaKind::Audio);
        direct.expect_stream_rx(ssrc.into(), None, mid, None);
        inner.receivers.push((ssrc, mid));
    }

    /// Forgets a stream (its consumer closed).
    pub fn remove_receiver(&self, ssrc: u32) {
        let mut inner = lock(&self.inner);
        if let Some(at) = inner.receivers.iter().position(|(one, _)| *one == ssrc) {
            let (_, mid) = inner.receivers.remove(at);
            inner.rtc.direct_api().remove_media(mid);
        }
    }

    /// New ICE credentials from `transport.restart`: ICE starts again, and DTLS,
    /// SRTP and every stream stand.
    pub fn restart_ice(&self, ufrag: String, pwd: String) -> Result<(), Error> {
        let mut inner = lock(&self.inner);
        let creds = IceCreds { ufrag, pass: pwd };
        inner.rtc.direct_api().set_remote_ice_credentials(creds);
        let local = inner.local;
        inner.rtc.add_local_candidate(
            Candidate::host(local, "udp").map_err(|error| Error(format!("transport: {error}")))?,
        );
        drive(&mut inner, &self.socket, &mut Vec::new())
    }
}

impl Drop for Transport {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        lock(&self.inner).rtc.disconnect();
    }
}

fn fastrand_u16() -> u16 {
    // The low bits of the clock are guess-proof enough for a starting sequence
    // number, and need no random source of their own.
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.subsec_nanos())
        .unwrap_or(0);
    (nanos ^ (nanos >> 16)) as u16 & 0x7fff
}

enum Happened {
    Packet {
        ssrc: u32,
        seq: u64,
        time: u32,
        marker: bool,
        payload: Arc<[u8]>,
    },
    State(State),
}

// Sends what str0m has to send and keeps what happened, until str0m wants
// time to pass. Returns when it next wants to be woken.
fn drive_until(
    inner: &mut Inner,
    socket: &UdpSocket,
    happened: &mut Vec<Happened>,
) -> Result<Instant, Error> {
    loop {
        match inner.rtc.poll_output().map_err(rtc_error)? {
            Output::Timeout(at) => return Ok(at),
            Output::Transmit(transmit) => {
                // A send that fails is a packet lost: ICE and the jitter buffer deal with it.
                let _ = socket.send(&transmit.contents);
            }
            Output::Event(event) => match event {
                Event::Connected => {
                    inner.connected = true;
                    happened.push(Happened::State(State::Connected));
                }
                Event::IceConnectionStateChange(IceConnectionState::Disconnected) => {
                    happened.push(Happened::State(State::Disconnected));
                }
                Event::RtpPacket(packet) => happened.push(Happened::Packet {
                    ssrc: *packet.header.ssrc,
                    seq: *packet.seq_no,
                    time: packet.header.timestamp,
                    marker: packet.header.marker,
                    payload: packet.payload.clone(),
                }),
                _ => {}
            },
        }
    }
}

fn drive(inner: &mut Inner, socket: &UdpSocket, happened: &mut Vec<Happened>) -> Result<(), Error> {
    drive_until(inner, socket, happened).map(|_| ())
}

fn tell(sink: &impl Sink, happened: &mut Vec<Happened>) {
    for one in happened.drain(..) {
        match one {
            Happened::Packet {
                ssrc,
                seq,
                time,
                marker,
                payload,
            } => sink.packet(Packet {
                ssrc,
                seq,
                time,
                marker,
                payload: &payload,
            }),
            Happened::State(state) => sink.state(state),
        }
    }
}

fn run(inner: &Mutex<Inner>, socket: &UdpSocket, stop: &AtomicBool, sink: &impl Sink) {
    let mut buffer = vec![0u8; 2000];
    let mut happened = Vec::new();
    let mut wake = Instant::now();
    loop {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let wait = wake
            .saturating_duration_since(Instant::now())
            .clamp(Duration::from_millis(1), MOST_WAIT);
        let _ = socket.set_read_timeout(Some(wait));
        let read = socket.recv_from(&mut buffer);
        let result = {
            let mut held = lock(inner);
            let now = Instant::now();
            let fed = match read {
                Ok((length, source)) => match buffer[..length].try_into() {
                    Ok(contents) => {
                        let destination = held.local;
                        held.rtc.handle_input(Input::Receive(
                            now,
                            Receive {
                                proto: Protocol::Udp,
                                source,
                                destination,
                                contents,
                            },
                        ))
                    }
                    // Not STUN, DTLS or SRTP: ignored.
                    Err(_) => Ok(()),
                },
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) =>
                {
                    held.rtc.handle_input(Input::Timeout(now))
                }
                // A connected UDP socket hears ICMP refusals as errors: the
                // media server is not there now. ICE notices on its own.
                Err(_) => held.rtc.handle_input(Input::Timeout(now)),
            };
            fed.map_err(rtc_error)
                .and_then(|()| drive_until(&mut held, socket, &mut happened))
        };
        match result {
            Ok(at) => wake = at,
            Err(_) => {
                tell(sink, &mut happened);
                sink.state(State::Closed);
                return;
            }
        }
        tell(sink, &mut happened);
        if !lock(inner).rtc.is_alive() {
            sink.state(State::Closed);
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprints_read_and_write_as_mediasoup_does() {
        let bytes = vec![0x0a, 0xff, 0x10];
        assert_eq!(fingerprint_text(&bytes), "0A:FF:10");
        assert_eq!(fingerprint_bytes("0A:FF:10"), Some(bytes));
        assert_eq!(fingerprint_bytes("0a:ff:10"), Some(vec![0x0a, 0xff, 0x10]));
        assert_eq!(fingerprint_bytes("0A:F"), None);
        assert_eq!(fingerprint_bytes("0AFF"), None);
    }
}
