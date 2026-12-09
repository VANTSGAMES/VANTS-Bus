import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { rutaMisionGateway, mensajeMisionGateway, guardarInteraccionIa, asociarMisionIa } from './src/gatewayDm.js';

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
let botTokenInvalido = false;
let webhookFalla = false;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  llamadas.push({ url: u, method: init.method, body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.Authorization });
  if (u.includes('/webhooks/')) {
    if (webhookFalla) return new Response(JSON.stringify({ code: 10015 }), { status: 404 });
    return new Response(JSON.stringify({ id: 'msg_original' }), { status: 200 });
  }
  if (u.endsWith('/users/@me/channels')) {
    if (botTokenInvalido) return new Response(JSON.stringify({ message: '401: Unauthorized' }), { status: 401 });
    return new Response(JSON.stringify({ id: 'dm_canal_1' }), { status: 200 });
  }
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
  assert.match(d.reason, /dm_cerrado/);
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


// ── D1 simulada con SQLite real (mismo SQL que Cloudflare D1) ──
function d1Falsa() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (q, args = []) => ({
    q, args,
    bind: (...a) => stmt(q, a),
    run: async () => { sql.prepare(q).run(...args); return { success: true }; },
    first: async () => sql.prepare(q).get(...args) ?? null,
    all: async () => ({ results: sql.prepare(q).all(...args) }),
  });
  return {
    sql,
    prepare: (q) => stmt(q),
    batch: async (lista) => { for (const s of lista) sql.prepare(s.q).run(...s.args); return []; },
  };
}

const interaccion = (id, user = '1532612429295521930') => ({
  id, token: `tok_${id}`, application_id: '1564805627979632730', member: { user: { id: user } },
});

// 6. Token del bot inválido (401 de Discord): la respuesta llega igual al canal de /ia
{
  llamadas.length = 0;
  botTokenInvalido = true;
  const db = d1Falsa();
  const envDb = { ...env, DB: db };
  assert.equal(await guardarInteraccionIa(envDb, interaccion('1440000000000000001')), true);
  await asociarMisionIa(envDb, '1440000000000000001', mision.missionId);
  const r = await rutaMisionGateway(req(mision), envDb);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.canal, true);
  assert.equal(d.dm, false);
  assert.match(d.reason, /abrir_dm_401/);
  const w = llamadas[0];
  assert.equal(w.method, 'PATCH');
  assert.equal(w.url, 'https://discord.com/api/v10/webhooks/1564805627979632730/tok_1440000000000000001/messages/@original');
  assert.equal(w.auth, undefined, 'el webhook de la interacción no usa el token del bot');
  assert.equal(w.body.embeds[0].title, '🧠 Aquí tienes tu respuesta');
  // se borra tras usarse
  assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM gateway_interacciones').get().n, 0);
  botTokenInvalido = false;
}

// 7. Carrera: el gateway termina antes de asociar la misión → usa la /ia pendiente del jugador
{
  llamadas.length = 0;
  const db = d1Falsa();
  const envDb = { ...env, DB: db };
  await guardarInteraccionIa(envDb, interaccion('1440000000000000002'));
  await guardarInteraccionIa(envDb, interaccion('1440000000000000003', '999999999999999999')); // otro jugador
  const r = await rutaMisionGateway(req({ ...mision, missionId: 'msn_carrera' }), envDb);
  const d = await r.json();
  assert.equal(d.ok, true);
  assert.equal(d.canal, true);
  assert.equal(d.dm, true);
  assert.equal(d.reason, undefined);
  assert.match(llamadas[0].url, /tok_1440000000000000002/);
  assert.equal(db.sql.prepare('SELECT COUNT(*) n FROM gateway_interacciones').get().n, 1, 'la del otro jugador sigue');
}

// 8. Interacciones caducadas (>15 min) no se usan; webhook caducado no rompe el DM
{
  llamadas.length = 0;
  const db = d1Falsa();
  const envDb = { ...env, DB: db };
  await guardarInteraccionIa(envDb, interaccion('1440000000000000004'));
  db.sql.prepare('UPDATE gateway_interacciones SET created_at = created_at - 16*60*1000').run();
  let d = await (await rutaMisionGateway(req({ ...mision, missionId: 'msn_vieja' }), envDb)).json();
  assert.equal(d.canal, false);
  assert.equal(d.dm, true);
  assert.equal(d.ok, true);
  assert.match(d.reason, /sin_interaccion/);

  webhookFalla = true;
  await guardarInteraccionIa(envDb, interaccion('1440000000000000005'));
  d = await (await rutaMisionGateway(req({ ...mision, missionId: 'msn_x' }), envDb)).json();
  assert.equal(d.canal, false);
  assert.match(d.reason, /canal_404/);
  assert.equal(d.ok, true);
  webhookFalla = false;
}

// 9. Datos de interacción inválidos o sin DB: no guarda nada y no lanza
{
  assert.equal(await guardarInteraccionIa(env, interaccion('1440000000000000006')), false);
  assert.equal(await guardarInteraccionIa({ DB: d1Falsa() }, { id: 'x', token: 't' }), false);
}

console.log('OK: Cerebro VANTS → DM del jugador (/gateway/mision, canal de /ia sin token de bot, DM, carreras, TTL)');
