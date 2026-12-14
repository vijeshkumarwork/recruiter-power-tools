import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import {
  BATCH_CAP,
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
  parseOutreachFiles,
  runComplianceCheckWithOptionalOllama,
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
