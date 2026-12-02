// The C interface of the app's MLS member and media transport (ios/mls/src/ffi.rs), for Swift.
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

// The media transport (ios/mls/src/transport.rs, P5.3): one of the app's two
// WebRTC transports on the voice service's mediasoup Router, carrying frames
// the app has already sealed with SFrame. A transport is opaque and freed with
// hk_transport_free, which stops its thread first: after it returns neither
// callback is called again, and `context` may be let go. Both callbacks are
// called on the transport's own thread; a packet's payload is valid only
// during the call.
typedef struct HkTransport HkTransport;

typedef void (*HkPacketFn)(void *context, uint32_t ssrc, uint64_t seq, uint32_t time,
                           bool marker, const uint8_t *payload, size_t len);
// 1 connected (ICE and DTLS up), 2 disconnected (ask for transport.restart), 3 closed.
typedef void (*HkStateFn)(void *context, uint32_t state);

// From transport.create's answer: the ICE username fragment and password, the
// UDP and passive TCP candidates one a line ("udp 1.2.3.4:3479",
// "tcp [::1]:3479", or bare "1.2.3.4:3479" for UDP), best first, and the
// sha-256 DTLS fingerprint ("AB:CD:..."). `local_fingerprint` is this side's,
// for transport.connect with role "client".
int32_t hk_transport_open(const uint8_t *ufrag, size_t ufrag_len,
                          const uint8_t *pwd, size_t pwd_len,
                          const uint8_t *candidates, size_t candidates_len,
                          const uint8_t *fingerprint, size_t fingerprint_len,
                          void *context, HkPacketFn on_packet, HkStateFn on_state,
                          HkTransport **transport, HkBytes *local_fingerprint,
                          HkBytes *error);
void hk_transport_free(HkTransport *transport);

// The one stream this transport sends (the producer's encodings[0].ssrc).
int32_t hk_transport_add_sender(const HkTransport *transport, uint32_t ssrc, HkBytes *error);
// One sealed frame with its RTP timestamp (48 kHz). Dropped until connected.
int32_t hk_transport_send(const HkTransport *transport, const uint8_t *payload, size_t len,
                          uint32_t time, bool marker, HkBytes *error);
// A stream this transport receives (a consumer's encodings[0].ssrc), or no longer.
void hk_transport_add_receiver(const HkTransport *transport, uint32_t ssrc);
void hk_transport_remove_receiver(const HkTransport *transport, uint32_t ssrc);
// transport.restart's new ICE credentials.
int32_t hk_transport_restart_ice(const HkTransport *transport,
                                 const uint8_t *ufrag, size_t ufrag_len,
                                 const uint8_t *pwd, size_t pwd_len, HkBytes *error);
// Most recent RTCP / STUN RTT in milliseconds, or -1 if not measured yet.
int32_t hk_transport_rtt_ms(const HkTransport *transport);
// Active nominated protocol: 0 unknown, 1 UDP, 2 TCP.
uint32_t hk_transport_protocol(const HkTransport *transport);

#endif
