import {
  checkEmailRelayRateLimit,
  resolveSmtpConfigForUid,
  sendSingleEmailViaSmtp,
} from '../../server/emailOutreachBrain.ts';
import {
  isAuthorizedForOwnerServerRelays,
  verifyFirebaseBearerToken,
} from '../../server/whatsappOutreachBrain.ts';
import {
  repairAndNormalizeEmail,
  validateEmailLaunchQuality,
} from '../../src/lib/emailOutreachCore.ts';

function getClientKey(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return request.headers.get('x-real-ip') || 'vercel-client';
}

interface SendOneBody {
  to?: unknown;
  subject?: unknown;
  body?: unknown;
  replyTo?: unknown;
  smtpSessionToken?: unknown;
  attachment?: {
    filename?: unknown;
    contentBase64?: unknown;
    contentType?: unknown;
  };
}

export async function POST(request: Request): Promise<Response> {
  if (!checkEmailRelayRateLimit(getClientKey(request), 120, 60_000)) {
    return Response.json(
      { error: 'Rate limit exceeded for relay sends. Please wait a moment and try again.' },
      { status: 429 }
    );
  }

  const rawAuth = request.headers.get('authorization') || '';
  const authResult = await verifyFirebaseBearerToken(rawAuth || undefined);
  if (!authResult.ok) {
    return Response.json({ error: authResult.error }, { status: authResult.status });
  }

  let reqBody: SendOneBody | null = null;
  try {
    reqBody = (await request.json()) as SendOneBody;
  } catch {
    return Response.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const idToken = rawAuth.slice('Bearer '.length).trim();
  const relayAuthorized = await isAuthorizedForOwnerServerRelays({
    uid: authResult.uid,
    email: authResult.email,
    idToken,
  });

  const smtpSessionToken =
    request.headers.get('x-smtp-session') ||
    (typeof reqBody?.smtpSessionToken === 'string' ? reqBody.smtpSessionToken : undefined);

  const smtpConfig = resolveSmtpConfigForUid(authResult.uid, relayAuthorized, smtpSessionToken);

  if (!smtpConfig.configured) {
    return Response.json(
      {
        error: relayAuthorized
          ? 'No Outlook / SMTP mailbox connected yet. Link your mailbox or configure server SMTP.'
          : 'Connect your email mailbox first (or switch to Gmail). Owner server SMTP relay is protected.',
      },
      { status: relayAuthorized ? 503 : 403 }
    );
  }

  const rawTo = typeof reqBody?.to === 'string' ? reqBody.to : '';
  const subject = typeof reqBody?.subject === 'string' ? reqBody.subject : '';
  const bodyText = typeof reqBody?.body === 'string' ? reqBody.body : '';
  const rawReplyTo = typeof reqBody?.replyTo === 'string' ? reqBody.replyTo.trim() : '';

  const emailCheck = repairAndNormalizeEmail(rawTo);
  if (!emailCheck.valid) {
    return Response.json({ error: 'Invalid recipient email address.' }, { status: 400 });
  }

  let validatedReplyTo: string | undefined;
  if (rawReplyTo) {
    const replyCheck = repairAndNormalizeEmail(rawReplyTo);
    if (!replyCheck.valid) {
      return Response.json({ error: 'Invalid Reply-To email address.' }, { status: 400 });
    }
    validatedReplyTo = replyCheck.normalizedEmail;
  }

  const quality = validateEmailLaunchQuality({
    validCandidatesCount: 1,
    subject,
    body: bodyText,
  });
  if (!quality.ok) {
    return Response.json(
      { error: quality.reason || 'Email failed quality validation.' },
      { status: 400 }
    );
  }

  const attachment =
    reqBody?.attachment &&
    typeof reqBody.attachment.filename === 'string' &&
    typeof reqBody.attachment.contentBase64 === 'string'
      ? {
          filename: reqBody.attachment.filename,
          contentBase64: reqBody.attachment.contentBase64,
          contentType:
            typeof reqBody.attachment.contentType === 'string'
              ? reqBody.attachment.contentType
              : undefined,
        }
      : undefined;

  const result = await sendSingleEmailViaSmtp({
    to: emailCheck.normalizedEmail,
    subject,
    body: bodyText,
    replyTo: validatedReplyTo,
    attachment,
    smtpConfig,
  });

  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  return Response.json({ ok: true, messageId: result.messageId });
}
