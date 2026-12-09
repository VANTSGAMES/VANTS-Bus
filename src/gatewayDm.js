// src/gatewayDm.js
// Cerebro VANTS → jugador: cuando vants-ai-gateway termina una misión lanzada con /ia,
// llama a POST /gateway/mision (Service Binding VANTS_BOT) y el bot entrega la respuesta
// con un embed explicado: en el canal donde se usó /ia (solo la ve el jugador, vía el
// token de la interacción) y además una copia por mensaje privado.
import { ROJO, txt, dapi, abrirDM, autorizado, botonEnlaces, webUrl } from "./util.js";

const GRIS = 0x5b6170;

const AGENTES = {
  scout: "🔭 Scout",
  tactics: "🗺️ Tácticas",
  sponsor: "💼 Patrocinios",
  community: "📣 Comunidad",
  platform_ops: "🛠️ Plataforma",
  intel: "📊 Inteligencia",
  growth: "📈 Crecimiento",
  tournament: "🏆 Torneos",
  creator: "🎬 Creador",
  support: "🎧 Soporte",
};

function nombreAgente(id) {
  return AGENTES[String(id || "").toLowerCase()] || `🤖 ${txt(id, 30)}`;
}

/** Construye el mensaje privado (embed + botones) a partir del resultado del gateway. */
export function mensajeMisionGateway(env, m) {
  const rechazada = m.status === "rejected";
  const fallida = m.status === "failed";
  const agentes = (Array.isArray(m.agents) ? m.agents : []).slice(0, 6).map(nombreAgente);
  const decisiones = (Array.isArray(m.decisions) ? m.decisions : []).slice(0, 5);

  const e = {
    color: rechazada || fallida ? GRIS : ROJO,
    author: { name: "VANTS AI · Cerebro de VANTS GAMES" },
    title: rechazada ? "⛔ Tu orden no se pudo ejecutar" : fallida ? "⚠️ No pudimos completar tu orden" : "🧠 Aquí tienes tu respuesta",
    timestamp: new Date().toISOString(),
    fields: [],
  };

  if (rechazada) {
    e.description = [
      txt(m.summary || "El Auto-Judge bloqueó la orden por las reglas de seguridad de VANTS.", 1500),
      "",
      "Las órdenes que afectan a rankings, anticheat, cuentas o datos privados se bloquean siempre para proteger la competición.",
    ].join("\n");
  } else if (fallida) {
    e.description = "Hubo un error interno procesando tu orden. Vuelve a intentarlo en unos minutos con `/ia`.";
  } else {
    const cuerpo = String(m.deliverable || "").trim() || String(m.summary || "").trim();
    e.description = txt(cuerpo || "Tu orden se completó.", 3500);
  }

  e.fields.push({ name: "📝 Lo que preguntaste", value: `> ${txt(m.prompt, 900).replace(/\n/g, "\n> ")}`, inline: false });

  if (!rechazada && !fallida && m.summary && m.deliverable) {
    e.fields.push({ name: "🔎 En resumen", value: txt(m.summary, 1000), inline: false });
  }

  if (agentes.length) {
    e.fields.push({ name: "🤖 Agentes que trabajaron", value: agentes.join(" · "), inline: false });
  }

  if (decisiones.length) {
    const lineas = decisiones.map((d) => {
      const ok = d.verdict === "approved_auto";
      const nota = Number.isFinite(Number(d.score)) ? ` · ${Number(d.score)}/100` : "";
      return `${ok ? "✅" : "⛔"} **${txt(d.label || d.tool, 80)}**${nota}`;
    });
    e.fields.push({ name: "⚙️ Qué hizo VANTS AI", value: lineas.join("\n").slice(0, 1024), inline: false });
  }

  e.fields.push({ name: "🆔 Misión", value: `\`${txt(m.missionId, 60)}\``, inline: true });
  e.fields.push({ name: "📅 Estado", value: rechazada ? "Rechazada" : fallida ? "Con error" : "Completada", inline: true });

  e.footer = {
    text: `VANTS AI Gateway${m.modelUsed ? ` · ${txt(m.modelUsed, 40)}` : ""} · ¿Más dudas? Usa /ia en el servidor`,
  };

  return {
    embeds: [e],
    components: botonEnlaces(["Abrir VANTS AI", "https://ai.vants.cc"], ["Ir a vants.cc", webUrl(env)]),
    allowed_mentions: { parse: [] },
  };
}

