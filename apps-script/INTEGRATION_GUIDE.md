# ATS Email Intake — AI & Main Web Integration Guide

Use this document as the single source of truth when integrating the email intake backend into the main web application.

## 1. Architecture Overview (Free Tier, No Firebase)
- **Intake mailbox:** `powertoolsautomations@gmail.com` (multiple companies and multiple recruiters per company send to this single inbox).
- **Admin alert email:** `mediaconnective@gmail.com` (quarantine, security threats, and Google Drive backup sync failures).
- **Automation engine:** Google Apps Script (`/apps-script/Code.gs`), polling Gmail **every 1 minute** via an auto-installed time trigger (`setupIntake()` → `ensureFastTrigger_()`).
- **Database (metadata & main processing record):** Google Sheet `ATS_Email_Intake_DB` (1 tab per table, 7 tabs total).
- **Backup file storage:** Private Google Drive folder `ATS_Intake` inside the intake account (per-organization subfolders). Files are **never** public; they are streamed through the authenticated server proxy (`/api/intake/files/:docId`).
- **Admin UI isolation:** Intake configuration is **admin-only** (hidden from regular users and recruiters). Mounted strictly at **`/admin/email-intake`** (aliases: `/admin`, `/admin/intake`) and protected by `ADMIN_PASSCODE`.

## 2. Multi-User & Same-Company Alignment Rules
1. **Multiple users from the same company** (e.g., `alice@acme.com` and `bob@acme.com`) both map via post-`@` domain (`acme.com`) to the same **Acme Corp** organization and Drive folder. Every row in `documents` also records **`from_email`** so you always know which recruiter sent each file.
2. **Registered personal email users** (e.g., `john@gmail.com` approved for Acme Corp) map cleanly to Acme Corp by **exact email match** (`type = "email"`), never domain-wide.
3. **Corporate domain rule (post-`@`):** Match exact email first, then corporate domain (`type = "domain"`). Unknown/expired corporate senders → quarantine + alert admin.
4. **Non-corporate providers (`PERSONAL_EMAIL_DOMAINS`):** Includes `gmail.com`, `googlemail.com`, `yahoo.com`, `yahoo.co.in`, `yahoo.co.uk`, `ymail.com`, `rocketmail.com`, `outlook.com`, `hotmail.com`, `live.com`, `msn.com`, `icloud.com`, `me.com`, `mac.com`, `aol.com`, `proton.me`, `protonmail.com`, `zoho.com`, `rediffmail.com`, `gmx.com`, `mail.com`, `yandex.com`.
   - Domain-wide approval is blocked in `upsertSender` and skipped in `matchSenders_()`.
   - Unregistered or expired personal senders are **silently ignored** (`ATS/Ignored`): **no file saved to Drive**, **no row in `documents`**, **no alert email**, **no reply** (metadata-only log in `intake_messages` + `audit_logs`).
5. **Blocked senders:** Rejected (`ATS/Rejected`), never filed.
6. **`+tag` check:** If a `+tag` is present, it must match the sender's approved org (mismatch → quarantine). If no `+tag`, route only when the sender belongs to **exactly one** approved org (otherwise quarantine).

## 3. Anti-Spam, Anti-Hacking & Malware Checkpoints
Every incoming email passes these checkpoints **before** any file is filed or processed:
1. **Malformed/spoofed `From` header guard:** Uses the **last** `<...>` address to block display-name spoofing; validates email syntax; ignores `Reply-To`.
2. **Anti-spam rate limit:** Max **15 emails/hour per sender** (`MAX_EMAILS_PER_SENDER_PER_HOUR`). Excess emails are marked `ignored` (`ATS/Ignored`) with no files saved.
3. **Attachment count & size caps:** Max **10 attachments per email** (`MAX_ATTACHMENTS_PER_EMAIL`), **PDF & DOCX only**, **3 MB raw cap** (safe for base64 JSON / Vercel Hobby 4.5 MB limit).
4. **Strict email authentication:** Requires `spf=pass`, `dkim=pass`, or `dmarc=pass` (`auth.status === 'pass'`). Both `fail` **and** missing/unverified auth headers are quarantined.
5. **Filename sanitization & double-extension blocker:** Strips path traversal (`../`) and blocks disguised extensions like `.pdf.exe`, `.docx.js`, `.docm`, `.zip`, `.html`, `.svg`.
6. **Zero-trust static attachment inspection (`inspectAttachment_`):**
   - **Magic-byte signature check:** PDF must begin with `%PDF-`; DOCX must begin with `PK\x03\x04`.
   - **PDF active-content scan:** Blocks `/JavaScript`, `/JS`, `/Launch`, `/EmbeddedFile`, `/EmbeddedFiles`, `/RichMedia`, `ShellExecute`, `submitForm`.
   - **DOCX ZIP & macro inspection (`Utilities.unzip`):** Enforces ≤ 100 entries and ≤ 20 MB uncompressed (zip-bomb protection); blocks `vbaProject`, `embeddings/`, `.bin/.exe/.js/.vbs/.ps1/.bat/.cmd/.scr`, path traversal (`..`), and `TargetMode="External"` template/link injections; requires `[Content_Types].xml` and `word/document.xml`.
   - **Important note on open-source antivirus (ClamAV):** Native **ClamAV** binaries cannot run inside Google Apps Script. Incoming mail already passes Gmail's built-in virus scanning plus the static checks above. When moving to a main backend/worker (e.g., free Oracle/Fly.io container or self-hosted VPS), add an optional **ClamAV** HTTP check (`SCANNER_WEBHOOK_URL`) right after intake before downstream AI parsing.
