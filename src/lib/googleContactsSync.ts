import {
  normalizePhoneNumber,
  type FormattedGoogleContactRow,
} from './whatsappOutreachCore.ts';

export const GOOGLE_CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts';
export const PEOPLE_API_BASE = 'https://people.googleapis.com/v1';
export const PEOPLE_BATCH_CREATE_CHUNK_SIZE = 25;

export type SyncRowAction = 'created' | 'updated' | 'failed';

export interface ContactSyncRowResult {
  phoneValue: string;
  displayName: string;
  action: SyncRowAction;
  resourceName?: string;
  error?: string;
}

export interface GoogleContactsSyncProgress {
  total: number;
  processed: number;
  synced: number;
  created: number;
  updated: number;
  failed: number;
  rowResults: ContactSyncRowResult[];
}

export class GoogleContactsAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'GoogleContactsAuthError';
    this.status = status;
  }
}

export interface GooglePersonPayload {
  resourceName?: string;
  etag?: string;
  names: Array<{ givenName: string; familyName?: string }>;
  phoneNumbers: Array<{ value: string; type: 'mobile' }>;
  biographies: Array<{ value: string; contentType: 'TEXT_PLAIN' }>;
}

export function toGooglePersonPayload(row: FormattedGoogleContactRow): GooglePersonPayload {
  const nameObj = row.familyName.trim()
    ? { givenName: row.givenName, familyName: row.familyName }
    : { givenName: row.givenName };

  return {
    names: [nameObj],
    phoneNumbers: [{ value: row.phoneValue, type: 'mobile' }],
    biographies: [{ value: row.notes, contentType: 'TEXT_PLAIN' }],
  };
}

export function normalizeMatchPhoneKeys(rawPhone: string): string[] {
  const norm = normalizePhoneNumber(rawPhone);
  const digits = norm.normalized || rawPhone.replace(/\D/g, '');
  if (!digits) return [];
  const keys = [digits];
  if (digits.length >= 10) {
    keys.push(digits.slice(-10));
  }
  return [...new Set(keys)];
}

