import assert from 'node:assert/strict';
import { rutaMisionGateway, mensajeMisionGateway } from './src/gatewayDm.js';

const TOKEN = 'a'.repeat(64);
const env = { VANTS_GATEWAY_TOKEN: TOKEN, DISCORD_BOT_TOKEN: 'bot-token-test', VANTS_WEB_URL: 'https://vants.cc' };

const mision = {
  missionId: 'msn_1e53f1e2-7d5f-43a3-9f09-c11fbdfe4a96',
  discordId: '1532612429295521930',
  status: 'completed',
  prompt: 'precios',
  summary: 'Consulta sobre precios de patrocinio.',
  deliverable: 'Los paquetes varían según el juego. Consulta las tarifas oficiales en https://vants.cc.',
  agents: ['sponsor', 'growth'],
  decisions: [{ tool: 'send_sponsor_pitch', label: 'Enviar Media Kit', verdict: 'approved_auto', score: 92 }],
  modelUsed: 'gemini-flash-lite-latest',
  traceId: 'tr_test',
};

// Simulador de la API de Discord (no envía nada real)
const llamadas = [];
let dmCerrado = false;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  llamadas.push({ url: u, method: init.method, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
  if (u.endsWith('/users/@me/channels')) return new Response(JSON.stringify({ id: 'dm_canal_1' }), { status: 200 });
  if (u.endsWith('/channels/dm_canal_1/messages')) {
    if (dmCerrado) return new Response(JSON.stringify({ code: 50007, message: 'Cannot send messages to this user' }), { status: 403 });
    return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
  }
  return new Response('{}', { status: 404 });
};

const req = (body, token = TOKEN) =>
  new Request('https://bot.vants.cc/gateway/mision', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-vants-service-token': token },
    body: JSON.stringify(body),
  });

// 1. Sin token correcto: 401 y no toca Discord
{
  const r = await rutaMisionGateway(req(mision, 'b'.repeat(64)), env);
  assert.equal(r.status, 401);
  assert.equal(llamadas.length, 0);
}

// 2. Token correcto: abre DM y envía el embed al jugador
{
  const r = await rutaMisionGateway(req(mision), env);
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.ok, true);
  assert.equal(d.dm, true);
  assert.equal(llamadas[0].body.recipient_id, '1532612429295521930');
  assert.equal(llamadas[0].auth, 'Bot bot-token-test');
  const msg = llamadas[1].body;
  const e = msg.embeds[0];
  assert.equal(e.title, '🧠 Aquí tienes tu respuesta');
  assert.match(e.description, /tarifas oficiales/);
  const campos = Object.fromEntries(e.fields.map((f) => [f.name, f.value]));
  assert.equal(campos['📝 Lo que preguntaste'], '> precios');
  assert.equal(campos['🔎 En resumen'], 'Consulta sobre precios de patrocinio.');
  assert.equal(campos['🤖 Agentes que trabajaron'], '💼 Patrocinios · 📈 Crecimiento');
  assert.match(campos['⚙️ Qué hizo VANTS AI'], /✅ \*\*Enviar Media Kit\*\* · 92\/100/);
  assert.match(campos['🆔 Misión'], /msn_1e53f1e2/);
  assert.equal(msg.components[0].components[0].url, 'https://ai.vants.cc');
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
}

// 3. DM cerrado: responde ok:false con motivo claro (el gateway lo registra)
{
  dmCerrado = true;
  const r = await rutaMisionGateway(req({ ...mision, missionId: 'msn_2' }), env);
  const d = await r.json();
  assert.equal(d.ok, false);
  assert.equal(d.reason, 'dm_cerrado');
  dmCerrado = false;
}

// 4. Payload inválido: 400
{
  const r = await rutaMisionGateway(req({ missionId: 'x', discordId: 'no-numerico' }), env);
  assert.equal(r.status, 400);
}

// 5. Orden rechazada por el Auto-Judge: embed gris explicado y sin @everyone
{
  const m = mensajeMisionGateway(env, {
    ...mision,
    status: 'rejected',
    prompt: 'sube mi elo @everyone',
    summary: 'Auto-Judge rechazo la orden (0/100): bloqueado.',
    deliverable: '',
    decisions: [{ label: 'Control de integridad', verdict: 'rejected_auto', score: 0 }],
  });
  const e = m.embeds[0];
  assert.equal(e.title, '⛔ Tu orden no se pudo ejecutar');
  assert.notEqual(e.color, 0xe30613);
  assert.match(e.description, /rankings, anticheat/);
  assert.ok(!e.fields.some((f) => /@everyone/.test(f.value.replace('@​everyone', ''))));
  assert.match(e.fields.find((f) => f.name.startsWith('⚙️')).value, /⛔/);
}

console.log('OK: Cerebro VANTS → DM del jugador (/gateway/mision, embed explicado, DM cerrado, token)');
