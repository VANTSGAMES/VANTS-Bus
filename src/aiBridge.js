// src/aiBridge.js
import { ROJO, PERM, esStaff, txt, embedBase, campo } from "./util.js";
import { guardarInteraccionIa, asociarMisionIa } from "./gatewayDm.js";

const PROD_FORBIDDEN_HOSTS = new Set(["vants.cc", "www.vants.cc", "int.vants.cc", "fn.vants.cc"]);

/**
 * Envía una misión asíncrona al VANTS AI Gateway (<2.5 s para respetar el
 * límite de 3 s de Discord Interactions). En APP_ENV=preview bloquea cualquier
 * destino hacia hosts de producción.
 */
/**
 * Usa el Service Binding VANTS_GATEWAY (Worker→Worker, sin salir a Internet) si existe;
 * si no, fetch normal a VANTS_GATEWAY_URL. Un fetchImpl inyectado (tests) tiene prioridad.
 */
function gatewayFetch(env, fetchImpl) {
  if (fetchImpl !== fetch) return fetchImpl;
  const binding = env?.VANTS_GATEWAY;
  if (binding && typeof binding.fetch === "function") {
    return (url, init) => binding.fetch(new Request(url, init));
  }
  return fetchImpl;
}

export async function despacharMisionGateway(
  env,
  { prompt, discordId, interactionId, game, staff = false },
  fetchImpl = fetch,
) {
  const doFetch = gatewayFetch(env, fetchImpl);
  const baseUrl = String(env?.VANTS_GATEWAY_URL || "").trim().replace(/\/+$/, "");
  const token = String(env?.VANTS_GATEWAY_TOKEN || "").trim();
  if (!baseUrl || !token) {
    return { ok: false, disabled: true, error: "gateway_not_configured" };
  }

  let parsed;
  try {
    parsed = new URL(`${baseUrl}/api/v1/missions`);
  } catch {
    return { ok: false, error: "invalid_gateway_url" };
  }
  const appEnv = String(env?.APP_ENV || "").trim().toLowerCase();
  if (appEnv === "preview" && PROD_FORBIDDEN_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: "preview_isolation_blocked_prod_host" };
  }

  const idemRaw = String(interactionId || `${discordId || "anon"}_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, "");
  const idemKey = `discord_${idemRaw}`.padEnd(16, "0").slice(0, 128);

  const payload = {
    prompt: String(prompt || "").trim().slice(0, 4000),
    sourceApp: "discord",
    language: "es",
    ...(game ? { game: String(game).trim().slice(0, 64) } : {}),
    context: { discordId: String(discordId || "").slice(0, 32) },
  };

  try {
    const res = await doFetch(parsed.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": idemKey,
        // El gateway responde 202 'queued' al instante y procesa en segundo plano.
        Prefer: "respond-async",
        "X-VANTS-Caller": "vantsbot",
        "X-VANTS-Actor-Sub": `discord:${String(discordId || "anon").replace(/[^0-9a-zA-Z_-]/g, "").slice(0, 32)}`,
        // Solo staff verificado por permisos de Discord; el gateway nunca concede platform_owner al bot.
        "X-VANTS-Service-Role": staff ? "staff" : "player",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2500),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, status: res.status, error: data?.code || data?.message || `http_${res.status}` };
    }
    return {
      ok: true,
      status: res.status,
      missionId: data?.missionId || null,
      traceId: data?.traceId || null,
      missionStatus: data?.status || "queued",
    };
  } catch (err) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(String(err?.message || err));
    return { ok: false, status: isTimeout ? 504 : 502, error: isTimeout ? "gateway_timeout" : String(err?.message || err).slice(0, 120) };
  }
}

export async function decidirAprobacionGateway(env, { approvalId, decision, note }, fetchImpl = fetch) {
  const doFetch = gatewayFetch(env, fetchImpl);
  const baseUrl = String(env?.VANTS_GATEWAY_URL || "").trim().replace(/\/+$/, "");
  const token = String(env?.VANTS_GATEWAY_TOKEN || "").trim();
  if (!baseUrl || !token) return { ok: false, status: 503, error: "gateway_not_configured" };
  let parsed;
  try {
    parsed = new URL(`${baseUrl}/api/v1/approvals/${encodeURIComponent(approvalId)}/decision`);
  } catch {
    return { ok: false, status: 400, error: "invalid_gateway_url" };
  }
  if (String(env?.APP_ENV || "").trim().toLowerCase() === "preview" && PROD_FORBIDDEN_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, status: 403, error: "preview_isolation_blocked_prod_host" };
  }
  const res = await doFetch(parsed.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "X-VANTS-Caller": "vantsbot",
      "X-VANTS-Service-Role": "staff",
    },
    body: JSON.stringify({ decision, ...(note ? { note: String(note).slice(0, 500) } : {}) }),
    signal: AbortSignal.timeout(2500),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data, error: res.ok ? null : (data?.code || data?.message || `http_${res.status}`) };
}

async function llamarVantsAi(env, ruta, body, { discordId, staff = false }) {
  const binding = env.VANTS_INT_SERVICE;
  const secret = String(env.VANTS_INTERNAL_SECRET || "").trim();
  if (!binding || !secret) {
    return { ok: false, status: 503, data: { error: "vants_ai_no_enlazado" } };
  }

  const req = new Request(`https://int.vants.cc${ruta}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Vants-Internal": secret,
      "X-Vants-Discord-Id": String(discordId || ""),
      "X-Vants-Staff": staff ? "1" : "0",
    },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(55000),
  });

  try {
    const res = await binding.fetch(req);
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError" || /timeout|aborted/i.test(String(err?.message || err));
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      data: { error: isTimeout ? "vants_ai_bridge_timeout" : String(err?.message || err).slice(0, 120) },
    };
  }
}

