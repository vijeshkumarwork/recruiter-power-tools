# Powertools Android App — Handoff & Build Instructions

Use this file to build the **Powertools Android App** in another Google AI Studio account and plug it straight into this TalentFlow ATS project later.

> **Yes, you can build it in a different account.** Both apps communicate only over standard **signed HTTPS webhooks** using the shared `1.0` contract already pre-wired in this project (`/src/data/androidNotifyContract.ts` and `/server/androidNotify.ts`). No shared account is required.

---

## 1. Copy-Paste Prompt for Your Other AI Studio Account

Paste the prompt below as your first message when creating the **Powertools Android App** project:

```text
Build a clean mobile-first recruiter companion app called "Powertools Android App" (with Android/PWA installable experience) that receives live hiring notifications from an external ATS (TalentFlow) and lets recruiters act on Strong Fit candidates immediately.

Requirements:
1. Receive signed webhook pushes at POST /api/push/talentflow (contract version "1.0"):
   - Verify headers X-Powertools-Timestamp (reject if older than 5 minutes) and X-Powertools-Signature ("sha256=" + HMAC-SHA256 of `${timestamp}.${rawBody}` using process.env.POWERTOOLS_APP_SIGNING_SECRET, constant-time compare).
   - Deduplicate incoming events using `event.dedupeKey`.
   - Accept optional Bearer token auth via process.env.POWERTOOLS_APP_API_KEY.
   - Return 200 OK JSON `{ ok: true, received: events.length }`.

2. Live Alerts Feed (Home tab):
   - Show incoming Strong Fit notifications (lock-screen safe: anonymous code like TF-C-XXXXXX, role title, client/project, match count, and Best Fit summary).
   - Grouped multi-JD alerts expand to show each matched role (`jdRef`, `jdTitle`, `score`, `whyMatched`, `whatToCheck`).
   - Quick one-tap action buttons on each role: Shortlist, Call, Hold, Reject.

3. Send Recruiter Actions back to TalentFlow:
   - When a recruiter taps Shortlist, Call, Hold, or Reject, POST to `${process.env.TALENTFLOW_ACTION_URL}` with JSON `{ rowKey, action }` where `action` is one of: "shortlist" | "call" | "hold" | "reject".
   - Sign the exact raw JSON body with X-Powertools-Timestamp and X-Powertools-Signature ("sha256=" + HMAC-SHA256 of `${timestamp}.${rawBody}` using process.env.POWERTOOLS_APP_SIGNING_SECRET).
   - Update local UI status immediately after confirmation (`Shortlisted`, `Called`, `Pending Review`, `Rejected`).

4. Live Sheet Tab (Sheet tab):
   - Show a clean mobile-friendly view of the `AutoMatch_Candidates` sheet rows (search, filter by tier Shortlist/Review/Backup and status, expand Why Matched & What to Check).
   - Keep a clean placeholder/env config (process.env.GOOGLE_SHEET_EMBED_URL or process.env.SHEET_READ_API_URL) so I can plug in my live Google Sheet link later without hardcoding credentials.

5. Settings / Connection Status view:
   - Show only boolean readiness indicators (Webhook Secret Configured, Action Callback Configured, Sheet Connected) — never expose secret values or API key inputs in the UI.
   - Support browser/Android push notifications (with clean permission prompt and in-app fallback banner).

Keep all secrets strictly server-side in environment variables with placeholders in .env.example.
```

---

## 2. Exact API Contract (Already Wired in This Project)

### A. Outbound Push: TalentFlow → Powertools Android App
TalentFlow sends a `POST` request to `POWERTOOLS_APP_WEBHOOK_URL` **only for rows that pass the `Strong Fit` gate** (rows below the bar stay silently in the `AutoMatch_Candidates` sheet).

**Headers:**
- `Content-Type: application/json`
- `X-Powertools-Timestamp: <unix ms string>`
- `X-Powertools-Signature: sha256=<HMAC-SHA256 hex of "${timestamp}.${rawBody}">`
- `Authorization: Bearer <POWERTOOLS_APP_API_KEY>` *(included only if set)*

