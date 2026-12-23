/**
 * ============================================================================
 * TalentFlow ATS — Free Email Intake (Gmail + Google Sheets + Google Drive)
 * Account: powertoolsautomations@gmail.com
 * ============================================================================
 *
 * IMPORTANT — READ THIS FIRST (FOR FUTURE AI / MAIN WEB INTEGRATION):
 * ----------------------------------------------------------------------------
 * Full integration handoff doc: /apps-script/INTEGRATION_GUIDE.md
 *
 * ARCHITECTURE (ZERO FIREBASE, FREE TIER ONLY):
 * - Database: Google Sheet "ATS_Email_Intake_DB" (7 tabs defined in TABS below)
 * - File storage: Private Google Drive folder "ATS_Intake" (per-org subfolders)
 * - Poller: pollGmailIntake() triggered every 1 minute (auto-created by setupIntake())
 * - API: Secret-protected doPost(e) Web App endpoint (X-Admin-Passcode checked
 *   in Node proxy /server.ts; INTAKE_SECRET injected server-side only)
 * - Admin UI: Hidden from regular users/recruiters; served only at /admin/email-intake
 *
 * CORE SENDER ROUTING & SECURITY RULES (STRICT):
 * ----------------------------------------------------------------------------
 * 1) CORPORATE DOMAIN MAPPING (post-@ rule):
 *    - Extract the sender domain after "@" from the real From header (e.g.
 *      "abc@123.com" -> domain "123.com").
 *    - Match exact email first (type="email"), then corporate domain (type="domain")
 *      in the `allowed_senders` Sheet tab.
 *    - Never trust a sender if SPF/DKIM/DMARC fails (quarantine + admin alert).
 *    - If a corporate sender is approved and matches a +tag (or belongs to
 *      exactly 1 approved org with no +tag), validate the file is a real resume,
 *      file it to Drive under org folder (jobs/{JOB-REF}/ or unassigned/), log, and reply.
 *    - If a corporate sender is unknown/expired/tag-mismatched -> quarantine + alert.
 *
 * 2) NON-CORPORATE / PERSONAL EMAIL PROVIDERS (Gmail, Yahoo, Outlook, etc.):
 *    - Any domain in PERSONAL_EMAIL_DOMAINS below is treated as non-corporate.
 *    - NEVER map or approve a personal provider by domain (e.g. "gmail.com" is
 *      rejected in upsertSender and ignored in matchSenders_).
 *    - Check if the sender's EXACT email address (type="email") is actively
 *      registered & approved (not blocked, not expired) in `allowed_senders`.
 *    - Registered & approved -> process normally (same +tag / single-org routing).
 *    - NOT registered -> IGNORE immediately:
 *        * Do NOT save any attachment to Google Drive.
 *        * Do NOT insert any row into the `documents` tab.
 *        * Do NOT send a quarantine alert email or reply to the sender.
 *        * Mark the email read, apply Gmail label "ATS/Ignored", and record
 *          metadata-only status "ignored" in `intake_messages` + `audit_logs`.
 *
 * 3) ANTI-SPAM, ANTI-SPOOFING & MALWARE CHECKPOINTS (HIGH STANDARD):
 *    - Rate limit: max 15 emails/hour per sender (floods ignored, no files saved).
 *    - Attachment cap: max 10 attachments/email; PDF & DOCX only; 3 MB raw cap.
 *    - Strict sender auth: require SPF, DKIM, or DMARC = "pass" (fail OR missing
 *      headers quarantined). Always use LAST <email> in From header to stop
 *      display-name spoofing. Never trust Reply-To.
 *    - Filename sanitizer: strips traversal chars; blocks double/dangerous
 *      extensions (e.g. .pdf.exe, .docx.js, .docm, .zip, .html, .svg).
 *    - Static malware inspection (zero-trust before filing):
 *        * Magic-byte check (%PDF- for PDF; PK\x03\x04 for DOCX).
 *        * PDF active-content scan (/JavaScript, /JS, /Launch, /EmbeddedFile,
 *          /RichMedia, ShellExecute, submitForm).
 *        * DOCX ZIP inspection via Utilities.unzip (zip-bomb caps <= 100 entries
 *          and <= 20 MB uncompressed; blocks vbaProject/macros, .bin/.exe/.js,
 *          embeddings/, path traversal, and TargetMode="External" remote links;
 *          requires [Content_Types].xml and word/document.xml).
 *        * NOTE: Native ClamAV binary cannot run inside Google Apps Script. Gmail
 *          applies Google's built-in virus scan on delivery; for an extra
 *          open-source ClamAV pass, see optional SCANNER_WEBHOOK_URL design in
 *          /apps-script/INTEGRATION_GUIDE.md.
 *    - Duplicate detection: SHA-256 file hash stored per document so identical
 *      files re-sent in new email threads are skipped cleanly.
 *    - Resume-only validation: extracts DOCX XML text (document + header/footer)
 *      and PDF metadata/readable text streams to verify the file is a real resume.
 *      Non-resume documents (invoices, receipts, bank statements, contracts,
 *      offer letters, payslips, JDs, brochures, random notes) are filtered and
 *      ignored: NOT saved to Drive, NOT inserted into `documents`, NO alert.
 *      (If all attachments are non-resumes, thread is labeled ATS/Ignored.)
 *    - Multi-user same-company tracking: every document stores `from_email` so
 *      e.g. alice@acme.com and bob@acme.com align under Acme Corp while keeping
 *      exact per-recruiter attribution.
 *
 * 4) FAIL-SAFE BACKUP STORAGE (NON-BLOCKING GOOGLE DRIVE):
 *    - Core intake/validation/classification/Sheet logging/replies MUST keep
 *      working even if Google Drive backup/sync fails (quota full, permissions
 *      revoked, folder deleted).
 *    - Drive errors set storage_status="failed" + storage_error on the document
 *      row, log `drive_sync_failed`, alert admin email, and surface in
 *      listOverview().storage_alerts so ATS warns the admin to fix Drive sync.
 *
 * SETUP:
 * 1. Create a new project at https://script.google.com while signed into powertoolsautomations@gmail.com
 * 2. Paste this entire file into Code.gs and save.
 * 3. Project Settings > Script Properties: add INTAKE_SECRET (a long random string).
 *    Optional: ADMIN_ALERT_EMAIL (defaults to mediaconnective@gmail.com)
 *    Optional: INTAKE_EMAIL (defaults to powertoolsautomations@gmail.com)
 * 4. Run setupIntake() once and grant permissions (also creates the 1-minute polling trigger automatically).
 * 5. Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
 *    Copy the Web App URL into your ATS server env var APPS_SCRIPT_WEBAPP_URL.
 */

var DEFAULT_INTAKE_EMAIL = 'powertoolsautomations@gmail.com';
var DEFAULT_ALERT_EMAIL = 'mediaconnective@gmail.com';
var MAX_FILE_BYTES = 3 * 1024 * 1024; // 3 MB cap (safe for base64 JSON / Vercel Hobby 4.5 MB limit)
var MAX_ATTACHMENTS_PER_EMAIL = 10;
var MAX_EMAILS_PER_SENDER_PER_HOUR = 15;
var MAX_DOCX_ENTRIES = 100;
var MAX_DOCX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;
var LABELS = {
  PROCESSED: 'ATS/Processed',
  QUARANTINED: 'ATS/Quarantined',
  REJECTED: 'ATS/Rejected',
  IGNORED: 'ATS/Ignored',
};

// Non-corporate / public email providers.
// RULE: Never match these by post-@ domain. Require exact registered email approval;
// otherwise ignore the email and do NOT save attachments to Drive.
var PERSONAL_EMAIL_DOMAINS = {
  'gmail.com': true,
  'googlemail.com': true,
  'yahoo.com': true,
  'yahoo.co.in': true,
  'yahoo.co.uk': true,
  'ymail.com': true,
  'rocketmail.com': true,
  'outlook.com': true,
  'hotmail.com': true,
  'live.com': true,
  'msn.com': true,
  'icloud.com': true,
  'me.com': true,
  'mac.com': true,
  'aol.com': true,
  'proton.me': true,
  'protonmail.com': true,
  'zoho.com': true,
  'rediffmail.com': true,
  'gmx.com': true,
  'mail.com': true,
  'yandex.com': true,
};

var TABS = {
  organizations: ['id', 'name', 'plus_tag', 'drive_folder_id', 'intake_paused', 'created_at'],
  allowed_senders: ['id', 'org_id', 'email_or_domain', 'type', 'status', 'expires_at', 'created_at'],
  jobs: ['id', 'org_id', 'job_ref', 'title', 'jd_file_id', 'status', 'created_at'],
  intake_messages: [
    'id',
    'gmail_message_id',
    'plus_tag',
    'resolved_org_id',
    'from_email',
    'subject',
    'auth_status',
    'auth_detail',
    'decision',
    'reason',
    'created_at',
  ],
  documents: [
    'id',
    'org_id',
    'message_id',
    'from_email',
    'filename',
    'mime_type',
    'size_bytes',
    'file_hash',
    'drive_file_id',
    'doc_type',
    'job_id',
    'job_ref',
    'bucket',
    'status',
    'scan_status',
    'scan_detail',
    'storage_status',
    'storage_error',
    'created_at',
  ],
  audit_logs: ['id', 'org_id', 'actor', 'action', 'target_id', 'reason', 'created_at'],
  intake_settings: ['key', 'value', 'updated_at'],
};

// -------------------- ONE-TIME SETUP --------------------

