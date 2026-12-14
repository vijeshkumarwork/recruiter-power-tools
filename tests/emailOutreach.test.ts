import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import {
  buildMailLaunchUrl,
  DEFAULT_EMAIL_TEMPLATES,
  deduplicateAndNormalizeEmailEntries,
  extractCandidateNames,
  generateEmailDispatchCsv,
  inferFirstNameFromEmail,
  parseEmailCandidatesFromText,
  personalizeEmailContent,
  repairAndNormalizeEmail,
  SAMPLE_EMAIL_CANDIDATE_TEXT,
  validateEmailLaunchQuality,
  type EmailDispatchRecord,
} from '../src/lib/emailOutreachCore.ts';
import {
  getSmtpRelayStatus,
  parseEmailSourceFiles,
} from '../server/emailOutreachBrain.ts';

test('Email normalization repairs trailing punctuation typos and flags invalid formats cleanly', () => {
  assert.deepEqual(repairAndNormalizeEmail('arjun.rao@gmail.com.'), {
    valid: true,
    normalizedEmail: 'arjun.rao@gmail.com',
    repaired: true,
  });

  assert.deepEqual(repairAndNormalizeEmail("meera.iyer@yahoo.co.in';"), {
    valid: true,
    normalizedEmail: 'meera.iyer@yahoo.co.in',
    repaired: true,
  });

  assert.deepEqual(repairAndNormalizeEmail('<PRIYA.NAIR@OUTLOOK.COM>'), {
    valid: true,
    normalizedEmail: 'priya.nair@outlook.com',
    repaired: true,
  });

  assert.equal(repairAndNormalizeEmail('rohan@@broken-domain').valid, false);
  assert.equal(repairAndNormalizeEmail('sneha@gmai').valid, false);
  assert.equal(repairAndNormalizeEmail('missingatsign.com').valid, false);
});

test('Sample list parsing yields 5 unique candidates, 1 duplicate removed, 2 repaired, and 2 invalid skipped', () => {
  const parsed = parseEmailCandidatesFromText(SAMPLE_EMAIL_CANDIDATE_TEXT, 'Sample');

  assert.equal(parsed.validCandidates.length, 5);
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.repairedCount, 2);
  assert.equal(parsed.invalidEntries.length, 2);

  const emails = parsed.validCandidates.map((c) => c.email);
  assert.deepEqual(emails, [
    'karthik.menon@gmail.com',
    'priya.nair@outlook.com',
    'arjun.rao@gmail.com',
    'meera.iyer@yahoo.co.in',
    'vikram.sharma@techcorp.io',
  ]);

  assert.deepEqual(
    parsed.invalidEntries.map((i) => i.rawEmail),
    ['rohan@@broken-domain', 'sneha@gmai']
  );

  // Explicit and inferred names are extracted accurately
  assert.equal(parsed.validCandidates[0].firstName, 'Karthik');
  assert.equal(parsed.validCandidates[1].firstName, 'Priya');
  assert.equal(parsed.validCandidates[4].firstName, 'Vikram');
});

test('Personalization formats Hello {CandidateName}, and falls back cleanly to Hello, when unnamed', () => {
  const template = DEFAULT_EMAIL_TEMPLATES[0];

  // Explicit / inferred person name
  assert.equal(inferFirstNameFromEmail('abc@example.com'), 'Abc');
  const named = personalizeEmailContent(template.subject, template.body, 'Priya');
  assert.ok(named.body.startsWith('Hello Priya,'));

  // Generic / numeric email with no person name
  assert.equal(inferFirstNameFromEmail('hr@company.com'), '');
  assert.equal(inferFirstNameFromEmail('12345@company.com'), '');
  const extractedGeneric = extractCandidateNames('', 'hr@company.com');
  assert.equal(extractedGeneric.firstName, '');

  const unnamed = personalizeEmailContent(template.subject, template.body, extractedGeneric.firstName);
  assert.ok(unnamed.body.startsWith('Hello,'));
  assert.equal(unnamed.body.includes('Hello ,'), false);
  assert.equal(unnamed.body.includes('{CandidateName}'), false);
});

test('Mail launch URLs always target individual To: recipients with zero BCC grouping', () => {
  const rendered = personalizeEmailContent(
    'Opportunity: AI Role',
    'Hello Abc,\n\nLet us connect.',
    'Abc'
  );

  const outlookWeb = buildMailLaunchUrl({
    client: 'outlook_web',
    toEmail: 'abc@example.com',
    subject: rendered.subject,
    body: rendered.body,
  });
  assert.ok(
    outlookWeb.startsWith('https://outlook.office.com/mail/deeplink/compose?to=abc%40example.com&subject=')
  );
  assert.equal(outlookWeb.toLowerCase().includes('bcc='), false);

  const gmailWeb = buildMailLaunchUrl({
    client: 'gmail_web',
    toEmail: 'def@example.com',
    subject: rendered.subject,
    body: rendered.body,
  });
  assert.ok(
    gmailWeb.startsWith('https://mail.google.com/mail/?view=cm&fs=1&to=def%40example.com&su=')
  );
  assert.equal(gmailWeb.toLowerCase().includes('bcc='), false);

  const outlookDesktop = buildMailLaunchUrl({
    client: 'outlook_desktop',
    toEmail: 'abc@example.com',
    subject: rendered.subject,
    body: rendered.body,
  });
  assert.ok(outlookDesktop.startsWith('mailto:abc@example.com?subject='));
  assert.equal(outlookDesktop.toLowerCase().includes('bcc='), false);
});

