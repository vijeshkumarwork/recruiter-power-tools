import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import {
  BATCH_CAP,
  buildWhatsAppCloudPayload,
  buildWhatsAppDeepLink,
  canStartPacedSend,
  checkMessageCompliance,
  clampDailyCap,
  COOLDOWN_MAX_SEC,
  COOLDOWN_MIN_SEC,
  DAILY_CAP_DEFAULT,
  DAILY_CAP_HARD_MAX,
  formatMobileContactDisplayName,
  formatPhoneForGoogleContacts,
  generateGoogleContactsCsv,
  generateGoogleContactsVCard,
  generateWhatsAppCloudDispatchCsv,
  getRandomPerSendCooldownSec,
  GOOGLE_CONTACTS_CSV_HEADERS,
  isQuietHours,
  MAX_COMPLIANCE_STRIKES,
  mergeAndDeduplicateContacts,
  normalizePhoneNumber,
  parseContactsFromRawText,
  resolveSpintax,
} from '../src/lib/whatsappOutreachCore.ts';
import {
  computeMetaAppSecretProof,
  fetchWhatsAppCloudTemplates,
  getUserLinkedWhatsAppConfig,
  getWhatsAppCloudStatus,
  hasUserLinkedWhatsAppCredentials,
  isAuthorizedForOwnerServerRelays,
  linkUserWhatsAppCredentials,
  parseOutreachFiles,
  resolveWhatsAppCloudConfigForUid,
  runComplianceCheckWithOptionalOllama,
  sendWhatsAppCloudMessage,
  unlinkUserWhatsAppCredentials,
} from '../server/whatsappOutreachBrain.ts';

test('Phone normalization defaults 10-digit Indian numbers to 91XXXXXXXXXX and flags invalid numbers', () => {
  assert.deepEqual(normalizePhoneNumber('9876543210'), {
    valid: true,
    normalized: '919876543210',
  });

  assert.deepEqual(normalizePhoneNumber('09876543210'), {
    valid: true,
    normalized: '919876543210',
  });

  assert.deepEqual(normalizePhoneNumber('+91 98765-43210'), {
    valid: true,
    normalized: '919876543210',
  });

  assert.deepEqual(normalizePhoneNumber('+1 (415) 555-2671'), {
    valid: true,
    normalized: '14155552671',
  });

  // Invalid / non-WhatsApp numbers
  assert.equal(normalizePhoneNumber('12345').valid, false);
  assert.equal(normalizePhoneNumber('9999999999').valid, false);
  assert.equal(normalizePhoneNumber('1234567890').valid, false);
  assert.equal(normalizePhoneNumber('0112345678').valid, false);
  assert.equal(normalizePhoneNumber('+91 2245678901').valid, false);
});

