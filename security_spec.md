# PinVault Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Owner Isolation**: Every user document and subcollection under `/users/{userId}/**` is exclusively readable and writable by the verified authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Master Gate Parent Existence**: No subcollection record (`collectionItems`, `pinboards`, `customPins`, `scanHistory`, `rsvps`, `customEvents`) can be created or updated unless the parent `/users/{userId}` document exists and belongs to `request.auth.uid`.
3. **PII Split Isolation**: User email addresses are stored exclusively in `/users/{userId}/private/profile` and never in public or listable collections.
4. **Strict Timestamps & Immutability**: `createdAt` must equal `request.time` on create and remain strictly immutable on update; `updatedAt` must equal `request.time` on every write; `ownerId`/`uid`/`id` are immutable.
5. **No Shadow Fields & Bounded Payloads**: Every `create` enforces `hasAll` + `hasOnly`; every `update` uses action-based `affectedKeys().hasOnly(...)` combined with `isValid[Entity](incoming())`; every string and array has strict `.size()` caps; no inline base64 blobs are stored in Firestore.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Read `/users/uidA/collectionItems/pin-1` with `auth == null`.
2. **Cross-User Read (PII Leak)**: User `uidB` reads `/users/uidA/private/profile`.
3. **Identity Spoofing on Create**: User `uidA` creates `/users/uidA/pinboards/board-1` with `ownerId: "uidB"`.
4. **Shadow Field Injection**: User `uidA` creates `/users/uidA` with extra field `isAdmin: true`.
5. **Unverified Email Bypass**: User with `email_verified: false` attempts to write `/users/uidA/collectionItems/pin-1`.
6. **ID Poisoning**: User `uidA` writes `/users/uidA/pinboards/../../../etc` or a 200-char ID.
7. **Timestamp Forgery**: User `uidA` creates a pinboard with backdated `createdAt` (`!= request.time`).
8. **Immutable Field Tampering**: User `uidA` updates a pinboard changing `createdAt` or `ownerId`.
9. **Value Poisoning on Allowed Key**: User `uidA` updates a pinboard `name` to a 500-character string or a boolean.
10. **Array Exhaustion**: User `uidA` writes `collectionItems` with `statuses: ["owned", "admin"]` or 10 elements, or `pinboards` with >200 `pinIds`.
11. **Orphaned Subcollection Write**: User `uidA` writes `/users/uidA/rsvps/ev-1` before creating `/users/uidA`.
12. **Cross-User List Scraping**: User `uidB` executes a collection list on `/users/uidA/scanHistory`.
