# Security Specification — Recruiter Powertools

## 1. Data Invariants & Relationship Mapping

- **Master Source of Truth (Admin):** Admin identity is derived strictly from either the verified bootstrap email (`request.auth.token.email == 'vijeshkumar.work@gmail.com' && request.auth.token.email_verified == true`) or a document lookup in `/admins/{request.auth.uid}` (never from client tokens or `users/{uid}.role`).
- **`/users/{userId}` (PII-isolated):** Contains requester email, WhatsApp number, LinkedIn URL, and access status. Only the verified owner (`request.auth.uid == userId`) or a verified admin may `get` a document. Only a verified admin may `list` documents. Self-registration strictly requires `status == 'pending'`, `role == 'member'`, `neverExpires == false`, `email == request.auth.token.email`, `uid == userId`, no approval fields (`approvedDays`, `expiresAt`, `reviewedAt`), and `createdAt == updatedAt == request.time`.
- **Terminal State Protection:** Non-admin users may edit only their contact details (`fullName`, `whatsapp`, `company`, `linkedinUrl`, `note`, `updatedAt`) while `existing().status == 'pending'`. Once `status` becomes `approved`, `declined`, or `revoked`, only an admin may modify the record.
- **`/settings/{settingId}` (Non-PII configuration):** Strictly allows single-document `get` for `settingId == 'portal'`. `list` and `delete` are denied. Only verified admins may `create` or `update`, enforcing strict allowlisted WhatsApp URL prefixes (`https://chat.whatsapp.com/`, `https://whatsapp.com/channel/`, `https://wa.me/`).
- **`/admins/{adminId}` (Trusted privilege registry):** Single-document `get` allowed for `isOwner(adminId)` or `isAdmin()`. Writes restricted exclusively to the verified bootstrap admin.
- **`/users/{userId}/savedJds/{briefId}` (User-isolated Saved JD Stacks):** Strictly accessible (`get`, `list`, `create`, `update`, `delete`) only by the verified owner (`request.auth.uid == userId && resource.data.uid == request.auth.uid`). Enforces strict key allowlists, immutable `id`/`uid`/`createdAt`, `request.time` timestamps, and combined text size cap (`<= 25000` bytes).
- **`/users/{userId}/jdUsage/{monthKey}` (Tamper-resistant Monthly PDF Quota):** Strictly isolated to verified owner (`request.auth.uid == userId`). Enforces `YYYY-MM` key format, `count == 1` on create, monotonic `count == existing().count + 1 && count <= 50` on update, and `allow list: if false; allow delete: if false` so users cannot reset or bypass the 50/month PDF download cap.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Self-Approval on Create:** New user posts `/users/{uid}` with `status: "approved"` → MUST deny.
2. **Self-Granted Permanent Access:** New user posts `/users/{uid}` with `neverExpires: true` → MUST deny.
3. **Self-Assigned Admin Role:** New user posts `/users/{uid}` with `role: "admin"` → MUST deny.
4. **Shadow Field Injection:** New user posts `/users/{uid}` with extra field `isAdmin: true` → MUST deny.
5. **Unverified Email Create:** Authenticated user with `email_verified: false` posts `/users/{uid}` → MUST deny.
6. **Identity Spoofing on Create:** User A writes `/users/{uidB}` or sets `uid: uidB` → MUST deny.
7. **Status Escalation on Update:** Pending user updates `status` to `"approved"` and sets `expiresAt` → MUST deny.
8. **Backdated / Forged Timestamp:** User writes `createdAt` or `updatedAt` != `request.time` → MUST deny.
9. **Cross-User PII Read:** User A performs `get` on `/users/{uidB}` → MUST deny.
10. **Collection Scraping List:** Non-admin user performs `list` on `/users` → MUST deny.
11. **Phishing Redirect in Portal Settings:** Non-admin (or admin) writes `whatsappGroupUrl: "https://evil.example/phish"` to `/settings/portal` → MUST deny.
12. **Admin Registry Poisoning:** Non-bootstrap user creates `/admins/{attackerUid}` → MUST deny.
13. **Oversized Document ID Poisoning:** Request targeting `/users/<200-char-invalid-id!@#>` → MUST deny.
14. **Terminal State Mutation by Non-Admin:** Declined/revoked user attempts to edit `note` or `fullName` → MUST deny.
15. **Oversized Saved Brief Payload:** User attempts to save `/users/{uid}/savedJds/{id}` with `jdText.size() + briefMarkdown.size() > 25000` → MUST deny.
16. **Monthly PDF Quota Bypass / Reset:** User attempts to decrement `count`, set `count: 51`, or `delete` `/users/{uid}/jdUsage/2026-12` → MUST deny.

