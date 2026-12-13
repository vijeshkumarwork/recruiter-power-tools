import {
  checkRateLimit,
  streamSimplifiedJdEvents,
  validateJdInput,
} from '../server/jdBrain.ts';

export async function POST(request: Request): Promise<Response> {
  const forwarded = request.headers.get('x-forwarded-for') || 'unknown';
  const clientIp = forwarded.split(',')[0]?.trim() || 'unknown';

  if (!checkRateLimit(clientIp)) {
    return new Response(
      JSON.stringify({
        error: 'Too many JD requests from this device. Please wait a minute and try again.',
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let body: { jdText?: unknown } | null = null;
  try {
    body = (await request.json()) as { jdText?: unknown };
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const validated = validateJdInput(body?.jdText);
  if (!validated.ok) {
    return new Response(JSON.stringify({ error: validated.message }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of streamSimplifiedJdEvents(validated.text, request.signal)) {
          if (request.signal.aborted) break;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected server error.';
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: 'error', status: 500, message })}\n\n`)
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