test('Multi-source parsing (CSV, XLSX, PDF, raw text), deduplication, and non-WhatsApp separation', async () => {
  // 1. Raw text
  const rawContacts = parseContactsFromRawText(
    'Aarav Sharma, 9876543210\nBad Lead, 12345\nAarav, +91 98765-43210',
    'Pasted Text'
  );

  // 2. CSV upload buffer
  const csvBuffer = Buffer.from(
    'Name,Phone\nMeera Nair,9123456789\nAarav Sharma,+91 9876543210\nInvalid Contact,9999999999\n',
    'utf8'
  );

  // 3. XLSX upload buffer
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Candidates');
  sheet.addRow(['Candidate Name', 'WhatsApp Number']);
  sheet.addRow(['Vikram Rao', '9811223344']);
  sheet.addRow(['Meera Nair', '+91 91234-56789']); // duplicate of CSV
  const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

  // 4. PDF resume buffer
  const doc = new jsPDF();
  doc.text('Priya Menon', 15, 20);
  doc.text('Mobile: +91 9988776655 | Bengaluru', 15, 30);
  const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

  const fileResult = await parseOutreachFiles([
    { filename: 'leads.csv', mimetype: 'text/csv', buffer: csvBuffer },
    {
      filename: 'shortlist.xlsx',
      mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: xlsxBuffer,
    },
    { filename: 'Priya_Resume.pdf', mimetype: 'application/pdf', buffer: pdfBuffer },
  ]);

  const rawMerged = mergeAndDeduplicateContacts([], rawContacts);
  const combined = mergeAndDeduplicateContacts(
    [...rawMerged.validContacts, ...rawMerged.invalidContacts],
    [...fileResult.validContacts, ...fileResult.invalidContacts]
  );

  const phones = combined.validContacts.map((c) => c.normalizedPhone).sort();
  assert.deepEqual(phones, [
    '919123456789',
    '919811223344',
    '919876543210',
    '919988776655',
  ]);
  assert.equal(combined.invalidContacts.length, 2); // 12345 and 9999999999
  assert.equal(rawMerged.mergedDuplicatesCount, 1); // Aarav duplicated in raw text
  assert.equal(fileResult.mergedDuplicatesCount, 1); // Meera duplicated between CSV & XLSX
  assert.equal(combined.mergedDuplicatesCount, 1); // Aarav duplicated between raw text & CSV
});

test('Spintax resolution and official wa.me link generation', () => {
  const template = 'Hi {FirstName}, {hope you are well|quick note} about a {GenAI|LLM} role.';
  const v0 = resolveSpintax(template, 'Aarav', 0);
  const v1 = resolveSpintax(template, 'Aarav', 1);

  assert.equal(v0, 'Hi Aarav, hope you are well about a LLM role.');
  assert.equal(v1, 'Hi Aarav, quick note about a GenAI role.');

  const noName = resolveSpintax(template, '', 0);
  const genericName = resolveSpintax(template, 'there', 0);
  assert.equal(noName, 'Hi, hope you are well about a LLM role.');
  assert.equal(genericName, 'Hi, hope you are well about a LLM role.');

  const link = buildWhatsAppDeepLink('919876543210', v0);
  assert.ok(link.startsWith('https://wa.me/919876543210?text='));
  assert.equal(decodeURIComponent(link.split('?text=')[1]), v0);
});

test('Compliance check blocks abuse, scams, phishing links, spam, and triggers 3-strike lockout', async () => {
  // Severe abuse
  const abuse = checkMessageCompliance('You are an idiot, fuck off right now.');
  assert.equal(abuse.approved, false);
  assert.equal(abuse.severity, 'severe');

  // Fee-for-job scam
  const feeScam = checkMessageCompliance('Pay a registration fee of 500 to confirm your job slot.');
  assert.equal(feeScam.approved, false);
  assert.equal(feeScam.severity, 'severe');

  // Phishing shortened URL
  const phishing = checkMessageCompliance('Hi Aarav, apply urgently via https://bit.ly/3xFakeJob');
  assert.equal(phishing.approved, false);
  assert.equal(phishing.severity, 'severe');

  // Unprofessional ALL CAPS spam warning
  const caps = checkMessageCompliance('URGENT APPLY NOW GUARANTEED JOB OFFER CALL IMMEDIATELY');
  assert.equal(caps.approved, false);
  assert.equal(caps.severity, 'warning');

  // Clean recruiting message
  const clean = await runComplianceCheckWithOptionalOllama(
    'Hi Aarav, quick message regarding a Senior Generative AI Engineer opening in Bengaluru. Would you be open to a brief 5-minute chat this week?'
  );
  assert.equal(clean.approved, true);
  assert.equal(clean.severity, 'none');

  // 3-strike lockout enforcement
  let strikes = 0;
  for (const msg of ['fuck this', 'pay registration fee', 'send otp now']) {
    const r = checkMessageCompliance(msg);
    if (!r.approved && r.severity === 'severe') strikes += 1;
  }
  assert.equal(strikes, MAX_COMPLIANCE_STRIKES);
  const gateLocked = canStartPacedSend({
    moduleLocked: strikes >= MAX_COMPLIANCE_STRIKES,
    complianceCleared: true,
    whatsappWebConfirmed: true,
    checkedValidCount: 5,
    sentToday: 0,
    dailyCap: DAILY_CAP_DEFAULT,
    quietHoursActive: false,
    quietHoursOverride: false,
    batchCooldownRemainingSec: 0,
  });
  assert.equal(gateLocked.allowed, false);
});

