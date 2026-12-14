import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  checkRateLimit,
  FALLBACK_MODEL,
  PRIMARY_MODEL,
  streamSimplifiedJdEvents,
  validateJdInput,
} from './server/jdBrain.ts';
import {
  extractBooleanParamsFromJd,
  generateBooleanAddOns,
  streamBooleanExtractEvents,
} from './server/booleanBrain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = Number(process.env.PORT) || 3000;
const isDev = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
const isProduction = !isDev;

app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/boolean-extract', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many requests from this device. Please wait a minute and try again.',
    });
    return;
  }

  const validated = validateJdInput(req.body?.jdText);
  if (!validated.ok) {
    res.status(400).json({ error: validated.message });
    return;
  }

  const result = await extractBooleanParamsFromJd(validated.text);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }

  res.json({
    data: result.data,
    model: result.model,
  });
});

app.post('/api/boolean-extract-stream', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many requests from this device. Please wait a minute and try again.',
    });
    return;
  }

  const validated = validateJdInput(req.body?.jdText);
  if (!validated.ok) {
    res.status(400).json({ error: validated.message });
    return;
  }

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(JSON.stringify({ type: 'started' }) + '\n');

  const abortController = new AbortController();
  res.on('close', () => {
    abortController.abort();
  });

  try {
    for await (const event of streamBooleanExtractEvents(validated.text, abortController.signal)) {
      if (abortController.signal.aborted) break;
      res.write(JSON.stringify(event) + '\n');
    }
  } catch (err) {
    if (!abortController.signal.aborted) {
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.write(JSON.stringify({ type: 'error', message }) + '\n');
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

app.post('/api/boolean-addons', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many requests from this device. Please wait a minute and try again.',
    });
    return;
  }

  const validated = validateJdInput(req.body?.jdText);
  if (!validated.ok) {
    res.status(400).json({ error: validated.message });
    return;
  }

  const roleLabel = typeof req.body?.roleLabel === 'string' ? req.body.roleLabel : undefined;
  const hiringCompany =
    typeof req.body?.hiringCompany === 'string' ? req.body.hiringCompany : undefined;
  const existingTerms = Array.isArray(req.body?.existingTerms)
    ? req.body.existingTerms.filter((t: unknown): t is string => typeof t === 'string')
    : undefined;

  const result = await generateBooleanAddOns({
    jdText: validated.text,
    roleLabel,
    hiringCompany,
    existingTerms,
  });

  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }

  res.json({ data: result.data });
});

app.post('/api/simplify-jd', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many JD requests from this device. Please wait a minute and try again.',
    });
    return;
  }

  const validated = validateJdInput(req.body?.jdText);
  if (!validated.ok) {
    res.status(400).json({ error: validated.message });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const abortController = new AbortController();
  res.on('close', () => {
    abortController.abort();
  });

  try {
    for await (const event of streamSimplifiedJdEvents(validated.text, abortController.signal)) {
      if (abortController.signal.aborted) break;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  } catch (err) {
    if (!abortController.signal.aborted) {
      const message = err instanceof Error ? err.message : 'Unexpected server error.';
      res.write(`data: ${JSON.stringify({ type: 'error', status: 500, message })}\n\n`);
    }
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

app.post('/api/xray/parse', async (req: Request, res: Response) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      error: 'Too many requests from this device. Please wait a minute and try again.',
    });
    return;
  }

  const promptText =
    typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 18000) : '';
  if (!promptText) {
    res.status(400).json({ error: 'Please provide a Job Description or candidate description to parse.' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured yet. Add it in Settings > Secrets.',
    });
    return;
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const parseConfig = {
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    responseMimeType: 'application/json',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        country: { type: Type.STRING, description: '2-letter ISO country code or GLOBAL' },
        title: { type: Type.STRING, description: 'Comma-separated target and adjacent LinkedIn job titles (3-6 max)' },
        primarySkills: { type: Type.STRING, description: 'Comma-separated 2-4 essential must-have core skills/tools only (avoid long lists)' },
        secondarySkills: { type: Type.STRING, description: 'Comma-separated nice-to-have, preferred, or bonus skills/tools (3-8 max)' },
        location: { type: Type.STRING, description: 'Comma-separated city names only (no hybrid/remote/relocation fluff)' },
        excludeKeywords: { type: Type.STRING, description: 'Comma-separated words or roles to exclude' },
        currentEmployer: { type: Type.STRING, description: 'Comma-separated current companies' },
        pastEmployer: { type: Type.STRING, description: 'Comma-separated past companies' },
        certificates: { type: Type.STRING, description: 'Comma-separated certifications' },
        education: { type: Type.STRING, description: 'Comma-separated degrees or schools' },
      },
      required: [
        'country',
        'title',
        'primarySkills',
        'secondarySkills',
        'location',
        'excludeKeywords',
        'currentEmployer',
        'pastEmployer',
        'certificates',
        'education',
      ],
    },
  };

  const contents = `You are a Senior Technical Talent Sourcing Architect building a LinkedIn Google X-Ray search.
Parse the following input (either a short recruiting request OR a full Job Description) into clean structured X-Ray fields.

Strict X-Ray Architect Rules:
1. Ignore HR fluff, corporate boilerplate, EEO text, social links, website footers, and years-of-experience text.
2. country: Return 2-letter ISO code (IN, US, UK, CA, DE, AU, SG, NL, FR, AE, IE, IL, JP, BR, PL, ES, SE, CH) or GLOBAL if unspecified. Detect India cities (Bengaluru/Bangalore, Mumbai, Delhi, NCR, Gurgaon, Noida, Hyderabad, Pune, Chennai) as IN.
3. title: Return 3-6 realistic LinkedIn job titles and adjacent market equivalents, comma-separated, NO Boolean operators or quotes.
4. primarySkills: CRITICAL — X-Ray joins these with strict AND. Return ONLY the 2 to 4 sharpest, non-negotiable core domain/technical anchor terms (e.g. specific stack/domain differentiators like "Generative AI, LangGraph, Python", never generic fluff or 10-item lists).
5. secondarySkills: Return 3-8 nice-to-have / preferred / bonus skills & adjacent frameworks, comma-separated. Any section labeled "Skills Preferred", "Good to Have", "Nice to Have", or "Preferred Experience" MUST go here, NOT in primarySkills.
6. location: Clean city/region names only (e.g. "Delhi, Mumbai, Bangalore"). Strip hybrid/onsite/relocation notes unless Remote is an explicit requirement.
7. excludeKeywords, currentEmployer, pastEmployer, certificates, education: Populate only if explicitly stated or strongly implied (e.g. "no agencies" -> "agency"). Otherwise empty string "".
8. Never output AND, OR, NOT, quotes, or parentheses inside any field value.

Input:
"""
${promptText}
"""`;

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), 25_000);

  try {
    let response;
    try {
      response = await ai.models.generateContent({
        model: PRIMARY_MODEL,
        contents,
        config: {
          ...parseConfig,
          abortSignal: timeoutController.signal,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|500|503|RESOURCE_EXHAUSTED|quota|abort/i.test(msg)) {
        response = await ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents,
          config: parseConfig,
        });
      } else {
        throw err;
      }
    }

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /429|RESOURCE_EXHAUSTED|quota/i.test(msg) ? 429 : 500;
    res.status(status).json({
      error:
        status === 429
          ? 'AI rate limit reached right now. Please wait 20-30 seconds and try again.'
          : 'Unable to parse structured fields from description.',
    });
  } finally {
    clearTimeout(timeoutId);
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