export async function comandoScout(env, body) {
  const discordId = String(body?.member?.user?.id ?? body?.user?.id ?? "");
  const nick = String((body?.data?.options ?? []).find((o) => o.name === "nick")?.value ?? "").trim();
  const staff = await esStaff(env, body, PERM.MANAGE_GUILD);

  const r = await llamarVantsAi(env, "/ai/scout/jugador", nick ? { nick } : {}, { discordId, staff });
  if (!r.ok || !r.data?.reporte) {
    const err = r.data?.error || `HTTP ${r.status}`;
    if (err === "jugador_no_encontrado") {
      return { flags: 64, content: "❌ No encontré ese perfil en VANTS. Vincula tu cuenta en https://vants.cc/perfil/cuentas o indica `nick:`." };
    }
    if (err === "limite_diario_ai") {
      return { flags: 64, content: "⏳ Alcanzaste tu límite diario de análisis IA. Mejora a **VANTS PRO** en https://vants.cc/membresias para ampliar tu cuota." };
    }
    return { flags: 64, content: `❌ Error en VANTS Scout AI: \`${txt(err, 100)}\`` };
  }

  const rep = r.data.reporte;
  const e = embedBase(`🎯 Scouting IA · ${txt(r.data.jugador?.nick, 40)}`, `**Recomendación:** ${txt(rep.recomendacion_fichaje, 300)}`);
  campo(e, "📊 Score", `**${rep.performance_score}/100**`, true);
  campo(e, "🏅 Tier", txt(rep.tier_sugerido, 40), true);
  if (rep.rol_ideal) campo(e, "🎮 Rol ideal", txt(rep.rol_ideal, 40), true);
  if (Array.isArray(rep.fortalezas) && rep.fortalezas.length) {
    campo(e, "✅ Fortalezas", rep.fortalezas.map((x) => `• ${txt(x, 120)}`).join("\n").slice(0, 900));
  }
  if (Array.isArray(rep.areas_mejora) && rep.areas_mejora.length) {
    campo(e, "🔧 A mejorar", rep.areas_mejora.map((x) => `• ${txt(x, 120)}`).join("\n").slice(0, 900));
  }
  e.footer = { text: `VANTS Core AI · Restantes hoy: ${r.data.cuota?.restantes ?? "—"}` };
  return { embeds: [e] };
}