/** POST /gateway/mision — solo el gateway (token compartido VANTS_GATEWAY_TOKEN). */
export async function rutaMisionGateway(request, env) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  if (request.method !== "POST") return json({ ok: false, reason: "usa_post" }, 405);
  const secreto = String(env.VANTS_GATEWAY_TOKEN || "").trim();
  if (!autorizado(request.headers.get("x-vants-service-token") || "", secreto)) {
    return json({ ok: false, reason: "unauthorized" }, 401);
  }

  const m = await request.json().catch(() => null);
  const discordId = String(m?.discordId || "");
  if (!m || !/^\d{5,32}$/.test(discordId) || !m.missionId) return json({ ok: false, reason: "payload_invalido" }, 400);

  const mensaje = mensajeMisionGateway(env, m);
  const out = { ok: false, canal: false, dm: false, messageId: null };
  const motivos = [];

  // 1) Respuesta en el mismo canal donde usó /ia (solo la ve el jugador). Usa el token
  //    de la interacción (válido 15 min): NO depende de DISCORD_BOT_TOKEN ni de los DMs.
  const inter = await buscarInteraccionIa(env, m.missionId, discordId);
  if (inter) {
    const r = await dapi(null, "PATCH", `/webhooks/${inter.application_id}/${inter.token}/messages/@original`, mensaje);
    out.canal = r.ok;
    if (r.ok) await borrarInteraccionIa(env, inter.interaction_id);
    else motivos.push(`canal_${r.status}`);
  } else {
    motivos.push("sin_interaccion");
  }

  // 2) Copia por mensaje privado (necesita DISCORD_BOT_TOKEN válido y DMs abiertos).
  const token = String(env.DISCORD_BOT_TOKEN || "");
  if (!token) {
    motivos.push("falta_discord_bot_token");
  } else {
    const canal = await abrirDM(token, discordId);
    if (!canal.ok) {
      motivos.push(`abrir_dm_${canal.status}`);
    } else {
      const r = await dapi(token, "POST", `/channels/${canal.id}/messages`, mensaje);
      out.dm = r.ok;
      if (r.ok) out.messageId = r.data?.id || null;
      // 50007: el jugador tiene los mensajes privados cerrados
      else motivos.push(r.data?.code === 50007 ? "dm_cerrado" : `discord_${r.status}`);
    }
  }

  out.ok = out.canal || out.dm;
  if (!out.ok || motivos.length) out.reason = motivos.join(",");
  return json(out);
}

// ── Token de la interacción /ia (respaldo sin token de bot) ─────────────────
// Se guarda ANTES de despachar al gateway (sin carreras) y se borra al usarse.
const TTL_INTERACCION_MS = 15 * 60 * 1000;
const SQL_TABLA = `CREATE TABLE IF NOT EXISTS gateway_interacciones (
  interaction_id TEXT PRIMARY KEY,
  discord_id TEXT NOT NULL,
  application_id TEXT NOT NULL,
  token TEXT NOT NULL,
  mission_id TEXT,
  created_at INTEGER NOT NULL
)`;
const esId = (v) => /^\d{5,32}$/.test(String(v || ""));

export async function guardarInteraccionIa(env, body) {
  const db = env?.DB;
  const id = String(body?.id || "");
  const token = String(body?.token || "");
  const app = String(body?.application_id || "");
  const discordId = String(body?.member?.user?.id ?? body?.user?.id ?? "");
  if (!db || !esId(id) || !token || token.length > 1000 || !esId(app) || !esId(discordId)) return false;
  try {
    const ahora = Date.now();
    await db.batch([
      db.prepare(SQL_TABLA),
      db.prepare("DELETE FROM gateway_interacciones WHERE created_at < ?").bind(ahora - TTL_INTERACCION_MS),
      db.prepare("INSERT OR REPLACE INTO gateway_interacciones (interaction_id, discord_id, application_id, token, mission_id, created_at) VALUES (?, ?, ?, ?, NULL, ?)")
        .bind(id, discordId, app, token, ahora),
    ]);
    return true;
  } catch (e) {
    console.error("[vantsbot] no se pudo guardar la interacción /ia:", String(e?.message ?? e));
    return false;
  }
}

export async function asociarMisionIa(env, interactionId, missionId) {
  if (!env?.DB || !esId(interactionId) || !missionId) return;
  try {
    await env.DB.prepare("UPDATE gateway_interacciones SET mission_id = ? WHERE interaction_id = ?")
      .bind(String(missionId), String(interactionId)).run();
  } catch (e) {
    console.error("[vantsbot] no se pudo asociar la misión /ia:", String(e?.message ?? e));
  }
}

async function buscarInteraccionIa(env, missionId, discordId) {
  if (!env?.DB) return null;
  const desde = Date.now() - TTL_INTERACCION_MS;
  try {
    const porMision = await env.DB.prepare(
      "SELECT * FROM gateway_interacciones WHERE mission_id = ? AND created_at >= ? LIMIT 1",
    ).bind(String(missionId), desde).first();
    if (porMision) return porMision;
    // Si el gateway terminó antes de asociar la misión: la última /ia pendiente del jugador.
    return await env.DB.prepare(
      "SELECT * FROM gateway_interacciones WHERE discord_id = ? AND mission_id IS NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
    ).bind(String(discordId), desde).first();
  } catch {
    return null; // tabla aún no creada (nadie usó /ia todavía)
  }
}

async function borrarInteraccionIa(env, interactionId) {
  try {
    await env.DB.prepare("DELETE FROM gateway_interacciones WHERE interaction_id = ?").bind(String(interactionId)).run();
  } catch { /* se limpia sola por TTL */ }
}