function setupIntake() {
  var props = PropertiesService.getScriptProperties();

  if (!props.getProperty('INTAKE_SECRET')) {
    throw new Error('Set INTAKE_SECRET in Project Settings > Script Properties before running setupIntake().');
  }
  if (!props.getProperty('ADMIN_ALERT_EMAIL')) {
    props.setProperty('ADMIN_ALERT_EMAIL', DEFAULT_ALERT_EMAIL);
  }
  if (!props.getProperty('INTAKE_EMAIL')) {
    props.setProperty('INTAKE_EMAIL', DEFAULT_INTAKE_EMAIL);
  }

  // Create Sheet database (1 tab per table)
  var sheetId = props.getProperty('SHEET_ID');
  var ss = sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.create('ATS_Email_Intake_DB');
  props.setProperty('SHEET_ID', ss.getId());

  Object.keys(TABS).forEach(function (tabName) {
    var sheet = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, TABS[tabName].length).setValues([TABS[tabName]]);
      sheet.setFrozenRows(1);
    } else {
      // Auto-append any new columns when upgrading an existing Sheet
      var existingHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      TABS[tabName].forEach(function (col) {
        if (existingHeaders.indexOf(col) === -1) {
          existingHeaders.push(col);
          sheet.getRange(1, existingHeaders.length).setValue(col);
        }
      });
    }
  });

  // Remove default blank Sheet1 if unused
  var defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1) {
    ss.deleteSheet(defaultSheet);
  }

  // Seed default intake_settings rows
  var settings = readTable_(ss, 'intake_settings');
  if (!settings.some(function (r) { return r.key === 'global_paused'; })) {
    appendRow_(ss, 'intake_settings', {
      key: 'global_paused',
      value: 'false',
      updated_at: nowIso_(),
    });
  }
  if (!settings.some(function (r) { return r.key === 'admin_alert_email'; })) {
    appendRow_(ss, 'intake_settings', {
      key: 'admin_alert_email',
      value: props.getProperty('ADMIN_ALERT_EMAIL') || DEFAULT_ALERT_EMAIL,
      updated_at: nowIso_(),
    });
  }

  // Create private Root Drive folder
  var rootId = props.getProperty('ROOT_DRIVE_FOLDER_ID');
  var rootFolder = rootId ? DriveApp.getFolderById(rootId) : DriveApp.createFolder('ATS_Intake');
  props.setProperty('ROOT_DRIVE_FOLDER_ID', rootFolder.getId());
  getOrCreateSubfolder_(rootFolder, '_quarantine');

  // Ensure Gmail labels exist
  Object.keys(LABELS).forEach(function (k) {
    getOrCreateLabel_(LABELS[k]);
  });

  // Automatically install the fastest free time trigger (every 1 minute)
  ensureFastTrigger_();

  Logger.log('Setup complete!');
  Logger.log('SHEET_ID: ' + ss.getId());
  Logger.log('ROOT_DRIVE_FOLDER_ID: ' + rootFolder.getId());
}

