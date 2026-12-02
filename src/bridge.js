// ============================================
// vantsbot — puente con el ecosistema VANTS (los "demás" del repo)
//
// 1) /evento-discord  → MISMO contrato que la Neon Function vantsbot: el
//    Worker de la web (vants-server/worker.js → /api/discord/events) ya
//    verifica la firma Ed25519 y reenvía aquí con auth x-vants-bot. Solo hay
//    que apuntar VANTS_BOT_URL del web worker a este Cloudflare Worker.
//    Guarda en web_events (D1) y avisa por DM de compras/instalaciones.
//
// 2) /avisar          → ruta interna genérica (x-vants-bot) para que cualquier
//    servicio del repo (supervisor, discord-notify, matchmaking-service,
//    el Agente VANTS, la web VANTS AI) empuje avisos a Discord:
//      { "category": "staff", "channel_id": "opcional", "dm": "user_id opcional",
//        "title": "...", "message": "...", "color": 16711680 }
//
// 3) /soporte pregunta → chat con el agente de soporte de la web VANTS AI
//    (vants-ai.vercel.app → POST /api/chat, modelo GLM).
// ============================================
import { createHash } from 'node:crypto';
import { txt, dapi, abrirDM, dbRun, dbFirst, embedBase } from './util.js';
import { comandoIaCore } from './aiBridge.js';

const TIPOS_DM = new Set(['ENTITLEMENT_CREATE', 'ENTITLEMENT_UPDATE', 'APPLICATION_AUTHORIZED']);
const DM_DUENO_DEFECTO = '1532612429295521930'; // dueño (mismo default que agent_bridge.py)

// ── 1) /evento-discord (contrato de vantsbot, ahora en D1) ──────────────────
export async function eventoDiscord(env, body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'bad_request' };
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : body;
  const data = payload.data ?? {};
  const tipo = String(data.type ?? payload.type ?? 'evento').slice(0, 60);
  let eventoId = String(body.evento_id ?? '').slice(0, 120);
  if (!eventoId) {
    // mismo dedupe que la Neon Function: sha256 del payload
    eventoId = 'discord:' + createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 40);
  }

  let guardado = false;
  try {
    const res = await dbRun(
      env,
      'INSERT INTO web_events (event_id, kind, severity, page, payload) VALUES (?, ?, ?, ?, ?) '
      + 'ON CONFLICT (event_id) DO NOTHING',
      [eventoId, 'discord_event', 'info', 'discord', JSON.stringify(payload).slice(0, 4000)],
    );
    guardado = (res?.meta?.changes ?? 0) > 0;
  } catch (e) {
    return { ok: false, error: txt(e?.message ?? e, 120) };
  }

  // Compras e instalación de la app → DM al dueño (si hay token)
  let dm = null;
  const token = String(env.DISCORD_BOT_TOKEN ?? '');
  if (TIPOS_DM.has(tipo) && token) {
    const dmId = String(env.SUPERVISOR_DM_ID || DM_DUENO_DEFECTO);
    const canal = await abrirDM(token, dmId);
    if (canal.ok && canal.id) {
      const r = await dapi(token, 'POST', `/channels/${canal.id}/messages`, {
        embeds: [{
          title: `Discord · ${tipo}`,
          description: '```json\n' + txt(JSON.stringify(data), 600) + '\n```',
          color: 0x57f287,
        }],
        allowed_mentions: { parse: [] },
      });
      dm = r.ok ? 'enviado' : `fallo:${r.status}`;
    } else {
      dm = `dm:${canal.status}`;
    }
  }
  return { ok: true, guardado, evento_id: eventoId, ...(dm ? { dm } : {}) };
}

// ── 2) /avisar (puente de notificaciones para los demás servicios) ──────────
export async function avisar(env, body) {
  const token = String(env.DISCORD_BOT_TOKEN ?? '');
  if (!token) return { ok: false, error: 'falta DISCORD_BOT_TOKEN' };
  if (!body || typeof body !== 'object') return { ok: false, error: 'bad_request' };

  const titulo = txt(body.title ?? 'Aviso VANTS', 250);
  const mensaje = txt(body.message ?? '', 1800) || '—';
  const color = Number.isFinite(Number(body.color)) ? Number(body.color) >>> 0 : 0xe30613;
  const embed = { title: titulo, description: mensaje, color };

  let destino = body.channel_id ? String(body.channel_id) : null;
  if (!destino && body.category) {
    try {
      const f = await dbFirst(env, 'SELECT channel_id FROM discord_channels WHERE category = ? LIMIT 1', [
        String(body.category).slice(0, 40),
      ]);
      destino = f?.channel_id ? String(f.channel_id) : null;
    } catch {
      /* sin canal configurado */
    }
  }

  const salida = { ok: true, canal: null, dm: null };
  if (destino) {
    const r = await dapi(token, 'POST', `/channels/${destino}/messages`, {
      embeds: [embed],
      allowed_mentions: { parse: ['roles', 'users'] },
    });
    salida.canal = r.ok ? 'enviado' : `http:${r.status}`;
  }
  if (body.dm && /^\d{15,21}$/.test(String(body.dm))) {
    const canal = await abrirDM(token, String(body.dm));
    if (canal.ok && canal.id) {
      const r = await dapi(token, 'POST', `/channels/${canal.id}/messages`, {
        embeds: [embed],
        allowed_mentions: { parse: [] },
      });
      salida.dm = r.ok ? 'enviado' : `fallo:${r.status}`;
    } else {
      salida.dm = `dm:${canal.status}`;
    }
  }
  if (!salida.canal && !salida.dm) {
    salida.ok = false;
    salida.error = 'sin destino: pasa channel_id/category o dm';
  }
  return salida;
}

// ── 3) Soporte IA (VANTS Core AI primero, respaldo web VANTS AI) ─────────────
export async function soporteIA(env, pregunta, body = null) {
  const core = await comandoIaCore(env, body, pregunta).catch(() => null);
  if (core) return core;

  const hq = String(env.AGENTE_HQ_URL || 'https://vants-ai.vercel.app').replace(/\/+$/, '');
  try {
    const r = await fetch(hq + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'vantsbot-cf/1.0' },
      body: JSON.stringify({ mensaje: String(pregunta).slice(0, 2000), historial: [] }),
      signal: AbortSignal.timeout(20000),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data?.respuesta) throw new Error(`HTTP ${r.status}`);
    const e = embedBase('🤖 Vants Soporte', txt(data.respuesta, 1800));
    e.footer = { text: `VANTS AI${data.modelo ? ` · ${data.modelo}` : ''} · ${hq}` };
    return { flags: 64, embeds: [e] };
  } catch {
    return {
      flags: 64,
      content:
        '❌ El agente de soporte no respondió ahora mismo.\n'
        + `Prueba otra vez en un rato o usa el chat de la web: ${hq}`,
    };
  }
}
