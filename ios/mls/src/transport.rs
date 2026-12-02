// The app's media transport (P5.3, P5.3b): one of the two WebRTC transports a
// client keeps on the voice service's mediasoup Router (signalling.ts,
// `transport.create`), carrying audio frames that the app has already sealed
// with SFrame. It is str0m (sans-IO WebRTC) in RTP mode through its direct
// API: no SDP, the remote ICE credentials, candidates (UDP and passive TCP,
// IPv4 and IPv6/NAT64) and DTLS fingerprint taken from the service's answer,
// ICE controlling (mediasoup is ICE-lite) and DTLS client, SRTP keyed from DTLS.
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
// UDP is always tried first. If no UDP candidate connects within `UDP_GRACE`
// (or if the server gave only TCP candidates), a passive ICE-TCP fallback
// opens with `TCP_NODELAY` and RFC 4571 2-byte big-endian length framing.
// str0m's periodic `PeerStats` supplies live RTCP/STUN RTT and the nominated
// protocol (`UDP` or `TCP`) for the telemetry drawer.
use std::io::{Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use str0m::crypto::Fingerprint;
use str0m::format::Codec;
use str0m::media::{Frequency, MediaKind, Mid, Pt};
use str0m::net::{Protocol, Receive, TcpType};
use str0m::rtp::{ExtensionMap, RtpWrite, SeqNo, Ssrc};
use str0m::{Candidate, Event, IceConnectionState, IceCreds, Input, Output, Rtc, RtcError};

use crate::Error;

/// Opus, as the voice service's Router names it (media.ts, `MEDIA_CODECS`):
/// what a producer declares and what a consumer receives.
pub const OPUS_PT: u8 = 111;

/// The longest a receiving thread sleeps between looks at the socket, so a
/// timeout str0m moves earlier while sending is seen within this long.
const MOST_WAIT: Duration = Duration::from_millis(10);

/// How long UDP gets to connect before passive ICE-TCP fallback opens.
/// Short enough that TCP-only firewalls connect in under a second, long enough
/// that normal UDP wins without ever opening a TCP socket.
const UDP_GRACE: Duration = Duration::from_millis(400);

/// How long one TCP fallback connect attempt may wait.
const TCP_CONNECT_TIMEOUT: Duration = Duration::from_millis(1500);

/// How often str0m emits `PeerStats` (RTCP/STUN RTT and active candidate pair).
const STATS_INTERVAL: Duration = Duration::from_secs(1);

/// Transport protocol of a remote ICE candidate.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum CandidateProto {
    Udp = 1,
    Tcp = 2,
}

/// One remote ICE candidate: protocol and socket address (IPv4 or IPv6).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RemoteCandidate {
    pub proto: CandidateProto,
    pub addr: SocketAddr,
}

/// Parses a candidate line: `"udp 1.2.3.4:3479"`, `"tcp [::1]:3479"`, or a
/// bare socket address (`"1.2.3.4:3479"`, defaulting to UDP).
pub fn parse_candidate(text: &str) -> Result<RemoteCandidate, Error> {
    let trimmed = text.trim();
    if let Some(rest) = trimmed.strip_prefix("udp ") {
        let addr = rest
            .trim()
            .parse()
            .map_err(|_| Error(format!("`{trimmed}` is not a socket address")))?;
        return Ok(RemoteCandidate {
            proto: CandidateProto::Udp,
            addr,
        });
    }
    if let Some(rest) = trimmed.strip_prefix("tcp ") {
        let addr = rest
            .trim()
            .parse()
            .map_err(|_| Error(format!("`{trimmed}` is not a socket address")))?;
        return Ok(RemoteCandidate {
            proto: CandidateProto::Tcp,
            addr,
        });
    }
    let addr = trimmed
        .parse()
        .map_err(|_| Error(format!("`{trimmed}` is not a socket address")))?;
    Ok(RemoteCandidate {
        proto: CandidateProto::Udp,
        addr,
    })
}

