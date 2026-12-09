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
  assert.equal(capturedHeaders.get('prefer'), 'respond-async');
  assert.equal(capturedHeaders.get('x-vants-caller'), 'vantsbot');
  assert.equal(capturedHeaders.get('x-vants-actor-sub'), 'discord:555');
  assert.equal(capturedHeaders.get('x-vants-service-role'), 'player', 'Usuario sin permisos de Discord = player');
  assert.match(res.embeds[0].description, /msn_bot_1/);
}

// 2b. Staff verificado por permisos de Discord (MANAGE_GUILD) viaja como 'staff'
{
  let role = '';
  const fakeFetch = async (_url, init) => {
    role = new Headers(init.headers).get('x-vants-service-role');
    return new Response(JSON.stringify({ missionId: 'msn_bot_2', status: 'queued', traceId: 'tr_bot_2' }), { status: 202 });
  };
  await comandoIaCore(
    { APP_ENV: 'production', VANTS_GATEWAY_URL: 'https://gateway.vants.cc', VANTS_GATEWAY_TOKEN: 'tok' },
    { id: 'inter_staff_000001', member: { user: { id: '777' }, permissions: '32' } },
    'Publica el anuncio del torneo',
    fakeFetch,
  );
  assert.equal(role, 'staff');
}

// 2c. Con el Service Binding VANTS_GATEWAY el bot habla con el cerebro Worker→Worker
{
  let viaBinding = '';
  const env = {
    APP_ENV: 'production',
    VANTS_GATEWAY_URL: 'https://gateway.vants.cc',
    VANTS_GATEWAY_TOKEN: 'tok',
    VANTS_GATEWAY: {
      async fetch(req) {
        viaBinding = `${req.method} ${req.url} ${req.headers.get('prefer')}`;
        return new Response(JSON.stringify({ missionId: 'msn_bind_1', status: 'queued', traceId: 'tr_b' }), { status: 202 });
      },
    },
  };
  const r = await despacharMisionGateway(env, { prompt: 'Hola', discordId: '1', interactionId: 'inter_bind_000001' });
  assert.equal(r.ok, true);
  assert.equal(r.missionId, 'msn_bind_1');
  assert.equal(viaBinding, 'POST https://gateway.vants.cc/api/v1/missions respond-async');
}

// 2d. Sin token el puente queda apagado y el bot sigue con su camino actual
{
  const r = await despacharMisionGateway({ VANTS_GATEWAY_URL: 'https://gateway.vants.cc' }, { prompt: 'x', discordId: '1' });
  assert.equal(r.disabled, true);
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