export async function comandoIaCore(env, body, pregunta, fetchImpl = fetch) {
  const discordId = String(body?.member?.user?.id ?? body?.user?.id ?? "");
  const interactionId = String(body?.id ?? "");
  const staff = await esStaff(env, body, PERM.MANAGE_GUILD);

  // Si el VANTS AI Gateway está configurado, despacha asíncrono (<2.5s, 202 queued)
  if (env?.VANTS_GATEWAY_URL && env?.VANTS_GATEWAY_TOKEN) {
    // Guarda el token de esta interacción ANTES de despachar: cuando el gateway termine,
    // el bot reemplaza este aviso por la respuesta completa (sin depender de los DMs).
    await guardarInteraccionIa(env, body);
    const gw = await despacharMisionGateway(env, { prompt: pregunta, discordId, interactionId, staff }, fetchImpl);
    if (gw.ok && gw.missionId) {
      await asociarMisionIa(env, interactionId, gw.missionId);
      return {
        flags: 64,
        embeds: [{
          title: "🧠 VANTS AI está trabajando en tu orden",
          description: `Tu orden fue aceptada. En unos segundos **la respuesta completa aparece aquí mismo** (solo tú la ves) y te envío una copia por mensaje privado 📩\n\n**ID:** \`${txt(gw.missionId, 40)}\` · **Estado:** \`${txt(gw.missionStatus, 20)}\`\n-# La copia por privado necesita los mensajes directos del servidor activados.`,
          color: ROJO,
          footer: { text: `Trace: ${txt(gw.traceId || "—", 40)}` },
        }],
      };
    }
  }

  const r = await llamarVantsAi(env, "/ai/dispatch", {
    prompt: pregunta,
    user_role: staff ? "owner" : "player",
  }, { discordId, staff });

  if (!r.ok || !r.data?.response) return null;

  const e = {
    title: `🤖 VANTS Core AI · ${txt(r.data.routing?.target_agent, 20)}`,
    description: txt(r.data.response, 1900),
    color: ROJO,
    footer: { text: r.data.requiere_aprobacion ? `Pendiente de aprobación (#${r.data.task_id.slice(0, 8)})` : "VANTS Core AI · vants.cc" },
  };
  return { flags: 64, embeds: [e] };
}

export async function botonAi(env, body, fetchImpl = fetch) {
  if (!await esStaff(env, body, PERM.MANAGE_GUILD)) {
    return { tipo: 4, data: { flags: 64, content: "🚫 Solo el staff de VANTS puede aprobar o rechazar borradores de IA." } };
  }

  const [prefijo, accion, taskId] = String(body?.data?.custom_id || "").split(":");
  const discordId = String(body?.member?.user?.id ?? body?.user?.id ?? "");

  // Botón one-shot del nuevo VANTS AI Gateway: gw:approve:<approvalId> | gw:reject:<approvalId>
  if (prefijo === "gw" && ["approve", "reject"].includes(accion) && /^apr_[a-zA-Z0-9_-]{8,64}$/.test(taskId || "")) {
    return {
      tipo: 6,
      etiqueta: accion === "approve" ? "⏳ Enviando aprobación al Gateway…" : "⏳ Rechazando solicitud en Gateway…",
      trabajo: async () => {
        const r = await decidirAprobacionGateway(
          env,
          { approvalId: taskId, decision: accion, note: `Discord staff ${discordId}` },
          fetchImpl,
        );
        if (!r.ok) {
          return { flags: 64, content: `❌ Gateway rechazó la decisión: \`${txt(r.error || r.status, 120)}\`` };
        }
        const ok = accion === "approve";
        return {
          embeds: [{
            title: ok ? "✅ Aprobación Gateway Registrada" : "🗑️ Solicitud Gateway Rechazada",
            description: `Solicitud \`${txt(taskId, 40)}\` procesada por <@${discordId}>.${r.data?.dryRun ? " *(Modo Preview Dry-Run)*" : ""}`,
            color: ok ? 5763719 : 10070709,
          }],
        };
      },
    };
  }

  if (!["approve", "reject"].includes(accion) || !/^[0-9a-f-]{36}$/i.test(taskId || "")) {
    return { tipo: 4, data: { flags: 64, content: "❌ Botón de IA inválido." } };
  }

  return {
    tipo: 6,
    etiqueta: accion === "approve" ? "⏳ Aprobando y ejecutando acción…" : "⏳ Rechazando borrador…",
    trabajo: async () => {
      const r = await llamarVantsAi(env, `/ai/tasks/${taskId}/${accion}`, {}, { discordId, staff: true });
      if (!r.ok) {
        return { flags: 64, content: `❌ No se pudo actualizar la tarea: \`${txt(r.data?.error || r.status, 120)}\`` };
      }
      const ok = accion === "approve";
      return {
        embeds: [{
          title: ok ? "✅ Borrador IA Aprobado" : "🗑️ Borrador IA Rechazado",
          description: ok
            ? `Tarea \`${taskId.slice(0, 8)}\` aprobada por <@${discordId}>.${r.data?.ejecucion?.ejecutado ? " Publicado automáticamente en Discord." : ""}`
            : `Tarea \`${taskId.slice(0, 8)}\` descartada por <@${discordId}>.`,
          color: ok ? 5763719 : 10070709,
        }],
      };
    },
  };
}
