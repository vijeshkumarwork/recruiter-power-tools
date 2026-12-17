import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BATCH_CAP,
  buildGoogleContactRows,
  DAILY_CAP_HARD_MAX,
  formatMobileContactDisplayName,
  formatPhoneForGoogleContacts,
  formatTodayContactTag,
  generateUniqueContactTagId,
  mergeAndDeduplicateContacts,
  parseContactsFromRawText,
} from '../src/lib/whatsappOutreachCore.ts';
import {
  deleteGoogleContacts,
  GOOGLE_CONTACTS_SCOPE,
  GoogleContactsAuthError,
  listGoogleContacts,
  normalizeMatchPhoneKeys,
  pushContactsToGoogle,
  renameGoogleContacts,
  splitDisplayNameIntoParts,
  toGooglePersonPayload,
  type GoogleContactsSyncProgress,
} from '../src/lib/googleContactsSync.ts';

test('Standalone 120+ row parsing, +91 normalization, and both naming formats', () => {
  const lines: string[] = ['Karthik Menon, 9876543210', 'Karthik Dup, +91 98765-43210'];
  for (let i = 1; i <= 120; i += 1) {
    const tenDigits = `9811${String(100000 + i)}`;
    lines.push(`Candidate ${i} | ${tenDigits}`);
  }
  lines.push('Invalid Person, 12345');

  const parsed = parseContactsFromRawText(lines.join('\n'), 'Bulk Paste');
  const merged = mergeAndDeduplicateContacts([], parsed);

  assert.equal(merged.validContacts.length, 121); // Karthik + 120 numbered candidates
  assert.equal(merged.invalidContacts.length, 1); // 12345 separated
  assert.equal(merged.mergedDuplicatesCount, 1); // Karthik Dup merged

  // Default format: {Prefix} - {Name} - {Role} - {ID}
  assert.equal(
    formatMobileContactDisplayName('Karthik Menon', {
      prefix: 'Temp',
      roleName: 'AI ML Engineer',
      roleId: 'REQ-1042',
    }),
    'Temp - Karthik Menon - AI ML Engineer - REQ-1042'
  );

  // Alternate format: {Prefix} - {Role} - {ID} - {Name}
  assert.equal(
    formatMobileContactDisplayName('Karthik Menon', {
      prefix: 'Temp',
      roleName: 'AI ML Engineer',
      roleId: 'REQ-1042',
      nameOrder: 'role_first',
    }),
    'Temp - AI ML Engineer - REQ-1042 - Karthik Menon'
  );

  assert.equal(formatPhoneForGoogleContacts('9876543210'), '+919876543210');
  assert.deepEqual(normalizeMatchPhoneKeys('+91 98765-43210'), ['919876543210', '9876543210']);
});

test('Google People API payload builder uses exact contacts scope and name/phone/notes mapping', () => {
  assert.equal(GOOGLE_CONTACTS_SCOPE, 'https://www.googleapis.com/auth/contacts');

  const rows = buildGoogleContactRows(
    [
      {
        name: 'Karthik Menon',
        rawPhone: '9876543210',
        normalizedPhone: '919876543210',
        sources: ['Uploaded Sheet.xlsx'],
      },
    ],
    {
      prefix: 'Temp',
      roleName: 'AI ML Engineer',
      roleId: 'REQ-1042',
      nameOrder: 'name_first',
    }
  );

  assert.equal(rows.length, 1);
  const payload = toGooglePersonPayload(rows[0]);
  assert.deepEqual(payload.names, [
    { givenName: 'Temp - Karthik', familyName: 'Menon - AI ML Engineer - REQ-1042' },
  ]);
  assert.deepEqual(payload.phoneNumbers, [{ value: '+919876543210', type: 'mobile' }]);
  assert.equal(payload.biographies[0].contentType, 'TEXT_PLAIN');
  assert.ok(payload.biographies[0].value.includes('REQ-1042'));
});

