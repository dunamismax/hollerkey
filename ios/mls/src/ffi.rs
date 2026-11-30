// The C interface Swift calls (`include/hollerkey_mls.h`, the Swift package in
// `swift/`). A member is an opaque pointer the caller frees with
// `hk_member_free`; bytes handed out are `HkBytes`, freed with `hk_bytes_free`.
// A call that can fail returns 0 on success, and otherwise 1 with `error` set
// to a UTF-8 message. Nothing here keeps a pointer it was given after it returns.
use std::ptr;
use std::slice;

use crate::{Candidate, Error, Identity, Member, Received, RoomPsk};

/// Bytes owned by Rust, handed to the caller.
#[repr(C)]
pub struct HkBytes {
    pub ptr: *mut u8,
    pub len: usize,
}

impl HkBytes {
    fn from(bytes: Vec<u8>) -> HkBytes {
        let boxed = bytes.into_boxed_slice();
        let len = boxed.len();
        HkBytes {
            ptr: Box::into_raw(boxed) as *mut u8,
            len,
        }
    }
}

/// # Safety
/// `bytes` must have come from this library and not been freed already.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_bytes_free(bytes: HkBytes) {
    if !bytes.ptr.is_null() {
        drop(unsafe { Box::from_raw(ptr::slice_from_raw_parts_mut(bytes.ptr, bytes.len)) });
    }
}

/// # Safety
/// `member` must have come from this library and not been freed already, or be null.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_free(member: *mut Member) {
    if !member.is_null() {
        drop(unsafe { Box::from_raw(member) });
    }
}

unsafe fn input<'a>(data: *const u8, len: usize) -> &'a [u8] {
    if data.is_null() || len == 0 {
        &[]
    } else {
        unsafe { slice::from_raw_parts(data, len) }
    }
}

unsafe fn set<T>(out: *mut T, value: T) {
    if !out.is_null() {
        unsafe { out.write(value) };
    }
}

unsafe fn finish(result: Result<(), Error>, error: *mut HkBytes) -> i32 {
    match result {
        Ok(()) => 0,
        Err(failure) => {
            unsafe { set(error, HkBytes::from(failure.0.into_bytes())) };
            1
        }
    }
}

fn identity(bytes: &[u8]) -> Result<Identity, Error> {
    Identity::decode(bytes)
        .ok_or_else(|| Error("an identity that is not `member:publicRef`".into()))
}

/// A room's PSK from its two parts, or none when the id is empty.
fn room_psk(id: &[u8], secret: &[u8]) -> Result<Option<RoomPsk>, Error> {
    if id.is_empty() {
        Ok(None)
    } else {
        RoomPsk::from_parts(id, secret).map(Some)
    }
}

unsafe fn hand_out(
    candidate: Candidate,
    member: *mut *mut Member,
    commit: *mut HkBytes,
    group_info: *mut HkBytes,
) {
    unsafe {
        set(commit, HkBytes::from(candidate.commit));
        set(group_info, HkBytes::from(candidate.group_info));
        set(member, Box::into_raw(Box::new(candidate.member)));
    }
}

/// The first person in voice makes the group. `identity` is `member:publicRef`;
/// `psk_id` and `psk_secret` are the room's PSK (`hk_psk_from_link`,
/// `hk_psk_from_passphrase`), or empty for a room without a Room Secret.
///
/// # Safety
/// Every pointer is valid for its length, and every out pointer for one write.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_create(
    identity_data: *const u8,
    identity_len: usize,
    group_id: *const u8,
    group_id_len: usize,
    service: *const u8,
    service_len: usize,
    psk_id: *const u8,
    psk_id_len: usize,
    psk_secret: *const u8,
    psk_secret_len: usize,
    member: *mut *mut Member,
    group_info: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let result = (|| {
            let who = identity(input(identity_data, identity_len))?;
            let psk = room_psk(input(psk_id, psk_id_len), input(psk_secret, psk_secret_len))?;
            let (made, info) = Member::create(
                &who,
                input(group_id, group_id_len),
                input(service, service_len),
                psk.as_ref(),
            )?;
            set(group_info, HkBytes::from(info));
            set(member, Box::into_raw(Box::new(made)));
            Ok(())
        })();
        finish(result, error)
    }
}

/// Join by external commit: a candidate member, its commit and the GroupInfo after it.
///
/// # Safety
/// As `hk_member_create`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_join(
    identity_data: *const u8,
    identity_len: usize,
    group_info_data: *const u8,
    group_info_len: usize,
    service: *const u8,
    service_len: usize,
    psk_id: *const u8,
    psk_id_len: usize,
    psk_secret: *const u8,
    psk_secret_len: usize,
    candidate: *mut *mut Member,
    commit: *mut HkBytes,
    group_info: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let result = (|| {
            let who = identity(input(identity_data, identity_len))?;
            let psk = room_psk(input(psk_id, psk_id_len), input(psk_secret, psk_secret_len))?;
            let made = Member::join(
                &who,
                input(group_info_data, group_info_len),
                input(service, service_len),
                psk.as_ref(),
            )?;
            hand_out(made, candidate, commit, group_info);
            Ok(())
        })();
        finish(result, error)
    }
}

/// Commit the removals the service proposed: a candidate, as `hk_member_join`.
/// `member` is unchanged.
///
/// # Safety
/// `member` is a live member; out pointers as `hk_member_create`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_commit(
    member: *const Member,
    candidate: *mut *mut Member,
    commit: *mut HkBytes,
    group_info: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let result = (|| {
            let made = (*member).commit()?;
            hand_out(made, candidate, commit, group_info);
            Ok(())
        })();
        finish(result, error)
    }
}

