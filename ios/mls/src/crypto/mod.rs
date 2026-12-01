// The media transport's cryptography (P5.3): str0m's `CryptoProvider` on
// RustCrypto alone. DTLS is dimpl's (DTLS 1.2 and 1.3, its RustCrypto
// backend); SRTP and the hashes are str0m-rust-crypto 0.7.0's (srtp.rs, and
// the hashes below, MIT OR Apache-2.0, licenses/str0m.txt).
//
// Why not str0m-rust-crypto itself: it turns on dimpl's `rcgen` feature to
// make its DTLS certificate, which builds AWS-LC, a C library, into the app,
// with a licence of its own, for one self-signed certificate. This makes the
// same certificate (ECDSA P-256 with SHA-256, a random 128-bit serial so
// Firefox tells two apart, valid for a year) with the p256 and x509-cert
// crates already in the tree.
//
// The certificate is never checked against anything but its fingerprint:
// the app sends its SHA-256 to the voice service in `transport.connect`, over
// the signalling socket the app opened with its voice token, and mediasoup
// refuses a DTLS peer whose certificate does not hash to it.
mod srtp;

use std::str::FromStr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use dimpl::DtlsCertificate;
use hmac::{Hmac, KeyInit, Mac};
use p256::ecdsa::{DerSignature, SigningKey};
use p256::pkcs8::EncodePrivateKey;
use sha1::Sha1;
use sha2::{Digest, Sha256};
use str0m_proto::crypto::dtls::{
    DtlsCert, DtlsImplError, DtlsInstance, DtlsOutput, DtlsProvider, ProtocolVersion,
};
use str0m_proto::crypto::{CryptoError, CryptoProvider, DtlsVersion};
use str0m_proto::crypto::{Sha1HmacProvider, Sha1Provider, Sha256Provider};
use x509_cert::TbsCertificate;
use x509_cert::builder::profile::BuilderProfile;
use x509_cert::builder::{Builder, CertificateBuilder};
use x509_cert::der::Encode;
use x509_cert::ext::Extension;
use x509_cert::name::Name;
use x509_cert::serial_number::SerialNumber;
use x509_cert::spki::{SubjectPublicKeyInfoOwned, SubjectPublicKeyInfoRef};
use x509_cert::time::Validity;

/// The provider every transport uses.
pub fn provider() -> CryptoProvider {
    static SRTP: srtp::RustCryptoSrtpProvider = srtp::RustCryptoSrtpProvider;
    static SHA1_HMAC: Sha1HmacRust = Sha1HmacRust;
    static SHA1: Sha1Rust = Sha1Rust;
    static SHA256: Sha256Rust = Sha256Rust;
    static DTLS: Dtls = Dtls;
    CryptoProvider {
        srtp_provider: &SRTP,
        sha1_hmac_provider: &SHA1_HMAC,
        sha1_provider: &SHA1,
        sha256_provider: &SHA256,
        dtls_provider: &DTLS,
    }
}

#[derive(Debug)]
struct Sha1Rust;

impl Sha1Provider for Sha1Rust {
    fn sha1(&self, data: &[u8]) -> [u8; 20] {
        Sha1::digest(data).into()
    }
}

#[derive(Debug)]
struct Sha1HmacRust;

impl Sha1HmacProvider for Sha1HmacRust {
    fn sha1_hmac(&self, key: &[u8], payloads: &[&[u8]]) -> [u8; 20] {
        let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("HMAC takes a key of any size");
        for payload in payloads {
            mac.update(payload);
        }
        mac.finalize().into_bytes().into()
    }
}

#[derive(Debug)]
struct Sha256Rust;

impl Sha256Provider for Sha256Rust {
    fn sha256(&self, data: &[u8]) -> [u8; 32] {
        Sha256::digest(data).into()
    }
}

// A self-signed certificate's profile: its subject is its issuer, and it
// carries no extension (a DTLS peer reads none).
struct SelfSigned(Name);

impl BuilderProfile for SelfSigned {
    fn get_issuer(&self, subject: &Name) -> Name {
        subject.clone()
    }

    fn get_subject(&self) -> Name {
        self.0.clone()
    }

    fn build_extensions(
        &self,
        _spk: SubjectPublicKeyInfoRef<'_>,
        _issuer_spk: SubjectPublicKeyInfoRef<'_>,
        _tbs: &TbsCertificate,
    ) -> x509_cert::builder::Result<Vec<Extension>> {
        Ok(Vec::new())
    }
}