function ensureFastTrigger_() {
  var existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (t) {
    if (t.getHandlerFunction() === 'pollGmailIntake') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('pollGmailIntake').timeBased().everyMinutes(1).create();
}

// -------------------- GMAIL POLLER (TIME TRIGGER) --------------------

function pollGmailIntake() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return; // Prevent overlapping trigger runs

  try {
    var ss = getSpreadsheet_();
    if (getSetting_(ss, 'global_paused', 'false') === 'true') {
      return;
    }

    var query =
      'is:unread has:attachment -label:' +
      LABELS.PROCESSED +
      ' -label:' +
      LABELS.QUARANTINED +
      ' -label:' +
      LABELS.REJECTED +
      ' -label:' +
      LABELS.IGNORED;
    var threads = GmailApp.search(query, 0, 15);
    if (!threads.length) return;

    var orgs = readTable_(ss, 'organizations');
    var senders = readTable_(ss, 'allowed_senders');
    var jobs = readTable_(ss, 'jobs');
    var existingMessages = readTable_(ss, 'intake_messages');
    var processedIds = {};
    var senderRecentCounts = {};
    var oneHourAgoMs = Date.now() - 60 * 60 * 1000;
    existingMessages.forEach(function (m) {
      processedIds[m.gmail_message_id] = true;
      var ts = Date.parse(m.created_at);
      if (m.from_email && !isNaN(ts) && ts >= oneHourAgoMs) {
        senderRecentCounts[m.from_email] = (senderRecentCounts[m.from_email] || 0) + 1;
      }
    });

    var existingHashes = {};
    readTable_(ss, 'documents').forEach(function (d) {
      if (d.file_hash && d.status === 'filed') {
        existingHashes[(d.org_id || '') + ':' + d.file_hash] = d.filename;
      }
    });

    // Fail-safe Drive initialization: if Drive is unavailable, intake continues
    // running metadata checks, Sheet logging, and alerts admin instead of crashing.
    var rootFolder = null;
    var globalQuarantine = null;
    var driveInitError = '';
    try {
      rootFolder = DriveApp.getFolderById(getProp_('ROOT_DRIVE_FOLDER_ID'));
      globalQuarantine = getOrCreateSubfolder_(rootFolder, '_quarantine');
    } catch (driveErr) {
      driveInitError = String(driveErr && driveErr.message ? driveErr.message : driveErr);
      logAudit_(ss, '', 'system', 'drive_sync_failed', 'root_folder', 'Google Drive unavailable: ' + driveInitError);
    }
    var alertEmail = getSetting_(ss, 'admin_alert_email', DEFAULT_ALERT_EMAIL);

    threads.forEach(function (thread) {
      var messages = thread.getMessages();
      var threadDecision = null;

      messages.forEach(function (msg) {
        var gmailId = msg.getId();
        if (processedIds[gmailId] || !msg.isUnread()) return;
        processedIds[gmailId] = true;

        var fromHeader = msg.getFrom() || '';
        var fromEmail = extractEmail_(fromHeader);
        if (!isValidEmail_(fromEmail)) {
          recordMessageAndLog_(ss, {
            gmailId: gmailId,
            plusTag: '',
            orgId: '',
            fromEmail: String(fromHeader).slice(0, 120),
            subject: msg.getSubject() || '(No subject)',
            auth: { status: 'fail', detail: 'malformed From header' },
            decision: 'rejected',
            reason: 'Rejected malformed From header',
          });
          msg.markRead();
          threadDecision = threadDecision || 'rejected';
          return;
        }
        var fromDomain = fromEmail.split('@')[1];
        var subject = msg.getSubject() || '(No subject)';
        var toHeader = (msg.getTo() || '') + ' ' + (getHeader_(msg, 'Delivered-To') || '');
        var plusTag = extractPlusTag_(toHeader);
        var auth = parseAuthResults_(getHeader_(msg, 'Authentication-Results') || '');

        // Anti-spam rate limit guard per sender per hour
        var recentCount = senderRecentCounts[fromEmail] || 0;
        senderRecentCounts[fromEmail] = recentCount + 1;
        if (recentCount >= MAX_EMAILS_PER_SENDER_PER_HOUR) {
          recordMessageAndLog_(ss, {
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            decision: 'ignored',
            reason: 'Rate limit exceeded (' + MAX_EMAILS_PER_SENDER_PER_HOUR + '/hr anti-spam guard)',
          });
          msg.markRead();
          threadDecision = threadDecision || 'ignored';
          return;
        }

        var rawAttachments = msg.getAttachments({ includeInlineImages: false }) || [];
        var attachments = rawAttachments.slice(0, MAX_ATTACHMENTS_PER_EMAIL);
        var supported = [];
        var skipped = [];
        var oversized = [];
        var suspicious = [];

        if (rawAttachments.length > MAX_ATTACHMENTS_PER_EMAIL) {
          skipped.push((rawAttachments.length - MAX_ATTACHMENTS_PER_EMAIL) + ' extra attachment(s) skipped (max ' + MAX_ATTACHMENTS_PER_EMAIL + ')');
        }

        attachments.forEach(function (att) {
          var rawName = att.getName() || 'attachment';
          var name = sanitizeFilename_(rawName);
          var mime = (att.getContentType() || '').toLowerCase();
          var ext = getExt_(name);

          if (hasDangerousExtension_(rawName)) {
            suspicious.push({ att: att, name: name, mime: mime || 'application/octet-stream', size: att.getSize(), scanDetail: 'Blocked dangerous/double extension: ' + rawName });
            return;
          }

          var isPdf = ext === 'pdf' && (mime === 'application/pdf' || mime === 'application/octet-stream' || !mime);
          var isDocx =
            ext === 'docx' &&
            (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
              mime === 'application/zip' ||
              mime === 'application/octet-stream' ||
              !mime);

          if (!isPdf && !isDocx) {
            skipped.push(name + ' (PDF/DOCX only)');
            return;
          }
          var cleanMime = isPdf
            ? 'application/pdf'
            : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          var size = att.getSize();
          if (size <= 0) {
            skipped.push(name + ' (empty file)');
            return;
          }
          if (size > MAX_FILE_BYTES) {
            oversized.push({ att: att, name: name, mime: cleanMime, size: size, hash: '', scanStatus: 'skipped_size', scanDetail: 'Exceeded 3 MB cap' });
            return;
          }
          supported.push({ att: att, name: name, ext: ext, mime: cleanMime, size: size, hash: '', scanStatus: 'pending', scanDetail: '' });
        });

        if (!supported.length && !oversized.length && !suspicious.length) {
          recordMessageAndLog_(ss, {
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            decision: 'rejected',
            reason: skipped.length ? 'No valid PDF/DOCX attachments: ' + skipped.join(', ') : 'No attachments',
          });
          msg.markRead();
          threadDecision = threadDecision || 'rejected';
          return;
        }

        // Sender lookup:
        // - Corporate domain (e.g. abc@123.com): matches exact email OR post-@ domain (123.com).
        // - Personal/non-corporate domain (Gmail, Yahoo, etc.): matches exact registered email ONLY.
        var isPersonal = isPersonalEmailDomain_(fromDomain);
        var senderMatches = matchSenders_(senders, fromEmail, fromDomain, isPersonal);
        var blocked = senderMatches.some(function (s) { return s.status === 'blocked'; });

        if (blocked) {
          recordMessageAndLog_(ss, {
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            decision: 'rejected',
            reason: 'Blocked sender: ' + fromEmail,
          });
          msg.markRead();
          threadDecision = 'rejected';
          return;
        }

        // Filter to active (non-expired) approved senders whose organization still exists
        var nowMs = Date.now();
        var liveOrgIds = {};
        orgs.forEach(function (o) { liveOrgIds[o.id] = true; });
        var approved = senderMatches.filter(function (s) {
          if (s.status !== 'approved' || !liveOrgIds[s.org_id]) return false;
          if (!s.expires_at) return true;
          var exp = Date.parse(s.expires_at);
          return isNaN(exp) || exp > nowMs;
        });

        // RULE 2 (Non-corporate email providers like Gmail, Yahoo, Outlook, etc.):
        // If NOT actively registered & approved by exact email -> IGNORE and DO NOT save any file.
        if (isPersonal && !approved.length) {
          var personalExpired = senderMatches.some(function (s) {
            return s.status === 'approved' && s.expires_at && Date.parse(s.expires_at) <= nowMs;
          });
          recordMessageAndLog_(ss, {
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            decision: 'ignored',
            reason: personalExpired
              ? 'Ignored non-corporate sender (registration expired): ' + fromEmail
              : 'Ignored unregistered non-corporate sender (file not saved): ' + fromEmail,
          });
          msg.markRead();
          threadDecision = threadDecision || 'ignored';
          return;
        }

        // Strict SPF/DKIM/DMARC checkpoint: require explicit "pass" before trusting sender.
        // Missing/unknown or failed auth headers are quarantined to block spoofing.
        if (auth.status !== 'pass') {
          quarantineEmail_(ss, {
            msg: msg,
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            reason: auth.status === 'fail'
              ? 'Email authentication failed (' + auth.detail + ')'
              : 'Email authentication missing/unverified (' + auth.detail + ')',
            files: supported.concat(oversized),
            rootFolder: rootFolder,
            targetOrg: null,
            globalQuarantine: globalQuarantine,
            driveInitError: driveInitError,
            alertEmail: alertEmail,
          });
          msg.markRead();
          threadDecision = 'quarantined';
          return;
        }

        // RULE 1 fallback (Corporate sender not yet mapped in allowed_senders)
        var hadExpiredOnly =
          !approved.length &&
          senderMatches.some(function (s) {
            return s.status === 'approved' && s.expires_at && Date.parse(s.expires_at) <= nowMs;
          });

        if (!approved.length) {
          quarantineEmail_(ss, {
            msg: msg,
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            reason: hadExpiredOnly ? 'Sender approval expired: ' + fromEmail : 'Unknown corporate sender/domain: ' + fromEmail,
            files: supported.concat(oversized),
            rootFolder: rootFolder,
            targetOrg: null,
            globalQuarantine: globalQuarantine,
            driveInitError: driveInitError,
            alertEmail: alertEmail,
          });
          msg.markRead();
          threadDecision = 'quarantined';
          return;
        }

        // Resolve organization from plus-tag OR single approved org rule
        var targetOrg = null;
        if (plusTag) {
          var tagOrg = orgs.find(function (o) { return o.plus_tag.toLowerCase() === plusTag.toLowerCase(); });
          if (!tagOrg) {
            quarantineEmail_(ss, {
              msg: msg,
              gmailId: gmailId,
              plusTag: plusTag,
              orgId: '',
              fromEmail: fromEmail,
              subject: subject,
              auth: auth,
              reason: 'Unknown plus-tag: +' + plusTag,
              files: supported.concat(oversized),
              rootFolder: rootFolder,
              targetOrg: null,
              globalQuarantine: globalQuarantine,
              driveInitError: driveInitError,
              alertEmail: alertEmail,
            });
            msg.markRead();
            threadDecision = 'quarantined';
            return;
          }
          var matchesTagOrg = approved.some(function (s) { return s.org_id === tagOrg.id; });
          if (!matchesTagOrg) {
            quarantineEmail_(ss, {
              msg: msg,
              gmailId: gmailId,
              plusTag: plusTag,
              orgId: tagOrg.id,
              fromEmail: fromEmail,
              subject: subject,
              auth: auth,
              reason: 'Sender org does not match tag +' + plusTag + ' (' + tagOrg.name + ')',
              files: supported.concat(oversized),
              rootFolder: rootFolder,
              targetOrg: tagOrg,
              globalQuarantine: globalQuarantine,
              driveInitError: driveInitError,
              alertEmail: alertEmail,
            });
            msg.markRead();
            threadDecision = 'quarantined';
            return;
          }
          targetOrg = tagOrg;
        } else {
          // No +tag: route by sender's approved org ONLY if exactly one
          var uniqueOrgIds = {};
          approved.forEach(function (s) { uniqueOrgIds[s.org_id] = true; });
          var orgIds = Object.keys(uniqueOrgIds);
          if (orgIds.length !== 1) {
            quarantineEmail_(ss, {
              msg: msg,
              gmailId: gmailId,
              plusTag: '',
              orgId: '',
              fromEmail: fromEmail,
              subject: subject,
              auth: auth,
              reason: 'No +tag and sender belongs to ' + orgIds.length + ' organizations',
              files: supported.concat(oversized),
              rootFolder: rootFolder,
              targetOrg: null,
              globalQuarantine: globalQuarantine,
              driveInitError: driveInitError,
              alertEmail: alertEmail,
            });
            msg.markRead();
            threadDecision = 'quarantined';
            return;
          }
          targetOrg = orgs.find(function (o) { return o.id === orgIds[0]; });
        }

        if (!targetOrg) {
          quarantineEmail_(ss, {
            msg: msg,
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: '',
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            reason: 'Organization record missing',
            files: supported.concat(oversized),
            rootFolder: rootFolder,
            targetOrg: null,
            globalQuarantine: globalQuarantine,
            driveInitError: driveInitError,
            alertEmail: alertEmail,
          });
          msg.markRead();
          threadDecision = 'quarantined';
          return;
        }

        if (String(targetOrg.intake_paused) === 'true') {
          quarantineEmail_(ss, {
            msg: msg,
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: targetOrg.id,
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            reason: 'Intake paused for org: ' + targetOrg.name,
            files: supported.concat(oversized),
            rootFolder: rootFolder,
            targetOrg: targetOrg,
            globalQuarantine: globalQuarantine,
            driveInitError: driveInitError,
            alertEmail: alertEmail,
          });
          msg.markRead();
          threadDecision = 'quarantined';
          return;
        }

        // Static malware / file-integrity inspection + resume-only filter + SHA-256 duplicate check BEFORE filing
        var cleanFiles = [];
        var duplicates = [];
        var nonResumes = [];
        supported.forEach(function (f) {
          var blob = f.att.copyBlob().setName(f.name);
          var scan = inspectAttachment_(blob, f.ext);
          f.blob = blob;
          f.hash = scan.hash;
          f.scanStatus = scan.safe ? 'clean' : 'flagged';
          f.scanDetail = scan.detail;

          if (!scan.safe) {
            suspicious.push(f);
            return;
          }

          // Resume-only validation: filter & ignore non-resume documents BEFORE Drive save or DB insert
          var resumeCheck = validateResume_(f.name, f.ext, scan.extractedText || '', scan.metadataText || '', subject);
          if (!resumeCheck.isResume) {
            nonResumes.push({ name: f.name, reason: resumeCheck.reason });
            logAudit_(ss, targetOrg.id, 'system', 'non_resume_ignored', f.name, resumeCheck.reason + ' (from ' + fromEmail + ')');
            return;
          }

          var hashKey = targetOrg.id + ':' + f.hash;
          if (f.hash && existingHashes[hashKey]) {
            duplicates.push(f.name + ' (duplicate of ' + existingHashes[hashKey] + ')');
            return;
          }
          existingHashes[hashKey] = f.name;
          f.resumeValidation = resumeCheck.reason;
          cleanFiles.push(f);
        });

        // Alert immediately if any suspicious / malware-like attachments were detected
        if (suspicious.length) {
          suspicious.forEach(function (sf) {
            logAudit_(ss, targetOrg.id, 'security', 'attachment_blocked', sf.name, sf.scanDetail + ' (from ' + fromEmail + ')');
          });
          sendAlertEmail_(
            alertEmail,
            'Suspicious attachment blocked (' + targetOrg.name + ')',
            fromEmail,
            subject,
            suspicious.map(function (sf) { return sf.name + ': ' + sf.scanDetail; }).join('\n')
          );
        }

        // If ALL attachments were non-resumes (no valid resumes, duplicates, oversized, or threats):
        // silently ignore (no Drive save, no documents row, no alert, no reply).
        if (!cleanFiles.length && !duplicates.length && !oversized.length && !suspicious.length && nonResumes.length) {
          recordMessageAndLog_(ss, {
            gmailId: gmailId,
            plusTag: plusTag,
            orgId: targetOrg.id,
            fromEmail: fromEmail,
            subject: subject,
            auth: auth,
            decision: 'ignored',
            reason:
              'Ignored ' + nonResumes.length + ' non-resume file(s) (not saved): ' +
              nonResumes.map(function (n) { return n.name + ' [' + n.reason + ']'; }).join(', '),
          });
          msg.markRead();
          threadDecision = threadDecision || 'ignored';
          return;
        }

        // Record email processing event in Sheet (non-blocking regardless of Drive backup status)
        var jobRef = extractJobRef_(subject);
        var driveFailedFiles = [];
        var msgRow = recordMessageAndLog_(ss, {
          gmailId: gmailId,
          plusTag: plusTag,
          orgId: targetOrg.id,
          fromEmail: fromEmail,
          subject: subject,
          auth: auth,
          decision: !cleanFiles.length && (oversized.length || suspicious.length) ? 'quarantined' : 'processed',
          reason:
            'From ' + fromEmail + ' -> ' + targetOrg.name +
            ': ' + cleanFiles.length + ' resume' + (cleanFiles.length === 1 ? '' : 's') +
            (jobRef ? ' [' + jobRef + ']' : ' [unassigned]') +
            (nonResumes.length ? ', ' + nonResumes.length + ' non-resume ignored' : '') +
            (duplicates.length ? ', ' + duplicates.length + ' duplicate skipped' : '') +
            (suspicious.length ? ', ' + suspicious.length + ' suspicious blocked' : '') +
            (oversized.length ? ', ' + oversized.length + ' oversized quarantined' : ''),
        });

        var filedSummary = [];
        cleanFiles.forEach(function (f) {
          var docType = 'resume';
          var bucket = jobRef ? 'job' : 'unassigned';
          var jobId = '';
          if (jobRef) {
            var matchedJob = jobs.find(function (j) { return j.org_id === targetOrg.id && j.job_ref === jobRef; });
            if (matchedJob) jobId = matchedJob.id;
          }

          // Fail-safe Drive backup: if Drive save fails, log storage_status="failed",
          // alert admin, and continue processing all remaining modules cleanly.
          var driveFileId = '';
          var storageStatus = 'synced';
          var storageError = '';
          if (driveInitError || !rootFolder) {
            storageStatus = 'failed';
            storageError = driveInitError || 'Root Drive folder unavailable';
          } else {
            try {
              var folder =
                bucket === 'job'
                  ? getOrCreateSubfolder_(getOrgBucketFolder_(rootFolder, targetOrg, 'jobs'), jobRef)
                  : getOrgBucketFolder_(rootFolder, targetOrg, bucket);
              var driveFile = folder.createFile(f.blob);
              driveFileId = driveFile.getId();
            } catch (err) {
              storageStatus = 'failed';
              storageError = String(err && err.message ? err.message : err);
            }
          }

          if (storageStatus === 'failed') {
            driveFailedFiles.push(f.name + ' (' + storageError + ')');
            logAudit_(ss, targetOrg.id, 'system', 'drive_sync_failed', f.name, storageError);
          }

          var docId = uid_('doc');

          appendRow_(ss, 'documents', {
            id: docId,
            org_id: targetOrg.id,
            message_id: msgRow.id,
            from_email: fromEmail,
            filename: f.name,
            mime_type: f.mime,
            size_bytes: String(f.size),
            file_hash: f.hash,
            drive_file_id: driveFileId,
            doc_type: docType,
            job_id: jobId,
            job_ref: jobRef,
            bucket: bucket,
            status: 'filed',
            scan_status: f.scanStatus,
            scan_detail: f.resumeValidation ? f.scanDetail + ' | ' + f.resumeValidation : f.scanDetail,
            storage_status: storageStatus,
            storage_error: storageError,
            created_at: nowIso_(),
          });

          filedSummary.push(
            '- ' + f.name + ' → ' + docType.toUpperCase() + ' (' + (bucket === 'job' ? jobRef : bucket) + ')' +
            (storageStatus === 'failed' ? ' [Drive backup pending]' : '')
          );
        });

        // Alert admin if any Google Drive backup write failed (other modules already succeeded)
        if (driveFailedFiles.length) {
          sendAlertEmail_(
            alertEmail,
            'Google Drive backup sync failed (' + targetOrg.name + ')',
            fromEmail,
            subject,
            'Main processing succeeded, but Google Drive backup failed for:\n' +
              driveFailedFiles.join('\n') +
              '\n\nPlease check Drive quota/permissions in ATS Admin (/admin/email-intake).'
          );
        }

        // Record oversized (> 3 MB) PDF/DOCX files in quarantine safely
        if (oversized.length) {
          oversized.forEach(function (f) {
            var qFileId = '';
            var qStorageStatus = 'synced';
            var qStorageError = '';
            if (driveInitError || !rootFolder) {
              qStorageStatus = 'failed';
              qStorageError = driveInitError || 'Root Drive folder unavailable';
            } else {
              try {
                var qFolder = getOrgBucketFolder_(rootFolder, targetOrg, 'quarantine');
                var qFile = qFolder.createFile(f.att.copyBlob().setName(f.name));
                qFileId = qFile.getId();
              } catch (qErr) {
                qStorageStatus = 'failed';
                qStorageError = String(qErr && qErr.message ? qErr.message : qErr);
              }
            }
            appendRow_(ss, 'documents', {
              id: uid_('doc'),
              org_id: targetOrg.id,
              message_id: msgRow.id,
              from_email: fromEmail,
              filename: f.name,
              mime_type: f.mime,
              size_bytes: String(f.size),
              file_hash: '',
              drive_file_id: qFileId,
              doc_type: 'unknown',
              job_id: '',
              job_ref: jobRef,
              bucket: 'quarantine',
              status: 'quarantined',
              scan_status: 'skipped_size',
              scan_detail: 'Exceeded 3 MB cap',
              storage_status: qStorageStatus,
              storage_error: qStorageError,
              created_at: nowIso_(),
            });
          });
          sendAlertEmail_(alertEmail, 'Oversized attachment quarantined (' + targetOrg.name + ')', fromEmail, subject, 'File(s) exceeded 3 MB cap.');
        }

        // Send concise confirmation reply to recruiter
        if (filedSummary.length || duplicates.length || suspicious.length) {
          var replyLines = ['Update for ' + targetOrg.name + ':'];
          if (filedSummary.length) replyLines.push(filedSummary.join('\n'));
          if (nonResumes.length) {
            replyLines.push(
              '\nIgnored (not a resume):\n- ' +
              nonResumes.map(function (n) { return n.name + ' (' + n.reason + ')'; }).join('\n- ')
            );
          }
          if (duplicates.length) replyLines.push('\nSkipped duplicates:\n- ' + duplicates.join('\n- '));
          if (suspicious.length) replyLines.push('\nBlocked (security check failed): ' + suspicious.map(function (x) { return x.name; }).join(', '));
          if (skipped.length) replyLines.push('\nSkipped (PDF/DOCX only): ' + skipped.join(', '));
          if (oversized.length) replyLines.push('\nHeld for review (>3 MB limit): ' + oversized.map(function (x) { return x.name; }).join(', '));
          safeReply_(msg, replyLines.join('\n'));
        }

        msg.markRead();
        threadDecision = threadDecision || (!cleanFiles.length && (oversized.length || suspicious.length) ? 'quarantined' : 'processed');
      });

      if (threadDecision === 'processed') thread.addLabel(getOrCreateLabel_(LABELS.PROCESSED));
      if (threadDecision === 'quarantined') thread.addLabel(getOrCreateLabel_(LABELS.QUARANTINED));
      if (threadDecision === 'rejected') thread.addLabel(getOrCreateLabel_(LABELS.REJECTED));
      if (threadDecision === 'ignored') thread.addLabel(getOrCreateLabel_(LABELS.IGNORED));
    });
  } finally {
    lock.releaseLock();
  }
}

