import {
  checkRateLimit,
  streamBooleanExtractEvents,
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

  let body: { jdText?: unknown } | null = null;
  try {
    body = (await request.json()) as { jdText?: unknown };
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validated = validateJdInput(body?.jdText);
  if (!validated.ok) {
    return Response.json({ error: validated.message }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify({ type: 'started' }) + '\n'));
      try {
        for await (const event of streamBooleanExtractEvents(validated.text, request.signal)) {
          if (request.signal.aborted) break;
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected server error.';
        controller.enqueue(
          encoder.encode(JSON.stringify({ type: 'error', message }) + '\n')
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