test('Pre-flight gating, daily/batch caps, randomized 18-35s cooldown, and quiet hours (9 PM - 8:30 AM)', () => {
  // Cannot send without compliance cleared
  assert.equal(
    canStartPacedSend({
      moduleLocked: false,
      complianceCleared: false,
      whatsappWebConfirmed: true,
      checkedValidCount: 3,
      sentToday: 0,
      dailyCap: DAILY_CAP_DEFAULT,
      quietHoursActive: false,
      quietHoursOverride: false,
      batchCooldownRemainingSec: 0,
    }).allowed,
    false
  );

  // Cannot send without WhatsApp Web confirmation
  assert.equal(
    canStartPacedSend({
      moduleLocked: false,
      complianceCleared: true,
      whatsappWebConfirmed: false,
      checkedValidCount: 3,
      sentToday: 0,
      dailyCap: DAILY_CAP_DEFAULT,
      quietHoursActive: false,
      quietHoursOverride: false,
      batchCooldownRemainingSec: 0,
    }).allowed,
    false
  );

  // Daily cap clamping (default 40, hard max 50)
  assert.equal(clampDailyCap(40), 40);
  assert.equal(clampDailyCap(120), DAILY_CAP_HARD_MAX);
  assert.equal(clampDailyCap(0), 1);
  assert.equal(BATCH_CAP, 15);

  // Daily cap reached blocks send
  assert.equal(
    canStartPacedSend({
      moduleLocked: false,
      complianceCleared: true,
      whatsappWebConfirmed: true,
      checkedValidCount: 3,
      sentToday: 50,
      dailyCap: 50,
      quietHoursActive: false,
      quietHoursOverride: false,
      batchCooldownRemainingSec: 0,
    }).allowed,
    false
  );

  // Batch cooldown blocks send
  assert.equal(
    canStartPacedSend({
      moduleLocked: false,
      complianceCleared: true,
      whatsappWebConfirmed: true,
      checkedValidCount: 3,
      sentToday: 15,
      dailyCap: 40,
      quietHoursActive: false,
      quietHoursOverride: false,
      batchCooldownRemainingSec: 540,
    }).allowed,
    false
  );

  // Randomized per-send cooldown strictly within 18-35s
  for (let i = 0; i < 25; i += 1) {
    const cd = getRandomPerSendCooldownSec();
    assert.ok(cd >= COOLDOWN_MIN_SEC && cd <= COOLDOWN_MAX_SEC);
  }

  // Quiet hours: 9:00 PM - 8:30 AM
  assert.equal(isQuietHours(new Date(2026, 11, 14, 21, 0)), true);
  assert.equal(isQuietHours(new Date(2026, 11, 14, 23, 30)), true);
  assert.equal(isQuietHours(new Date(2026, 11, 14, 7, 45)), true);
  assert.equal(isQuietHours(new Date(2026, 11, 14, 8, 29)), true);
  assert.equal(isQuietHours(new Date(2026, 11, 14, 8, 30)), false);
  assert.equal(isQuietHours(new Date(2026, 11, 14, 14, 0)), false);

  // Quiet hours blocks send unless explicitly overridden
  assert.equal(
    canStartPacedSend({
      moduleLocked: false,
      complianceCleared: true,
      whatsappWebConfirmed: true,
      checkedValidCount: 3,
      sentToday: 0,
      dailyCap: 40,
      quietHoursActive: true,
      quietHoursOverride: false,
      batchCooldownRemainingSec: 0,
    }).allowed,
    false
  );

  // Allowed when all pre-flight gates pass
  assert.equal(
    canStartPacedSend({
      moduleLocked: false,
      complianceCleared: true,
      whatsappWebConfirmed: true,
      checkedValidCount: 3,
      sentToday: 10,
      dailyCap: 40,
      quietHoursActive: false,
      quietHoursOverride: false,
      batchCooldownRemainingSec: 0,
    }).allowed,
    true
  );
});

