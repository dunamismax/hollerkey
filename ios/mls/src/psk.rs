// The Room Secret (docs/voice.md), as `web/src/lib/voice/psk.ts` derives it:
// an optional key people share outside HollerKey, in an invite link's `#k=`
// fragment or as a passphrase read aloud, that becomes the RFC 9420 External
// PSK every commit of the room's group carries. `pnpm voice:mls` holds these
// functions to psk.ts byte for byte.
//
//   - A link secret (16 to 64 bytes) goes through HKDF-SHA256 with the salt
//     "HollerKey room secret link 1" and the PSK's id as its info.
//   - A passphrase, already normalized as psk.ts's `normalizePassphrase` does
//     (the app normalizes it, held to psk.ts by fixtures), is stretched in 60
//     chained rounds of 10,000 PBKDF2-SHA256 iterations salted with
//     "HollerKey room passphrase 1:<room>", then goes through HKDF-SHA256 with
//     the salt "HollerKey room secret passphrase 1".
//
// The id is `hollerkey-room-psk-v1:<room>` and the secret 32 bytes. Nothing
// here keeps a secret longer than the call that uses it needs.
use hkdf::Hkdf;
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

use crate::Error;

pub const PSK_ID_PREFIX: &str = "hollerkey-room-psk-v1:";
pub const PSK_BYTES: usize = 32;
pub const FRAGMENT_MIN_BYTES: usize = 16;
pub const FRAGMENT_MAX_BYTES: usize = 64;
pub const PASSPHRASE_MIN_CHARS: usize = 12;
pub const PASSPHRASE_ROUNDS: usize = 60;
pub const PASSPHRASE_ITERATIONS_A_ROUND: u32 = 10_000;

const LINK_SALT: &[u8] = b"HollerKey room secret link 1";
const PASSPHRASE_SALT: &[u8] = b"HollerKey room secret passphrase 1";
const STRETCH_SALT: &str = "HollerKey room passphrase 1:";

/// What a room's members hold: the PSK's id, the same for everyone in the
/// room, and its secret, which never leaves the device.
#[derive(Clone, PartialEq, Eq)]
pub struct RoomPsk {
    pub id: Vec<u8>,
    pub secret: Vec<u8>,
}

impl std::fmt::Debug for RoomPsk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never the secret, not even in a debug print.
        f.debug_struct("RoomPsk")
            .field("id", &String::from_utf8_lossy(&self.id))
            .finish_non_exhaustive()
    }
}

impl Drop for RoomPsk {
    fn drop(&mut self) {
        self.secret.fill(0);
    }
}

/// psk.ts's `ROOM`: `^[\x21-\x7e]{1,128}$`.
fn room_ok(room: &str) -> bool {
    (1..=128).contains(&room.len()) && room.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
}

/// The PSK id of a room.
pub fn psk_id_of(room: &str) -> Result<Vec<u8>, Error> {
    if !room_ok(room) {
        return Err(Error("not a room id".into()));
    }
    Ok(format!("{PSK_ID_PREFIX}{room}").into_bytes())
}

fn hkdf(ikm: &[u8], salt: &[u8], info: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; PSK_BYTES];
    Hkdf::<Sha256>::new(Some(salt), ikm)
        .expand(info, &mut out)
        .expect("32 bytes is within HKDF-SHA256's reach");
    out
}

/// PBKDF2-HMAC-SHA256 for one 32-byte block (RFC 8018 section 5.2), which is
/// all the stretch asks for.
fn pbkdf2_block(password: &[u8], salt: &[u8], iterations: u32) -> [u8; 32] {
    let prf = Hmac::<Sha256>::new_from_slice(password).expect("HMAC takes a key of any length");
    let mut first = prf.clone();
    first.update(salt);
    first.update(&1u32.to_be_bytes());
    let mut u: [u8; 32] = first.finalize().into_bytes().into();
    let mut out = u;
    for _ in 1..iterations {
        let mut next = prf.clone();
        next.update(&u);
        u = next.finalize().into_bytes().into();
        for (one, two) in out.iter_mut().zip(u.iter()) {
            *one ^= two;
        }
    }
    u.fill(0);
    out
}

impl RoomPsk {
    /// A room's PSK from a link secret (the bytes after `#k=`, decoded).
    pub fn from_link(room: &str, secret: &[u8]) -> Result<RoomPsk, Error> {
        if !(FRAGMENT_MIN_BYTES..=FRAGMENT_MAX_BYTES).contains(&secret.len()) {
            return Err(Error("a link secret has 16 to 64 bytes".into()));
        }
        let id = psk_id_of(room)?;
        let secret = hkdf(secret, LINK_SALT, &id);
        Ok(RoomPsk { id, secret })
    }

    /// A room's PSK from a passphrase the caller has normalized as psk.ts does.
    pub fn from_passphrase(room: &str, normalized: &str) -> Result<RoomPsk, Error> {
        let id = psk_id_of(room)?;
        if normalized.chars().count() < PASSPHRASE_MIN_CHARS {
            return Err(Error("the passphrase is too short".into()));
        }
        let salt = format!("{STRETCH_SALT}{room}").into_bytes();
        let mut stretched =
            pbkdf2_block(normalized.as_bytes(), &salt, PASSPHRASE_ITERATIONS_A_ROUND);
        for _ in 1..PASSPHRASE_ROUNDS {
            let next = pbkdf2_block(&stretched, &salt, PASSPHRASE_ITERATIONS_A_ROUND);
            stretched.fill(0);
            stretched = next;
        }
        let secret = hkdf(&stretched, PASSPHRASE_SALT, &id);
        stretched.fill(0);
        Ok(RoomPsk { id, secret })
    }

    /// A PSK given as its parts, as the interop driver and the app hand it over.
    pub fn from_parts(id: &[u8], secret: &[u8]) -> Result<RoomPsk, Error> {
        let room = std::str::from_utf8(id)
            .ok()
            .and_then(|text| text.strip_prefix(PSK_ID_PREFIX))
            .ok_or_else(|| Error("not a room PSK id".into()))?;
        if !room_ok(room) || secret.len() != PSK_BYTES {
            return Err(Error("not a room PSK".into()));
        }
        Ok(RoomPsk {
            id: id.to_vec(),
            secret: secret.to_vec(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn pbkdf2_matches_rfc_7914() {
        // RFC 7914 section 11's PBKDF2-HMAC-SHA-256 vector, first 32 bytes.
        let out = pbkdf2_block(b"passwd", b"salt", 1);
        assert_eq!(
            hex(&out),
            "55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc"
        );
    }

    #[test]
    fn refuses_what_psk_ts_refuses() {
        assert!(psk_id_of("").is_err());
        assert!(psk_id_of("a b").is_err());
        assert!(psk_id_of(&"x".repeat(129)).is_err());
        assert!(RoomPsk::from_link("room", &[0; 15]).is_err());
        assert!(RoomPsk::from_link("room", &[0; 65]).is_err());
        assert!(RoomPsk::from_passphrase("room", "eleven char").is_err());
        assert!(RoomPsk::from_parts(b"other:room", &[0; 32]).is_err());
        assert!(RoomPsk::from_parts(b"hollerkey-room-psk-v1:room", &[0; 31]).is_err());
        let psk = RoomPsk::from_link("room", &[7; 16]).unwrap();
        assert_eq!(psk.id, b"hollerkey-room-psk-v1:room");
        assert_eq!(psk.secret.len(), 32);
        assert!(!format!("{psk:?}").contains("secret"));
    }
}