export function chunkArray<T>(items: ReadonlyArray<T>, size: number): T[][] {
  if (size <= 0) return [Array.from(items)];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

interface PeopleConnectionItem {
  resourceName?: string;
  etag?: string;
  names?: Array<{
    displayName?: string;
    givenName?: string;
    familyName?: string;
  }>;
  phoneNumbers?: Array<{ value?: string }>;
  biographies?: Array<{ value?: string }>;
}

interface PeopleConnectionsResponse {
  connections?: PeopleConnectionItem[];
  nextPageToken?: string;
  error?: { message?: string; status?: string; code?: number };
}

interface BatchCreateResponse {
  createdPeople?: Array<{
    person?: { resourceName?: string };
    httpStatusCode?: number;
    status?: { code?: number; message?: string };
  }>;
  error?: { message?: string; status?: string; code?: number };
}

interface SinglePersonResponse {
  resourceName?: string;
  error?: { message?: string; status?: string; code?: number };
}

export interface ExistingContactMatch {
  resourceName: string;
  etag?: string;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { message?: string } };
    if (data?.error?.message) return data.error.message;
  } catch {
    // Ignore JSON parse failure
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchExistingContactsMap(
  accessToken: string,
  fetchImpl: typeof fetch = fetch
): Promise<Map<string, ExistingContactMatch>> {
  const map = new Map<string, ExistingContactMatch>();
  let pageToken = '';
  let pageCount = 0;

  while (pageCount < 5) {
    const url = new URL(`${PEOPLE_API_BASE}/people/me/connections`);
    url.searchParams.set('personFields', 'names,phoneNumbers');
    url.searchParams.set('pageSize', '1000');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (res.status === 401 || res.status === 403) {
      const msg = await parseErrorMessage(
        res,
        'Google Contacts authorization expired or insufficient permissions'
      );
      throw new GoogleContactsAuthError(msg, res.status);
    }

    if (!res.ok) {
      // Non-fatal: continue with create-only path if connections read fails transiently
      break;
    }

    const body = (await res.json()) as PeopleConnectionsResponse;
    for (const person of body.connections || []) {
      if (!person.resourceName) continue;
      for (const phone of person.phoneNumbers || []) {
        if (!phone.value) continue;
        for (const key of normalizeMatchPhoneKeys(phone.value)) {
          if (!map.has(key)) {
            map.set(key, {
              resourceName: person.resourceName,
              etag: person.etag,
            });
          }
        }
      }
    }

    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
    pageCount += 1;
  }

  return map;
}

export async function pushContactsToGoogle(params: {
  rows: ReadonlyArray<FormattedGoogleContactRow>;
  accessToken: string;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: GoogleContactsSyncProgress) => void;
}): Promise<GoogleContactsSyncProgress> {
  const { rows, accessToken, fetchImpl = fetch, onProgress } = params;
  if (!accessToken.trim()) {
    throw new GoogleContactsAuthError('Missing Google Contacts access token. Sign in with Google first.');
  }

  const state: GoogleContactsSyncProgress = {
    total: rows.length,
    processed: 0,
    synced: 0,
    created: 0,
    updated: 0,
    failed: 0,
    rowResults: [],
  };

  if (rows.length === 0) {
    onProgress?.({ ...state, rowResults: [] });
    return state;
  }

  const emitProgress = () => {
    onProgress?.({
      ...state,
      rowResults: [...state.rowResults],
    });
  };

  emitProgress();

  // 1. Lookup existing connections to avoid creating duplicates on re-sync
  const existingMap = await fetchExistingContactsMap(accessToken, fetchImpl);

  const toUpdate: Array<{ row: FormattedGoogleContactRow; match: ExistingContactMatch }> = [];
  const toCreate: FormattedGoogleContactRow[] = [];

  for (const row of rows) {
    let matched: ExistingContactMatch | undefined;
    for (const key of normalizeMatchPhoneKeys(row.phoneValue)) {
      const hit = existingMap.get(key);
      if (hit) {
        matched = hit;
        break;
      }
    }
    if (matched) {
      toUpdate.push({ row, match: matched });
    } else {
      toCreate.push(row);
    }
  }

  // 2. Batch-create new contacts via People API batchCreateContacts (chunks of 25, zero timers)
  const createChunks = chunkArray(toCreate, PEOPLE_BATCH_CREATE_CHUNK_SIZE);
  for (const chunk of createChunks) {
    try {
      const res = await fetchImpl(`${PEOPLE_API_BASE}/people:batchCreateContacts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          contacts: chunk.map((row) => ({
            contactPerson: toGooglePersonPayload(row),
          })),
          readMask: 'names,phoneNumbers',
        }),
      });

      if (res.status === 401 || res.status === 403) {
        const msg = await parseErrorMessage(
          res,
          'Google Contacts session expired or lacks Contacts write permission'
        );
        throw new GoogleContactsAuthError(msg, res.status);
      }

      if (!res.ok) {
        const errMsg = await parseErrorMessage(res, 'Batch contact creation failed');
        for (const row of chunk) {
          state.processed += 1;
          state.failed += 1;
          state.rowResults.push({
            phoneValue: row.phoneValue,
            displayName: row.displayName,
            action: 'failed',
            error: errMsg,
          });
        }
        emitProgress();
        continue;
      }

      const data = (await res.json()) as BatchCreateResponse;
      const createdPeople = data.createdPeople || [];

      chunk.forEach((row, idx) => {
        const item = createdPeople[idx];
        const statusCode = item?.status?.code ?? 0;
        const okHttp = !item?.httpStatusCode || (item.httpStatusCode >= 200 && item.httpStatusCode < 300);

        state.processed += 1;
        if (okHttp && statusCode === 0) {
          state.synced += 1;
          state.created += 1;
          state.rowResults.push({
            phoneValue: row.phoneValue,
            displayName: row.displayName,
            action: 'created',
            resourceName: item?.person?.resourceName,
          });
        } else {
          state.failed += 1;
          state.rowResults.push({
            phoneValue: row.phoneValue,
            displayName: row.displayName,
            action: 'failed',
            error: item?.status?.message || `Rejected by Google People API (status ${statusCode})`,
          });
        }
      });
      emitProgress();
    } catch (err) {
      if (err instanceof GoogleContactsAuthError) {
        throw err;
      }
      const message = err instanceof Error ? err.message : 'Network error during batch create';
      for (const row of chunk) {
        state.processed += 1;
        state.failed += 1;
        state.rowResults.push({
          phoneValue: row.phoneValue,
          displayName: row.displayName,
          action: 'failed',
          error: message,
        });
      }
      emitProgress();
    }
  }

  // 3. Update matched existing contacts cleanly in concurrent groups of 5
  const updateChunks = chunkArray(toUpdate, 5);
  for (const group of updateChunks) {
    await Promise.all(
      group.map(async ({ row, match }) => {
        try {
          const updateUrl = new URL(`${PEOPLE_API_BASE}/${match.resourceName}:updateContact`);
          updateUrl.searchParams.set('updatePersonFields', 'names,phoneNumbers,biographies');

          const payload = {
            resourceName: match.resourceName,
            ...(match.etag ? { etag: match.etag } : {}),
            ...toGooglePersonPayload(row),
          };

          const res = await fetchImpl(updateUrl.toString(), {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          });

          if (res.status === 401 || res.status === 403) {
            const msg = await parseErrorMessage(
              res,
              'Google Contacts session expired or lacks Contacts write permission'
            );
            throw new GoogleContactsAuthError(msg, res.status);
          }

          if (!res.ok) {
            const errMsg = await parseErrorMessage(res, 'Contact update failed');
            state.processed += 1;
            state.failed += 1;
            state.rowResults.push({
              phoneValue: row.phoneValue,
              displayName: row.displayName,
              action: 'failed',
              resourceName: match.resourceName,
              error: errMsg,
            });
            return;
          }

          const body = (await res.json()) as SinglePersonResponse;
          state.processed += 1;
          state.synced += 1;
          state.updated += 1;
          state.rowResults.push({
            phoneValue: row.phoneValue,
            displayName: row.displayName,
            action: 'updated',
            resourceName: body.resourceName || match.resourceName,
          });
        } catch (err) {
          if (err instanceof GoogleContactsAuthError) {
            throw err;
          }
          state.processed += 1;
          state.failed += 1;
          state.rowResults.push({
            phoneValue: row.phoneValue,
            displayName: row.displayName,
            action: 'failed',
            resourceName: match.resourceName,
            error: err instanceof Error ? err.message : 'Network error updating contact',
          });
        }
      })
    );
    emitProgress();
  }

  return state;
}

// ============================================================================
// GOOGLE CONTACTS ORGANIZER (SEARCH / RENAME / DELETE VIA PEOPLE API)
// ============================================================================
export const PEOPLE_BATCH_DELETE_CHUNK_SIZE = 250;
const PEOPLE_RESOURCE_NAME_REGEX = /^people\/[a-zA-Z0-9_.-]+$/;

export interface GoogleContactListItem {
  resourceName: string;
  etag?: string;
  displayName: string;
  givenName: string;
  familyName: string;
  phoneValue: string;
  notes: string;
}

export interface GoogleContactsRenameUpdate {
  resourceName: string;
  etag?: string;
  newDisplayName: string;
}

export interface GoogleContactsRenameResult {
  total: number;
  updated: number;
  failed: number;
  errors: Array<{ resourceName: string; error: string }>;
}

export interface GoogleContactsDeleteResult {
  total: number;
  deleted: number;
  failed: number;
  error?: string;
}

export function isValidPeopleResourceName(resourceName: string): boolean {
  return PEOPLE_RESOURCE_NAME_REGEX.test(resourceName);
}

export function splitDisplayNameIntoParts(displayName: string): {
  givenName: string;
  familyName: string;
} {
  const clean = displayName.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return { givenName: 'Contact', familyName: '' };
  }
  const spaceIdx = clean.indexOf(' ');
  if (spaceIdx === -1) {
    return { givenName: clean, familyName: '' };
  }
  return {
    givenName: clean.slice(0, spaceIdx),
    familyName: clean.slice(spaceIdx + 1).trim(),
  };
}

export async function listGoogleContacts(params: {
  accessToken: string;
  query?: string;
  fetchImpl?: typeof fetch;
}): Promise<GoogleContactListItem[]> {
  const { accessToken, query = '', fetchImpl = fetch } = params;
  if (!accessToken.trim()) {
    throw new GoogleContactsAuthError('Missing Google Contacts access token. Sign in with Google first.');
  }

  const items: GoogleContactListItem[] = [];
  let pageToken = '';
  let pageCount = 0;

  while (pageCount < 10) {
    const url = new URL(`${PEOPLE_API_BASE}/people/me/connections`);
    url.searchParams.set('personFields', 'names,phoneNumbers,biographies');
    url.searchParams.set('pageSize', '1000');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (res.status === 401 || res.status === 403) {
      const msg = await parseErrorMessage(
        res,
        'Google Contacts authorization expired or insufficient permissions'
      );
      throw new GoogleContactsAuthError(msg, res.status);
    }

    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Failed to fetch Google Contacts'));
    }

    const body = (await res.json()) as PeopleConnectionsResponse;
    for (const person of body.connections || []) {
      if (!person.resourceName || !isValidPeopleResourceName(person.resourceName)) continue;

      const primaryName = person.names?.[0];
      const givenName = (primaryName?.givenName || '').trim();
      const familyName = (primaryName?.familyName || '').trim();
      const displayName =
        (primaryName?.displayName || '').trim() ||
        [givenName, familyName].filter(Boolean).join(' ').trim() ||
        'Unnamed Contact';
      const phoneValue = (person.phoneNumbers?.[0]?.value || '').trim();
      const notes = (person.biographies?.[0]?.value || '').trim();

      items.push({
        resourceName: person.resourceName,
        etag: person.etag,
        displayName,
        givenName,
        familyName,
        phoneValue,
        notes,
      });
    }

    if (!body.nextPageToken) break;
    pageToken = body.nextPageToken;
    pageCount += 1;
  }

  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return items;

  return items.filter(
    (item) =>
      item.displayName.toLowerCase().includes(normalizedQuery) ||
      item.phoneValue.toLowerCase().includes(normalizedQuery) ||
      item.notes.toLowerCase().includes(normalizedQuery)
  );
}

export async function renameGoogleContacts(params: {
  updates: ReadonlyArray<GoogleContactsRenameUpdate>;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<GoogleContactsRenameResult> {
  const { updates, accessToken, fetchImpl = fetch } = params;
  if (!accessToken.trim()) {
    throw new GoogleContactsAuthError('Missing Google Contacts access token. Sign in with Google first.');
  }

  const result: GoogleContactsRenameResult = {
    total: updates.length,
    updated: 0,
    failed: 0,
    errors: [],
  };

  const validUpdates = updates.filter((u) => {
    if (!isValidPeopleResourceName(u.resourceName)) {
      result.failed += 1;
      result.errors.push({ resourceName: u.resourceName, error: 'Invalid Google contact identifier.' });
      return false;
    }
    if (!u.newDisplayName.trim()) {
      result.failed += 1;
      result.errors.push({ resourceName: u.resourceName, error: 'Contact name cannot be empty.' });
      return false;
    }
    return true;
  });

  const chunks = chunkArray(validUpdates, 5);
  for (const chunk of chunks) {
    await Promise.all(
      chunk.map(async (item) => {
        const { givenName, familyName } = splitDisplayNameIntoParts(item.newDisplayName);
        const nameObj = familyName ? { givenName, familyName } : { givenName };
        const updateUrl = new URL(`${PEOPLE_API_BASE}/${item.resourceName}:updateContact`);
        updateUrl.searchParams.set('updatePersonFields', 'names');

        const res = await fetchImpl(updateUrl.toString(), {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            resourceName: item.resourceName,
            ...(item.etag ? { etag: item.etag } : {}),
            names: [nameObj],
          }),
        });

        if (res.status === 401 || res.status === 403) {
          const msg = await parseErrorMessage(
            res,
            'Google Contacts session expired or lacks Contacts write permission'
          );
          throw new GoogleContactsAuthError(msg, res.status);
        }

        if (!res.ok) {
          const errMsg = await parseErrorMessage(res, 'Contact rename failed');
          result.failed += 1;
          result.errors.push({ resourceName: item.resourceName, error: errMsg });
          return;
        }

        result.updated += 1;
      })
    );
  }

  return result;
}

export async function deleteGoogleContacts(params: {
  resourceNames: ReadonlyArray<string>;
  accessToken: string;
  fetchImpl?: typeof fetch;
}): Promise<GoogleContactsDeleteResult> {
  const { resourceNames, accessToken, fetchImpl = fetch } = params;
  if (!accessToken.trim()) {
    throw new GoogleContactsAuthError('Missing Google Contacts access token. Sign in with Google first.');
  }

  const validResourceNames = resourceNames.filter((rn) => isValidPeopleResourceName(rn));
  const result: GoogleContactsDeleteResult = {
    total: resourceNames.length,
    deleted: 0,
    failed: resourceNames.length - validResourceNames.length,
  };

  if (validResourceNames.length === 0) {
    return result;
  }

  const chunks = chunkArray(validResourceNames, PEOPLE_BATCH_DELETE_CHUNK_SIZE);
  for (const chunk of chunks) {
    const res = await fetchImpl(`${PEOPLE_API_BASE}/people:batchDeleteContacts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ resourceNames: chunk }),
    });

    if (res.status === 401 || res.status === 403) {
      const msg = await parseErrorMessage(
        res,
        'Google Contacts session expired or lacks Contacts delete permission'
      );
      throw new GoogleContactsAuthError(msg, res.status);
    }

    if (!res.ok) {
      const errMsg = await parseErrorMessage(res, 'Batch contact deletion failed');
      result.failed += chunk.length;
      result.error = errMsg;
      continue;
    }

    result.deleted += chunk.length;
  }

  return result;
}