test('Google People API sync handles 125+ contacts independently of WhatsApp caps (create + update + per-row errors)', async () => {
  const totalCount = 125; // Exceeds DAILY_CAP_HARD_MAX (50) and BATCH_CAP (15)
  assert.ok(totalCount > DAILY_CAP_HARD_MAX && totalCount > BATCH_CAP);

  const candidates = Array.from({ length: totalCount }, (_, i) => {
    const digits = `98765${String(10000 + i)}`;
    return {
      name: i === 0 ? 'Karthik Menon' : `Candidate ${i + 1}`,
      rawPhone: digits,
      normalizedPhone: `91${digits}`,
      sources: ['Bulk List'],
    };
  });

  const rows = buildGoogleContactRows(candidates, {
    prefix: 'Temp',
    roleName: 'AI ML Engineer',
    roleId: 'REQ-1042',
    nameOrder: 'name_first',
  });

  let batchCreateCalls = 0;
  let updateCalls = 0;
  const progressSnapshots: GoogleContactsSyncProgress[] = [];

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    // 1. Existing connection match for Candidate 1 (Karthik Menon) -> should update instead of duplicate create
    if (url.includes('/people/me/connections')) {
      return new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1001',
              etag: '%etag-1001',
              phoneNumbers: [{ value: '+919876510000' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 2. batchCreateContacts for remaining 124 contacts (in chunks of 25 -> 5 batches)
    if (url.endsWith('/people:batchCreateContacts')) {
      batchCreateCalls += 1;
      const parsedBody = JSON.parse(String(init?.body || '{}')) as {
        contacts: Array<unknown>;
      };

      // Simulate 1 per-row rejection on the first batch item 0
      const createdPeople = parsedBody.contacts.map((_, idx) => {
        if (batchCreateCalls === 1 && idx === 0) {
          return {
            httpStatusCode: 400,
            status: { code: 3, message: 'Invalid phone format rejected' },
          };
        }
        return {
          httpStatusCode: 200,
          status: { code: 0 },
          person: { resourceName: `people/new-${batchCreateCalls}-${idx}` },
        };
      });

      return new Response(JSON.stringify({ createdPeople }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // 3. updateContact for matched Karthik Menon
    if (url.includes('people/c1001:updateContact')) {
      updateCalls += 1;
      return new Response(JSON.stringify({ resourceName: 'people/c1001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: { message: 'Unexpected URL' } }), { status: 404 });
  }) as typeof fetch;

  const final = await pushContactsToGoogle({
    rows,
    accessToken: 'fake-oauth-token',
    fetchImpl: mockFetch,
    onProgress: (p) => progressSnapshots.push(p),
  });

  assert.equal(updateCalls, 1);
  assert.equal(batchCreateCalls, 5); // 124 new contacts across chunks of 25
  assert.equal(final.total, 125);
  assert.equal(final.processed, 125);
  assert.equal(final.updated, 1);
  assert.equal(final.created, 123);
  assert.equal(final.failed, 1);
  assert.equal(final.synced, 124);
  assert.ok(progressSnapshots.length >= 2);

  const failedItem = final.rowResults.find((r) => r.action === 'failed');
  assert.ok(failedItem);
  assert.equal(failedItem.error, 'Invalid phone format rejected');
});

test('Google People API sync throws GoogleContactsAuthError on 401 or missing access token', async () => {
  const rows = buildGoogleContactRows(
    [{ name: 'Karthik Menon', rawPhone: '9876543210', normalizedPhone: '919876543210', sources: [] }],
    { prefix: 'Temp', roleName: 'AI ML Engineer', roleId: 'REQ-1042' }
  );

  await assert.rejects(
    () =>
      pushContactsToGoogle({
        rows,
        accessToken: '',
      }),
    GoogleContactsAuthError
  );

  const unauthorizedFetch = (async () =>
    new Response(
      JSON.stringify({ error: { message: 'Request had invalid authentication credentials.' } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  await assert.rejects(
    () =>
      pushContactsToGoogle({
        rows,
        accessToken: 'expired-token',
        fetchImpl: unauthorizedFetch,
      }),
    GoogleContactsAuthError
  );
});

test('XXX - XXX - XXX (Name - Position Title - ID) format with omitPrefix=true', () => {
  const display = formatMobileContactDisplayName('Karthik Menon', {
    prefix: 'Temp',
    roleName: 'AI ML Engineer',
    roleId: 'REQ-1042',
    omitPrefix: true,
  });
  assert.equal(display, 'Karthik Menon - AI ML Engineer - REQ-1042');

  const roleFirstDisplay = formatMobileContactDisplayName('Karthik Menon', {
    prefix: 'Temp',
    roleName: 'AI ML Engineer',
    roleId: 'REQ-1042',
    nameOrder: 'role_first',
    omitPrefix: true,
  });
  assert.equal(roleFirstDisplay, 'AI ML Engineer - REQ-1042 - Karthik Menon');

  const rows = buildGoogleContactRows(
    [
      {
        name: 'Karthik Menon',
        rawPhone: '9876543210',
        normalizedPhone: '919876543210',
        sources: ['Manual List'],
      },
    ],
    {
      prefix: '',
      roleName: 'AI ML Engineer',
      roleId: 'REQ-1042',
      omitPrefix: true,
    }
  );
  assert.equal(rows[0].displayName, 'Karthik Menon - AI ML Engineer - REQ-1042');
  assert.equal(rows[0].givenName, 'Karthik');
  assert.equal(rows[0].familyName, 'Menon - AI ML Engineer - REQ-1042');
  assert.equal(rows[0].notes.includes('Tag:'), false);
  assert.ok(rows[0].notes.includes('Req ID: REQ-1042'));
});

test('Google Contacts organizer helpers filter, rename, and batch delete with 401 handling', async () => {
  assert.deepEqual(splitDisplayNameIntoParts('Karthik Menon - AI ML Engineer - REQ-1042'), {
    givenName: 'Karthik',
    familyName: 'Menon - AI ML Engineer - REQ-1042',
  });

  let patchPayload: unknown = null;
  let deletePayload: unknown = null;

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/people/me/connections')) {
      return new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1',
              etag: '%e1',
              names: [{ displayName: 'Karthik Menon - AI ML Engineer - REQ-1042' }],
              phoneNumbers: [{ value: '+919876543210' }],
              biographies: [{ value: 'Req ID: REQ-1042' }],
            },
            {
              resourceName: 'people/c2',
              etag: '%e2',
              names: [{ displayName: 'Other Contact' }],
              phoneNumbers: [{ value: '+919900000000' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('people/c1:updateContact')) {
      patchPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({ resourceName: 'people/c1' }), { status: 200 });
    }

    if (url.endsWith('/people:batchDeleteContacts')) {
      deletePayload = JSON.parse(String(init?.body || '{}'));
      return new Response('{}', { status: 200 });
    }

    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const filtered = await listGoogleContacts({
    accessToken: 'valid-token',
    query: 'REQ-1042',
    fetchImpl: mockFetch,
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].resourceName, 'people/c1');

  const renameRes = await renameGoogleContacts({
    accessToken: 'valid-token',
    updates: [
      {
        resourceName: 'people/c1',
        etag: '%e1',
        newDisplayName: 'Karthik Menon - AI ML Engineer - REQ-1042-Closed',
      },
    ],
    fetchImpl: mockFetch,
  });
  assert.equal(renameRes.updated, 1);
  assert.deepEqual(patchPayload, {
    resourceName: 'people/c1',
    etag: '%e1',
    names: [{ givenName: 'Karthik', familyName: 'Menon - AI ML Engineer - REQ-1042-Closed' }],
  });

  const delRes = await deleteGoogleContacts({
    accessToken: 'valid-token',
    resourceNames: ['people/c1'],
    fetchImpl: mockFetch,
  });
  assert.equal(delRes.deleted, 1);
  assert.deepEqual(deletePayload, { resourceNames: ['people/c1'] });

  const unauthorizedFetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'Token expired' } }), { status: 401 })) as typeof fetch;

  await assert.rejects(
    () => listGoogleContacts({ accessToken: 'expired', fetchImpl: unauthorizedFetch }),
    GoogleContactsAuthError
  );
  await assert.rejects(
    () => deleteGoogleContacts({ accessToken: 'expired', resourceNames: ['people/c1'], fetchImpl: unauthorizedFetch }),
    GoogleContactsAuthError
  );
});

test('Date tag and Unique ID generators produce clean WhatsApp-searchable tags', () => {
  assert.equal(formatTodayContactTag(new Date(2026, 11, 16)), '16Dec2026');
  assert.equal(formatTodayContactTag(new Date(2026, 0, 5)), '05Jan2026');

  const uniqueId = generateUniqueContactTagId();
  assert.match(uniqueId, /^ID-\d{4}$/);

  const display = formatMobileContactDisplayName('Karthik Menon', {
    prefix: '',
    roleName: 'AI ML Engineer',
    roleId: formatTodayContactTag(new Date(2026, 11, 16)),
    omitPrefix: true,
  });
  assert.equal(display, 'Karthik Menon - AI ML Engineer - 16Dec2026');
});