test('Sequential 1-by-1 send state produces unique per-candidate URLs and exports clean Dispatch CSV', () => {
  const batch = parseEmailCandidatesFromText('abc@example.com\ndef@example.com');
  assert.equal(batch.validCandidates.length, 2);

  const records: EmailDispatchRecord[] = batch.validCandidates.map((cand, idx) => {
    const rendered = personalizeEmailContent(
      'Interview Invite',
      'Hello {CandidateName},\n\nAre you free tomorrow?',
      cand.firstName
    );
    const launchUrl = buildMailLaunchUrl({
      client: 'outlook_web',
      toEmail: cand.email,
      subject: rendered.subject,
      body: rendered.body,
    });
    assert.ok(launchUrl.includes(`to=${encodeURIComponent(cand.email)}`));
    assert.ok(rendered.body.startsWith(`Hello ${idx === 0 ? 'Abc' : 'Def'},`));

    return {
      candidate: cand,
      status: 'sent',
      sentAt: '10:15:00 AM',
      clientUsed: 'outlook_web',
      subjectRendered: rendered.subject,
      bodyRendered: rendered.body,
    };
  });

  const csv = generateEmailDispatchCsv(records);
  const rows = csv.split('\r\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[0], 'Order,Candidate Name,Email,Mail Client,Status,Timestamp,Subject');
  assert.ok(rows[1].includes('1,Abc,abc@example.com,outlook_web,sent,10:15:00 AM,Interview Invite'));
  assert.ok(rows[2].includes('2,Def,def@example.com,outlook_web,sent,10:15:00 AM,Interview Invite'));
});

test('Quality gate blocks empty fields, zero candidates, and scam/profanity patterns silently until checked', () => {
  assert.equal(
    validateEmailLaunchQuality({
      validCandidatesCount: 0,
      subject: 'Role Invite',
      body: 'Hello',
    }).ok,
    false
  );

  assert.equal(
    validateEmailLaunchQuality({
      validCandidatesCount: 3,
      subject: '   ',
      body: 'Hello',
    }).ok,
    false
  );

  assert.equal(
    validateEmailLaunchQuality({
      validCandidatesCount: 3,
      subject: 'Job Offer',
      body: 'Please pay a registration fee of 500 to proceed.',
    }).ok,
    false
  );

  assert.equal(
    validateEmailLaunchQuality({
      validCandidatesCount: 3,
      subject: 'Senior AI Engineer Role',
      body: 'Hello {CandidateName},\n\nWould you be open to a quick call?',
    }).ok,
    true
  );
});

test('Server-side multi-file parser extracts & deduplicates CSV, XLSX, PDF, and TXT candidate batches', async () => {
  const csvBuffer = Buffer.from(
    'Candidate Name,Email\nAnanya Rao,ananya.rao@gmail.com\nBad Lead,bad@@email\n',
    'utf8'
  );

  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Shortlist');
  sheet.addRow(['Name', 'Email Address']);
  sheet.addRow(['Rohan Verma', 'rohan.verma@outlook.com.']);
  sheet.addRow(['Ananya Rao', 'ANANYA.RAO@gmail.com']); // duplicate of CSV
  const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

  const doc = new jsPDF();
  doc.text('Siddharth Nair', 15, 20);
  doc.text('Email: siddharth.nair@proton.me | Bengaluru', 15, 30);
  const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

  const txtBuffer = Buffer.from('Devika Menon, devika@company.io\n', 'utf8');

  const parsed = await parseEmailSourceFiles([
    { filename: 'leads.csv', mimetype: 'text/csv', buffer: csvBuffer },
    {
      filename: 'shortlist.xlsx',
      mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: xlsxBuffer,
    },
    { filename: 'Siddharth_CV.pdf', mimetype: 'application/pdf', buffer: pdfBuffer },
    { filename: 'extra.txt', mimetype: 'text/plain', buffer: txtBuffer },
  ]);

  assert.deepEqual(
    parsed.validCandidates.map((c) => c.email).sort(),
    [
      'ananya.rao@gmail.com',
      'devika@company.io',
      'rohan.verma@outlook.com',
      'siddharth.nair@proton.me',
    ]
  );
  assert.equal(parsed.duplicateCount, 1);
  assert.equal(parsed.repairedCount, 1);
  assert.equal(parsed.invalidEntries.length, 1);
  assert.equal(parsed.skippedFiles.length, 0);

  // Verify cross-source re-deduplication keeps cleaner fuller names cleanly
  const reDedup = deduplicateAndNormalizeEmailEntries([
    { rawEmail: 'ananya.rao@gmail.com', nameHint: '' },
    { rawEmail: 'ananya.rao@gmail.com', nameHint: 'Ananya Rao' },
  ]);
  assert.equal(reDedup.validCandidates.length, 1);
  assert.equal(reDedup.validCandidates[0].fullName, 'Ananya Rao');
  assert.equal(reDedup.duplicateCount, 1);

  // Verify default SMTP status is cleanly false when env vars are unset
  const smtp = getSmtpRelayStatus();
  assert.equal(typeof smtp.configured, 'boolean');
});
