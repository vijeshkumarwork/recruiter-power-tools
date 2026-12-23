import crypto from 'crypto';
import { getBrainStatus } from './brainEngine.ts';

export type IntakeQueueSource = 'email' | 'whatsapp' | 'webhook' | 'storage_upload';
export type IntakeQueueStatus = 'queued' | 'processing' | 'dispatched' | 'duplicate' | 'failed';
export type IntakeQueueTag = 'Queue' | 'Processing' | 'Processed' | 'Duplicate';

export interface IntakeQueueItem {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  hash: string;
  folder: string;
  source: IntakeQueueSource;
  tag: IntakeQueueTag;
  status: IntakeQueueStatus;
  queuedAt: string;
  dispatchedAt?: string;
  completedAt?: string;
  note?: string;
}

export interface IntakeQueueSnapshot {
  enabled: boolean;
  maxInFlight: number;
  inFlight: number;
  waiting: number;
  dispatched: number;
  duplicates: number;
  failed: number;
  total: number;
  updatedAt: string;
  items: IntakeQueueItem[];
}

export interface EnqueueIntakeInput {
  fileName: string;
  mimeType?: string;
  sizeBytes?: number;
  hash?: string;
  folder?: string;
  source?: IntakeQueueSource;
}

const MAX_TOTAL_ITEMS = 400;
const MAX_RETURNED_ITEMS = 100;
const AUTO_TRANSMIT_MS = 1200;

function getDefaultMaxInFlight(): number {
  const status = getBrainStatus();
  return status.groqConfigured || status.openrouterConfigured ? 2 : 5;
}

let enabled = true;
let maxInFlight = getDefaultMaxInFlight();
let updatedAt = new Date().toISOString();
const items: IntakeQueueItem[] = [];
const activeTimers = new Map<string, NodeJS.Timeout>();
let pumpTimer: NodeJS.Timeout | null = null;

function touch() {
  updatedAt = new Date().toISOString();
}

function pruneHistory() {
  if (items.length <= MAX_TOTAL_ITEMS) return;
  for (let i = items.length - 1; i >= 0 && items.length > MAX_TOTAL_ITEMS; i--) {
    const it = items[i];
    if (it.status === 'dispatched' || it.status === 'duplicate' || it.status === 'failed') {
      items.splice(i, 1);
    }
  }
}

function countByStatus() {
  let inFlight = 0;
  let waiting = 0;
  let dispatched = 0;
  let duplicates = 0;
  let failed = 0;
  for (const it of items) {
    if (it.status === 'processing') inFlight += 1;
    else if (it.status === 'queued') waiting += 1;
    else if (it.status === 'dispatched') dispatched += 1;
    else if (it.status === 'duplicate') duplicates += 1;
    else if (it.status === 'failed') failed += 1;
  }
  return { inFlight, waiting, dispatched, duplicates, failed };
}

function scheduleBackgroundPump() {
  const counts = countByStatus();
  if (!enabled || counts.waiting === 0) {
    if (pumpTimer) {
      clearInterval(pumpTimer);
      pumpTimer = null;
    }
    return;
  }
  if (!pumpTimer) {
    pumpTimer = setInterval(() => {
      pumpIntakeQueue();
    }, 1000);
    if (typeof pumpTimer.unref === 'function') pumpTimer.unref();
  }
}

/**
 * Automatic FIFO load balancer:
 * - When enabled === false: holds every resume in the waiting list tagged "Queue" (zero dispatch).
 * - When enabled === true: transmits up to (maxInFlight - inFlight) oldest queued resumes in order.
 */
