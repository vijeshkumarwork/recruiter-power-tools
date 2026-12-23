import crypto from 'crypto';
import type { PowertoolsPushEvent } from '../src/data/androidNotifyContract.ts';

export interface AndroidNotifyStatus {
  mode: 'staged' | 'live';
  configured: boolean;
  webhookSet: boolean;
  signingSecretSet: boolean;
  apiKeySet: boolean;
  contractVersion: string;
}

export interface AndroidDispatchResult {
  ok: boolean;
  mode: 'staged' | 'live';
  dispatched: number;
  queued: number;
  message: string;
  upstreamStatus?: number;
}

function getAndroidConfig() {
  const webhookUrl = (process.env.POWERTOOLS_APP_WEBHOOK_URL || '').trim();
  const signingSecret = (process.env.POWERTOOLS_APP_SIGNING_SECRET || '').trim();
  const apiKey = (process.env.POWERTOOLS_APP_API_KEY || '').trim();
  return { webhookUrl, signingSecret, apiKey };
}

export function isSafeNotifyUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getAndroidNotifyStatus(): AndroidNotifyStatus {
  const cfg = getAndroidConfig();
  const webhookSet = Boolean(cfg.webhookUrl);
  const signingSecretSet = Boolean(cfg.signingSecret);
  const apiKeySet = Boolean(cfg.apiKey);
  const configured = webhookSet && signingSecretSet;
  return {
    mode: configured ? 'live' : 'staged',
    configured,
    webhookSet,
    signingSecretSet,
    apiKeySet,
    contractVersion: '1.0',
  };
}

export function signAndroidPayload(rawBody: string, timestamp: string, secret: string): string {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(`${timestamp}.${rawBody}`);
  return `sha256=${hmac.digest('hex')}`;
}

export function verifyAndroidWebhookSignature(
  rawBody: string,
  timestampHeader: string,
  signatureHeader: string
): { ok: boolean; status: number; error?: string } {
  const cfg = getAndroidConfig();
  if (!cfg.signingSecret) {
    return {
      ok: false,
      status: 503,
      error: 'Powertools Android App callback is staged — set POWERTOOLS_APP_SIGNING_SECRET to enable.',
    };
  }
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
    return { ok: false, status: 401, error: 'Missing or expired signature timestamp.' };
  }
  const expected = signAndroidPayload(rawBody, String(timestampHeader), cfg.signingSecret);
  const bufA = Buffer.from(expected);
  const bufB = Buffer.from(String(signatureHeader || ''));
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { ok: false, status: 401, error: 'Invalid webhook signature.' };
  }
  return { ok: true, status: 200 };
}

export async function dispatchAndroidNotifications(
  events: PowertoolsPushEvent[]
): Promise<AndroidDispatchResult> {
  const cfg = getAndroidConfig();
  if (!events.length) {
    return {
      ok: true,
      mode: cfg.webhookUrl && cfg.signingSecret ? 'live' : 'staged',
      dispatched: 0,
      queued: 0,
      message: 'No Strong Fit notifications matched the gate.',
    };
  }

  // Safe staged mode until the future Powertools Android App backend is connected.
  if (!cfg.webhookUrl || !cfg.signingSecret) {
    return {
      ok: true,
      mode: 'staged',
      dispatched: 0,
      queued: events.length,
      message:
        'Ready to connect — payloads validated against Strong Fit contract. Set POWERTOOLS_APP_WEBHOOK_URL and POWERTOOLS_APP_SIGNING_SECRET when the Android app endpoint is ready.',
    };
  }

  if (!isSafeNotifyUrl(cfg.webhookUrl)) {
    throw Object.assign(
      new Error('POWERTOOLS_APP_WEBHOOK_URL must be a valid public HTTPS endpoint.'),
      { status: 400 }
    );
  }

  const timestamp = String(Date.now());
  const body = JSON.stringify({
    contractVersion: '1.0',
    source: 'talentflow-ats',
    sentAt: new Date().toISOString(),
    events,
  });
  const signature = signAndroidPayload(body, timestamp, cfg.signingSecret);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Powertools-Timestamp': timestamp,
    'X-Powertools-Signature': signature,
  };
  if (cfg.apiKey) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(cfg.webhookUrl, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        mode: 'live',
        dispatched: 0,
        queued: events.length,
        upstreamStatus: response.status,
        message: `Powertools Android App endpoint returned status ${response.status}.`,
      };
    }
    return {
      ok: true,
      mode: 'live',
      dispatched: events.length,
      queued: 0,
      upstreamStatus: response.status,
      message: `Sent ${events.length} Strong Fit notification${events.length === 1 ? '' : 's'} to Powertools Android App.`,
    };
  } finally {
    clearTimeout(timer);
  }
}
