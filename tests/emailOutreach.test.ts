import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import {
  buildMailLaunchUrl,
  buildRawMimeEmail,
  DEFAULT_EMAIL_TEMPLATES,
  deduplicateAndNormalizeEmailEntries,
  generateEmailDispatchCsv,
  GmailSendAuthError,
  parseEmailCandidatesFromText,
  personalizeEmailContent,
  repairAndNormalizeEmail,
  SAMPLE_EMAIL_CANDIDATE_TEXT,
  sendSingleEmailViaGmailApi,
  validateEmailLaunchQuality,
  type EmailDispatchRecord,
} from '../src/lib/emailOutreachCore.ts';
import {
  getSmtpRelayStatus,
  getUserLinkedSmtpConfig,
  inferSmtpHostAndPort,
  isAllowedPublicSmtpHost,
  linkUserSmtpCredentials,
  mapSmtpConnectionError,
  openSmtpSessionToken,
  parseEmailSourceFiles,
  resolveSmtpConfigForUid,
  unlinkUserSmtpCredentials,
} from '../server/emailOutreachBrain.ts';

function decodeBase64UrlToUtf8(b64url: string): string {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(b64, 'base64').toString('utf8');
}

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
});

test('Templates and message preparation never auto-insert candidate names into email content', () => {
  for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
    assert.equal(tpl.body.includes('{CandidateName}'), false);
    assert.equal(tpl.subject.includes('{CandidateName}'), false);
    assert.ok(tpl.body.startsWith('Hello,'));
  }

  const customSubject = 'Senior Backend Engineer Opening';
  const customBody = 'Hello,\n\nSharing details for an open role on our platform team.';
  const prepared = personalizeEmailContent(customSubject, customBody, 'Karthik');

  assert.equal(prepared.subject, customSubject);
  assert.equal(prepared.body, customBody);
  assert.equal(prepared.body.includes('Karthik'), false);
});

test('buildRawMimeEmail formats individual To: RFC 2822 emails with zero BCC and supports attachments', () => {
  const plainRaw = buildRawMimeEmail({
    toEmail: 'candidate@example.com',
    subject: 'AI Engineer Role — Quick Note',
    body: 'Hello,\n\nAre you open to discussing this opportunity?',
  });

  const plainDecoded = decodeBase64UrlToUtf8(plainRaw);
  assert.ok(plainDecoded.includes('To: candidate@example.com\r\n'));
  assert.equal(plainDecoded.toLowerCase().includes('bcc:'), false);
  assert.ok(plainDecoded.includes('=?UTF-8?B?')); // UTF-8 em-dash encoded cleanly

  const withAttachmentRaw = buildRawMimeEmail({
    toEmail: 'priya@outlook.com',
    subject: 'Role Invitation',
    body: 'Hello,\n\nPlease see the attached JD.',
    attachment: {
      filename: 'AI_Engineer_JD.pdf',
      contentBase64: Buffer.from('%PDF-1.4 sample').toString('base64'),
      contentType: 'application/pdf',
    },
  });

  const attachedDecoded = decodeBase64UrlToUtf8(withAttachmentRaw);
  assert.ok(attachedDecoded.includes('To: priya@outlook.com\r\n'));
  assert.ok(attachedDecoded.includes('Content-Type: multipart/mixed; boundary='));
  assert.ok(attachedDecoded.includes('Content-Disposition: attachment; filename="AI_Engineer_JD.pdf"'));
  assert.equal(attachedDecoded.toLowerCase().includes('bcc:'), false);
});

test('sendSingleEmailViaGmailApi delivers individual To: messages, handles 401, and aborts via Kill Switch signal', async () => {
  const originalFetch = globalThis.fetch;
  const sentPayloads: Array<{ url: string; rawDecoded: string }> = [];

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const bodyJson = JSON.parse(String(init?.body || '{}')) as { raw: string };
      sentPayloads.push({
        url: String(input),
        rawDecoded: decodeBase64UrlToUtf8(bodyJson.raw),
      });
      return new Response(JSON.stringify({ id: `msg-${sentPayloads.length}` }), { status: 200 });
    }) as typeof fetch;

    const r1 = await sendSingleEmailViaGmailApi({
      accessToken: 'ya29.test-token',
      toEmail: 'abc@example.com',
      subject: 'Role Invite',
      body: 'Hello,\n\nLet us connect.',
    });
    assert.equal(r1.messageId, 'msg-1');
    assert.equal(sentPayloads[0].url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    assert.ok(sentPayloads[0].rawDecoded.includes('To: abc@example.com\r\n'));

    // Kill switch abort signal stops send immediately
    const killController = new AbortController();
    killController.abort();
    await assert.rejects(
      () =>
        sendSingleEmailViaGmailApi({
          accessToken: 'ya29.test-token',
          toEmail: 'def@example.com',
          subject: 'Role Invite',
          body: 'Hello,\n\nLet us connect.',
          signal: killController.signal,
        }),
      (err: unknown) => err instanceof DOMException && err.name === 'AbortError'
    );

    // 401 triggers GmailSendAuthError
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), {
        status: 401,
      })) as typeof fetch;

    await assert.rejects(
      () =>
        sendSingleEmailViaGmailApi({
          accessToken: 'expired-token',
          toEmail: 'abc@example.com',
          subject: 'Role Invite',
          body: 'Hello',
        }),
      GmailSendAuthError
    );

    // 403 disabled Gmail API / insufficient scope triggers GmailSendAuthError
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: { message: 'Gmail API has not been used in project 123 before or it is disabled.' },
        }),
        { status: 403 }
      )) as typeof fetch;

    await assert.rejects(
      () =>
        sendSingleEmailViaGmailApi({
          accessToken: 'scoped-token',
          toEmail: 'abc@example.com',
          subject: 'Role Invite',
          body: 'Hello',
        }),
      GmailSendAuthError
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Manual Outlook URLs always target individual To: recipients with zero BCC grouping', () => {
  const rendered = personalizeEmailContent(
    'Opportunity: AI Role',
    'Hello,\n\nLet us connect.'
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

  const outlookDesktop = buildMailLaunchUrl({
    client: 'outlook_desktop',
    toEmail: 'abc@example.com',
    subject: rendered.subject,
    body: rendered.body,
  });
  assert.ok(outlookDesktop.startsWith('mailto:abc@example.com?subject='));
  assert.equal(outlookDesktop.toLowerCase().includes('bcc='), false);
});

