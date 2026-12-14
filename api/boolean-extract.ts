import {
  checkRateLimit,
  extractBooleanParamsFromJd,
  validateJdInput,
} from '../server/booleanBrain.ts';

function getClientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return request.headers.get('x-real-ip') || 'vercel-client';
}

export async function POST(request: Request): Promise<Response> {
  const clientKey = getClientKey(request);
  if (!checkRateLimit(clientKey)) {
    return Response.json(
      { error: 'Too many requests from this device. Please wait a minute and try again.' },
      { status: 429 }
    );
  }

  let body: { jdText?: unknown } = {};
  try {
    body = (await request.json()) as { jdText?: unknown };
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validated = validateJdInput(body.jdText);
  if (!validated.ok) {
    return Response.json({ error: validated.message }, { status: 400 });
  }

  const result = await extractBooleanParamsFromJd(validated.text);
  if (!result.ok) {
    return Response.json({ error: result.message }, { status: result.status });
  }

  return Response.json({
    data: result.data,
    model: result.model,
  });
}