export function pumpIntakeQueue(): number {
  if (!enabled) {
    scheduleBackgroundPump();
    return 0;
  }

  let started = 0;
  const { inFlight } = countByStatus();
  let available = Math.max(0, maxInFlight - inFlight);
  if (available === 0) {
    scheduleBackgroundPump();
    return 0;
  }

  // Pick oldest queued items (array is stored newest-first, so walk backwards for FIFO)
  for (let i = items.length - 1; i >= 0 && available > 0; i--) {
    const item = items[i];
    if (item.status !== 'queued') continue;

    item.status = 'processing';
    item.tag = 'Processing';
    item.dispatchedAt = new Date().toISOString();
    item.note = 'Transmitted by load balancer';
    available -= 1;
    started += 1;
    touch();

    const timer = setTimeout(() => {
      activeTimers.delete(item.id);
      if (item.status === 'processing') {
        item.status = 'dispatched';
        item.tag = 'Processed';
        item.completedAt = new Date().toISOString();
        item.note = 'Handed off to validation & AI pipeline';
        touch();
      }
      pumpIntakeQueue();
    }, AUTO_TRANSMIT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    activeTimers.set(item.id, timer);
  }

  scheduleBackgroundPump();
  return started;
}

export function enqueueIntakeResume(input: EnqueueIntakeInput): {
  duplicate: boolean;
  item: IntakeQueueItem;
  snapshot: IntakeQueueSnapshot;
} {
  const safeName = String(input.fileName || 'resume.pdf')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 180);
  const safeMime = String(input.mimeType || 'application/octet-stream').trim().slice(0, 120);
  const safeSize = Number.isFinite(Number(input.sizeBytes))
    ? Math.max(0, Math.min(50 * 1024 * 1024, Math.floor(Number(input.sizeBytes))))
    : 0;
  const safeHash = String(input.hash || '')
    .replace(/[^a-fA-F0-9]/g, '')
    .toLowerCase()
    .slice(0, 128);
  const safeFolder = String(input.folder || '/Resumes/Incoming').trim().slice(0, 120);
  const allowedSources: Set<IntakeQueueSource> = new Set([
    'email',
    'whatsapp',
    'webhook',
    'storage_upload',
  ]);
  const safeSource: IntakeQueueSource =
    input.source && allowedSources.has(input.source) ? input.source : 'storage_upload';

  const nowIso = new Date().toISOString();
  const id = `q_${crypto.randomBytes(5).toString('hex')}`;

  if (safeHash.length >= 16) {
    const existing = items.find(
      (it) => it.hash === safeHash && it.status !== 'failed' && it.status !== 'duplicate'
    );
    if (existing) {
      const dupItem: IntakeQueueItem = {
        id,
        fileName: safeName,
        mimeType: safeMime,
        sizeBytes: safeSize,
        hash: safeHash,
        folder: safeFolder,
        source: safeSource,
        tag: 'Duplicate',
        status: 'duplicate',
        queuedAt: nowIso,
        completedAt: nowIso,
        note: `Duplicate of queued item ${existing.fileName}`,
      };
      items.unshift(dupItem);
      pruneHistory();
      touch();
      return { duplicate: true, item: { ...dupItem }, snapshot: getIntakeQueueStatus() };
    }
  }

  const item: IntakeQueueItem = {
    id,
    fileName: safeName,
    mimeType: safeMime,
    sizeBytes: safeSize,
    hash: safeHash,
    folder: safeFolder,
    source: safeSource,
    tag: 'Queue',
    status: 'queued',
    queuedAt: nowIso,
    note: enabled
      ? 'Waiting for load balancer slot'
      : 'Stored with Queue tag (flow is OFF)',
  };

  items.unshift(item);
  pruneHistory();
  touch();

  if (enabled) {
    pumpIntakeQueue();
  } else {
    scheduleBackgroundPump();
  }

  return { duplicate: false, item: { ...item }, snapshot: getIntakeQueueStatus() };
}

export function setIntakeQueueEnabled(nextEnabled: boolean): IntakeQueueSnapshot {
  enabled = Boolean(nextEnabled);
  touch();
  if (enabled) {
    pumpIntakeQueue();
  } else {
    // Any waiting items stay cleanly tagged "Queue"
    for (const it of items) {
      if (it.status === 'queued') {
        it.tag = 'Queue';
        it.note = 'Stored with Queue tag (flow is OFF)';
      }
    }
    scheduleBackgroundPump();
  }
  return getIntakeQueueStatus();
}

export function setIntakeQueueConcurrency(nextMax: number): IntakeQueueSnapshot {
  const n = Math.floor(Number(nextMax));
  if (Number.isFinite(n)) {
    maxInFlight = Math.max(1, Math.min(10, n));
    touch();
    pumpIntakeQueue();
  }
  return getIntakeQueueStatus();
}

export function completeIntakeQueueItem(
  id: string,
  outcome: 'dispatched' | 'failed' = 'dispatched',
  note?: string
): IntakeQueueItem | null {
  const item = items.find((it) => it.id === id);
  if (!item) return null;
  const pendingTimer = activeTimers.get(id);
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    activeTimers.delete(id);
  }
  item.status = outcome;
  item.tag = outcome === 'dispatched' ? 'Processed' : 'Queue';
  item.completedAt = new Date().toISOString();
  if (typeof note === 'string' && note.trim()) {
    item.note = note.trim().slice(0, 200);
  }
  touch();
  pumpIntakeQueue();
  return { ...item };
}

export function removeIntakeQueueItem(id: string): boolean {
  const idx = items.findIndex((it) => it.id === id);
  if (idx === -1) return false;
  const pendingTimer = activeTimers.get(id);
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    activeTimers.delete(id);
  }
  items.splice(idx, 1);
  touch();
  scheduleBackgroundPump();
  return true;
}

export function getIntakeQueueStatus(): IntakeQueueSnapshot {
  const counts = countByStatus();
  return {
    enabled,
    maxInFlight,
    inFlight: counts.inFlight,
    waiting: counts.waiting,
    dispatched: counts.dispatched,
    duplicates: counts.duplicates,
    failed: counts.failed,
    total: items.length,
    updatedAt,
    items: items.slice(0, MAX_RETURNED_ITEMS).map((it) => ({ ...it })),
  };
}