test('Dispatch CSV accurately records sent and stopped (Kill Switch) statuses', () => {
  const batch = parseEmailCandidatesFromText('abc@example.com\ndef@example.com');
  assert.equal(batch.validCandidates.length, 2);

  const records: EmailDispatchRecord[] = [
    {
      candidate: batch.validCandidates[0],
      status: 'sent',
      sentAt: '10:15:00 AM',
      clientUsed: 'gmail_api',
      subjectRendered: 'Interview Invite',
    },
    {
      candidate: batch.validCandidates[1],
      status: 'stopped',
      clientUsed: 'gmail_api',
      subjectRendered: 'Interview Invite',
    },
  ];

  const csv = generateEmailDispatchCsv(records);
  const rows = csv.split('\r\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[0], 'Order,Candidate Name,Email,Mail Client,Status,Timestamp,Subject');
  assert.ok(rows[1].includes('1,Abc,abc@example.com,gmail_api,sent,10:15:00 AM,Interview Invite'));
  assert.ok(rows[2].includes('2,Def,def@example.com,gmail_api,stopped,—,Interview Invite'));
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
      body: 'Hello,\n\nWould you be open to a quick call?',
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
  sheet.addRow(['Ananya Rao', 'ANANYA.RAO@gmail.com']);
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

  const reDedup = deduplicateAndNormalizeEmailEntries([
    { rawEmail: 'ananya.rao@gmail.com', nameHint: '' },
    { rawEmail: 'ananya.rao@gmail.com', nameHint: 'Ananya Rao' },
  ]);
  assert.equal(reDedup.validCandidates.length, 1);
  assert.equal(reDedup.validCandidates[0].fullName, 'Ananya Rao');
  assert.equal(reDedup.duplicateCount, 1);

  const smtp = getSmtpRelayStatus();
  assert.equal(typeof smtp.configured, 'boolean');
});

test('Per-UID encrypted multi-provider SMTP vault supports Personal & Official presets, stateless tokens, Reply-To, and blocks SSRF hosts', () => {
  // SSRF / private host validation (IPv4 + IPv6)
  assert.equal(isAllowedPublicSmtpHost('smtp.office365.com'), true);
  assert.equal(isAllowedPublicSmtpHost('smtp-mail.outlook.com'), true);
  assert.equal(isAllowedPublicSmtpHost('localhost'), false);
  assert.equal(isAllowedPublicSmtpHost('127.0.0.1'), false);
  assert.equal(isAllowedPublicSmtpHost('169.254.169.254'), false);
  assert.equal(isAllowedPublicSmtpHost('192.168.1.10'), false);
  assert.equal(isAllowedPublicSmtpHost('172.16.0.5'), false);
  assert.equal(isAllowedPublicSmtpHost('10.0.0.1'), false);
  assert.equal(isAllowedPublicSmtpHost('::1'), false);
  assert.equal(isAllowedPublicSmtpHost('fe80::1'), false);
  assert.equal(isAllowedPublicSmtpHost('fc00::1'), false);

  // Provider auto-detection & presets
  assert.equal(inferSmtpHostAndPort({ email: 'recruiter@zoho.com' }).host, 'smtp.zoho.com');
  assert.equal(inferSmtpHostAndPort({ email: 'recruiter@gmail.com' }).host, 'smtp.gmail.com');
  assert.equal(inferSmtpHostAndPort({ email: 'recruiter@yahoo.com' }).host, 'smtp.mail.yahoo.com');
  assert.equal(inferSmtpHostAndPort({ email: 'talent@company.com', provider: 'godaddy' }).host, 'smtpout.secureserver.net');
  assert.equal(inferSmtpHostAndPort({ email: 'talent@company.com', provider: 'hostinger' }).host, 'smtp.hostinger.com');

  const uidA = 'user_outlook_personal_test';
  const uidB = 'user_outlook_official_test';

  try {
    // Personal Outlook defaults to smtp-mail.outlook.com:587
    const resPersonal = linkUserSmtpCredentials({
      uid: uidA,
      accountType: 'personal',
      email: 'recruiter@outlook.com',
      password: 'app-password-personal',
    });
    assert.equal(resPersonal.ok, true);
    if (resPersonal.ok) {
      assert.equal(resPersonal.fromEmail, 'recruiter@outlook.com');
      assert.equal(resPersonal.host, 'smtp-mail.outlook.com');
      assert.equal(resPersonal.port, 587);
      assert.equal(resPersonal.accountType, 'personal');
      assert.equal(resPersonal.provider, 'outlook_personal');
      assert.ok(resPersonal.smtpSessionToken.startsWith('v1.'));
    }

    // Official Outlook defaults to smtp.office365.com:587 and supports separate SMTP username
    const resOfficial = linkUserSmtpCredentials({
      uid: uidB,
      accountType: 'official',
      email: 'talent@acme.com',
      username: 'smtp-relay-user',
      password: 'app-password-official',
    });
    assert.equal(resOfficial.ok, true);
    if (resOfficial.ok) {
      assert.equal(resOfficial.fromEmail, 'talent@acme.com');
      assert.equal(resOfficial.host, 'smtp.office365.com');
      assert.equal(resOfficial.port, 587);
      assert.equal(resOfficial.accountType, 'official');
      assert.equal(resOfficial.provider, 'outlook_official');

      // Stateless sealed token works for same UID (e.g. across Vercel serverless instances) and fails for wrong UID
      const tokenCfg = openSmtpSessionToken(uidB, resOfficial.smtpSessionToken);
      assert.ok(tokenCfg);
      assert.equal(tokenCfg?.user, 'smtp-relay-user');
      assert.equal(tokenCfg?.fromEmail, 'talent@acme.com');
      assert.equal(openSmtpSessionToken('wrong_uid', resOfficial.smtpSessionToken), null);
    }

    // Rejected private SSRF host returns 400
    const badHost = linkUserSmtpCredentials({
      uid: uidA,
      accountType: 'official',
      email: 'talent@acme.com',
      password: 'secret',
      host: '169.254.169.254',
    });
    assert.equal(badHost.ok, false);

    // Public status helper never exposes password
    const publicInfo = getUserLinkedSmtpConfig(uidA);
    assert.deepEqual(publicInfo, {
      linked: true,
      fromEmail: 'recruiter@outlook.com',
      host: 'smtp-mail.outlook.com',
      port: 587,
      accountType: 'personal',
      provider: 'outlook_personal',
    });
    assert.equal('pass' in publicInfo, false);

    // Runtime isolation: user B resolves own linked config, unlinked non-owner user never gets owner_env
    const resolvedB = resolveSmtpConfigForUid(uidB, false);
    assert.equal(resolvedB.configured, true);
    assert.equal(resolvedB.source, 'user_linked');
    assert.equal(resolvedB.host, 'smtp.office365.com');
    assert.equal(resolvedB.fromEmail, 'talent@acme.com');

    // Unlink B from in-memory map, then confirm stateless token still resolves B cleanly (Vercel fallback)
    if (resOfficial.ok) {
      unlinkUserSmtpCredentials(uidB);
      const fromStateless = resolveSmtpConfigForUid(uidB, false, resOfficial.smtpSessionToken);
      assert.equal(fromStateless.configured, true);
      assert.equal(fromStateless.source, 'session_token');
      assert.equal(fromStateless.fromEmail, 'talent@acme.com');
    }

    const unlinkedNonOwner = resolveSmtpConfigForUid('other_external_uid', false);
    assert.equal(unlinkedNonOwner.configured, false);
    assert.equal(unlinkedNonOwner.source, 'none');

    // Unlink cleanly removes credentials
    assert.equal(unlinkUserSmtpCredentials(uidA), true);
    assert.equal(getUserLinkedSmtpConfig(uidA).linked, false);

    // Friendly error mapping for Microsoft 365 & Gmail
    const msErr = mapSmtpConnectionError(
      new Error('535 5.7.139 Authentication unsuccessful, basic authentication is disabled'),
      'smtp.office365.com',
      'talent@acme.com'
    );
    assert.ok(msErr.includes('Authenticated SMTP'));

    // Reply-To support in MIME builder
    const replyMime = decodeBase64UrlToUtf8(
      buildRawMimeEmail({
        toEmail: 'candidate@example.com',
        replyTo: 'talent@acme.com',
        subject: 'Role Note',
        body: 'Hello',
      })
    );
    assert.ok(replyMime.includes('Reply-To: talent@acme.com\r\n'));
  } finally {
    unlinkUserSmtpCredentials(uidA);
    unlinkUserSmtpCredentials(uidB);
  }
});
