// src/gatewayDm.js
// Cerebro VANTS → jugador: cuando vants-ai-gateway termina una misión lanzada con /ia,
// llama a POST /gateway/mision (Service Binding VANTS_BOT) y el bot envía la respuesta
// por mensaje privado con un embed explicado.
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

  const token = String(env.DISCORD_BOT_TOKEN || "");
  if (!token) return json({ ok: false, reason: "falta_discord_bot_token" }, 503);

  const canal = await abrirDM(token, discordId);
  if (!canal.ok) return json({ ok: false, dm: false, reason: `abrir_dm_${canal.status}` }, 200);

  const r = await dapi(token, "POST", `/channels/${canal.id}/messages`, mensajeMisionGateway(env, m));
  if (!r.ok) {
    // 50007: el jugador tiene los mensajes privados cerrados
    const motivo = r.data?.code === 50007 ? "dm_cerrado" : `discord_${r.status}`;
    return json({ ok: false, dm: false, reason: motivo }, 200);
  }
  return json({ ok: true, dm: true, messageId: r.data?.id || null });
}