/// A new self-signed ECDSA P-256 certificate and its PKCS #8 key, both DER.
pub fn certificate() -> Option<DtlsCertificate> {
    let mut seed = [0u8; 32];
    let mut serial = [0u8; 16];
    getrandom::fill(&mut seed).ok()?;
    getrandom::fill(&mut serial).ok()?;
    let key = SigningKey::from_slice(&seed).ok()?;
    seed.fill(0);
    // A positive serial with no leading zero byte, as DER wants.
    serial[0] = (serial[0] & 0x7f) | 0x40;
    let spki = SubjectPublicKeyInfoOwned::from_key(key.verifying_key()).ok()?;
    let subject = Name::from_str("CN=HollerKey").ok()?;
    let builder = CertificateBuilder::new(
        SelfSigned(subject),
        SerialNumber::new(&serial).ok()?,
        Validity::from_now(Duration::from_secs(365 * 24 * 3600)).ok()?,
        spki,
    )
    .ok()?;
    let certificate = builder.build::<_, DerSignature>(&key).ok()?;
    Some(DtlsCertificate {
        certificate: certificate.to_der().ok()?,
        private_key: key.to_pkcs8_der().ok()?.as_bytes().to_vec(),
    })
}

#[derive(Debug)]
struct Dtls;

impl DtlsProvider for Dtls {
    fn generate_certificate(&self) -> Option<DtlsCert> {
        certificate().map(|made| DtlsCert {
            certificate: made.certificate,
            private_key: made.private_key,
        })
    }

    fn new_dtls(
        &self,
        cert: &DtlsCert,
        now: Instant,
        version: DtlsVersion,
        mtu: Option<usize>,
    ) -> Result<Box<dyn DtlsInstance>, CryptoError> {
        let certificate = DtlsCertificate {
            certificate: cert.certificate.clone(),
            private_key: cert.private_key.clone(),
        };
        // ICE has already shown the path goes both ways, so no server cookie (as str0m's).
        let mut builder = dimpl::Config::builder().use_server_cookie(false);
        if let Some(mtu) = mtu {
            builder = builder.mtu(mtu);
        }
        let config = Arc::new(
            builder
                .build()
                .map_err(|error| CryptoError::Other(format!("dimpl config: {error}")))?,
        );
        let dtls = match version {
            DtlsVersion::Dtls12 => dimpl::Dtls::new_12(config, certificate, now),
            DtlsVersion::Dtls13 => dimpl::Dtls::new_13(config, certificate, now),
            DtlsVersion::Auto => dimpl::Dtls::new_auto(config, certificate, now),
            _ => return Err(CryptoError::Other(format!("DTLS version {version}"))),
        };
        Ok(Box::new(DimplInstance(dtls)))
    }
}

struct DimplInstance(dimpl::Dtls);

impl std::fmt::Debug for DimplInstance {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DimplInstance").finish()
    }
}

impl DtlsInstance for DimplInstance {
    fn set_active(&mut self, active: bool) {
        self.0.set_active(active);
    }

    fn handle_packet(&mut self, packet: &[u8]) -> Result<(), DtlsImplError> {
        self.0.handle_packet(packet)
    }

    fn poll_output<'a>(&mut self, buf: &'a mut [u8]) -> DtlsOutput<'a> {
        self.0.poll_output(buf)
    }

    fn handle_timeout(&mut self, now: Instant) -> Result<(), DtlsImplError> {
        self.0.handle_timeout(now)
    }

    fn send_application_data(&mut self, data: &[u8]) -> Result<usize, DtlsImplError> {
        self.0.send_application_data(data)
    }

    fn is_active(&self) -> bool {
        self.0.is_active()
    }

    fn protocol_version(&self) -> Option<ProtocolVersion> {
        self.0.protocol_version()
    }

    fn is_closing(&self) -> bool {
        self.0.is_closing()
    }

    fn is_closed(&self) -> bool {
        self.0.is_closed()
    }

    fn close(&mut self) -> Result<(), DtlsImplError> {
        self.0.close()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use x509_cert::der::Decode;

    #[test]
    fn a_certificate_is_self_signed_p256_with_a_fresh_serial() {
        let one = certificate().expect("a certificate");
        let two = certificate().expect("another");
        let parsed = x509_cert::Certificate::from_der(&one.certificate).expect("DER");
        let tbs = parsed.tbs_certificate();
        assert_eq!(tbs.issuer(), tbs.subject());
        // ecdsa-with-SHA256
        assert_eq!(
            parsed.signature_algorithm().oid.to_string(),
            "1.2.840.10045.4.3.2"
        );
        let other = x509_cert::Certificate::from_der(&two.certificate).expect("DER");
        assert_ne!(tbs.serial_number(), other.tbs_certificate().serial_number());
        assert_ne!(one.private_key, two.private_key);
        // And dimpl takes it.
        let config = Arc::new(dimpl::Config::builder().build().expect("config"));
        let _ = dimpl::Dtls::new_12(config, one, Instant::now());
    }
}