// -------------------- SECRET-PROTECTED WEB APP API --------------------

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var expected = PropertiesService.getScriptProperties().getProperty('INTAKE_SECRET') || '';
    if (!expected || !constantTimeEquals_(String(body.secret || ''), expected)) {
      return jsonOut_({ ok: false, error: 'Unauthorized' });
    }

    var action = String(body.action || '');
    var payload = body.payload || {};
    var ss = getSpreadsheet_();

    switch (action) {
      case 'ping':
        return jsonOut_({ ok: true, sheetId: ss.getId(), time: nowIso_() });

      case 'listOverview': {
        var docs = readTable_(ss, 'documents').reverse().slice(0, 200);
        var messages = readTable_(ss, 'intake_messages').reverse().slice(0, 150);
        var logs = readTable_(ss, 'audit_logs').reverse().slice(0, 200);
        return jsonOut_({
          ok: true,
          settings: {
            global_paused: getSetting_(ss, 'global_paused', 'false') === 'true',
            admin_alert_email: getSetting_(ss, 'admin_alert_email', DEFAULT_ALERT_EMAIL),
            intake_email: getProp_('INTAKE_EMAIL') || DEFAULT_INTAKE_EMAIL,
          },
          organizations: readTable_(ss, 'organizations'),
          allowed_senders: readTable_(ss, 'allowed_senders'),
          jobs: readTable_(ss, 'jobs').reverse().slice(0, 100),
          documents: docs,
          quarantine: docs.filter(function (d) { return d.status === 'quarantined'; }),
          storage_alerts: docs.filter(function (d) { return d.storage_status === 'failed'; }),
          intake_messages: messages,
          audit_logs: logs,
        });
      }

      case 'saveSettings': {
        if (typeof payload.global_paused === 'boolean') {
          setSetting_(ss, 'global_paused', payload.global_paused ? 'true' : 'false');
          logAudit_(ss, '', 'admin', payload.global_paused ? 'global_pause' : 'global_resume', 'settings', 'Updated global intake switch');
        }
        if (typeof payload.admin_alert_email === 'string' && payload.admin_alert_email.indexOf('@') > 0) {
          setSetting_(ss, 'admin_alert_email', payload.admin_alert_email.trim());
          logAudit_(ss, '', 'admin', 'update_alert_email', 'settings', payload.admin_alert_email.trim());
        }
        return jsonOut_({ ok: true });
      }

      case 'upsertOrg': {
        var name = String(payload.name || '').trim();
        if (!name) return jsonOut_({ ok: false, error: 'Organization name is required.' });
        var orgs = readTable_(ss, 'organizations');
        var rootFolder = DriveApp.getFolderById(getProp_('ROOT_DRIVE_FOLDER_ID'));

        if (payload.id) {
          var existingIdx = findRowIndex_(ss, 'organizations', 'id', payload.id);
          if (existingIdx < 2) return jsonOut_({ ok: false, error: 'Organization not found.' });
          var newTag = payload.plus_tag ? sanitizeTag_(payload.plus_tag) : orgs.find(function (o) { return o.id === payload.id; }).plus_tag;
          updateRowById_(ss, 'organizations', payload.id, {
            name: name,
            plus_tag: newTag,
            intake_paused: payload.intake_paused ? 'true' : 'false',
          });
          logAudit_(ss, payload.id, 'admin', 'update_org', payload.id, 'Updated ' + name);
          return jsonOut_({ ok: true, id: payload.id });
        }

        var slug = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'org';
        var rand = Math.random().toString(36).slice(2, 6);
        var tag = payload.plus_tag ? sanitizeTag_(payload.plus_tag) : slug + rand;
        var orgFolder = getOrCreateSubfolder_(rootFolder, name.replace(/[\\/:*?"<>|]/g, '_') + '_' + tag);
        getOrCreateSubfolder_(orgFolder, 'jds');
        getOrCreateSubfolder_(orgFolder, 'jobs');
        getOrCreateSubfolder_(orgFolder, 'unassigned');
        getOrCreateSubfolder_(orgFolder, 'quarantine');

        var id = uid_('org');
        appendRow_(ss, 'organizations', {
          id: id,
          name: name,
          plus_tag: tag,
          drive_folder_id: orgFolder.getId(),
          intake_paused: 'false',
          created_at: nowIso_(),
        });
        logAudit_(ss, id, 'admin', 'create_org', id, 'Created ' + name + ' (+' + tag + ')');
        return jsonOut_({ ok: true, id: id, plus_tag: tag });
      }

      case 'toggleOrgPause': {
        var paused = Boolean(payload.intake_paused);
        updateRowById_(ss, 'organizations', String(payload.id || ''), {
          intake_paused: paused ? 'true' : 'false',
        });
        logAudit_(ss, String(payload.id || ''), 'admin', paused ? 'pause_org' : 'resume_org', String(payload.id || ''), '');
        return jsonOut_({ ok: true });
      }

      case 'deleteOrg': {
        var delOrgId = String(payload.id || '');
        deleteRowById_(ss, 'organizations', delOrgId);
        // Clean up orphan allowed_senders rows tied to the deleted org
        var senderSheet = ss.getSheetByName('allowed_senders');
        if (senderSheet && senderSheet.getLastRow() >= 2) {
          var sVals = senderSheet.getDataRange().getValues();
          var orgCol = sVals[0].indexOf('org_id');
          if (orgCol >= 0) {
            for (var r = sVals.length - 1; r >= 1; r--) {
              if (String(sVals[r][orgCol]) === delOrgId) senderSheet.deleteRow(r + 1);
            }
          }
        }
        logAudit_(ss, delOrgId, 'admin', 'delete_org', delOrgId, 'Removed org mapping & linked senders');
        return jsonOut_({ ok: true });
      }

      case 'upsertSender': {
        var value = String(payload.email_or_domain || '').trim().toLowerCase().replace(/^@+/, '');
        var orgId = String(payload.org_id || '').trim();
        var type = value.indexOf('@') > -1 ? 'email' : 'domain';
        var status = payload.status === 'blocked' ? 'blocked' : 'approved';
        var expiresAt = String(payload.expires_at || '').trim();
        if (!value || !orgId) return jsonOut_({ ok: false, error: 'Organization and email/domain are required.' });
        if (type === 'domain' && isPersonalEmailDomain_(value)) {
          return jsonOut_({
            ok: false,
            error: 'Cannot approve an entire non-corporate email domain (' + value + '). Register the exact email address instead.',
          });
        }

        var sId = payload.id || uid_('snd');
        if (payload.id) {
          updateRowById_(ss, 'allowed_senders', sId, {
            org_id: orgId,
            email_or_domain: value,
            type: type,
            status: status,
            expires_at: expiresAt,
          });
        } else {
          appendRow_(ss, 'allowed_senders', {
            id: sId,
            org_id: orgId,
            email_or_domain: value,
            type: type,
            status: status,
            expires_at: expiresAt,
            created_at: nowIso_(),
          });
        }
        logAudit_(ss, orgId, 'admin', 'upsert_sender', sId, status + ': ' + value);
        return jsonOut_({ ok: true, id: sId });
      }

      case 'updateSenderStatus': {
        var sid = String(payload.id || '');
        var nextStatus = payload.status === 'blocked' ? 'blocked' : 'approved';
        var patch = { status: nextStatus };
        if (payload.expires_at !== undefined) patch.expires_at = String(payload.expires_at || '');
        updateRowById_(ss, 'allowed_senders', sid, patch);
        logAudit_(ss, '', 'admin', 'sender_' + nextStatus, sid, patch.expires_at ? 'expires ' + patch.expires_at : '');
        return jsonOut_({ ok: true });
      }

      case 'reviewQuarantine': {
        var docId = String(payload.doc_id || '');
        var decision = payload.decision === 'approve' ? 'approve' : 'reject';
        var doc = readTable_(ss, 'documents').find(function (d) { return d.id === docId; });
        if (!doc) return jsonOut_({ ok: false, error: 'Document not found.' });

        if (decision === 'reject') {
          updateRowById_(ss, 'documents', docId, { status: 'rejected' });
          logAudit_(ss, doc.org_id, 'admin', 'quarantine_reject', docId, String(payload.reason || 'Rejected by admin'));
          return jsonOut_({ ok: true });
        }

        var targetOrgId = String(payload.org_id || doc.org_id || '');
        var org = readTable_(ss, 'organizations').find(function (o) { return o.id === targetOrgId; });
        if (!org) return jsonOut_({ ok: false, error: 'Select a target organization to approve.' });

        var bucket = payload.doc_type === 'jd' ? 'jds' : payload.job_ref ? 'job' : 'unassigned';
        var rootFolder = DriveApp.getFolderById(getProp_('ROOT_DRIVE_FOLDER_ID'));
        var destFolder =
          bucket === 'job'
            ? getOrCreateSubfolder_(getOrgBucketFolder_(rootFolder, org, 'jobs'), String(payload.job_ref).toUpperCase())
            : getOrgBucketFolder_(rootFolder, org, bucket);

        var file = DriveApp.getFileById(doc.drive_file_id);
        file.moveTo(destFolder);

        updateRowById_(ss, 'documents', docId, {
          org_id: org.id,
          doc_type: payload.doc_type === 'jd' ? 'jd' : 'resume',
          job_ref: String(payload.job_ref || '').toUpperCase(),
          bucket: bucket,
          status: 'filed',
        });
        logAudit_(ss, org.id, 'admin', 'quarantine_approve', docId, 'Moved to ' + org.name + '/' + bucket);
        return jsonOut_({ ok: true });
      }

      case 'getFile': {
        var reqDocId = String(payload.doc_id || '');
        var targetDoc = readTable_(ss, 'documents').find(function (d) { return d.id === reqDocId; });
        if (!targetDoc) return jsonOut_({ ok: false, error: 'File not found.' });
        var driveFile = DriveApp.getFileById(targetDoc.drive_file_id);
        var blob = driveFile.getBlob();
        var bytes = blob.getBytes();
        if (bytes.length > 4 * 1024 * 1024) {
          return jsonOut_({ ok: false, error: 'File exceeds 4 MB proxy limit.' });
        }
        return jsonOut_({
          ok: true,
          filename: targetDoc.filename,
          mime_type: targetDoc.mime_type,
          base64: Utilities.base64Encode(bytes),
        });
      }

      case 'upsertTrackerRows': {
        // Zero-token 2-way tracker writer: writes Strong Fit & Good Match rows (>=50%)
        // to AutoMatch_Candidates (deduped by anon_code__jd_ref). Never overwrites existing
        // recruiter_status or recruiter_feedback on re-runs.
        var safeCell_ = function (val, maxLen) {
          var s = String(val === null || val === undefined ? '' : val).slice(0, maxLen || 500);
          return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
        };
        var incomingRows = Array.isArray(payload.rows) ? payload.rows.slice(0, 150) : [];
        var sheetHeaders = [
          'row_key',
          'date',
          'anon_code',
          'candidate_name',
          'jd_ref',
          'jd_title',
          'client_project',
          'stage_scores',
          'final_score',
          'tier',
          'master_qa',
          'why_matched',
          'what_to_check',
          'recruiter_status',
          'updated_at',
          'notify_channel',
          'recruiter_feedback',
        ];
        var trackerSheet = ss.getSheetByName('AutoMatch_Candidates');
        if (!trackerSheet) {
          trackerSheet = ss.insertSheet('AutoMatch_Candidates');
          trackerSheet.appendRow(sheetHeaders);
        } else if (trackerSheet.getLastRow() === 0) {
          trackerSheet.appendRow(sheetHeaders);
        } else if (trackerSheet.getLastColumn() < sheetHeaders.length) {
          trackerSheet.getRange(1, 1, 1, sheetHeaders.length).setValues([sheetHeaders]);
        }

        var existingData = trackerSheet.getDataRange().getValues();
        var keyToRowInfo = {};
        for (var rIdx = 1; rIdx < existingData.length; rIdx++) {
          var existingKey = String(existingData[rIdx][0] || '').trim();
          if (existingKey) {
            keyToRowInfo[existingKey] = {
              rowNum: rIdx + 1,
              recruiterStatus: String(existingData[rIdx][13] || ''),
              recruiterFeedback: String(existingData[rIdx][16] || ''),
            };
          }
        }

        var written = 0;
        var updated = 0;
        var logged = 0;
        var ts = nowIso_();

        incomingRows.forEach(function (item) {
          if (!item || typeof item !== 'object') return;
          var score = Number(item.finalScore) || 0;
          var qa = String(item.masterQa || 'pass').toLowerCase();
          var tierRaw = String(item.tier || '');
          var anonCode = safeCell_(item.anonCode || '', 32);
          var jdRef = safeCell_(String(item.jdRef || '').toUpperCase(), 32);
          // Only Strong Fit & Good Match belong in the Sheet; Average Fit stays in ATS only.
          if (score < 50 || qa === 'quarantine' || item.filtered || tierRaw === 'Average Fit') {
            logAudit_(
              ss,
              '',
              'ai_brain',
              qa === 'quarantine' ? 'tracker_quarantined' : 'tracker_ats_only',
              anonCode + ' ' + jdRef,
              safeCell_(item.whyMatched || item.reason || '', 240)
            );
            logged++;
            return;
          }
          var rowKey = String(item.rowKey || (String(item.anonCode || '').slice(0, 32) + '__' + String(item.jdRef || '').toUpperCase().slice(0, 32)));
          var existing = keyToRowInfo[rowKey];
          var tier = tierRaw === 'Strong Fit' || tierRaw === 'Good Match'
            ? tierRaw
            : (score >= 75 && qa === 'pass' ? 'Strong Fit' : 'Good Match');
          var notifyChannel = tier === 'Strong Fit' ? 'Email + App' : 'Email only';
          var statusToWrite = existing && existing.recruiterStatus
            ? existing.recruiterStatus
            : safeCell_(item.recruiterStatus || (qa === 'hold' ? 'Pending Review' : 'New'), 40);
          var feedbackToWrite = existing && existing.recruiterFeedback
            ? existing.recruiterFeedback
            : safeCell_(item.recruiterFeedback || '', 500);

          var rowValues = [
            safeCell_(rowKey, 96),
            safeCell_(item.date || ts.slice(0, 10), 20),
            anonCode,
            safeCell_(item.candidateName || '', 120),
            jdRef,
            safeCell_(item.jdTitle || '', 140),
            safeCell_(item.clientProject || '', 120),
            safeCell_(item.stageScores || '', 40),
            score,
            tier,
            safeCell_(qa, 20),
            safeCell_(item.whyMatched || '', 500),
            safeCell_(item.whatToCheck || '', 550),
            statusToWrite,
            ts,
            notifyChannel,
            feedbackToWrite,
          ];
          if (existing) {
            trackerSheet.getRange(existing.rowNum, 1, 1, sheetHeaders.length).setValues([rowValues]);
            updated++;
          } else {
            trackerSheet.appendRow(rowValues);
            keyToRowInfo[rowKey] = {
              rowNum: trackerSheet.getLastRow(),
              recruiterStatus: statusToWrite,
              recruiterFeedback: feedbackToWrite,
            };
            written++;
          }
        });
        return jsonOut_({ ok: true, written: written, updated: updated, skippedToAts: logged, syncedAt: ts });
      }

      case 'getTrackerRows': {
        var readSheet = ss.getSheetByName('AutoMatch_Candidates');
        if (!readSheet || readSheet.getLastRow() <= 1) {
          return jsonOut_({ ok: true, rows: [], tab: 'AutoMatch_Candidates', fetchedAt: nowIso_() });
        }
        var vals = readSheet.getDataRange().getValues();
        var headers = vals[0].map(function (h) { return String(h || '').trim().toLowerCase(); });
        var colIdx = function (name, fallback) {
          var idx = headers.indexOf(name);
          return idx >= 0 ? idx : fallback;
        };
        var out = [];
        for (var i = 1; i < vals.length; i++) {
          var row = vals[i];
          var rk = String(row[colIdx('row_key', 0)] || '').trim();
          if (!rk) continue;
          var scoreVal = Number(row[colIdx('final_score', 8)]) || 0;
          var tierVal = String(row[colIdx('tier', 9)] || '').trim();
          var channelVal = String(row[colIdx('notify_channel', 15)] || '').trim();
          out.push({
            rowKey: rk,
            date: String(row[colIdx('date', 1)] || ''),
            anonCode: String(row[colIdx('anon_code', 2)] || ''),
            candidateName: String(row[colIdx('candidate_name', 3)] || ''),
            jdRef: String(row[colIdx('jd_ref', 4)] || ''),
            jdTitle: String(row[colIdx('jd_title', 5)] || ''),
            clientProject: String(row[colIdx('client_project', 6)] || ''),
            stageScores: String(row[colIdx('stage_scores', 7)] || ''),
            finalScore: scoreVal,
            tier: tierVal || (scoreVal >= 75 ? 'Strong Fit' : 'Good Match'),
            masterQa: String(row[colIdx('master_qa', 10)] || 'pass'),
            whyMatched: String(row[colIdx('why_matched', 11)] || ''),
            whatToCheck: String(row[colIdx('what_to_check', 12)] || ''),
            recruiterStatus: String(row[colIdx('recruiter_status', 13)] || 'New'),
            updatedAt: String(row[colIdx('updated_at', 14)] || ''),
            syncTarget: channelVal || (tierVal === 'Strong Fit' ? 'Email + App' : 'Email only'),
            recruiterFeedback: String(row[colIdx('recruiter_feedback', 16)] || ''),
          });
        }
        return jsonOut_({ ok: true, rows: out, tab: 'AutoMatch_Candidates', fetchedAt: nowIso_() });
      }

      case 'updateTrackerRow': {
        var updKey = String(payload.rowKey || '').trim();
        if (!updKey) return jsonOut_({ ok: false, error: 'Missing rowKey.' });
        var updSheet = ss.getSheetByName('AutoMatch_Candidates');
        if (!updSheet || updSheet.getLastRow() <= 1) {
          return jsonOut_({ ok: false, error: 'Row not found in AutoMatch_Candidates.' });
        }
        var allowedStatuses = ['New', 'Pending Review', 'Called', 'Shortlisted', 'Rejected', 'Joined'];
        var cleanCell_ = function (val, maxLen) {
          var s = String(val === null || val === undefined ? '' : val).slice(0, maxLen || 500);
          return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
        };
        if (updSheet.getLastColumn() < 17) {
          updSheet.getRange(1, 16, 1, 2).setValues([['notify_channel', 'recruiter_feedback']]);
        }
        var uVals = updSheet.getDataRange().getValues();
        for (var uIdx = 1; uIdx < uVals.length; uIdx++) {
          if (String(uVals[uIdx][0] || '').trim() === updKey) {
            var rowNum = uIdx + 1;
            if (typeof payload.recruiterStatus === 'string') {
              var nextStatus = payload.recruiterStatus.trim();
              if (allowedStatuses.indexOf(nextStatus) < 0) {
                return jsonOut_({ ok: false, error: 'Invalid status value.' });
              }
              updSheet.getRange(rowNum, 14).setValue(nextStatus);
            }
            if (typeof payload.recruiterFeedback === 'string') {
              updSheet.getRange(rowNum, 17).setValue(cleanCell_(payload.recruiterFeedback, 500));
            }
            var updTs = nowIso_();
            updSheet.getRange(rowNum, 15).setValue(updTs);
            return jsonOut_({ ok: true, rowKey: updKey, updatedAt: updTs });
          }
        }
        return jsonOut_({ ok: false, error: 'Row not found in AutoMatch_Candidates.' });
      }

      default:
        return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
    }
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

// -------------------- HELPERS --------------------

function getProp_(key) {
  return PropertiesService.getScriptProperties().getProperty(key) || '';
}

function getSpreadsheet_() {
  return SpreadsheetApp.openById(getProp_('SHEET_ID'));
}

function nowIso_() {
  return new Date().toISOString();
}

function uid_(prefix) {
  return prefix + '_' + Utilities.getUuid().slice(0, 8);
}

function sanitizeTag_(raw) {
  return String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'org' + Math.random().toString(36).slice(2, 6);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function getOrCreateLabel_(name) {
  return GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
}

function getOrCreateSubfolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function getOrgBucketFolder_(rootFolder, org, bucket) {
  var orgFolder = org.drive_folder_id
    ? DriveApp.getFolderById(org.drive_folder_id)
    : getOrCreateSubfolder_(rootFolder, org.name.replace(/[\\/:*?"<>|]/g, '_') + '_' + org.plus_tag);
  return getOrCreateSubfolder_(orgFolder, bucket);
}

function readTable_(ss, tabName) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  return values.slice(1).map(function (row) {
    var obj = {};
    headers.forEach(function (h, i) { obj[h] = row[i] === undefined || row[i] === null ? '' : String(row[i]); });
    return obj;
  });
}

function appendRow_(ss, tabName, obj) {
  var sheet = ss.getSheetByName(tabName);
  var headers = TABS[tabName];
  var row = headers.map(function (h) { return obj[h] === undefined ? '' : obj[h]; });
  sheet.appendRow(row);
}

function findRowIndex_(ss, tabName, keyCol, keyVal) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return -1;
  var values = sheet.getDataRange().getValues();
  var colIdx = values[0].indexOf(keyCol);
  if (colIdx < 0) return -1;
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][colIdx]) === String(keyVal)) return i + 1;
  }
  return -1;
}

function updateRowById_(ss, tabName, id, patch) {
  var rowNum = findRowIndex_(ss, tabName, 'id', id);
  if (rowNum < 2) return;
  var sheet = ss.getSheetByName(tabName);
  var headers = TABS[tabName];
  var row = sheet.getRange(rowNum, 1, 1, headers.length).getValues()[0];
  headers.forEach(function (h, i) {
    if (patch[h] !== undefined) row[i] = patch[h];
  });
  sheet.getRange(rowNum, 1, 1, headers.length).setValues([row]);
}

function deleteRowById_(ss, tabName, id) {
  var rowNum = findRowIndex_(ss, tabName, 'id', id);
  if (rowNum >= 2) ss.getSheetByName(tabName).deleteRow(rowNum);
}

function getSetting_(ss, key, fallback) {
  var row = readTable_(ss, 'intake_settings').find(function (r) { return r.key === key; });
  return row && row.value !== '' ? row.value : fallback;
}

function setSetting_(ss, key, value) {
  var rowNum = findRowIndex_(ss, 'intake_settings', 'key', key);
  if (rowNum >= 2) {
    ss.getSheetByName('intake_settings').getRange(rowNum, 1, 1, 3).setValues([[key, value, nowIso_()]]);
  } else {
    appendRow_(ss, 'intake_settings', { key: key, value: value, updated_at: nowIso_() });
  }
}

function logAudit_(ss, orgId, actor, action, targetId, reason) {
  appendRow_(ss, 'audit_logs', {
    id: uid_('log'),
    org_id: orgId || '',
    actor: actor,
    action: action,
    target_id: targetId || '',
    reason: reason || '',
    created_at: nowIso_(),
  });
}

function recordMessageAndLog_(ss, info) {
  var row = {
    id: uid_('msg'),
    gmail_message_id: info.gmailId,
    plus_tag: info.plusTag || '',
    resolved_org_id: info.orgId || '',
    from_email: info.fromEmail || '',
    subject: info.subject || '',
    auth_status: info.auth.status,
    auth_detail: info.auth.detail,
    decision: info.decision,
    reason: info.reason || '',
    created_at: nowIso_(),
  };
  appendRow_(ss, 'intake_messages', row);
  logAudit_(ss, info.orgId, 'system', 'email_' + info.decision, row.id, info.reason);
  return row;
}

function quarantineEmail_(ss, opts) {
  var msgRow = recordMessageAndLog_(ss, {
    gmailId: opts.gmailId,
    plusTag: opts.plusTag,
    orgId: opts.orgId,
    fromEmail: opts.fromEmail,
    subject: opts.subject,
    auth: opts.auth,
    decision: 'quarantined',
    reason: opts.reason,
  });

  opts.files.forEach(function (f) {
    var qFileId = '';
    var qStorageStatus = 'synced';
    var qStorageError = '';
    if (opts.driveInitError || !opts.rootFolder) {
      qStorageStatus = 'failed';
      qStorageError = opts.driveInitError || 'Root Drive folder unavailable';
    } else {
      try {
        var folder = opts.targetOrg
          ? getOrgBucketFolder_(opts.rootFolder, opts.targetOrg, 'quarantine')
          : opts.globalQuarantine;
        var qFile = folder.createFile(f.att.copyBlob().setName(f.name));
        qFileId = qFile.getId();
      } catch (err) {
        qStorageStatus = 'failed';
        qStorageError = String(err && err.message ? err.message : err);
      }
    }
    appendRow_(ss, 'documents', {
      id: uid_('doc'),
      org_id: opts.orgId || '',
      message_id: msgRow.id,
      from_email: opts.fromEmail || '',
      filename: f.name,
      mime_type: f.mime,
      size_bytes: String(f.size),
      file_hash: f.hash || '',
      drive_file_id: qFileId,
      doc_type: 'unknown',
      job_id: '',
      job_ref: extractJobRef_(opts.subject),
      bucket: 'quarantine',
      status: 'quarantined',
      scan_status: f.scanStatus || 'unscanned',
      scan_detail: f.scanDetail || 'Quarantined before processing',
      storage_status: qStorageStatus,
      storage_error: qStorageError,
      created_at: nowIso_(),
    });
  });

  sendAlertEmail_(opts.alertEmail, 'Email quarantined: ' + opts.reason, opts.fromEmail, opts.subject, opts.reason);
}

function sendAlertEmail_(toEmail, title, fromEmail, subject, reason) {
  if (!toEmail) return;
  try {
    GmailApp.sendEmail(
      toEmail,
      '[ATS Quarantine] ' + title,
      'From: ' + fromEmail + '\nSubject: ' + subject + '\nReason: ' + reason + '\n\nReview in your ATS Email Intake Admin screen.'
    );
  } catch (e) {
    Logger.log('Alert email failed: ' + e);
  }
}

function safeReply_(msg, text) {
  try {
    msg.reply(text);
  } catch (e) {
    Logger.log('Reply failed: ' + e);
  }
}

function getHeader_(msg, name) {
  try {
    return msg.getHeader(name) || '';
  } catch (e) {
    return '';
  }
}

function extractEmail_(fromHeader) {
  // Always use the LAST <...> address to prevent display-name spoofing
  var matches = String(fromHeader || '').match(/<([^>]+)>/g);
  var raw = matches && matches.length ? matches[matches.length - 1].slice(1, -1) : String(fromHeader || '');
  return raw.trim().toLowerCase();
}

function isValidEmail_(email) {
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(String(email || ''));
}

function sanitizeFilename_(name) {
  return String(name || 'attachment')
    .replace(/[\\/\0\r\n]+/g, '_')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120) || 'attachment';
}