test('Mobile Contact Tag naming format and +91 phone normalization for Google Contacts', () => {
  // Default (name_first): keeps candidate name visible on narrow phone screens while searchable by REQ ID
  const defaultNameFirst = formatMobileContactDisplayName('Karthik Menon', {
    prefix: 'Temp',
    roleName: 'AI ML Engineer',
    roleId: 'REQ-1042',
  });
  assert.equal(defaultNameFirst, 'Temp - Karthik Menon - AI ML Engineer - REQ-1042');

  // Optional role_first preset
  const roleFirst = formatMobileContactDisplayName('Karthik Menon', {
    prefix: 'Temp',
    roleName: 'AI ML Engineer',
    roleId: 'REQ-1042',
    nameOrder: 'role_first',
  });
  assert.equal(roleFirst, 'Temp - AI ML Engineer - REQ-1042 - Karthik Menon');

  // Blank prefix falls back to Temp
  const fallbackPrefix = formatMobileContactDisplayName('Divya Krishnan', {
    prefix: '  ',
    roleName: 'Staff Backend Engineer',
    roleId: 'REQ-2099',
  });
  assert.equal(fallbackPrefix, 'Temp - Divya Krishnan - Staff Backend Engineer - REQ-2099');

  // Phone normalization adds +91 to 10-digit Indian numbers and + to international numbers
  assert.equal(formatPhoneForGoogleContacts('9876543210'), '+919876543210');
  assert.equal(formatPhoneForGoogleContacts('09876543210'), '+919876543210');
  assert.equal(formatPhoneForGoogleContacts('+91 98765-43210'), '+919876543210');
  assert.equal(formatPhoneForGoogleContacts('+1 (415) 555-2671'), '+14155552671');
  assert.equal(formatPhoneForGoogleContacts('12345'), null);
});

