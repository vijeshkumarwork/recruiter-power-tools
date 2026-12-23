import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import {
  evaluateMatrixWithBrain,
  extractDocumentText,
  getBrainStatus,
  indexJdsWithBrain,
  type BrainEvaluateOptions,
  type BrainJdInput,
} from './brainEngine.ts';
import { blindCandidateForAiBrain } from './privacyVault.ts';
import { controlBrainJob, enqueueBrainJob, getBrainJob } from './brainQueue.ts';
import {
  completeIntakeQueueItem,
  enqueueIntakeResume,
  getIntakeQueueStatus,
  removeIntakeQueueItem,
  setIntakeQueueConcurrency,
  setIntakeQueueEnabled,
  type IntakeQueueSource,
} from './intakeQueue.ts';
import {
  dispatchAndroidNotifications,
  getAndroidNotifyStatus,
  verifyAndroidWebhookSignature,
} from './androidNotify.ts';
import {
  evaluateStrongFitGate,
  POWERTOOLS_ACTION_TO_STATUS,
  type PowertoolsActionKey,
  type StrongFitRules,
} from '../src/data/androidNotifyContract.ts';
import type { TrackerSheetRow } from '../src/data/trackerMapper.ts';
import type { BrainCandidateInput, LearningFeedbackEntry } from '../src/data/brainTypes.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getErrorStatus(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; message?: string };
  const msg = e?.message || 'Unexpected server error.';
  if (typeof e?.status === 'number' && e.status >= 400 && e.status < 600) {
    return { status: e.status, message: msg };
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    return { status: 403, message: 'Please verify GEMINI_API_KEY in Settings > Secrets.' };
  }
  if (msg.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, message: 'Gemini quota reached. Check billing/quota in Settings > Secrets.' };
  }
  if (msg.includes('not configured')) {
    return { status: 500, message: msg };
  }
  return { status: 500, message: msg };
}

function isSafeWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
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

export function registerTalentFlowRoutes(app: Express): void {

// -------------------- INTAKE QUEUE & LOAD BALANCER --------------------

const ALLOWED_QUEUE_SOURCES = new Set<IntakeQueueSource>([
  'email',
  'whatsapp',
  'webhook',
  'storage_upload',
]);

app.get('/api/queue/status', (_req, res) => {
  res.json(getIntakeQueueStatus());
});

app.post('/api/queue/toggle', (req, res) => {
  const { enabled } = (req.body ?? {}) as { enabled?: unknown };
  if (typeof enabled !== 'boolean') {
    res.status(400).json({ ok: false, error: 'Provide enabled as a boolean.' });
    return;
  }
  res.json({ ok: true, ...setIntakeQueueEnabled(enabled) });
});

app.post('/api/queue/concurrency', (req, res) => {
  const { maxInFlight } = (req.body ?? {}) as { maxInFlight?: unknown };
  const n = Math.floor(Number(maxInFlight));
  if (!Number.isFinite(n) || n < 1 || n > 10) {
    res.status(400).json({ ok: false, error: 'maxInFlight must be between 1 and 10.' });
    return;
  }
  res.json({ ok: true, ...setIntakeQueueConcurrency(n) });
});

app.post('/api/queue/enqueue', (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.fileName !== 'string' || !body.fileName.trim()) {
    res.status(400).json({ ok: false, error: 'fileName is required.' });
    return;
  }
  const sourceRaw = typeof body.source === 'string' ? body.source : 'storage_upload';
  const source: IntakeQueueSource = ALLOWED_QUEUE_SOURCES.has(sourceRaw as IntakeQueueSource)
    ? (sourceRaw as IntakeQueueSource)
    : 'storage_upload';
  const result = enqueueIntakeResume({
    fileName: body.fileName,
    mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
    sizeBytes: typeof body.sizeBytes === 'number' ? body.sizeBytes : undefined,
    hash: typeof body.hash === 'string' ? body.hash : undefined,
    folder: typeof body.folder === 'string' ? body.folder : undefined,
    source,
  });
  res.status(result.duplicate ? 200 : 202).json({ ok: true, ...result });
});

app.post('/api/queue/complete', (req, res) => {
  const { id, outcome, note } = (req.body ?? {}) as {
    id?: unknown;
    outcome?: unknown;
    note?: unknown;
  };
  if (typeof id !== 'string' || !/^q_[a-f0-9]{4,16}$/i.test(id)) {
    res.status(400).json({ ok: false, error: 'Invalid queue item ID.' });
    return;
  }
  const safeOutcome = outcome === 'failed' ? 'failed' : 'dispatched';
  const updated = completeIntakeQueueItem(
    id,
    safeOutcome,
    typeof note === 'string' ? note : undefined
  );
  if (!updated) {
    res.status(404).json({ ok: false, error: 'Queue item not found.' });
    return;
  }
  res.json({ ok: true, item: updated, snapshot: getIntakeQueueStatus() });
});

