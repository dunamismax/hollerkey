// The C interface of the app's MLS member (ios/mls/src/ffi.rs), for Swift.
// A member is opaque and freed with hk_member_free; HkBytes handed out are
// freed with hk_bytes_free. A call returning int32_t gives 0 on success and 1
// with `error` set to a UTF-8 message otherwise.
#ifndef HOLLERKEY_MLS_H
#define HOLLERKEY_MLS_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct HkMember HkMember;

typedef struct {
    uint8_t *ptr;
    size_t len;
} HkBytes;

void hk_bytes_free(HkBytes bytes);
void hk_member_free(HkMember *member);

// A room's PSK (the Room Secret, web/src/lib/voice/psk.ts): its id and its
// 32-byte secret, from a link secret or a passphrase already normalized as
// psk.ts's normalizePassphrase does. The passphrase's stretch takes a while:
// call it off the main thread.
int32_t hk_psk_from_link(const uint8_t *room, size_t room_len,
                         const uint8_t *secret, size_t secret_len,
                         HkBytes *psk_id, HkBytes *psk_secret, HkBytes *error);
int32_t hk_psk_from_passphrase(const uint8_t *room, size_t room_len,
                               const uint8_t *normalized, size_t normalized_len,
                               HkBytes *psk_id, HkBytes *psk_secret, HkBytes *error);

// `psk_id` empty (or null) for a room without a Room Secret.
int32_t hk_member_create(const uint8_t *identity, size_t identity_len,
                         const uint8_t *group_id, size_t group_id_len,
                         const uint8_t *service, size_t service_len,
                         const uint8_t *psk_id, size_t psk_id_len,
                         const uint8_t *psk_secret, size_t psk_secret_len,
                         HkMember **member, HkBytes *group_info, HkBytes *error);

int32_t hk_member_join(const uint8_t *identity, size_t identity_len,
                       const uint8_t *group_info_data, size_t group_info_len,
                       const uint8_t *service, size_t service_len,
                       const uint8_t *psk_id, size_t psk_id_len,
                       const uint8_t *psk_secret, size_t psk_secret_len,
                       HkMember **candidate, HkBytes *commit, HkBytes *group_info,
                       HkBytes *error);

int32_t hk_member_commit(const HkMember *member, HkMember **candidate,
                         HkBytes *commit, HkBytes *group_info, HkBytes *error);

// 1 a proposal (removes: every pending leaf, little-endian u32s), 2 a commit
// (epoch), 3 this member was removed, 0 rejected (reason).
uint32_t hk_member_receive(HkMember *member, const uint8_t *message, size_t message_len,
                           uint64_t *epoch, HkBytes *removes, HkBytes *reason);

uint64_t hk_member_epoch(const HkMember *member);
uint32_t hk_member_leaf(const HkMember *member);
bool hk_member_active(const HkMember *member);
bool hk_member_locked(const HkMember *member);
int64_t hk_member_commit_rank(const HkMember *member);
HkBytes hk_member_pending(const HkMember *member);
HkBytes hk_member_roster(const HkMember *member);
int32_t hk_member_base_key(const HkMember *member, HkBytes *key, HkBytes *error);
int32_t hk_member_authenticator(const HkMember *member, HkBytes *authenticator, HkBytes *error);

#endif