/// The media server's side of a transport, from `transport.create`'s answer.
pub struct Remote {
    pub ufrag: String,
    pub pwd: String,
    /// Its UDP and passive TCP candidates, best first.
    pub candidates: Vec<RemoteCandidate>,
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
pub trait Sink: Send + Sync + 'static {
    fn packet(&self, packet: Packet<'_>);
    fn state(&self, state: State);
}

struct Sender {
    ssrc: Ssrc,
    seq: u64,
}

struct UdpLink {
    local: SocketAddr,
    remote: SocketAddr,
    socket: Arc<UdpSocket>,
}

struct TcpLink {
    local: SocketAddr,
    writer: TcpStream,
}

struct LiveStats {
    /// Latest RTCP / STUN RTT in milliseconds, or -1 if none yet.
    rtt_ms: AtomicI32,
    /// Active nominated protocol: 0 unknown, 1 UDP, 2 TCP.
    proto: AtomicU32,
}

impl LiveStats {
    fn new() -> Self {
        Self {
            rtt_ms: AtomicI32::new(-1),
            proto: AtomicU32::new(0),
        }
    }
}

struct Inner {
    rtc: Rtc,
    udps: Vec<UdpLink>,
    tcp: Option<TcpLink>,
    tcp_candidates: Vec<SocketAddr>,
    tcp_started: bool,
    opened_at: Instant,
    sender: Option<Sender>,
    // Receivers by SSRC, each under a mid of its own.
    receivers: Vec<(u32, Mid)>,
    next_mid: u32,
    connected: bool,
    last_tx_proto: Option<CandidateProto>,
    stats: Arc<LiveStats>,
}

pub struct Transport {
    inner: Arc<Mutex<Inner>>,
    stats: Arc<LiveStats>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    extra_threads: Arc<Mutex<Vec<JoinHandle<()>>>>,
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

fn open_udp(target: SocketAddr) -> Result<UdpLink, Error> {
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
    Ok(UdpLink {
        local,
        remote: target,
        socket: Arc::new(socket),
    })
}

/// RFC 4571 2-byte big-endian length-prefixed framing for ICE-TCP.
fn write_rfc4571(stream: &mut TcpStream, contents: &[u8]) -> std::io::Result<()> {
    let Ok(len) = u16::try_from(contents.len()) else {
        return Ok(());
    };
    let mut frame = Vec::with_capacity(2 + contents.len());
    frame.extend_from_slice(&len.to_be_bytes());
    frame.extend_from_slice(contents);
    stream.write_all(&frame)
}

/// Stateful RFC 4571 deframer for incoming TCP streams.
struct Rfc4571Reader {
    buf: Vec<u8>,
}

impl Rfc4571Reader {
    fn new() -> Self {
        Self {
            buf: Vec::with_capacity(4096),
        }
    }

    fn push(&mut self, chunk: &[u8]) {
        self.buf.extend_from_slice(chunk);
    }