app.delete('/api/queue/:id', (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!/^q_[a-f0-9]{4,16}$/i.test(id)) {
    res.status(400).json({ ok: false, error: 'Invalid queue item ID.' });
    return;
  }
  const removed = removeIntakeQueueItem(id);
  if (!removed) {
    res.status(404).json({ ok: false, error: 'Queue item not found.' });
    return;
  }
  res.json({ ok: true, snapshot: getIntakeQueueStatus() });
});

app.post('/api/resumes/parse', async (req, res) => {
  try {
    const { text, fileBase64, mimeType, fileName } = req.body ?? {};
    if (!text && !fileBase64) {
      res.status(400).json({ error: 'Provide resume text or a base64 document.' });
      return;
    }

    const ai = getGeminiClient();
    const inputBlocks: Array<
      | { type: 'text'; text: string }
      | { type: 'document'; mime_type: string; data: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [];

    if (fileBase64 && typeof fileBase64 === 'string') {
      const safeMime = typeof mimeType === 'string' && mimeType ? mimeType : 'application/pdf';
      if (safeMime.startsWith('image/')) {
        inputBlocks.push({ type: 'image', mime_type: safeMime, data: fileBase64 });
      } else {
        inputBlocks.push({ type: 'document', mime_type: safeMime, data: fileBase64 });
      }
    }

    const promptText = [
      'Extract structured ATS candidate information from this resume.',
      fileName ? `Source filename: ${fileName}` : '',
      'If the file/text is garbled, empty, or unreadable as a resume, set readable to false and explain briefly in summary.',
      'Normalize phone numbers toward E.164 format if a country code is apparent; otherwise preserve digits clearly.',
      text ? `\nResume text:\n${String(text).slice(0, 30000)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    inputBlocks.push({ type: 'text', text: promptText });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: inputBlocks.length === 1 ? promptText : inputBlocks,
      system_instruction:
        'You are an accurate ATS resume parser. Extract only facts explicitly stated in the resume. Never invent contact info or experience.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            readable: { type: 'boolean' },
            name: { type: 'string' },
            email: { type: 'string' },
            phone: { type: 'string' },
            location: { type: 'string' },
            experienceYears: { type: 'number' },
            skills: { type: 'array', items: { type: 'string' } },
            summary: { type: 'string' },
          },
          required: ['readable', 'name', 'email', 'phone', 'location', 'experienceYears', 'skills', 'summary'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty response while parsing the resume.' });
      return;
    }

    const parsed = JSON.parse(raw);
    res.json({ candidate: parsed });
  } catch (err) {
    const { status, message } = getErrorStatus(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/resumes/match', async (req, res) => {
  try {
    const { candidate, jds } = req.body ?? {};
    if (!candidate || !Array.isArray(jds) || jds.length === 0) {
      res.status(400).json({ error: 'Provide candidate data and at least one active JD.' });
      return;
    }

    const ai = getGeminiClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a strict, fair ATS matching engine. Evaluate the candidate against each Job Description. Check knockouts literally first. Score 0 to 100 based on skill overlap, years of experience, and relevance. Give concise, grounded reasons citing the candidate resume.',
      input: JSON.stringify({ candidate, jds }),
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            evaluations: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  jdId: { type: 'string' },
                  knockoutsPassed: { type: 'boolean' },
                  failedKnockouts: { type: 'array', items: { type: 'string' } },
                  score: { type: 'number' },
                  reasons: { type: 'array', items: { type: 'string' } },
                },
                required: ['jdId', 'knockoutsPassed', 'failedKnockouts', 'score', 'reasons'],
              },
            },
          },
          required: ['evaluations'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty response while matching JDs.' });
      return;
    }

    const parsed = JSON.parse(raw);
    res.json(parsed);
  } catch (err) {
    const { status, message } = getErrorStatus(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/assistant/manual', async (req, res) => {
  try {
    const { question, docs, moduleSnapshot, history } = req.body ?? {};
    if (!question || typeof question !== 'string') {
      res.status(400).json({ error: 'Please enter a question for the manual assistant.' });
      return;
    }

    const ai = getGeminiClient();
    const docsText = Array.isArray(docs)
      ? docs
          .map(
            (d: { title?: string; category?: string; content?: string }) =>
              `### ${d.title ?? 'Doc'} (${d.category ?? 'General'})\n${d.content ?? ''}`
          )
          .join('\n\n')
      : '';

    const priorTurns = Array.isArray(history)
      ? history
          .slice(-6)
          .map((m: { role?: string; text?: string }) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text ?? ''}`)
          .join('\n')
      : '';

    const prompt = [
      'Retrieved Platform Documentation (RAG Context):',
      docsText || '(No matching docs retrieved)',
      '',
      'Active Workflow Snapshot (JSON):',
      JSON.stringify(moduleSnapshot ?? {}),
      '',
      priorTurns ? `Recent Conversation:\n${priorTurns}\n` : '',
      `User Question: ${question}`,
      '',
      'Answer clearly using the documentation and active workflow state. Cite document titles you relied on in citations[].',
      'If the user is asking to change workflow behavior, turn features ON/OFF, adjust score thresholds, update safety caps/quiet hours, or add a node, return one or more structured proposedActions[] so the user can review and click Approve or Dismiss. Do NOT propose actions if the user only asked an informational question.',
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are the TalentFlow Platform Manual & Configuration Assistant. Ground every answer strictly in the provided platform docs and active workflow JSON. Never invent API keys or pretend external webhooks are connected when they are not. For proposedActions, only use valid actionType values: toggle_node, toggle_workflow, update_threshold, update_safety, update_node_config, add_node. Always match nodeId or jdId strictly to IDs present in the snapshot.',
      input: prompt,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            answer: { type: 'string' },
            citations: { type: 'array', items: { type: 'string' } },
            proposedActions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  summary: { type: 'string' },
                  actionType: {
                    type: 'string',
                    enum: [
                      'toggle_node',
                      'toggle_workflow',
                      'update_threshold',
                      'update_safety',
                      'update_node_config',
                      'add_node',
                    ],
                  },
                  targetId: { type: 'string' },
                  before: { type: 'string' },
                  after: { type: 'string' },
                  valueJson: { type: 'string' },
                },
                required: ['summary', 'actionType', 'targetId', 'before', 'after', 'valueJson'],
              },
            },
          },
          required: ['answer', 'citations', 'proposedActions'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      res.status(502).json({ error: 'Gemini returned an empty response.' });
      return;
    }

    const parsed = JSON.parse(raw);
    res.json(parsed);
  } catch (err) {
    const { status, message } = getErrorStatus(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/webhooks/dispatch', async (req, res) => {
  try {
    const { url, payload, headers } = req.body ?? {};
    if (!url || typeof url !== 'string' || !isSafeWebhookUrl(url)) {
      res.status(400).json({ error: 'Provide a valid public http:// or https:// webhook URL.' });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const safeHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (headers && typeof headers === 'object') {
      for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
        if (typeof v === 'string' && !['host', 'content-length'].includes(k.toLowerCase())) {
          safeHeaders[k] = v;
        }
      }
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: safeHeaders,
        body: JSON.stringify(payload ?? {}),
        signal: controller.signal,
      });
      const responseText = (await response.text()).slice(0, 500);
      res.status(response.ok ? 200 : 502).json({
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        responsePreview: responseText,
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook request failed.';
    res.status(502).json({ ok: false, error: message });
  }
});

// -------------------- EMAIL INTAKE PROXY (APPS SCRIPT + SHEET + DRIVE) --------------------

const ALLOWED_INTAKE_ACTIONS = new Set([
  'ping',
  'listOverview',
  'saveSettings',
  'upsertOrg',
  'toggleOrgPause',
  'deleteOrg',
  'upsertSender',
  'updateSenderStatus',
  'reviewQuarantine',
  'upsertTrackerRows',
  'getTrackerRows',
  'updateTrackerRow',
]);

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getIntakeConfig() {
  const webAppUrl = (process.env.APPS_SCRIPT_WEBAPP_URL || '').trim();
  const intakeSecret = (process.env.INTAKE_SECRET || '').trim();
  const adminPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const missing: string[] = [];
  if (!webAppUrl) missing.push('APPS_SCRIPT_WEBAPP_URL');
  if (!intakeSecret) missing.push('INTAKE_SECRET');
  if (!adminPasscode) missing.push('ADMIN_PASSCODE');
  return { webAppUrl, intakeSecret, adminPasscode, missing };
}

function isSafeAppsScriptUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'script.google.com' && parsed.pathname.startsWith('/macros/s/');
  } catch {
    return false;
  }
}

async function callAppsScript(action: string, payload: Record<string, unknown>) {
  const cfg = getIntakeConfig();
  if (cfg.missing.length) {
    throw Object.assign(new Error(`Missing server env vars: ${cfg.missing.join(', ')}`), { status: 503 });
  }
  if (!isSafeAppsScriptUrl(cfg.webAppUrl)) {
    throw Object.assign(new Error('APPS_SCRIPT_WEBAPP_URL must be an https://script.google.com/macros/s/... URL.'), { status: 400 });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(cfg.webAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: cfg.intakeSecret,
        action,
        payload,
      }),
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await response.text();
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw Object.assign(new Error('Apps Script returned non-JSON. Verify Web App deployment ("Anyone" access).'), { status: 502 });
    }
    if (!response.ok || json.ok === false) {
      const errMsg = typeof json.error === 'string' ? json.error : `Apps Script error (${response.status})`;
      throw Object.assign(new Error(errMsg), { status: json.error === 'Unauthorized' ? 403 : 502 });
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

function requireAdminPasscode(req: Request, res: Response): boolean {
  const cfg = getIntakeConfig();
  if (cfg.missing.length) {
    res.status(503).json({
      ok: false,
      error: `Email intake is not configured yet. Missing env vars: ${cfg.missing.join(', ')}`,
      missing: cfg.missing,
    });
    return false;
  }
  const provided = String(req.header('x-admin-passcode') || '').trim();
  if (!timingSafeMatch(provided, cfg.adminPasscode)) {
    res.status(401).json({ ok: false, error: 'Invalid admin passcode.' });
    return false;
  }
  return true;
}

app.get('/api/intake/status', (_req, res) => {
  const { missing } = getIntakeConfig();
  res.json({ configured: missing.length === 0, missing });
});

app.post('/api/intake/rpc', async (req, res) => {
  if (!requireAdminPasscode(req, res)) return;
  try {
    const { action, payload } = (req.body ?? {}) as { action?: unknown; payload?: unknown };
    if (typeof action !== 'string' || !ALLOWED_INTAKE_ACTIONS.has(action)) {
      res.status(400).json({ ok: false, error: 'Unsupported intake action.' });
      return;
    }
    const safePayload =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    const result = await callAppsScript(action, safePayload);
    res.json(result);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 502).json({ ok: false, error: e.message || 'Apps Script request failed.' });
  }
});

app.get('/api/intake/files/:docId', async (req, res) => {
  if (!requireAdminPasscode(req, res)) return;
  try {
    const docId = String(req.params.docId || '').trim();
    if (!/^[a-zA-Z0-9_-]{4,64}$/.test(docId)) {
      res.status(400).json({ ok: false, error: 'Invalid document ID.' });
      return;
    }
    const result = await callAppsScript('getFile', { doc_id: docId });
    const base64 = typeof result.base64 === 'string' ? result.base64 : '';
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.length > 4 * 1024 * 1024) {
      res.status(413).json({ ok: false, error: 'File exceeds 4 MB streaming limit.' });
      return;
    }
    const rawName = typeof result.filename === 'string' ? result.filename : 'document';
    const safeName = rawName.replace(/[^a-zA-Z0-9._ -]/g, '_');
    const rawMime = typeof result.mime_type === 'string' ? result.mime_type : 'application/octet-stream';
    const safeMime =
      rawMime === 'application/pdf' ||
      rawMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ? rawMime
        : 'application/octet-stream';
    const download = req.query.download === '1';
    res.setHeader('Content-Type', safeMime);
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 502).json({ ok: false, error: e.message || 'Failed to read private Drive file.' });
  }
});

// -------------------- OPEN-SOURCE 3-STAGE AI BRAIN ROUTES --------------------

app.get('/api/brain/status', (_req, res) => {
  res.json(getBrainStatus());
});

app.post('/api/brain/extract-text', (req, res) => {
  try {
    const { fileBase64, mimeType, fileName } = (req.body ?? {}) as {
      fileBase64?: unknown;
      mimeType?: unknown;
      fileName?: unknown;
    };
    if (typeof fileBase64 !== 'string' || !fileBase64.trim()) {
      res.status(400).json({ error: 'Provide base64 file content.' });
      return;
    }
    const result = extractDocumentText(
      fileBase64,
      typeof mimeType === 'string' ? mimeType : '',
      typeof fileName === 'string' ? fileName : 'resume'
    );
    res.json(result);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Text extraction failed.' });
  }
});

app.post('/api/brain/index-jds', async (req, res) => {
  try {
    const { jds } = (req.body ?? {}) as { jds?: unknown };
    if (!Array.isArray(jds)) {
      res.status(400).json({ error: 'Provide an array of JDs to index.' });
      return;
    }
    const result = await indexJdsWithBrain(jds as BrainJdInput[]);
    res.json(result);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'JD self-log indexing failed.' });
  }
});

app.post('/api/brain/evaluate', async (req, res) => {
  try {
    const { candidates, jds, options } = (req.body ?? {}) as {
      candidates?: unknown;
      jds?: unknown;
      options?: Partial<BrainEvaluateOptions>;
    };
    if (!Array.isArray(candidates) || candidates.length === 0) {
      res.status(400).json({ error: 'Select or paste at least one candidate resume.' });
      return;
    }
    if (!Array.isArray(jds) || jds.length === 0) {
      res.status(400).json({ error: 'Add or activate at least one JD first.' });
      return;
    }
    const safeOptions: BrainEvaluateOptions = {
      stage1UseLlm: Boolean(options?.stage1UseLlm),
      stage1Threshold: Number(options?.stage1Threshold) || 35,
      stage2Threshold: Number(options?.stage2Threshold) || 50,
      strongThreshold: Number(options?.strongThreshold) || 75,
      borderlineThreshold: Number(options?.borderlineThreshold) || 55,
      stage3Prompt: typeof options?.stage3Prompt === 'string' ? options.stage3Prompt : '',
      masterSampleRatePct: Number(options?.masterSampleRatePct) || 20,
      learningRules: Array.isArray(options?.learningRules)
        ? (options.learningRules as LearningFeedbackEntry[]).slice(0, 20)
        : [],
    };
    const summary = await evaluateMatrixWithBrain(
      candidates as BrainCandidateInput[],
      jds as BrainJdInput[],
      safeOptions
    );
    res.json(summary);
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'AI Brain evaluation failed.' });
  }
});

app.post('/api/brain/privacy-preview', (req, res) => {
  try {
    const { name, fileName, text } = (req.body ?? {}) as {
      name?: unknown;
      fileName?: unknown;
      text?: unknown;
    };
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'Provide resume text to preview redaction.' });
      return;
    }
    const { blinded } = blindCandidateForAiBrain({
      id: `preview_${Date.now()}`,
      name: typeof name === 'string' ? name : 'Candidate',
      fileName: typeof fileName === 'string' ? fileName : undefined,
      text: text.slice(0, 20000),
    });
    res.json({
      code: blinded.code,
      blindedText: blinded.blindedText,
      redaction: blinded.redaction,
    });
  } catch (err) {
    const e = err as { message?: string };
    res.status(500).json({ error: e.message || 'Privacy preview failed.' });
  }
});

app.post('/api/brain/queue/start', (req, res) => {
  try {
    const { candidates, jds, options } = (req.body ?? {}) as {
      candidates?: unknown;
      jds?: unknown;
      options?: Partial<BrainEvaluateOptions>;
    };
    if (!Array.isArray(candidates) || candidates.length === 0) {
      res.status(400).json({ error: 'Provide at least one candidate resume for the queue.' });
      return;
    }
    if (!Array.isArray(jds) || jds.length === 0) {
      res.status(400).json({ error: 'Add or activate at least one JD first.' });
      return;
    }
    const safeOptions: BrainEvaluateOptions = {
      stage1UseLlm: Boolean(options?.stage1UseLlm),
      stage1Threshold: Number(options?.stage1Threshold) || 35,
      stage2Threshold: Number(options?.stage2Threshold) || 50,
      strongThreshold: Number(options?.strongThreshold) || 75,
      borderlineThreshold: Number(options?.borderlineThreshold) || 55,
      stage3Prompt: typeof options?.stage3Prompt === 'string' ? options.stage3Prompt : '',
      masterSampleRatePct: Number(options?.masterSampleRatePct) || 20,
      learningRules: Array.isArray(options?.learningRules)
        ? (options.learningRules as LearningFeedbackEntry[]).slice(0, 20)
        : [],
    };
    const job = enqueueBrainJob(
      candidates as BrainCandidateInput[],
      jds as BrainJdInput[],
      safeOptions
    );
    res.status(202).json(job);
  } catch (err) {
    const e = err as { message?: string };
    res.status(500).json({ error: e.message || 'Could not start AI Brain queue.' });
  }
});

app.get('/api/brain/queue/:jobId', (req, res) => {
  const jobId = String(req.params.jobId || '').trim();
  if (!/^job_[a-f0-9]{4,16}$/i.test(jobId)) {
    res.status(400).json({ error: 'Invalid queue job ID.' });
    return;
  }
  const job = getBrainJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Queue job not found or expired.' });
    return;
  }
  res.json(job);
});

app.post('/api/brain/queue/:jobId/control', (req, res) => {
  const jobId = String(req.params.jobId || '').trim();
  const { action } = (req.body ?? {}) as { action?: unknown };
  if (!/^job_[a-f0-9]{4,16}$/i.test(jobId)) {
    res.status(400).json({ error: 'Invalid queue job ID.' });
    return;
  }
  if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
    res.status(400).json({ error: 'Unsupported queue control action.' });
    return;
  }
  const job = controlBrainJob(jobId, action);
  if (!job) {
    res.status(404).json({ error: 'Queue job not found.' });
    return;
  }
  res.json(job);
});

// -------------------- POWERTOOLS ANDROID APP (STAGED / READY TO CONNECT) --------------------

function sanitizeStrongFitRules(raw: unknown): StrongFitRules {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<StrongFitRules>;
  const minScore = Number(r.minScore);
  return {
    enabled: r.enabled !== false,
    appNotifyEnabled: r.appNotifyEnabled !== false,
    minScore: Number.isFinite(minScore) ? Math.min(95, Math.max(50, minScore)) : 75,
    requireMustHaves: r.requireMustHaves !== false,
    requireRoleFit: r.requireRoleFit !== false,
    requireQaPass: r.requireQaPass !== false,
    groupMultiJd: r.groupMultiJd !== false,
    keepInSheetDigest: Boolean(r.keepInSheetDigest),
    digestMode: r.digestMode === 'daily_digest' ? 'daily_digest' : 'instant',
    includeSheetLink: r.includeSheetLink !== false,
    sheetTab: typeof r.sheetTab === 'string' && r.sheetTab.trim() ? r.sheetTab.trim().slice(0, 64) : 'AutoMatch_Candidates',
  };
}

function sanitizeSheetRows(raw: unknown): TrackerSheetRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 250).filter((item): item is TrackerSheetRow => {
    if (!item || typeof item !== 'object') return false;
    const row = item as Partial<TrackerSheetRow>;
    return (
      typeof row.rowKey === 'string' &&
      typeof row.anonCode === 'string' &&
      typeof row.finalScore === 'number'
    );
  });
}

app.get('/api/notify/android/status', (_req, res) => {
  res.json(getAndroidNotifyStatus());
});

app.post('/api/notify/android/preview', (req, res) => {
  const { rows, rules } = (req.body ?? {}) as { rows?: unknown; rules?: unknown };
  const safeRows = sanitizeSheetRows(rows);
  const safeRules = sanitizeStrongFitRules(rules);
  const gate = evaluateStrongFitGate(safeRows, safeRules);
  res.json({
    status: getAndroidNotifyStatus(),
    notifyCount: gate.notifyRows.length,
    keepInSheetCount: gate.keepInSheetRows.length,
    digestSummaryCount: gate.digestSummaryCount,
    events: gate.events,
    decisions: gate.decisions,
  });
});

app.post('/api/notify/android/send', async (req, res) => {
  try {
    const { rows, rules } = (req.body ?? {}) as { rows?: unknown; rules?: unknown };
    const safeRows = sanitizeSheetRows(rows);
    const safeRules = sanitizeStrongFitRules(rules);
    const gate = evaluateStrongFitGate(safeRows, safeRules);
    const result = await dispatchAndroidNotifications(gate.events);
    res.json({
      ...result,
      notifyCount: gate.notifyRows.length,
      keepInSheetCount: gate.keepInSheetRows.length,
      digestSummaryCount: gate.digestSummaryCount,
    });
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 502).json({ ok: false, error: e.message || 'Notification dispatch failed.' });
  }
});

// Inbound callback reserved for future Powertools Android App action taps (Shortlist / Call / Hold / Reject).
app.post('/api/notify/android/action', (req, res) => {
  const rawBody = (req as Request & { rawBody?: string }).rawBody || '';
  const tsHeader = String(req.header('x-powertools-timestamp') || '').trim();
  const sigHeader = String(req.header('x-powertools-signature') || '').trim();
  const verified = verifyAndroidWebhookSignature(rawBody, tsHeader, sigHeader);
  if (!verified.ok) {
    res.status(verified.status).json({ ok: false, error: verified.error });
    return;
  }

  const { rowKey, action } = (req.body ?? {}) as { rowKey?: unknown; action?: unknown };
  if (typeof rowKey !== 'string' || !/^[A-Za-z0-9_-]{4,128}$/.test(rowKey)) {
    res.status(400).json({ ok: false, error: 'Invalid rowKey format.' });
    return;
  }
  if (typeof action !== 'string' || !(action in POWERTOOLS_ACTION_TO_STATUS)) {
    res.status(400).json({ ok: false, error: 'Unsupported action. Use shortlist, call, hold, or reject.' });
    return;
  }
  const mappedStatus = POWERTOOLS_ACTION_TO_STATUS[action as PowertoolsActionKey];
  res.json({
    ok: true,
    accepted: true,
    rowKey,
    action,
    recruiterStatus: mappedStatus,
    receivedAt: new Date().toISOString(),
  });
});

// -------------------- LIVE 2-WAY TRACKER SYNC (AUTO_MATCH_CANDIDATES) --------------------

const ALLOWED_TRACKER_STATUSES = new Set([
  'New',
  'Pending Review',
  'Called',
  'Shortlisted',
  'Rejected',
  'Joined',
]);

async function callTrackerScript(action: 'upsertTrackerRows' | 'getTrackerRows' | 'updateTrackerRow', payload: Record<string, unknown>) {
  const webAppUrl = (process.env.APPS_SCRIPT_WEBAPP_URL || '').trim();
  const intakeSecret = (process.env.INTAKE_SECRET || '').trim();
  if (!webAppUrl || !intakeSecret) {
    throw Object.assign(new Error('Google Sheet sync is not configured yet.'), { status: 503 });
  }
  if (!isSafeAppsScriptUrl(webAppUrl)) {
    throw Object.assign(new Error('Configured Sheet endpoint URL is invalid.'), { status: 400 });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(webAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: intakeSecret, action, payload }),
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await response.text();
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw Object.assign(new Error('Google Sheet endpoint returned an unexpected response.'), { status: 502 });
    }
    if (!response.ok || json.ok === false) {
      const errMsg = typeof json.error === 'string' ? json.error : `Sheet sync error (${response.status})`;
      const needsRedeploy = errMsg.startsWith('Unknown action:');
      throw Object.assign(new Error(errMsg), {
        status: needsRedeploy ? 501 : json.error === 'Unauthorized' ? 403 : 502,
        needsRedeploy,
      });
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

app.get('/api/tracker/status', (_req, res) => {
  const webAppUrl = (process.env.APPS_SCRIPT_WEBAPP_URL || '').trim();
  const intakeSecret = (process.env.INTAKE_SECRET || '').trim();
  const configured = Boolean(webAppUrl && intakeSecret && isSafeAppsScriptUrl(webAppUrl));
  res.json({ configured, tab: 'AutoMatch_Candidates' });
});

app.get('/api/tracker/rows', async (_req, res) => {
  try {
    const result = await callTrackerScript('getTrackerRows', {});
    const rawRows = Array.isArray(result.rows) ? result.rows : [];
    const safeRows = rawRows.slice(0, 500).map((item) => {
      const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const score = Number(r.finalScore) || 0;
      const tier = r.tier === 'Strong Fit' ? 'Strong Fit' : 'Good Match';
      const statusStr = typeof r.recruiterStatus === 'string' ? r.recruiterStatus : 'New';
      return {
        rowKey: String(r.rowKey || '').slice(0, 96),
        date: String(r.date || '').slice(0, 20),
        anonCode: String(r.anonCode || '').slice(0, 32),
        candidateName: String(r.candidateName || '').slice(0, 120),
        jdId: String(r.jdId || r.jdRef || '').slice(0, 64),
        jdRef: String(r.jdRef || '').slice(0, 32),
        jdTitle: String(r.jdTitle || '').slice(0, 140),
        clientProject: String(r.clientProject || '').slice(0, 120),
        scope: r.scope === 'Universal' ? 'Universal' : 'Mapped',
        finalScore: score,
        stageScores: String(r.stageScores || '').slice(0, 40),
        tier,
        masterQa: r.masterQa === 'hold' ? 'hold' : r.masterQa === 'quarantine' ? 'quarantine' : 'pass',
        syncTarget: tier === 'Strong Fit' ? 'Email + App' : 'Email only',
        whyMatched: String(r.whyMatched || '').slice(0, 500),
        whatToCheck: String(r.whatToCheck || '').slice(0, 550),
        recruiterStatus: ALLOWED_TRACKER_STATUSES.has(statusStr) ? statusStr : 'New',
        recruiterFeedback: String(r.recruiterFeedback || '').slice(0, 500),
      };
    }).filter((r) => Boolean(r.rowKey));
    res.json({
      ok: true,
      tab: typeof result.tab === 'string' ? result.tab : 'AutoMatch_Candidates',
      rows: safeRows,
      fetchedAt: typeof result.fetchedAt === 'string' ? result.fetchedAt : new Date().toISOString(),
    });
  } catch (err) {
    const e = err as { status?: number; message?: string; needsRedeploy?: boolean };
    res.status(e.status || 502).json({
      ok: false,
      needsRedeploy: Boolean(e.needsRedeploy),
      error: e.needsRedeploy
        ? 'Redeploy Apps Script (Code.gs) once to enable live Sheet read-back.'
        : e.message || 'Could not read Tracker rows from Google Sheet.',
    });
  }
});

app.post('/api/tracker/sync', async (req, res) => {
  try {
    const { rows } = (req.body ?? {}) as { rows?: unknown };
    const safeRows = sanitizeSheetRows(rows)
      .filter((r) => r.finalScore >= 50 && r.masterQa !== 'quarantine' && r.tier !== 'Average Fit')
      .slice(0, 150)
      .map((r) => ({
        rowKey: String(r.rowKey).slice(0, 96),
        date: String(r.date || '').slice(0, 20),
        anonCode: String(r.anonCode).slice(0, 32),
        candidateName: String(r.candidateName || '').slice(0, 120),
        jdRef: String(r.jdRef || '').slice(0, 32),
        jdTitle: String(r.jdTitle || '').slice(0, 140),
        clientProject: String(r.clientProject || '').slice(0, 120),
        stageScores: String(r.stageScores || '').slice(0, 40),
        finalScore: Number(r.finalScore) || 0,
        tier: r.tier === 'Strong Fit' ? 'Strong Fit' : 'Good Match',
        masterQa: r.masterQa === 'hold' ? 'hold' : 'pass',
        whyMatched: String(r.whyMatched || '').slice(0, 500),
        whatToCheck: String(r.whatToCheck || '').slice(0, 550),
        recruiterStatus: ALLOWED_TRACKER_STATUSES.has(r.recruiterStatus) ? r.recruiterStatus : 'New',
        recruiterFeedback: String(r.recruiterFeedback || '').slice(0, 500),
      }));

    if (safeRows.length === 0) {
      res.status(400).json({ ok: false, error: 'No Strong Fit or Good Match rows to sync.' });
      return;
    }

    const result = await callTrackerScript('upsertTrackerRows', { rows: safeRows });
    res.json({
      ok: true,
      written: Number(result.written) || 0,
      updated: Number(result.updated) || 0,
      skippedToAts: Number(result.skippedToAts ?? result.loggedToAudit) || 0,
      syncedAt: typeof result.syncedAt === 'string' ? result.syncedAt : new Date().toISOString(),
    });
  } catch (err) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 502).json({ ok: false, error: e.message || 'Could not sync Tracker rows.' });
  }
});

app.post('/api/tracker/row', async (req, res) => {
  try {
    const { rowKey, recruiterStatus, recruiterFeedback } = (req.body ?? {}) as {
      rowKey?: unknown;
      recruiterStatus?: unknown;
      recruiterFeedback?: unknown;
    };
    if (typeof rowKey !== 'string' || !/^[A-Za-z0-9_-]{3,96}$/.test(rowKey)) {
      res.status(400).json({ ok: false, error: 'Invalid rowKey format.' });
      return;
    }
    const payload: Record<string, unknown> = { rowKey };
    if (recruiterStatus !== undefined) {
      if (typeof recruiterStatus !== 'string' || !ALLOWED_TRACKER_STATUSES.has(recruiterStatus)) {
        res.status(400).json({ ok: false, error: 'Invalid recruiter status.' });
        return;
      }
      payload.recruiterStatus = recruiterStatus;
    }
    if (recruiterFeedback !== undefined) {
      if (typeof recruiterFeedback !== 'string') {
        res.status(400).json({ ok: false, error: 'Feedback must be text.' });
        return;
      }
      payload.recruiterFeedback = recruiterFeedback.slice(0, 500);
    }
    if (payload.recruiterStatus === undefined && payload.recruiterFeedback === undefined) {
      res.status(400).json({ ok: false, error: 'Nothing to update.' });
      return;
    }
    const result = await callTrackerScript('updateTrackerRow', payload);
    res.json({
      ok: true,
      rowKey,
      updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : new Date().toISOString(),
    });
  } catch (err) {
    const e = err as { status?: number; message?: string; needsRedeploy?: boolean };
    res.status(e.status || 502).json({
      ok: false,
      needsRedeploy: Boolean(e.needsRedeploy),
      error: e.needsRedeploy
        ? 'Redeploy Apps Script (Code.gs) once to save inline edits to the Sheet.'
        : e.message || 'Could not update Sheet row.',
    });
  }
});

}