**Payload (`contractVersion: "1.0"`):**
```json
{
  "contractVersion": "1.0",
  "source": "talentflow-ats",
  "sentAt": "2026-12-20T06:50:00.000Z",
  "events": [
    {
      "eventId": "ptn_1a2b3c4d",
      "dedupeKey": "sf_TF-C-111111_2026-12-20",
      "contractVersion": "1.0",
      "channel": "powertools_android_app",
      "priority": "high",
      "deliveryMode": "instant",
      "createdAt": "2026-12-20T06:50:00.000Z",
      "title": "Strong Fit: TF-C-111111 (2 roles)",
      "body": "Top role: React Engineer (JD-001) + 1 more. Open to act or view Sheet.",
      "anonCode": "TF-C-111111",
      "bestScore": 88,
      "matchCount": 2,
      "roles": [
        {
          "rowKey": "TF-C-111111__jd1",
          "jdId": "jd1",
          "jdRef": "JD-001",
          "jdTitle": "React Engineer",
          "clientProject": "Core",
          "score": 88,
          "stageScores": "90 / 85 / 88",
          "tier": "Shortlist",
          "masterQa": "pass",
          "whyMatched": "Strong React & TypeScript delivery match.",
          "whatToCheck": "Confirm notice period and location fit."
        }
      ],
      "sheetRef": {
        "tab": "AutoMatch_Candidates",
        "primaryRowKey": "TF-C-111111__jd1",
        "includeLink": true
      },
      "actions": ["shortlist", "call", "hold", "reject"],
      "gateChecks": {
        "mustHavesChecked": true,
        "roleFitChecked": true,
        "qaPassChecked": true,
        "groupedMultiJd": true
      }
    }
  ]
}
```

### B. Inbound Action Callback: Powertools Android App → TalentFlow
When a recruiter taps an action button in the Android app, send a signed `POST` to:
```
https://<YOUR_TALENTFLOW_DOMAIN>/api/notify/android/action
```

**Headers:**
- `Content-Type: application/json`
- `X-Powertools-Timestamp: <unix ms string>`
- `X-Powertools-Signature: sha256=<HMAC-SHA256 hex of "${timestamp}.${rawBody}">`

**Body:**
```json
{
  "rowKey": "TF-C-111111__jd1",
  "action": "shortlist"
}
```
Allowed `action` values (mapped automatically inside TalentFlow):
- `shortlist` → `Shortlisted`
- `call` → `Called`
- `hold` → `Pending Review`
- `reject` → `Rejected`

### C. Utility Endpoints Already Live in This Project
- `GET /api/notify/android/status` — returns `{ mode: "staged" | "live", configured, webhookSet, signingSecretSet, apiKeySet, contractVersion }`
- `POST /api/notify/android/preview` — evaluates `{ rows, rules }` through the `Strong Fit` gate without sending anything
- `POST /api/notify/android/send` — validates `{ rows, rules }` and sends (stays safely in `staged` mode until env vars are configured)

---

## 3. Environment Variables to Connect Both Apps Later

Generate one strong random string for `POWERTOOLS_APP_SIGNING_SECRET` and paste the **exact same value** on both sides.

**Set inside TalentFlow ATS (AI Studio Secrets / Vercel Env Vars):**
- `POWERTOOLS_APP_WEBHOOK_URL` — `https://<YOUR_ANDROID_APP_DOMAIN>/api/push/talentflow`
- `POWERTOOLS_APP_SIGNING_SECRET` — shared random HMAC secret
- `POWERTOOLS_APP_API_KEY` — optional Bearer token

**Set inside Powertools Android App (other AI Studio Secrets / Vercel Env Vars):**
- `POWERTOOLS_APP_SIGNING_SECRET` — exact same shared random HMAC secret
- `POWERTOOLS_APP_API_KEY` — optional matching Bearer token
- `TALENTFLOW_ACTION_URL` — `https://<YOUR_TALENTFLOW_DOMAIN>/api/notify/android/action`
- `GOOGLE_SHEET_EMBED_URL` or `SHEET_READ_API_URL` — your `AutoMatch_Candidates` sheet view URL (optional)

---

## 4. Security Notes
- Use `https://` for both deployed URLs in production.
- Never put signing secrets, API keys, or private Sheet credentials in client code or chat messages.
- Push notification headlines intentionally use anonymous candidate codes (`TF-C-XXXXXX`) so personal details never show on lock screens.
