/**
 * Phase 0 Dirty Dozen security rule verification specification.
 * Intended to execute against the Firebase Firestore Rules Emulator
 * when `@firebase/rules-unit-testing` is provisioned in CI.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actor: { uid: string; email: string; email_verified: boolean };
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Reject self-approval on create',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a',
    payload: { uid: 'user_a', email: 'a@example.com', fullName: 'Alice', status: 'approved', role: 'member', neverExpires: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Reject neverExpires true on create',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a',
    payload: { uid: 'user_a', email: 'a@example.com', fullName: 'Alice', status: 'pending', role: 'member', neverExpires: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Reject self-assigned admin role',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a',
    payload: { uid: 'user_a', email: 'a@example.com', fullName: 'Alice', status: 'pending', role: 'admin', neverExpires: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Reject shadow field injection',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a',
    payload: { uid: 'user_a', email: 'a@example.com', fullName: 'Alice', status: 'pending', role: 'member', neverExpires: false, isVerified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Reject unverified email account creation',
    actor: { uid: 'user_u', email: 'unverified@example.com', email_verified: false },
    operation: 'create',
    path: 'users/user_u',
    payload: { uid: 'user_u', email: 'unverified@example.com', fullName: 'Unverified', status: 'pending', role: 'member', neverExpires: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Reject cross-user UID spoofing on create',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_b',
    payload: { uid: 'user_b', email: 'a@example.com', fullName: 'Spoof', status: 'pending', role: 'member', neverExpires: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Reject pending user self-approving on update',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'update',
    path: 'users/user_a',
    payload: { status: 'approved', approvedDays: 365 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Reject client-forged createdAt timestamp',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a',
    payload: { uid: 'user_a', email: 'a@example.com', fullName: 'Alice', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Reject cross-user PII document read',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'get',
    path: 'users/user_b',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Reject non-admin list query on users collection',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'list',
    path: 'users',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Reject non-WhatsApp URL in portal settings',
    actor: { uid: 'admin_1', email: 'vijeshkumar.work@gmail.com', email_verified: true },
    operation: 'update',
    path: 'settings/portal',
    payload: { defaultApprovalDays: 14, whatsappGroupUrl: 'https://evil.example/phish', whatsappButtonLabel: 'Join' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Reject attacker writing to admins collection',
    actor: { uid: 'attacker', email: 'vijeshkumar.work@gmail.com', email_verified: false },
    operation: 'create',
    path: 'admins/attacker',
    payload: { uid: 'attacker', email: 'vijeshkumar.work@gmail.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Reject oversized saved JD brief exceeding 25 KB cap',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a/savedJds/brief_1',
    payload: { id: 'brief_1', uid: 'user_a', fileName: 'Huge', jdText: 'x'.repeat(18000), briefMarkdown: 'y'.repeat(8000), byteSize: 26000 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Reject monthly PDF count exceeding 50 or decrementing',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'update',
    path: 'users/user_a/jdUsage/2026-12',
    payload: { uid: 'user_a', monthKey: '2026-12', count: 51 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 15,
    name: 'Reject deleting monthly PDF usage counter',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'delete',
    path: 'users/user_a/jdUsage/2026-12',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 16,
    name: 'Reject cross-user read on storageFolders',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'get',
    path: 'users/user_b/storageFolders/fld_1',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 17,
    name: 'Reject cross-user create spoofing on storageFiles',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_b/storageFiles/fil_1',
    payload: { id: 'fil_1', uid: 'user_b', folderId: '', name: 'Steal.txt', fileType: 'note' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 18,
    name: 'Reject shadow field injection on storageFolders',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a/storageFolders/fld_1',
    payload: { id: 'fld_1', uid: 'user_a', name: 'Work', parentId: '', color: 'blue', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 19,
    name: 'Reject data URI inside storageFiles downloadUrl',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a/storageFiles/fil_2',
    payload: { id: 'fil_2', uid: 'user_a', folderId: '', name: 'blob.pdf', fileType: 'upload', downloadUrl: 'data:application/pdf;base64,JVBERi0=' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 20,
    name: 'Reject oversized note contentText exceeding 25000 chars',
    actor: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    operation: 'create',
    path: 'users/user_a/storageFiles/fil_3',
    payload: { id: 'fil_3', uid: 'user_a', folderId: '', name: 'huge.txt', fileType: 'note', contentText: 'a'.repeat(25001) },
    expected: 'PERMISSION_DENIED',
  },
];