/// What a received message did: 1 a proposal (`removes` holds every pending
/// leaf as little-endian u32s), 2 a commit (`epoch` set), 3 this member was
/// removed, 0 rejected (`reason` says why).
///
/// # Safety
/// `member` is a live member, `message` valid for `message_len`; out pointers as above.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_receive(
    member: *mut Member,
    message: *const u8,
    message_len: usize,
    epoch: *mut u64,
    removes: *mut HkBytes,
    reason: *mut HkBytes,
) -> u32 {
    unsafe {
        let (received, why) = (*member).receive_explained(input(message, message_len));
        match received {
            Received::Proposal { removes: leaves } => {
                set(
                    removes,
                    HkBytes::from(leaves.iter().flat_map(|leaf| leaf.to_le_bytes()).collect()),
                );
                1
            }
            Received::Commit { epoch: now } => {
                set(epoch, now);
                2
            }
            Received::Removed => 3,
            Received::Rejected => {
                set(reason, HkBytes::from(why.unwrap_or_default().into_bytes()));
                0
            }
        }
    }
}

/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_epoch(member: *const Member) -> u64 {
    unsafe { (*member).epoch() }
}

/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_leaf(member: *const Member) -> u32 {
    unsafe { (*member).leaf() }
}

/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_active(member: *const Member) -> bool {
    unsafe { (*member).active() }
}

/// Whether this member holds a Room Secret.
///
/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_locked(member: *const Member) -> bool {
    unsafe { (*member).locked() }
}

/// How many members stand ahead of this one to commit, or -1 for none to commit.
///
/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_commit_rank(member: *const Member) -> i64 {
    unsafe { (*member).commit_rank().map_or(-1, |rank| rank as i64) }
}

/// The leaves waiting to be removed, as little-endian u32s.
///
/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_pending(member: *const Member) -> HkBytes {
    unsafe {
        HkBytes::from(
            (*member)
                .pending_removals()
                .iter()
                .flat_map(|leaf| leaf.to_le_bytes())
                .collect(),
        )
    }
}

/// Everyone in the group: for each leaf a little-endian u32 leaf index, a u32
/// length and that many bytes of `member:publicRef` (length 0 where a leaf does not
/// say who it is in this design's form).
///
/// # Safety
/// `member` is a live member.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_roster(member: *const Member) -> HkBytes {
    let mut out = Vec::new();
    for one in unsafe { (*member).roster() } {
        let who = one
            .identity
            .map(|identity| identity.encode())
            .unwrap_or_default();
        out.extend_from_slice(&one.leaf.to_le_bytes());
        out.extend_from_slice(&(who.len() as u32).to_le_bytes());
        out.extend_from_slice(&who);
    }
    HkBytes::from(out)
}

/// This epoch's SFrame base key (16 bytes).
///
/// # Safety
/// `member` is a live member; out pointers as above.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_base_key(
    member: *const Member,
    key: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let result = (*member)
            .base_key()
            .map(|bytes| set(key, HkBytes::from(bytes)));
        finish(result, error)
    }
}

/// This epoch's authenticator, which the voice code is made from.
///
/// # Safety
/// `member` is a live member; out pointers as above.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_member_authenticator(
    member: *const Member,
    authenticator: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let result = (*member)
            .authenticator()
            .map(|bytes| set(authenticator, HkBytes::from(bytes)));
        finish(result, error)
    }
}

unsafe fn hand_out_psk(
    made: Result<RoomPsk, Error>,
    id: *mut HkBytes,
    secret: *mut HkBytes,
) -> Result<(), Error> {
    let made = made?;
    unsafe {
        set(id, HkBytes::from(made.id.clone()));
        set(secret, HkBytes::from(made.secret.clone()));
    }
    Ok(())
}

/// A room's PSK from a link secret (the bytes after `#k=`, decoded): its id
/// and its 32-byte secret. `room` is the room's id as UTF-8.
///
/// # Safety
/// Every pointer is valid for its length, and every out pointer for one write.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_psk_from_link(
    room: *const u8,
    room_len: usize,
    secret_data: *const u8,
    secret_len: usize,
    id: *mut HkBytes,
    secret: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let made = std::str::from_utf8(input(room, room_len))
            .map_err(|_| Error("not a room id".into()))
            .and_then(|room| RoomPsk::from_link(room, input(secret_data, secret_len)));
        finish(hand_out_psk(made, id, secret), error)
    }
}

/// A room's PSK from a passphrase the caller has normalized as psk.ts's
/// `normalizePassphrase` does. Takes about as long as the safety code: call it
/// off the main thread.
///
/// # Safety
/// As `hk_psk_from_link`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn hk_psk_from_passphrase(
    room: *const u8,
    room_len: usize,
    normalized: *const u8,
    normalized_len: usize,
    id: *mut HkBytes,
    secret: *mut HkBytes,
    error: *mut HkBytes,
) -> i32 {
    unsafe {
        let made = std::str::from_utf8(input(room, room_len))
            .map_err(|_| Error("not a room id".into()))
            .and_then(|room| {
                let text = std::str::from_utf8(input(normalized, normalized_len))
                    .map_err(|_| Error("a passphrase that is not UTF-8".into()))?;
                RoomPsk::from_passphrase(room, text)
            });
        finish(hand_out_psk(made, id, secret), error)
    }
}
