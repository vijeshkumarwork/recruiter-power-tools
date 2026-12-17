import {
  checkEmailRelayRateLimit,
  unlinkUserSmtpCredentials,
  verifyAndLinkUserSmtpCredentials,
  type SmtpProviderId,
} from '../../server/emailOutreachBrain.ts';
import { verifyFirebaseBearerToken } from '../../server/whatsappOutreachBrain.ts';

function getClientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return request.headers.get('x-real-ip') || 'vercel-client';
}

interface LinkSmtpBody {
  accountType?: unknown;
  provider?: unknown;
  email?: unknown;
  username?: unknown;
  password?: unknown;
  host?: unknown;
  port?: unknown;
}

export async function POST(request: Request): Promise<Response> {
  if (!checkEmailRelayRateLimit(getClientKey(request), 30, 60_000)) {
    return Response.json(
      { error: 'Too many requests. Please wait a minute and try again.' },
      { status: 429 }
    );
  }

  const authResult = await verifyFirebaseBearerToken(request.headers.get('authorization') || undefined);
  if (!authResult.ok) {
    return Response.json({ error: authResult.error }, { status: authResult.status });
  }

  let body: LinkSmtpBody | null = null;
  try {
    body = (await request.json()) as LinkSmtpBody;
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const linked = await verifyAndLinkUserSmtpCredentials({
    uid: authResult.uid,
    accountType: body?.accountType === 'personal' ? 'personal' : 'official',
    provider: typeof body?.provider === 'string' ? (body.provider as SmtpProviderId) : undefined,
    email: typeof body?.email === 'string' ? body.email : '',
    username: typeof body?.username === 'string' ? body.username : undefined,
    password: typeof body?.password === 'string' ? body.password : '',
    host: typeof body?.host === 'string' ? body.host : undefined,
    port: body?.port !== undefined ? Number(body.port) : undefined,
  });

  if (!linked.ok) {
    return Response.json({ error: linked.error }, { status: linked.status });
  }

  return Response.json({
    ok: true,
    fromEmail: linked.fromEmail,
    host: linked.host,
    port: linked.port,
    accountType: linked.accountType,
    provider: linked.provider,
    smtpSessionToken: linked.smtpSessionToken,
  });
}

export async function DELETE(request: Request): Promise<Response> {
  const authResult = await verifyFirebaseBearerToken(request.headers.get('authorization') || undefined);
  if (!authResult.ok) {
    return Response.json({ error: authResult.error }, { status: authResult.status });
  }

  unlinkUserSmtpCredentials(authResult.uid);
  return Response.json({ ok: true });
}
