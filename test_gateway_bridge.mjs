import assert from 'node:assert/strict';
import { despacharMisionGateway, decidirAprobacionGateway, comandoIaCore, botonAi } from './src/aiBridge.js';

// 1. Preview bloquea cualquier intento de enviar misiones al host de producción
{
  const blocked = await despacharMisionGateway(
    {
      APP_ENV: 'preview',
      VANTS_GATEWAY_URL: 'https://vants.cc/gateway',
      VANTS_GATEWAY_TOKEN: 'preview-token',
    },
    { prompt: 'Test', discordId: '123', interactionId: '999' },
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'preview_isolation_blocked_prod_host');
}

// 2. Envío válido a Gateway Preview (<3s, Idempotency-Key y sin userRole/tenantId en body)
{
  let capturedUrl = '';
  let capturedHeaders = null;
  let capturedBody = null;
  const fakeFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedHeaders = new Headers(init.headers);
    capturedBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ missionId: 'msn_bot_1', status: 'queued', traceId: 'tr_bot_1' }), { status: 202 });
  };

  const res = await comandoIaCore(
    {
      APP_ENV: 'preview',
      VANTS_GATEWAY_URL: 'https://vants-ai-gateway-preview.run.app',
      VANTS_GATEWAY_TOKEN: 'preview-bot-token',
    },
    { id: 'inter_1234567890', member: { user: { id: '555' }, permissions: '0' } },
    'Organiza torneo VALORANT',
    fakeFetch,
  );
  assert.equal(capturedUrl, 'https://vants-ai-gateway-preview.run.app/api/v1/missions');
  assert.equal(capturedHeaders.get('authorization'), 'Bearer preview-bot-token');
  assert.ok(capturedHeaders.get('idempotency-key')?.startsWith('discord_'));
  assert.equal(capturedBody.sourceApp, 'discord');
  assert.equal('userRole' in capturedBody, false);
  assert.equal('tenantId' in capturedBody, false);
  assert.match(res.embeds[0].description, /msn_bot_1/);
}

// 3. Botón HITL one-shot gw:approve:<approvalId>
{
  let decidedUrl = '';
  const fakeFetch = async (url) => {
    decidedUrl = String(url);
    return new Response(JSON.stringify({ approvalId: 'apr_12345678', status: 'approved', dryRun: true }), { status: 200 });
  };
  const env = {
    APP_ENV: 'preview',
    VANTS_GATEWAY_URL: 'https://vants-ai-gateway-preview.run.app',
    VANTS_GATEWAY_TOKEN: 'preview-bot-token',
  };
  const out = await botonAi(
    env,
    {
      member: { user: { id: '777' }, permissions: '32' }, // MANAGE_GUILD
      data: { custom_id: 'gw:approve:apr_12345678' },
    },
    fakeFetch,
  );
  assert.equal(out.tipo, 6);
  const embedRes = await out.trabajo();
  assert.equal(decidedUrl, 'https://vants-ai-gateway-preview.run.app/api/v1/approvals/apr_12345678/decision');
  assert.match(embedRes.embeds[0].title, /Aprobación Gateway/);
}

// 4. decidirAprobacionGateway también bloquea hosts de producción en Preview
{
  const blocked = await decidirAprobacionGateway(
    { APP_ENV: 'preview', VANTS_GATEWAY_URL: 'https://int.vants.cc', VANTS_GATEWAY_TOKEN: 'tok' },
    { approvalId: 'apr_12345678', decision: 'approve' },
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'preview_isolation_blocked_prod_host');
}

console.log('OK: VANTSbot-cf PR-5 Gateway bridge (<3s, HITL one-shot, Preview isolation)');