function hasDangerousExtension_(rawName) {
  var lower = String(rawName || '').toLowerCase();
  if (/\.(exe|js|vbs|bat|cmd|ps1|scr|pif|hta|jar|msi|com|sh|php|py|html|htm|svg|docm|xlsm|pptm|zip|rar|7z)\.(pdf|docx)$/.test(lower)) {
    return true;
  }
  return false;
}

function computeSha256Hex_(bytes) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  return digest.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function inspectAttachment_(blob, ext) {
  try {
    var bytes = blob.getBytes();
    if (!bytes || !bytes.length) {
      return { safe: false, hash: '', detail: 'Empty file payload', extractedText: '', metadataText: '' };
    }
    var hash = computeSha256Hex_(bytes);

    if (ext === 'pdf') {
      // Magic bytes: %PDF-
      var isPdfMagic =
        bytes.length >= 5 &&
        (bytes[0] & 0xff) === 0x25 &&
        (bytes[1] & 0xff) === 0x50 &&
        (bytes[2] & 0xff) === 0x44 &&
        (bytes[3] & 0xff) === 0x46 &&
        (bytes[4] & 0xff) === 0x2d;
      if (!isPdfMagic) {
        return { safe: false, hash: hash, detail: 'PDF header signature mismatch (disguised file)', extractedText: '', metadataText: '' };
      }
      // Static active-content scan + readable text extraction (first 1 MB)
      var sampleLen = Math.min(bytes.length, 1024 * 1024);
      var chars = [];
      for (var i = 0; i < sampleLen; i++) chars.push(String.fromCharCode(bytes[i] & 0xff));
      var pdfText = chars.join('');
      var pdfThreat = pdfText.match(/\/(JavaScript|JS|Launch|EmbeddedFile|EmbeddedFiles|RichMedia)\b|ShellExecute|submitForm/i);
      if (pdfThreat) {
        return { safe: false, hash: hash, detail: 'Blocked suspicious PDF active content: ' + pdfThreat[0], extractedText: '', metadataText: '' };
      }
      var pdfInfo = extractPdfTextAndMetadata_(pdfText);
      return {
        safe: true,
        hash: hash,
        detail: 'PDF signature & static scan passed',
        extractedText: pdfInfo.text,
        metadataText: pdfInfo.metadata,
      };
    }

    if (ext === 'docx') {
      // Magic bytes: PK\x03\x04
      var isZipMagic =
        bytes.length >= 4 &&
        (bytes[0] & 0xff) === 0x50 &&
        (bytes[1] & 0xff) === 0x4b &&
        (bytes[2] & 0xff) === 0x03 &&
        (bytes[3] & 0xff) === 0x04;
      if (!isZipMagic) {
        return { safe: false, hash: hash, detail: 'DOCX ZIP signature mismatch (disguised file)', extractedText: '', metadataText: '' };
      }
      var zipEntries = Utilities.unzip(blob.copyBlob().setContentType('application/zip'));
      if (zipEntries.length > MAX_DOCX_ENTRIES) {
        return { safe: false, hash: hash, detail: 'DOCX rejected: too many archive entries (' + zipEntries.length + ')', extractedText: '', metadataText: '' };
      }
      var totalUncompressed = 0;
      var hasContentTypes = false;
      var hasDocumentXml = false;
      var docxTextParts = [];
      var docxTextLen = 0;
      var docxMetaParts = [];
      for (var j = 0; j < zipEntries.length; j++) {
        var entry = zipEntries[j];
        var entryName = String(entry.getName() || '').toLowerCase();
        var entrySize = entry.getBytes().length;
        totalUncompressed += entrySize;
        if (totalUncompressed > MAX_DOCX_UNCOMPRESSED_BYTES) {
          return { safe: false, hash: hash, detail: 'DOCX rejected: potential zip bomb (>20 MB uncompressed)', extractedText: '', metadataText: '' };
        }
        if (entryName.indexOf('..') !== -1) {
          return { safe: false, hash: hash, detail: 'DOCX rejected: archive path traversal detected', extractedText: '', metadataText: '' };
        }
        if (entryName.indexOf('vbaproject') !== -1 || entryName.indexOf('embeddings/') !== -1 || /\.(bin|exe|js|vbs|ps1|bat|cmd|scr)$/.test(entryName)) {
          return { safe: false, hash: hash, detail: 'DOCX rejected: macro or embedded object detected (' + entryName + ')', extractedText: '', metadataText: '' };
        }
        if (entryName.endsWith('.rels')) {
          var relText = entry.getDataAsString('UTF-8');
          if (/targetmode\s*=\s*["']external["']/i.test(relText) && /http|file|\\\\/i.test(relText)) {
            return { safe: false, hash: hash, detail: 'DOCX rejected: external template/link relationship (' + entryName + ')', extractedText: '', metadataText: '' };
          }
        }
        if (entryName === '[content_types].xml') hasContentTypes = true;
        if (entryName === 'word/document.xml') hasDocumentXml = true;
        if (
          docxTextLen < 120000 &&
          (entryName === 'word/document.xml' ||
            /^word\/header\d*\.xml$/.test(entryName) ||
            /^word\/footer\d*\.xml$/.test(entryName))
        ) {
          var xmlText = extractXmlText_(entry.getDataAsString('UTF-8').slice(0, 120000));
          if (xmlText) {
            docxTextParts.push(xmlText);
            docxTextLen += xmlText.length;
          }
        }
        if (entryName === 'docprops/core.xml') {
          var coreMeta = extractXmlText_(entry.getDataAsString('UTF-8').slice(0, 16000));
          if (coreMeta) docxMetaParts.push(coreMeta);
        }
      }
      if (!hasContentTypes || !hasDocumentXml) {
        return { safe: false, hash: hash, detail: 'Invalid DOCX structure (missing required XML)', extractedText: '', metadataText: '' };
      }
      return {
        safe: true,
        hash: hash,
        detail: 'DOCX ZIP & macro scan passed',
        extractedText: docxTextParts.join('\n').slice(0, 30000),
        metadataText: docxMetaParts.join(' ').slice(0, 2000),
      };
    }

    return { safe: false, hash: hash, detail: 'Unsupported attachment extension', extractedText: '', metadataText: '' };
  } catch (err) {
    return { safe: false, hash: '', detail: 'Security scan error: ' + String(err && err.message ? err.message : err), extractedText: '', metadataText: '' };
  }
}

function extractPlusTag_(toHeader) {
  var m = String(toHeader || '').match(/powertoolsautomations\+([a-z0-9._-]+)@gmail\.com/i);
  return m ? m[1].toLowerCase() : '';
}

function parseAuthResults_(header) {
  var h = String(header || '').toLowerCase();
  if (!h) return { status: 'unknown', detail: 'no auth header' };
  var spf = (h.match(/spf=(pass|fail|softfail|neutral|none)/) || [])[1] || 'none';
  var dkim = (h.match(/dkim=(pass|fail|neutral|none)/) || [])[1] || 'none';
  var dmarc = (h.match(/dmarc=(pass|fail|none)/) || [])[1] || 'none';
  var detail = 'spf=' + spf + ', dkim=' + dkim + ', dmarc=' + dmarc;
  if (spf === 'fail' || dkim === 'fail' || dmarc === 'fail') return { status: 'fail', detail: detail };
  if (spf === 'pass' || dkim === 'pass' || dmarc === 'pass') return { status: 'pass', detail: detail };
  return { status: 'unknown', detail: detail };
}

function isPersonalEmailDomain_(domain) {
  var d = String(domain || '').trim().toLowerCase().replace(/^@+/, '');
  return Boolean(d && PERSONAL_EMAIL_DOMAINS[d]);
}

function matchSenders_(senders, fromEmail, fromDomain, isPersonal) {
  return senders.filter(function (s) {
    var val = String(s.email_or_domain || '').toLowerCase().replace(/^@+/, '');
    if (s.type === 'email' && val === fromEmail) return true;
    // Only allow post-@ domain mapping for corporate domains (never Gmail/Yahoo/etc.)
    if (!isPersonal && s.type === 'domain' && val === fromDomain) return true;
    return false;
  });
}

function extractJobRef_(subject) {
  var m = String(subject || '').match(/\b(JOB-\d{2,8})\b/i);
  return m ? m[1].toUpperCase() : '';
}

function getExt_(filename) {
  var parts = String(filename || '').toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() : '';
}

function extractXmlText_(xml) {
  return String(xml || '')
    .replace(/<\/(?:w:p|w:tr|w:tbl|p|div|dc:title|dc:subject)>/gi, '\n')
    .replace(/<w:(?:br|cr|tab)[^>]*\/>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) {
      var code = parseInt(h, 16);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/&#(\d+);/g, function (_, d) {
      var code = parseInt(d, 10);
      return code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function decodePdfLiteral_(raw) {
  return String(raw || '')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\([0-7]{1,3})/g, function (_, oct) {
      var c = parseInt(oct, 8);
      return c >= 32 && c <= 126 ? String.fromCharCode(c) : ' ';
    });
}

function decodePdfHexString_(hex) {
  var clean = String(hex || '').replace(/\s+/g, '');
  if (clean.length < 4) return '';
  var out = [];
  if (/^feff/i.test(clean)) {
    for (var i = 4; i + 3 < clean.length; i += 4) {
      var u = parseInt(clean.slice(i, i + 4), 16);
      if (u >= 32 && u <= 126) out.push(String.fromCharCode(u));
    }
    return out.join('');
  }
  for (var j = 0; j + 1 < clean.length; j += 2) {
    var b = parseInt(clean.slice(j, j + 2), 16);
    if (b >= 32 && b <= 126) out.push(String.fromCharCode(b));
  }
  return out.join('');
}

function extractPdfTextAndMetadata_(pdfText) {
  var metaParts = [];
  var metaRegex = /\/(?:Title|Subject|Keywords|Author)\s*(?:\(([^)]{0,300})\)|<([0-9a-fA-F\s]{4,600})>)/g;
  var mm;
  while ((mm = metaRegex.exec(pdfText)) !== null) {
    var mv = mm[1] !== undefined ? decodePdfLiteral_(mm[1]) : decodePdfHexString_(mm[2]);
    mv = mv.replace(/[^\x20-\x7e]+/g, ' ').trim();
    if (mv) metaParts.push(mv);
  }

  // Pull text from uncompressed literal strings in PDF Tj/TJ text operators
  var textParts = [];
  var totalLen = 0;
  var tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|\[([^\]]{1,2000})\]\s*TJ/g;
  var tm;
  while ((tm = tjRegex.exec(pdfText)) !== null && totalLen < 25000) {
    var chunk = '';
    if (tm[1] !== undefined) {
      chunk = decodePdfLiteral_(tm[1]);
    } else if (tm[2] !== undefined) {
      var inner = tm[2].match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g) || [];
      chunk = inner.map(function (s) { return decodePdfLiteral_(s.slice(1, -1)); }).join('');
    }
    chunk = chunk.replace(/[^\x20-\x7e\n]+/g, ' ').trim();
    if (chunk && /[a-zA-Z]{2,}/.test(chunk)) {
      textParts.push(chunk);
      totalLen += chunk.length + 1;
    }
  }

  return {
    text: textParts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 30000),
    metadata: metaParts.join(' ').slice(0, 2000),
  };
}

