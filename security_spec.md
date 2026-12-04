# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Identity Integrity**: Every user profile (`users/{userId}`), private PII record (`users/{userId}/private/{docId}`), and customer review (`reviews/{reviewId}`) must bind its `uid` / `userId` strictly to `request.auth.uid` on creation and preserve it immutably on update.
2. **No Self-Assigned Privileges**: Regular users creating `users/{userId}` must have `role == 'user'` and cannot modify `role` on update or write to `admins/{userId}`. Only verified admins (bootstrapped admin `23-04272@g.batstate-u.edu.ph` or existing entries in `admins/{uid}`) may manage roles, laptop catalog overrides (`laptopOverrides/{laptopId}`), and review moderation (`moderatedReviews/{reviewId}`).
3. **PII Isolation**: User email addresses are stored exclusively in `users/{userId}/private/info` and are readable only by the profile owner or an admin. Public review listings never store email addresses.
4. **Temporal & Structural Integrity**: Every document enforces strict `keys().hasAll(...)` and `keys().hasOnly(...)` schema bounds, string length ceilings, regex ID validation (`^[a-zA-Z0-9_\-]+$`), and server-enforced timestamps (`request.time`).
5. **Terminal State Locking**: Once a review is flagged or removed (`status != 'active'`), non-admin owners cannot edit it back to active or mutate its contents.

## 2. The "Dirty Dozen" Attack Payloads
1. **Privilege Escalation on Signup**: User creates `/users/attackerUid` with `role: 'admin'`. -> `PERMISSION_DENIED`.
2. **Role Mutation on Profile Update**: Authenticated user updates `/users/theirUid` adding `role: 'admin'`. -> `PERMISSION_DENIED`.
3. **Ghost / Shadow Field Injection**: User creates a review with extra field `isFeatured: true`. -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Review**: User A creates `/reviews/rev1` with `userId: 'userB'`. -> `PERMISSION_DENIED`.
5. **Unverified Email Spoofing**: Caller token has `email: '23-04272@g.batstate-u.edu.ph'` with `email_verified: false`. -> `PERMISSION_DENIED`.
6. **PII Blanket Read**: User A attempts `get` on `/users/userB/private/info`. -> `PERMISSION_DENIED`.
7. **ID Poisoning (1.5KB Document ID)**: Caller attempts create at `/reviews/<1500-char-id>`. -> `PERMISSION_DENIED`.
8. **Backdated Timestamp Forgery**: Caller submits `createdAt` in the past instead of `request.time`. -> `PERMISSION_DENIED`.
9. **Terminal State Bypass**: Owner attempts to update a review whose `status` is `'removed'`. -> `PERMISSION_DENIED`.
10. **Value Poisoning on Update**: Owner updates review `rating` to `"five"` (string instead of integer) or `10` (>5). -> `PERMISSION_DENIED`.
11. **Non-Admin Catalog Tampering**: Regular user attempts write to `/laptopOverrides/hp-15s`. -> `PERMISSION_DENIED`.
12. **Client-Delegated List Scrape**: Unauthenticated or non-owner user attempts to list `/reviews` without `status == 'active'` filter (scraping removed/flagged reviews). -> `PERMISSION_DENIED`.