    fn next_frame(&mut self) -> Option<Vec<u8>> {
        if self.buf.len() < 2 {
            return None;
        }
        let len = u16::from_be_bytes([self.buf[0], self.buf[1]]) as usize;
        if self.buf.len() < 2 + len {
            return None;
        }
        let frame = self.buf[2..2 + len].to_vec();
        self.buf.drain(..2 + len);
        Some(frame)
    }
}

impl Transport {
    /// Opens a transport to the media server, which starts ICE and DTLS at once.
    /// The local fingerprint (`fingerprint()`) goes back to the service with
    /// `transport.connect`, role `client`.
    pub fn open(remote: Remote, sink: impl Sink) -> Result<Self, Error> {
        if remote.candidates.is_empty() {
            return Err(Error("transport: the media server gave no ICE candidate".into()));
        }
        let mut udps = Vec::new();
        let mut tcp_candidates = Vec::new();
        let mut first_udp_err: Option<Error> = None;
        for candidate in &remote.candidates {
            match candidate.proto {
                CandidateProto::Udp => match open_udp(candidate.addr) {
                    Ok(link) => udps.push(link),
                    Err(err) => {
                        if first_udp_err.is_none() {
                            first_udp_err = Some(err);
                        }
                    }
                },
                CandidateProto::Tcp => tcp_candidates.push(candidate.addr),
            }
        }
        if udps.is_empty() && tcp_candidates.is_empty() {
            return Err(first_udp_err
                .unwrap_or_else(|| Error("transport: the media server gave no reachable candidate".into())));
        }

        let now = Instant::now();
        let mut config = Rtc::builder()
            .set_rtp_mode(true)
            .set_crypto_provider(Arc::new(crate::crypto::provider()))
            .clear_codecs()
            .set_extension_map(ExtensionMap::empty())
            .set_stats_interval(Some(STATS_INTERVAL));
        config.codec_config().add_config(
            Pt::new_with_value(OPUS_PT),
            None,
            Codec::Opus,
            Frequency::FORTY_EIGHT_KHZ,
            Some(2),
            Default::default(),
        );
        let mut rtc = config.build(now);
        for link in &udps {
            rtc.add_local_candidate(
                Candidate::host(link.local, "udp")
                    .map_err(|error| Error(format!("transport: {error}")))?,
            );
            rtc.add_remote_candidate(
                Candidate::host(link.remote, "udp")
                    .map_err(|error| Error(format!("transport: {error}")))?,
            );
        }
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

        let stats = Arc::new(LiveStats::new());
        let primary_udp = udps.first().map(|u| (u.socket.clone(), u.local, u.remote));
        let secondary_udps: Vec<(Arc<UdpSocket>, SocketAddr, SocketAddr)> = udps
            .iter()
            .skip(1)
            .map(|u| (u.socket.clone(), u.local, u.remote))
            .collect();

        let inner = Arc::new(Mutex::new(Inner {
            rtc,
            udps,
            tcp: None,
            tcp_candidates,
            tcp_started: false,
            opened_at: now,
            sender: None,
            receivers: Vec::new(),
            next_mid: 0,
            connected: false,
            last_tx_proto: None,
            stats: stats.clone(),
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let sink = Arc::new(sink);
        let extra_threads: Arc<Mutex<Vec<JoinHandle<()>>>> = Arc::new(Mutex::new(Vec::new()));

        {
            let mut held = lock(&inner);
            drive(&mut held, &mut Vec::new())?;
        }

        for (socket, local, remote_addr) in secondary_udps {
            let (inner, stop, sink) = (inner.clone(), stop.clone(), sink.clone());
            let handle = std::thread::Builder::new()
                .name("hollerkey-udp".into())
                .spawn(move || run_extra_udp(&inner, &socket, local, remote_addr, &stop, &*sink))
                .map_err(io_error)?;
            extra_threads
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .push(handle);
        }

        let thread = {
            let (inner, stop, sink, extra_threads) = (
                inner.clone(),
                stop.clone(),
                sink.clone(),
                extra_threads.clone(),
            );
            std::thread::Builder::new()
                .name("hollerkey-transport".into())
                .spawn(move || run(&inner, primary_udp, &stop, sink, &extra_threads))
                .map_err(io_error)?
        };
        Ok(Transport {
            inner,
            stats,
            stop,
            thread: Some(thread),
            extra_threads,
            fingerprint,
        })
    }

    /// This side's DTLS fingerprint: (`sha-256`, the digest).
    pub fn fingerprint(&self) -> (&str, &[u8]) {
        (&self.fingerprint.hash_func, &self.fingerprint.bytes)
    }

    /// Most recent RTCP / STUN round-trip time in milliseconds, if measured yet.
    pub fn rtt_ms(&self) -> Option<u32> {
        let value = self.stats.rtt_ms.load(Ordering::Relaxed);
        (value >= 0).then_some(value as u32)
    }

    /// Active nominated transport protocol (`Udp` or `Tcp`), if known.
    pub fn active_protocol(&self) -> Option<CandidateProto> {
        match self.stats.proto.load(Ordering::Relaxed) {
            1 => Some(CandidateProto::Udp),
            2 => Some(CandidateProto::Tcp),
            _ => None,
        }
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
        drive(&mut inner, &mut Vec::new())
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
        let udp_locals: Vec<SocketAddr> = inner.udps.iter().map(|link| link.local).collect();
        for local in udp_locals {
            inner.rtc.add_local_candidate(
                Candidate::host(local, "udp")
                    .map_err(|error| Error(format!("transport: {error}")))?,
            );
        }
        if let Some(tcp_local) = inner.tcp.as_ref().map(|link| link.local) {
            inner.rtc.add_local_candidate(
                Candidate::builder()
                    .tcp()
                    .host(tcp_local)
                    .tcptype(TcpType::Active)
                    .build()
                    .map_err(|error| Error(format!("transport: {error}")))?,
            );
        } else {
            inner.tcp_started = false;
            inner.opened_at = Instant::now();
        }
        drive(&mut inner, &mut Vec::new())
    }
}

impl Drop for Transport {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        {
            let inner = lock(&self.inner);
            if let Some(tcp) = inner.tcp.as_ref() {
                let _ = tcp.writer.shutdown(Shutdown::Both);
            }
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let handles: Vec<JoinHandle<()>> = self
            .extra_threads
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .drain(..)
            .collect();
        for handle in handles {
            let _ = handle.join();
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
fn drive_until(inner: &mut Inner, happened: &mut Vec<Happened>) -> Result<Instant, Error> {
    loop {
        match inner.rtc.poll_output().map_err(rtc_error)? {
            Output::Timeout(at) => return Ok(at),
            Output::Transmit(transmit) => match transmit.proto {
                Protocol::Udp => {
                    if let Some(link) = inner
                        .udps
                        .iter()
                        .find(|link| {
                            link.local == transmit.source && link.remote == transmit.destination
                        })
                        .or_else(|| inner.udps.first())
                    {
                        // A send that fails is a packet lost: ICE and the jitter buffer deal with it.
                        let _ = link.socket.send(&transmit.contents);
                    }
                    inner.last_tx_proto = Some(CandidateProto::Udp);
                }
                Protocol::Tcp => {
                    let failed = if let Some(tcp) = inner.tcp.as_mut() {
                        write_rfc4571(&mut tcp.writer, &transmit.contents).is_err()
                    } else {
                        false
                    };
                    if failed {
                        inner.tcp = None;
                    }
                    inner.last_tx_proto = Some(CandidateProto::Tcp);
                }
                _ => {}
            },
            Output::Event(event) => match event {
                Event::Connected => {
                    inner.connected = true;
                    if inner.stats.proto.load(Ordering::Relaxed) == 0 {
                        let inferred = inner.last_tx_proto.or_else(|| {
                            if inner.udps.is_empty() && inner.tcp.is_some() {
                                Some(CandidateProto::Tcp)
                            } else {
                                Some(CandidateProto::Udp)
                            }
                        });
                        if let Some(proto) = inferred {
                            inner.stats.proto.store(proto as u32, Ordering::Relaxed);
                        }
                    }
                    happened.push(Happened::State(State::Connected));
                }
                Event::IceConnectionStateChange(IceConnectionState::Disconnected) => {
                    happened.push(Happened::State(State::Disconnected));
                }
                Event::PeerStats(stats) => {
                    if let Some(pair) = stats.selected_candidate_pair.as_ref() {
                        let code = match pair.protocol {
                            Protocol::Udp => CandidateProto::Udp as u32,
                            Protocol::Tcp => CandidateProto::Tcp as u32,
                            _ => 0,
                        };
                        if code != 0 {
                            inner.stats.proto.store(code, Ordering::Relaxed);
                        }
                    }
                    let rtt = stats.rtt.or_else(|| {
                        stats
                            .selected_candidate_pair
                            .as_ref()
                            .and_then(|pair| pair.current_round_trip_time)
                    });
                    if let Some(rtt) = rtt {
                        let ms = (rtt.as_secs_f64() * 1000.0)
                            .round()
                            .clamp(0.0, i32::MAX as f64) as i32;
                        inner.stats.rtt_ms.store(ms, Ordering::Relaxed);
                    }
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

fn drive(inner: &mut Inner, happened: &mut Vec<Happened>) -> Result<(), Error> {
    drive_until(inner, happened).map(|_| ())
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

fn run_extra_udp(
    inner: &Mutex<Inner>,
    socket: &UdpSocket,
    local: SocketAddr,
    remote: SocketAddr,
    stop: &AtomicBool,
    sink: &impl Sink,
) {
    let _ = socket.set_read_timeout(Some(Duration::from_millis(50)));
    let mut buffer = vec![0u8; 2000];
    let mut happened = Vec::new();
    while !stop.load(Ordering::SeqCst) {
        match socket.recv_from(&mut buffer) {
            Ok((length, source)) => {
                if let Ok(contents) = buffer[..length].try_into() {
                    let mut held = lock(inner);
                    let now = Instant::now();
                    let _ = held.rtc.handle_input(Input::Receive(
                        now,
                        Receive {
                            proto: Protocol::Udp,
                            source,
                            destination: local,
                            contents,
                        },
                    ));
                    let _ = drive(&mut held, &mut happened);
                }
                tell(sink, &mut happened);
            }
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) => {}
            Err(_) => {
                // Connected UDP socket saw ICMP unreachable from `remote`: keep waiting
                // until stop or ICE fallback takes over.
                let _ = remote;
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
}

fn run_tcp<S: Sink>(
    inner: &Mutex<Inner>,
    candidates: Vec<SocketAddr>,
    stop: &AtomicBool,
    sink: Arc<S>,
) {
    let mut happened = Vec::new();
    for target in candidates {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let Ok(mut stream) = TcpStream::connect_timeout(&target, TCP_CONNECT_TIMEOUT) else {
            continue;
        };
        if stop.load(Ordering::SeqCst) {
            let _ = stream.shutdown(Shutdown::Both);
            return;
        }
        let _ = stream.set_nodelay(true);
        let _ = stream.set_read_timeout(Some(Duration::from_millis(50)));
        let _ = stream.set_write_timeout(Some(Duration::from_millis(50)));
        let Ok(local) = stream.local_addr() else {
            continue;
        };
        let Ok(writer) = stream.try_clone() else {
            continue;
        };

        {
            let mut held = lock(inner);
            if stop.load(Ordering::SeqCst) || held.connected {
                let _ = stream.shutdown(Shutdown::Both);
                return;
            }
            held.tcp = Some(TcpLink { local, writer });
            if let Ok(local_c) = Candidate::builder()
                .tcp()
                .host(local)
                .tcptype(TcpType::Active)
                .build()
            {
                held.rtc.add_local_candidate(local_c);
            }
            if let Ok(remote_c) = Candidate::builder()
                .tcp()
                .host(target)
                .tcptype(TcpType::Passive)
                .build()
            {
                held.rtc.add_remote_candidate(remote_c);
            }
            let _ = drive(&mut held, &mut happened);
        }
        tell(&*sink, &mut happened);

        let mut framer = Rfc4571Reader::new();
        let mut chunk = [0u8; 4096];
        while !stop.load(Ordering::SeqCst) {
            match stream.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    framer.push(&chunk[..n]);
                    while let Some(frame) = framer.next_frame() {
                        if let Ok(contents) = frame.as_slice().try_into() {
                            let mut held = lock(inner);
                            let now = Instant::now();
                            let _ = held.rtc.handle_input(Input::Receive(
                                now,
                                Receive {
                                    proto: Protocol::Tcp,
                                    source: target,
                                    destination: local,
                                    contents,
                                },
                            ));
                            let _ = drive(&mut held, &mut happened);
                        }
                        tell(&*sink, &mut happened);
                    }
                }
                Err(error)
                    if matches!(
                        error.kind(),
                        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                    ) => {}
                Err(_) => break,
            }
        }
        {
            let mut held = lock(inner);
            if held.tcp.as_ref().is_some_and(|link| link.local == local) {
                held.tcp = None;
            }
        }
        return;
    }
}

fn maybe_start_tcp<S: Sink>(
    inner: &Arc<Mutex<Inner>>,
    stop: &Arc<AtomicBool>,
    sink: &Arc<S>,
    extra_threads: &Arc<Mutex<Vec<JoinHandle<()>>>>,
) {
    let candidates = {
        let mut held = lock(inner);
        if held.tcp_started || held.tcp_candidates.is_empty() || held.connected {
            return;
        }
        let grace = if held.udps.is_empty() {
            Duration::ZERO
        } else {
            UDP_GRACE
        };
        if held.opened_at.elapsed() < grace {
            return;
        }
        held.tcp_started = true;
        held.tcp_candidates.clone()
    };
    let (inner, stop, sink) = (inner.clone(), stop.clone(), sink.clone());
    if let Ok(handle) = std::thread::Builder::new()
        .name("hollerkey-tcp".into())
        .spawn(move || run_tcp(&inner, candidates, &stop, sink))
    {
        extra_threads
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .push(handle);
    }
}

fn run<S: Sink>(
    inner: &Arc<Mutex<Inner>>,
    primary_udp: Option<(Arc<UdpSocket>, SocketAddr, SocketAddr)>,
    stop: &Arc<AtomicBool>,
    sink: Arc<S>,
    extra_threads: &Arc<Mutex<Vec<JoinHandle<()>>>>,
) {
    let mut buffer = vec![0u8; 2000];
    let mut happened = Vec::new();
    let mut wake = Instant::now();
    loop {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        maybe_start_tcp(inner, stop, &sink, extra_threads);

        let wait = wake
            .saturating_duration_since(Instant::now())
            .clamp(Duration::from_millis(1), MOST_WAIT);

        let result = if let Some((socket, local, _remote)) = primary_udp.as_ref() {
            let _ = socket.set_read_timeout(Some(wait));
            let read = socket.recv_from(&mut buffer);
            let mut held = lock(inner);
            let now = Instant::now();
            let fed = match read {
                Ok((length, source)) => match buffer[..length].try_into() {
                    Ok(contents) => held.rtc.handle_input(Input::Receive(
                        now,
                        Receive {
                            proto: Protocol::Udp,
                            source,
                            destination: *local,
                            contents,
                        },
                    )),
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
                // media server is not there now. ICE notices on its own (and
                // TCP fallback takes over if configured).
                Err(_) => held.rtc.handle_input(Input::Timeout(now)),
            };
            fed.map_err(rtc_error)
                .and_then(|()| drive_until(&mut held, &mut happened))
        } else {
            std::thread::sleep(wait);
            let mut held = lock(inner);
            let now = Instant::now();
            held.rtc
                .handle_input(Input::Timeout(now))
                .map_err(rtc_error)
                .and_then(|()| drive_until(&mut held, &mut happened))
        };

        match result {
            Ok(at) => wake = at,
            Err(_) => {
                tell(&*sink, &mut happened);
                sink.state(State::Closed);
                return;
            }
        }
        tell(&*sink, &mut happened);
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

    #[test]
    fn parses_udp_tcp_ipv4_and_ipv6_candidates() {
        assert_eq!(
            parse_candidate("127.0.0.1:3479").unwrap(),
            RemoteCandidate {
                proto: CandidateProto::Udp,
                addr: "127.0.0.1:3479".parse().unwrap(),
            }
        );
        assert_eq!(
            parse_candidate("udp [64:ff9b::cb00:7109]:3479").unwrap(),
            RemoteCandidate {
                proto: CandidateProto::Udp,
                addr: "[64:ff9b::cb00:7109]:3479".parse().unwrap(),
            }
        );
        assert_eq!(
            parse_candidate("tcp 203.0.113.9:3479").unwrap(),
            RemoteCandidate {
                proto: CandidateProto::Tcp,
                addr: "203.0.113.9:3479".parse().unwrap(),
            }
        );
        assert_eq!(
            parse_candidate("tcp [::1]:3479").unwrap(),
            RemoteCandidate {
                proto: CandidateProto::Tcp,
                addr: "[::1]:3479".parse().unwrap(),
            }
        );
        assert!(parse_candidate("not an address").is_err());
        assert!(parse_candidate("tcp not-an-address").is_err());
    }

    #[test]
    fn rfc4571_reader_handles_split_and_coalesced_frames() {
        let mut reader = Rfc4571Reader::new();
        // Frame 1: len 3 ([1, 2, 3]); Frame 2: len 2 ([4, 5]); split across reads.
        reader.push(&[0x00]);
        assert_eq!(reader.next_frame(), None);
        reader.push(&[0x03, 1, 2]);
        assert_eq!(reader.next_frame(), None);
        reader.push(&[3, 0x00, 0x02, 4, 5, 0x00, 0x00]);
        assert_eq!(reader.next_frame(), Some(vec![1, 2, 3]));
        assert_eq!(reader.next_frame(), Some(vec![4, 5]));
        assert_eq!(reader.next_frame(), Some(vec![]));
        assert_eq!(reader.next_frame(), None);
    }
}