test('Google Contacts CSV and vCard export handle 100+ batches synchronously with zero timers or rate-limit blocks', () => {
  const totalCandidates = 125; // Exceeds DAILY_CAP_HARD_MAX (50) and BATCH_CAP (15)
  const batchContacts = Array.from({ length: totalCandidates }, (_, i) => {
    const rawNum = `98765${String(10000 + i)}`;
    return {
      name: i === 0 ? 'Karthik Menon' : `Candidate ${i + 1}`,
      rawPhone: rawNum,
      normalizedPhone: `91${rawNum}`,
      sources: [i % 2 === 0 ? 'Uploaded Sheet.xlsx' : 'Pasted Text'],
    };
  });

  // Add a duplicate phone entry and an invalid short phone to confirm export skips/dedups cleanly
  batchContacts.push({
    name: 'Karthik Duplicate',
    rawPhone: '+91 98765-10000',
    normalizedPhone: '919876510000',
    sources: ['Duplicate.csv'],
  });
  batchContacts.push({
    name: 'Invalid Lead',
    rawPhone: '12345',
    normalizedPhone: '12345',
    sources: ['Bad Row'],
  });

  const config = {
    prefix: 'Temp',
    roleName: 'AI ML Engineer',
    roleId: 'REQ-1042',
  };

  const csvResult = generateGoogleContactsCsv(batchContacts, config);
  assert.equal(csvResult.rows.length, totalCandidates);

  const csvLines = csvResult.csvContent.split('\r\n');
  assert.equal(csvLines.length, totalCandidates + 1); // header + 125 rows
  assert.equal(
    csvLines[0],
    GOOGLE_CONTACTS_CSV_HEADERS.join(',')
  );
  assert.equal(
    csvLines[0],
    'Name,Given Name,Family Name,Phone 1 - Type,Phone 1 - Value,Notes'
  );

  // First contact row matches exact naming rule + Mobile + +91 phone + Role/Req Notes
  assert.equal(
    csvLines[1],
    'Temp - Karthik Menon - AI ML Engineer - REQ-1042,Temp - Karthik,Menon - AI ML Engineer - REQ-1042,Mobile,+919876510000,Role: AI ML Engineer | Req ID: REQ-1042 | Tag: Temp | Candidate: Karthik Menon | Source: Uploaded Sheet.xlsx'
  );

  // Ensure CSV output never triggers wa.me links or automated sends
  assert.equal(csvResult.csvContent.includes('wa.me'), false);

  // Verify vCard (.vcf) export for the same 125-contact batch
  const vcfResult = generateGoogleContactsVCard(batchContacts, config);
  assert.equal(vcfResult.rows.length, totalCandidates);
  const beginCount = (vcfResult.vcfContent.match(/BEGIN:VCARD/g) || []).length;
  const endCount = (vcfResult.vcfContent.match(/END:VCARD/g) || []).length;
  assert.equal(beginCount, totalCandidates);
  assert.equal(endCount, totalCandidates);
  assert.ok(vcfResult.vcfContent.includes('FN:Temp - Karthik Menon - AI ML Engineer - REQ-1042'));
  assert.ok(vcfResult.vcfContent.includes('TEL;TYPE=CELL:+919876510000'));
  assert.ok(vcfResult.vcfContent.includes('CATEGORIES:Temp,REQ-1042'));
  assert.equal(vcfResult.vcfContent.includes('wa.me'), false);
});

test('Official WhatsApp Cloud API payload builder supports Approved Templates and 24h Session Text', () => {
  // 1. Approved Meta template with {FirstName} and {FullName} parameter substitution
  const tplBuilt = buildWhatsAppCloudPayload({
    toPhoneDigits: '9876543210',
    candidateName: 'Aarav Sharma',
    firstName: 'Aarav',
    messageType: 'template',
    template: {
      templateName: 'Recruiter_Job_Alert',
      languageCode: 'en_US',
      bodyParams: ['{FirstName}', 'Staff Backend Engineer ({FullName})'],
    },
  });

  assert.equal(tplBuilt.ok, true);
  if (tplBuilt.ok) {
    assert.equal(tplBuilt.payload.messaging_product, 'whatsapp');
    assert.equal(tplBuilt.payload.to, '919876543210');
    assert.equal(tplBuilt.payload.type, 'template');
    const tplObj = tplBuilt.payload.template as {
      name: string;
      language: { code: string };
      components: Array<{ type: string; parameters: Array<{ type: string; text: string }> }>;
    };
    assert.equal(tplObj.name, 'recruiter_job_alert');
    assert.equal(tplObj.language.code, 'en_US');
    assert.equal(tplObj.components[0].parameters[0].text, 'Aarav');
    assert.equal(tplObj.components[0].parameters[1].text, 'Staff Backend Engineer (Aarav Sharma)');
  }

  // 2. Invalid template name blocked
  const badTpl = buildWhatsAppCloudPayload({
    toPhoneDigits: '9876543210',
    candidateName: 'Aarav',
    firstName: 'Aarav',
    messageType: 'template',
    template: {
      templateName: 'Invalid Template Name!',
      languageCode: 'en',
      bodyParams: [],
    },
  });
  assert.equal(badTpl.ok, false);

  // 3. 24h Session text payload
  const txtBuilt = buildWhatsAppCloudPayload({
    toPhoneDigits: '+91 91234-56789',
    candidateName: 'Meera Nair',
    firstName: 'Meera',
    messageType: 'text',
    textBody: 'Hi Meera, following up on our call earlier today.',
  });
  assert.equal(txtBuilt.ok, true);
  if (txtBuilt.ok) {
    assert.equal(txtBuilt.payload.to, '919123456789');
    assert.equal(txtBuilt.payload.type, 'text');
  }

  // 4. CSV report formatting
  const csv = generateWhatsAppCloudDispatchCsv([
    {
      candidateId: '919876543210',
      name: 'Aarav Sharma',
      phone: '919876543210',
      status: 'sent',
      messageId: 'wamid.HBgMOTE5ODc2NTQzMjEw',
      detail: 'Accepted by Meta Cloud API',
      timestamp: '2026-12-15T10:00:00.000Z',
    },
  ]);
  assert.ok(csv.includes('Candidate Name,Phone,Status,Message ID,Detail,Timestamp'));
  assert.ok(csv.includes('+919876543210,sent,wamid.HBgMOTE5ODc2NTQzMjEw'));
});

