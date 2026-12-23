# Email Intake Setup (`powertoolsautomations@gmail.com`)

## 1. Create the Apps Script
1. Sign into **`powertoolsautomations@gmail.com`** and open https://script.google.com.
2. Create a new project (e.g., `ATS Email Intake`).
3. Replace `Code.gs` with the contents of `/apps-script/Code.gs` and save.

## 2. Add Script Properties (no secrets in code)
Open **Project Settings → Script Properties** and add:
- `INTAKE_SECRET` = a long random string (e.g. 32+ chars)
- `ADMIN_ALERT_EMAIL` = `mediaconnective@gmail.com`
- `INTAKE_EMAIL` = `powertoolsautomations@gmail.com`

## 3. Run one-time setup
1. Select **`setupIntake`** in the editor toolbar and click **Run**.
2. Approve Gmail, Drive, Sheets, and Triggers permissions.
   - Creates Google Sheet **`ATS_Email_Intake_DB`** with all 7 tabs (`organizations`, `allowed_senders`, `jobs`, `intake_messages`, `documents`, `audit_logs`, `intake_settings`).
   - Creates private Drive folder **`ATS_Intake`** (plus `_quarantine`).
   - Creates Gmail labels `ATS/Processed`, `ATS/Quarantined`, `ATS/Rejected`, and `ATS/Ignored`.
   - Automatically installs the fastest free **`pollGmailIntake`** trigger (**Every 1 minute**).

> Full routing rules (corporate post-`@` mapping + personal email ignore rule) and AI handoff docs live in **`/apps-script/INTEGRATION_GUIDE.md`** and the header of **`/apps-script/Code.gs`**.

## 4. Deploy the secret-protected Web App
1. Click **Deploy → New deployment → Web app**.
2. Execute as: **Me (`powertoolsautomations@gmail.com`)**.
3. Who has access: **Anyone** (protected in code by `INTAKE_SECRET`).
4. Copy the Web App URL (`https://script.google.com/macros/s/.../exec`).

## 5. Connect to this app
Set these three server environment variables (in AI Studio **Settings → Secrets** or Vercel **Environment Variables**):
- `APPS_SCRIPT_WEBAPP_URL` = your Web App URL
- `INTAKE_SECRET` = the exact same string from Script Properties
- `ADMIN_PASSCODE` = a passcode you choose for unlocking the admin-only console at **`/admin/email-intake`** (hidden from regular users and recruiters)

## 6. Run the 4-email test checklist
1. **Approved sender with `+tag`** → filed to that org, confirmation reply sent, labeled `ATS/Processed`.
2. **Approved sender without `+tag`** → filed if sender belongs to exactly one org; otherwise quarantined + alert emailed.
3. **Unknown sender** → quarantined + alert sent to `mediaconnective@gmail.com`, labeled `ATS/Quarantined`.
4. **Same email twice** → skipped on second poll (processed only once).