7. **SHA-256 duplicate detection:** Computes a SHA-256 hash per attachment (`file_hash`). Re-sent identical files within the same organization are skipped automatically with a notice in the reply.
8. **Resume-only content validation (`validateResume_`):** Extracts DOCX XML text (`word/document.xml`, headers/footers, `docProps/core.xml`) and PDF metadata/readable `Tj`/`TJ` text streams during the scan pass. Non-resume documents (invoices, receipts, bank statements, payslips, offer letters, contracts/NDAs, tickets, JDs, brochures, random docs) are filtered and ignored **before** saving to Drive or inserting into `documents` (logged in `audit_logs` as `non_resume_ignored`; if all attachments in an email are non-resumes, the thread is silently labeled `ATS/Ignored` with no reply or admin alert). Compressed/scanned PDFs with no readable text fall back to delimiter-safe filename, PDF metadata, and email-subject checks (blocking non-resume names like `invoice`/`jd` and requiring a resume or `JOB-XXXX` hint).

## 4. Fail-Safe Backup Storage (Non-Blocking Google Drive)
- **Design principle:** Main processing (sender checks, security scan, classification, job mapping, Sheet logging, confirmation replies, audit log) **must keep working even if Google Drive backup/sync fails** (quota full, permission revoked, folder deleted, temporary Drive API error).
- If Drive initialization or `createFile()` throws:
  1. The error is caught cleanly — the poller does **not** crash.
  2. The document row is still saved in `documents` with `storage_status = "failed"` and `storage_error = <message>`.
  3. An audit log event `drive_sync_failed` is recorded and an alert email is sent to `mediaconnective@gmail.com`.
  4. `listOverview()` returns **`storage_alerts`** so `/admin/email-intake` displays a visible **Google Drive Backup Sync Alert** banner telling the admin to fix Drive sync.
- **When integrating a user-connected Drive backup in the main web app:** treat Drive sync as an async retryable backup step using the exact same `storage_status` (`synced` | `pending` | `failed`) + `storage_error` contract so a Drive outage never blocks resume validation, matching, or recruiter notifications.

## 5. Google Sheet Schema (`ATS_Email_Intake_DB`)
`setupIntake()` automatically creates missing tabs and appends any new columns to existing tabs.
1. `organizations`: `id`, `name`, `plus_tag`, `drive_folder_id`, `intake_paused`, `created_at`
2. `allowed_senders`: `id`, `org_id`, `email_or_domain`, `type` (`email` | `domain`), `status` (`approved` | `blocked`), `expires_at`, `created_at`
3. `jobs`: `id`, `org_id`, `job_ref`, `title`, `jd_file_id`, `status`, `created_at`
4. `intake_messages`: `id`, `gmail_message_id`, `plus_tag`, `resolved_org_id`, `from_email`, `subject`, `auth_status`, `auth_detail`, `decision` (`processed` | `quarantined` | `rejected` | `ignored`), `reason`, `created_at`
5. `documents`: `id`, `org_id`, `message_id`, `from_email`, `filename`, `mime_type`, `size_bytes`, `file_hash`, `drive_file_id`, `doc_type`, `job_id`, `job_ref`, `bucket`, `status`, `scan_status`, `scan_detail`, `storage_status`, `storage_error`, `created_at`
6. `audit_logs`: `id`, `org_id`, `actor`, `action`, `target_id`, `reason`, `created_at`
7. `intake_settings`: `key`, `value`, `updated_at`

## 6. Drive Folder Layout (Private to Intake Account)
```
ATS_Intake/
  _quarantine/
  {OrgName}_{plus_tag}/
    jds/
    jobs/{JOB-REF}/
    unassigned/
    quarantine/
```

## 7. Server Proxy & Environment Variables
Required server-side environment variables (never exposed to browser):
- `APPS_SCRIPT_WEBAPP_URL` — `https://script.google.com/macros/s/.../exec`
- `INTAKE_SECRET` — shared secret stored in Apps Script Properties (`INTAKE_SECRET`)
- `ADMIN_PASSCODE` — unlocks `/admin/email-intake` and authorizes `/api/intake/*`

Express proxy endpoints in `/server.ts`:
- `GET /api/intake/status` — `{ configured, missing }` (no secrets).
- `POST /api/intake/rpc` — requires `X-Admin-Passcode`; allowlisted actions: `ping`, `listOverview`, `saveSettings`, `upsertOrg`, `toggleOrgPause`, `deleteOrg`, `upsertSender`, `updateSenderStatus`, `reviewQuarantine`.
- `GET /api/intake/files/:docId` — requires `X-Admin-Passcode`; streams private Drive file bytes safely (`Content-Disposition`, `X-Content-Type-Options: nosniff`, 4 MB cap).
