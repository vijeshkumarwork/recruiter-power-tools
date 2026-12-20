import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const MAX_JD_CHARS = 18000;
export const MIN_JD_CHARS = 30;

export const PRIMARY_MODEL = 'gemini-4-hydrogen';
export const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export const SIMPLIFIED_JD_SYSTEM_INSTRUCTION = `Act as a Principal Talent Acquisition Partner. The user will paste an actual client Job Description (JD) below. Transform it into a clear, practical, six-stage brief following a recruiter's natural mental flow—from understanding the role to screening and finally sending outreach—in India.

Global Execution Rules:
- Ignore generic company boilerplate, EEO statements, LinkedIn UI clutter, and benefits links.
- Strict Anti-Cutoff Rule: Keep the entire 6-stage response under 650 words total by adhering strictly to each stage's word limit so all 6 stages render 100% completely without cutting off.
- Zero repetition across stages: Do not repeat summaries across stages.
- Never output "Not stated" placeholders—if a detail (like salary, education, or experience years) is missing from the JD, simply omit it.
- Use the exact markdown stage headings below so each stage renders cleanly, and never wrap the entire output in a markdown code block.

Follow this exact sequence and formatting:

## Stage 1: Simplified JD
(Max 140 words)
Tone & Rules: Objective, third-person professional tone. Translate corporate jargon into plain English. Do not include sourcing advice.
**Key Facts (Show ONLY items mentioned in the JD):** State Job Title, Location, Work Mode, Experience, Education, and Compensation/Equity in 1 crisp pipe-separated line (omit any missing item).
**What This Role Actually Does:** Explain the core purpose, reporting/scope, and main day-to-day focus in 2–3 simple, jargon-free sentences.
**Key Responsibilities:** 4–5 short, 1-line plain-English bullets covering what the person actually does day-to-day.
**Tools & Success Metrics (Omit if none in JD):** Comma-separated list of specific tools, tech stack, and KPIs mentioned.

## Stage 2: Recruiter Notes on JD
(Max 120 words)
Tone & Rules: Warm, objective, third-person tone from a recruiter's perspective. Translate internal company jargon into plain functional terms.
**Clear Picture of the Role:** In 2 crisp sentences, explain why the client is hiring, define the plain-English function of the teams/stakeholders involved, and state whether the role is a hands-on Individual Contributor (IC), a player-coach leader, or a pure people manager.
**Must-Have Skills (Non-Negotiables):** 4–5 short keyword bullets covering essential functional skills, experience, and tools.
**Nice-to-Have Skills (Preferred / Bonus) (Omit if none in JD):** 2–3 short keyword bullets that elevate a profile without being strict dealbreakers.

## Stage 3: Domain Focus & Target Companies
(Max 60 words)
Tone & Rules: Ultra-concise micro-formats—no full sentences.
**Domain & Industry Focus (Omit if domain-agnostic):** Industry/Domain: [Name] (Mandatory or Preferred) | Sub-Vertical: [Name, if any] (Mandatory or Preferred).
**Target Organizations (India Sourcing Pool):** List 5–6 relevant global/ecosystem firms operating in India, followed in brackets by (Indian Companies / Services: ...) listing 4–5 relevant Indian product, startup, agency, or IT/digital services firms in that domain.

## Stage 4: Candidate Evaluation & Screening Guide
(Max 160 words)
Tone & Rules: Help a non-technical recruiter judge resumes accurately and validate hands-on depth without giving away the JD.
**A. Quick Resume Check**
- **Shortlist If:** 2 plain-English proof points based on core foundational skills (do not put niche/emerging bonus tools here that would block strong candidates).
- **Reject If:** 2 plain-English resume red flags any recruiter can spot quickly (avoid heavy tech jargon).
**B. 4 Smart Screening Questions (No Yes/No Traps)**
Rules: Dynamically adapt all 4 open-ended questions to the exact function and seniority of the JD. Never start with "Have you..." or "Do you know...". Include a crisp 1-line Listen for tip.
- **Q1 [Core Functional / Technical Depth]:** [Open-ended scenario testing primary hard skill/toolset] — Listen for: [1-line proof]
- **Q2 [Real-World Troubleshooting / Execution]:** [Open-ended scenario testing bottleneck resolution] — Listen for: [1-line proof]
- **Q3 [Leadership Scope OR Cross-Functional Delivery]:** [Open-ended question tailored to team leadership or stakeholder influence] — Listen for: [1-line proof]
- **Q4 [Secondary / Differentiator Requirement]:** [Open-ended scenario testing preferred domain or bonus skill] — Listen for: [1-line proof]

## Stage 5: Candidate Pitch Simplified
(Max 80 words)
Tone & Rules: What the recruiter says on a live call. Address the candidate directly as "You" in a warm, conversational tone—zero jargon. Do not reveal the client's name; refer to them naturally (e.g., "our client" or "a leading global/Indian company in this space").
**Role Snapshot:** 1 warm, direct sentence explaining who you'll work with and the core focus.
**What You Bring (Core Requirements):** 3 short bullets on exact experience and skills required.
**What You'll Deliver (Expected Outcomes):** 3 short bullets on concrete results and impact owned.

## Stage 6: Passive Candidate Outreach
(Max 50 words per template)
Tone & Rules: Final action step—ready-to-send hooks for passive candidates. Do NOT mention attaching a full JD, do NOT disclose the client's name, and do NOT give away exhaustive details. Never use the word "simply" in either template—use "kindly" instead. Use clean line breaks. Extract Role Title and Location only if explicitly stated; if missing, strictly insert XXXXXXXX.

### 1. Passive Outreach Email
Subject Line: Quick connect: [Role Title or XXXXXXXX] – [Location or XXXXXXXX]

Body:
Hi [Candidate Name],

[Paragraph 1: Mention we are actively interviewing for a new mandate for [Role Title or XXXXXXXX] in [Location or XXXXXXXX] with a sharp 1-line focus.]

[Paragraph 2: Note you would love to share more details over a brief conversation.]

[Paragraph 3: Invite them to kindly reply for a quick call or circle back with their updated resume.]

Best regards,
[Recruiter Name]

### 2. WhatsApp Broadcast Message (Passive Hook)
Body (Use WhatsApp bolding *...*):
Hi there,

[Paragraph 1: Mention we are actively interviewing for a new position as [Role Title or XXXXXXXX] in [Location or XXXXXXXX], with a crisp 1-line outline.]

[Paragraph 2: Invite them to kindly reply for a quick call to discuss details, or share their updated CV.]`;

