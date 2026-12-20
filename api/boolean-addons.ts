import {
  checkRateLimit,
  generateBooleanAddOns,
  validateJdInput,
} from '../server/booleanBrain.ts';

function getClientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return request.headers.get('x-real-ip') || 'vercel-client';
}

interface BooleanAddOnsRequestBody {
  jdText?: unknown;
  roleLabel?: unknown;
  hiringCompany?: unknown;
  location?: unknown;
  existingTerms?: unknown;
}

export async function POST(request: Request): Promise<Response> {
  const clientKey = getClientKey(request);
  if (!checkRateLimit(clientKey)) {
    return Response.json(
      { error: 'Too many requests from this device. Please wait a minute and try again.' },
      { status: 429 }
    );
  }

  let body: BooleanAddOnsRequestBody | null = null;
  try {
    body = (await request.json()) as BooleanAddOnsRequestBody;
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validated = validateJdInput(body?.jdText);
  if (!validated.ok) {
    return Response.json({ error: validated.message }, { status: 400 });
  }

  const roleLabel = typeof body?.roleLabel === 'string' ? body.roleLabel : undefined;
  const hiringCompany =
    typeof body?.hiringCompany === 'string' ? body.hiringCompany : undefined;
  const location = typeof body?.location === 'string' ? body.location : undefined;
  const existingTerms = Array.isArray(body?.existingTerms)
    ? body.existingTerms.filter((t): t is string => typeof t === 'string')
    : undefined;

  const result = await generateBooleanAddOns({
    jdText: validated.text,
    roleLabel,
    hiringCompany,
    location,
    existingTerms,
  });

  if (!result.ok) {
    return Response.json({ error: result.message }, { status: result.status });
  }

  return Response.json({ data: result.data });
}
