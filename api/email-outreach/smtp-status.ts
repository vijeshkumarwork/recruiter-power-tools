import {
  getSmtpRelayStatus,
  getUserLinkedSmtpConfig,
  openSmtpSessionToken,
} from '../../server/emailOutreachBrain.ts';
import {
  isAuthorizedForOwnerServerRelays,
  verifyFirebaseBearerToken,
} from '../../server/whatsappOutreachBrain.ts';

export async function GET(request: Request): Promise<Response> {
  const rawAuth = request.headers.get('authorization');
  if (!rawAuth) {
    return Response.json({ configured: false, relayAuthorized: false, source: 'none' });
  }

  const authResult = await verifyFirebaseBearerToken(rawAuth);
  if (!authResult.ok) {
    return Response.json({ error: authResult.error }, { status: authResult.status });
  }

  const idToken = rawAuth.slice('Bearer '.length).trim();
  const relayAuthorized = await isAuthorizedForOwnerServerRelays({
    uid: authResult.uid,
    email: authResult.email,
    idToken,
  });

  const linked = getUserLinkedSmtpConfig(authResult.uid);
  if (linked.linked) {
    return Response.json({
      configured: true,
      relayAuthorized,
      source: 'user_linked',
      fromEmail: linked.fromEmail,
      accountType: linked.accountType,
      provider: linked.provider,
      host: linked.host,
      port: linked.port,
    });
  }

  const rawSessionToken = request.headers.get('x-smtp-session') || undefined;
  const fromToken = rawSessionToken ? openSmtpSessionToken(authResult.uid, rawSessionToken) : null;
  if (fromToken) {
    return Response.json({
      configured: true,
      relayAuthorized,
      source: 'session_token',
      fromEmail: fromToken.fromEmail,
      accountType: fromToken.accountType,
      provider: fromToken.provider,
      host: fromToken.host,
      port: fromToken.port,
    });
  }

  const ownerSmtp = getSmtpRelayStatus();
  return Response.json({
    configured: relayAuthorized ? ownerSmtp.configured : false,
    relayAuthorized,
    source: relayAuthorized && ownerSmtp.configured ? 'owner_env' : 'none',
    fromEmail: relayAuthorized ? ownerSmtp.fromEmail : undefined,
    accountType: 'official',
    provider: 'custom',
  });
}