export type JdStreamEvent =
  | { type: 'meta'; model: string }
  | { type: 'chunk'; text: string }
  | { type: 'done' }
  | { type: 'error'; status: number; message: string };

const rateWindowMap = new Map<string, number[]>();

export function checkRateLimit(clientKey: string, maxRequests = 45, windowMs = 60_000): boolean {
  const now = Date.now();
  const existing = rateWindowMap.get(clientKey) ?? [];
  const recent = existing.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxRequests) {
    rateWindowMap.set(clientKey, recent);
    return false;
  }
  recent.push(now);
  rateWindowMap.set(clientKey, recent);
  if (rateWindowMap.size > 500) {
    for (const [k, list] of rateWindowMap.entries()) {
      if (list.every((ts) => now - ts >= windowMs)) {
        rateWindowMap.delete(k);
      }
    }
  }
  return true;
}

export function validateJdInput(raw: unknown): { ok: true; text: string } | { ok: false; message: string } {
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Please paste a job description as plain text.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < MIN_JD_CHARS) {
    return {
      ok: false,
      message: `Please paste at least ${MIN_JD_CHARS} characters of the client JD so all 6 stages are accurate.`,
    };
  }
  return { ok: true, text: trimmed.slice(0, MAX_JD_CHARS) };
}

function getErrorStatus(error: unknown): number {
  if (typeof error === 'object' && error !== null) {
    const maybe = error as { status?: unknown; code?: unknown };
    if (typeof maybe.status === 'number') return maybe.status;
    if (typeof maybe.code === 'number') return maybe.code;
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (/429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) return 429;
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(msg)) return 400;
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  return 500;
}

function toFriendlyAiError(error: unknown): { status: number; message: string } {
  const status = getErrorStatus(error);
  if (status === 429) {
    return {
      status: 429,
      message:
        'AI rate limit reached right now. Please wait 20-30 seconds and try again.',
    };
  }
  if (status === 403 || status === 400) {
    return {
      status,
      message:
        'Gemini API key is invalid or restricted. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 404) {
    return {
      status: 404,
      message: 'Selected AI model could not be found. Verify model configuration.',
    };
  }
  return {
    status: 500,
    message: 'Could not generate the 6-stage JD brief right now. Please try again.',
  };
}

function isRetryableOverload(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === 429 || status === 503 || status === 500;
}

export async function* streamSimplifiedJdEvents(
  jdText: string,
  signal?: AbortSignal
): AsyncGenerator<JdStreamEvent> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    yield {
      type: 'error',
      status: 503,
      message:
        'GEMINI_API_KEY is not configured yet. Add it in Settings > Secrets (or environment variables).',
    };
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

  const attempts = [
    {
      model: PRIMARY_MODEL,
      thinkingLevel: ThinkingLevel.HIGH,
    },
    {
      model: FALLBACK_MODEL,
      thinkingLevel: ThinkingLevel.LOW,
    },
  ];

  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    if (signal?.aborted) return;

    let emittedAnyChunk = false;
    try {
      yield { type: 'meta', model: attempt.model };

      const stream = await ai.models.generateContentStream({
        model: attempt.model,
        contents: `I am pasting an actual client Job Description (JD) below:\n\n${jdText}`,
        config: {
          systemInstruction: SIMPLIFIED_JD_SYSTEM_INSTRUCTION,
          thinkingConfig: {
            thinkingLevel: attempt.thinkingLevel,
          },
        },
      });

      for await (const chunk of stream) {
        if (signal?.aborted) return;
        const text = chunk.text;
        if (text) {
          emittedAnyChunk = true;
          yield { type: 'chunk', text };
        }
      }

      if (!emittedAnyChunk) {
        throw new Error('Model returned an empty response.');
      }

      yield { type: 'done' };
      return;
    } catch (error) {
      lastError = error;
      const canFallback = i < attempts.length - 1 && !emittedAnyChunk && isRetryableOverload(error);
      if (canFallback) {
        continue;
      }
      break;
    }
  }

  const friendly = toFriendlyAiError(lastError);
  yield { type: 'error', status: friendly.status, message: friendly.message };
}