test('Official WhatsApp Cloud API server status, templates, compliance block, and dispatch handling', async () => {
  const prevToken = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
  const prevPhoneId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
  const prevWabaId = process.env.WHATSAPP_CLOUD_WABA_ID;

  try {
    // 1. Unconfigured status
    delete process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
    delete process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_CLOUD_WABA_ID;
    const unconfigured = await getWhatsAppCloudStatus(false);
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.phoneNumberIdPreview, null);

    // 2. Configured status with mocked Graph API probe (ensuring token is never returned)
    process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = 'secret_meta_token_value';
    process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = '123456789012345';
    process.env.WHATSAPP_CLOUD_WABA_ID = '987654321098765';

    const status = await getWhatsAppCloudStatus(true, (async (url: string | URL | Request, init?: RequestInit) => {
      assert.ok(String(url).startsWith('https://graph.facebook.com/v21.0/123456789012345'));
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers.Authorization, 'Bearer secret_meta_token_value');
      return new Response(
        JSON.stringify({
          display_phone_number: '+91 99000 11223',
          verified_name: 'Recruiter Powertools Desk',
          quality_rating: 'GREEN',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch);

    assert.equal(status.configured, true);
    assert.equal(status.phoneNumberIdPreview, '••••2345');
    assert.equal(status.verifiedName, 'Recruiter Powertools Desk');
    assert.equal(JSON.stringify(status).includes('secret_meta_token_value'), false);

    // 3. Compliance block prevents calling Graph API when unsafe text is sent
    let graphCalled = false;
    const blockedSend = await sendWhatsAppCloudMessage(
      {
        toPhoneDigits: '9876543210',
        candidateName: 'Aarav',
        firstName: 'Aarav',
        messageType: 'text',
        textBody: 'Send your OTP and bank account number right now to pay a registration fee.',
      },
      (async () => {
        graphCalled = true;
        return new Response('{}', { status: 200 });
      }) as typeof fetch
    );
    assert.equal(blockedSend.ok, false);
    assert.equal(graphCalled, false);

    // 4. Successful send via mocked Graph API
    const okSend = await sendWhatsAppCloudMessage(
      {
        toPhoneDigits: '9876543210',
        candidateName: 'Aarav Sharma',
        firstName: 'Aarav',
        messageType: 'template',
        template: {
          templateName: 'recruiter_intro',
          languageCode: 'en',
          bodyParams: ['{FirstName}'],
        },
      },
      (async (url: string | URL | Request, init?: RequestInit) => {
        assert.equal(String(url), 'https://graph.facebook.com/v21.0/123456789012345/messages');
        const body = JSON.parse(String(init?.body || '{}')) as { to?: string; template?: { name?: string } };
        assert.equal(body.to, '919876543210');
        assert.equal(body.template?.name, 'recruiter_intro');
        return new Response(
          JSON.stringify({ messages: [{ id: 'wamid.test12345' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch
    );
    assert.equal(okSend.ok, true);
    if (okSend.ok) {
      assert.equal(okSend.messageId, 'wamid.test12345');
      assert.equal(okSend.toPhone, '919876543210');
    }

    // 5. Meta error code mapping (131030 test allowlist error)
    const allowlistErr = await sendWhatsAppCloudMessage(
      {
        toPhoneDigits: '9876543210',
        candidateName: 'Aarav',
        firstName: 'Aarav',
        messageType: 'template',
        template: { templateName: 'hello_world', languageCode: 'en_US', bodyParams: [] },
      },
      (async () =>
        new Response(
          JSON.stringify({ error: { code: 131030, message: 'Recipient phone number not in allowed list' } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch
    );
    assert.equal(allowlistErr.ok, false);
    if (!allowlistErr.ok) {
      assert.ok(allowlistErr.error.includes('131030'));
    }

    // 6. Template listing
    const tplRes = await fetchWhatsAppCloudTemplates((async (url: string | URL | Request) => {
      assert.ok(String(url).includes('/987654321098765/message_templates'));
      return new Response(
        JSON.stringify({
          data: [
            {
              name: 'candidate_intro',
              language: 'en',
              status: 'APPROVED',
              category: 'UTILITY',
              components: [{ type: 'BODY', text: 'Hi {{1}}, are you open to a {{2}} role?' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch);
    assert.equal(tplRes.ok, true);
    if (tplRes.ok) {
      assert.equal(tplRes.templates.length, 1);
      assert.equal(tplRes.templates[0].name, 'candidate_intro');
      assert.equal(tplRes.templates[0].placeholderCount, 2);
    }
  } finally {
    if (prevToken === undefined) delete process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
    else process.env.WHATSAPP_CLOUD_ACCESS_TOKEN = prevToken;
    if (prevPhoneId === undefined) delete process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
    else process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID = prevPhoneId;
    if (prevWabaId === undefined) delete process.env.WHATSAPP_CLOUD_WABA_ID;
    else process.env.WHATSAPP_CLOUD_WABA_ID = prevWabaId;
  }
});

test('Owner server relay authorization protects owner SMTP and WhatsApp Cloud API from external users', async () => {
  const prevAdmins = process.env.ADMIN_EMAILS;
  const prevUids = process.env.SERVER_RELAY_ALLOWED_UIDS;

  try {
    delete process.env.ADMIN_EMAILS;
    delete process.env.SERVER_RELAY_ALLOWED_UIDS;

    // 1. Bootstrap owner email allowed immediately
    assert.equal(
      await isAuthorizedForOwnerServerRelays({
        uid: 'owner_uid',
        email: 'vijeshkumar.work@gmail.com',
        idToken: 'fake-token',
      }),
      true
    );

    // 2. External non-admin user blocked when Firestore /admins/{uid} returns 404
    assert.equal(
      await isAuthorizedForOwnerServerRelays(
        {
          uid: 'external_user_123',
          email: 'recruiter@othercompany.com',
          idToken: 'fake-token',
        },
        (async () => new Response('{}', { status: 404 })) as typeof fetch
      ),
      false
    );

    // 3. Promoted Firestore admin allowed when /admins/{uid} exists
    assert.equal(
      await isAuthorizedForOwnerServerRelays(
        {
          uid: 'promoted_admin_uid',
          email: 'lead@company.com',
          idToken: 'fake-token',
        },
        (async (url: string | URL | Request) => {
          assert.ok(String(url).includes('/documents/admins/promoted_admin_uid'));
          return new Response('{"name":"admins/promoted_admin_uid"}', { status: 200 });
        }) as typeof fetch
      ),
      true
    );

    // 4. Explicit UID allowlist works
    process.env.SERVER_RELAY_ALLOWED_UIDS = 'trusted_uid_1, trusted_uid_2';
    assert.equal(
      await isAuthorizedForOwnerServerRelays({
        uid: 'trusted_uid_2',
        email: 'teammate@company.com',
        idToken: 'fake-token',
      }),
      true
    );
  } finally {
    if (prevAdmins === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = prevAdmins;
    if (prevUids === undefined) delete process.env.SERVER_RELAY_ALLOWED_UIDS;
    else process.env.SERVER_RELAY_ALLOWED_UIDS = prevUids;
  }
});

test('User-linked WhatsApp Business API credentials encrypt per UID, compute appsecret_proof, and isolate from owner env', async () => {
  const uidA = 'recruiter_uid_A';
  const uidB = 'recruiter_uid_B';

  try {
    // 1. Rejects malformed Phone Number ID
    const badPhone = await linkUserWhatsAppCredentials(uidA, {
      phoneNumberId: 'not-numeric',
      wabaId: '987654321098',
      accessToken: 'EAA_test_valid_length_token_123456',
      appSecret: 'app_secret_test_12345',
    });
    assert.equal(badPhone.ok, false);

    // 2. Verifies Phone Number ID + WABA ID + Permanent Token + App Secret (appsecret_proof)
    const expectedProof = computeMetaAppSecretProof(
      'EAA_recruiter_token_987654321',
      'my_meta_app_secret_abc'
    );
    assert.ok(expectedProof && /^[a-f0-9]{64}$/.test(expectedProof));

    const calledUrls: string[] = [];
    const linked = await linkUserWhatsAppCredentials(
      uidA,
      {
        phoneNumberId: '555666777888999',
        wabaId: '111222333444555',
        accessToken: 'EAA_recruiter_token_987654321',
        appSecret: 'my_meta_app_secret_abc',
      },
      (async (url: string | URL | Request) => {
        const u = String(url);
        calledUrls.push(u);
        assert.ok(u.includes(`appsecret_proof=${expectedProof}`));
        if (u.includes('/555666777888999')) {
          return new Response(
            JSON.stringify({
              display_phone_number: '+91 98000 11223',
              verified_name: 'Hiring Desk Co',
              quality_rating: 'GREEN',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ id: '111222333444555', name: 'Hiring Desk WABA' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch
    );

    assert.equal(linked.ok, true);
    if (linked.ok) {
      assert.equal(linked.status.userLinked, true);
      assert.equal(linked.status.source, 'user_linked');
      assert.equal(linked.status.phoneNumberIdPreview, '••••8999');
      assert.equal(JSON.stringify(linked.status).includes('EAA_recruiter_token'), false);
      assert.equal(JSON.stringify(linked.status).includes('my_meta_app_secret'), false);
    }
    assert.equal(calledUrls.length, 2);

    // 3. Vault resolves uidA's own config, while uidB stays isolated and blocked from owner fallback
    assert.equal(hasUserLinkedWhatsAppCredentials(uidA), true);
    assert.equal(hasUserLinkedWhatsAppCredentials(uidB), false);

    const cfgA = getUserLinkedWhatsAppConfig(uidA);
    assert.ok(cfgA);
    assert.equal(cfgA?.phoneNumberId, '555666777888999');
    assert.equal(cfgA?.wabaId, '111222333444555');

    const resolvedB = await resolveWhatsAppCloudConfigForUid(
      { uid: uidB, email: 'other@company.com', idToken: 'tok' },
      (async () => new Response('{}', { status: 404 })) as typeof fetch
    );
    assert.equal(resolvedB.ok, false);

    // 4. Unlink wipes uidA cleanly
    unlinkUserWhatsAppCredentials(uidA);
    assert.equal(hasUserLinkedWhatsAppCredentials(uidA), false);
    assert.equal(getUserLinkedWhatsAppConfig(uidA), null);
  } finally {
    unlinkUserWhatsAppCredentials(uidA);
    unlinkUserWhatsAppCredentials(uidB);
  }
});