function validateResume_(filename, ext, extractedText, metadataText, subject) {
  var nameLower = String(filename || '').toLowerCase();
  var metaLower = String(metadataText || '').toLowerCase();
  var subjLower = String(subject || '').toLowerCase();
  var text = String(extractedText || '');
  var textLower = text.toLowerCase();

  // Delimiter-aware filename patterns (avoids false positives on names like "Pankaj" or "Ajdev")
  var nonResumeNameRe =
    /(?:^|[\s._-])(invoice|invoices|receipt|receipts|bill|billing|statement|bank|payslip|pay[_ -]?slip|salary[_ -]?slip|form[_ -]?16|w2|gst|tax|quotation|quote|purchase[_ -]?order|offer[_ -]?letter|appointment[_ -]?letter|relieving[_ -]?letter|experience[_ -]?letter|contract|agreement|nda|msa|brochure|deck|presentation|catalog|catalogue|manual|handbook|policy|sop|ticket|boarding|itinerary|passport|aadhaar|aadhar|pan[_ -]?card|license|jd|job[_ -]?desc|job[_ -]?description|job[_ -]?spec|role[_ -]?spec|position[_ -]?description|requisition)(?=[\s._-]|$)/i;
  var resumeNameRe =
    /(?:^|[\s._-])(resume|resumes|cv|curriculum[_ -]?vitae|biodata|bio[_ -]?data)(?=[\s._-]|$)/i;

  var nonResumeNameHit = nameLower.match(nonResumeNameRe);
  var resumeNameHit = nameLower.match(resumeNameRe);
  var metaNonResumeHit = metaLower.match(nonResumeNameRe);
  var metaResumeHit = metaLower.match(resumeNameRe);

  var wordCount = (text.match(/[a-zA-Z]{2,}/g) || []).length;
  var hasRichText = text.length >= 40 && wordCount >= 8;

  // Fallback for compressed / scanned PDFs where static text extraction yields little text
  if (!hasRichText) {
    if (nonResumeNameHit) {
      return { isResume: false, reason: 'non-resume filename (' + nonResumeNameHit[1] + ')' };
    }
    if (metaNonResumeHit) {
      return { isResume: false, reason: 'non-resume PDF metadata (' + metaNonResumeHit[1] + ')' };
    }
    if (resumeNameHit || metaResumeHit) {
      return { isResume: true, reason: ext.toUpperCase() + ' accepted via resume filename/metadata hint' };
    }
    var subjNonResume = subjLower.match(/\b(invoice|receipt|bank statement|payslip|salary slip|offer letter|job description|jd|nda|contract|agreement|boarding pass|itinerary)\b/i);
    if (subjNonResume) {
      return { isResume: false, reason: 'non-resume email subject (' + subjNonResume[1] + ')' };
    }
    var subjResumeHint = /\b(resume|cv|curriculum vitae|candidate|applicant|profile|JOB-\d{2,8})\b/i.test(subject || '');
    if (subjResumeHint) {
      return { isResume: true, reason: ext.toUpperCase() + ' accepted via email subject resume/job hint' };
    }
    return { isResume: false, reason: 'unverified ' + ext.toUpperCase() + ' (no readable resume text or hint)' };
  }

  // Content-based scoring when text is available (always true for DOCX & uncompressed PDFs)
  var resumeScore = 0;
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) resumeScore += 2;
  if (/(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{3,5}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,4}/.test(text)) resumeScore += 2;
  if (/\b(linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|portfolio)\b/i.test(textLower)) resumeScore += 1;

  var sectionChecks = [
    /\b(work experience|professional experience|experience|employment history|career history)\b/,
    /\b(education|academic background|academics|qualification|qualifications)\b/,
    /\b(technical skills|key skills|core competencies|skills|tech stack|technologies)\b/,
    /\b(projects|key projects|personal projects)\b/,
    /\b(professional summary|summary|career objective|objective|profile|about me)\b/,
    /\b(certifications|certificates|licenses|achievements|awards|honors)\b/,
    /\b(internship|internships|languages|publications|volunteer)\b/,
  ];
  var sectionHits = 0;
  sectionChecks.forEach(function (re) {
    if (re.test(textLower)) sectionHits += 1;
  });
  resumeScore += Math.min(sectionHits * 2, 8);

  var careerTokens = [
    /\b(bachelor|master|b\.?tech|m\.?tech|b\.?e|m\.?e|b\.?sc|m\.?sc|bca|mca|mba|ph\.?d|university|college|institute|gpa|cgpa)\b/,
    /\b(developed|engineered|implemented|designed|architected|managed|built|led|delivered|maintained|optimized)\b/,
    /\b(present|current|full[- ]time|remote|responsibilities)\b/,
  ];
  careerTokens.forEach(function (re) {
    if (re.test(textLower)) resumeScore += 1;
  });
  if (resumeNameHit) resumeScore += 1;

  // Count distinct JD phrases separately because detailed JDs also contain
  // contact info, "experience", "skills", and "education".
  var jdPhrases = [
    /\bjob description\b/,
    /\babout (?:the|this) role\b/,
    /\bwe are looking for\b/,
    /\bwhat you(?:'ll| will) do\b/,
    /\brequired qualifications\b/,
    /\bpreferred qualifications\b/,
    /\bequal opportunity employer\b/,
    /\bhow to apply\b/,
    /\b(?:compensation|salary) range\b/,
    /\brequisition id\b/,
    /\brole overview\b/,
    /\bposition summary\b/,
    /\bkey responsibilities\b/,
    /\broles and responsibilities\b/,
  ];
  var jdPhraseHits = 0;
  jdPhrases.forEach(function (re) {
    if (re.test(textLower)) jdPhraseHits += 1;
  });

  var nonResumePatterns = [
    { label: 'invoice', re: /\b(tax invoice|invoice number|invoice no\.?|invoice #|invoice date|bill to|ship to|amount due|total due|balance due|payment terms|gstin|vat number|purchase order)\b/ },
    { label: 'receipt', re: /\b(payment receipt|receipt number|receipt #|thank you for your payment|amount paid|transaction id)\b/ },
    { label: 'bank statement', re: /\b(bank statement|account summary|opening balance|closing balance|transaction history|ifsc|account number)\b/ },
    { label: 'offer/hr letter', re: /\b(offer of employment|pleased to offer you|we are delighted to offer|offer letter|appointment letter|relieving letter|experience letter)\b/ },
    { label: 'payslip', re: /\b(payslip|pay slip|salary slip|earnings and deductions|net pay|gross pay|form 16)\b/ },
    { label: 'legal/contract', re: /\b(master services agreement|non-disclosure agreement|confidentiality agreement|terms and conditions|hereby agrees|witnesseth|governing law)\b/ },
    { label: 'travel/ticket', re: /\b(boarding pass|flight confirmation|booking reference|pnr|departure time|arrival time)\b/ },
  ];

  var nonResumeLabels = [];
  var nonResumeScore = 0;
  if (jdPhraseHits > 0) {
    nonResumeLabels.push('jd');
    nonResumeScore += jdPhraseHits * 3;
  }
  nonResumePatterns.forEach(function (p) {
    var m = textLower.match(p.re);
    if (m) {
      nonResumeLabels.push(p.label);
      nonResumeScore += 3;
    }
  });
  if (nonResumeNameHit) {
    nonResumeLabels.push('filename:' + nonResumeNameHit[1]);
    nonResumeScore += 3;
  }

  if (jdPhraseHits >= 2) {
    return { isResume: false, reason: 'non-resume document (job description)' };
  }
  if (jdPhraseHits === 1 && (nonResumeNameHit || resumeScore < 10)) {
    return { isResume: false, reason: 'non-resume document (job description)' };
  }
  if (nonResumeNameHit && nonResumeScore >= 3 && resumeScore < 7) {
    return { isResume: false, reason: 'non-resume document (' + nonResumeLabels.join(', ') + ')' };
  }
  if (nonResumeScore >= 6 && nonResumeScore >= resumeScore) {
    return { isResume: false, reason: 'non-resume document (' + nonResumeLabels.join(', ') + ')' };
  }
  if (nonResumeScore >= 3 && resumeScore < 5) {
    return { isResume: false, reason: 'non-resume document (' + nonResumeLabels.join(', ') + ')' };
  }
  if (resumeScore < 4) {
    return { isResume: false, reason: 'insufficient resume content (score ' + resumeScore + ')' };
  }

  return { isResume: true, reason: 'validated resume (score ' + resumeScore + ')' };
}

function classifyDoc_(filename, subject, body) {
  var nameLower = String(filename || '').toLowerCase();
  if (/(?:^|[\s._-])(resume|cv|curriculum[_ -]?vitae|biodata)(?=[\s._-]|$)/.test(nameLower)) return 'resume';
  if (/(?:^|[\s._-])(jd|job[_ -]?desc|job[_ -]?description|job[_ -]?spec|role[_ -]?spec)(?=[\s._-]|$)/.test(nameLower)) return 'jd';
  var fallback = (String(subject || '') + ' ' + String(body || '').slice(0, 600)).toLowerCase();
  if (/\b(jd|job description|job spec|role spec|position description)\b/.test(fallback)) return 'jd';
  return 'resume';
}
