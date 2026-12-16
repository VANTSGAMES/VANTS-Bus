// src/github.js
// Herramienta interna del equipo VANTS: la GitHub App «vants-oauth» envía sus webhooks a
// POST /github/webhook y el bot los publica en el canal de desarrollo de Discord
// (categoría `desarrollo`; si no está configurada, `logs` y luego `staff`).
//
// Eventos: despliegues y CI (workflow_run), versiones (release), PRs (pull_request),
// pushes a la rama principal (push) e instalaciones de la app (installation).
// Seguridad: firma X-Hub-Signature-256 (HMAC-SHA256) con el secreto GITHUB_WEBHOOK_SECRET.
import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { ROJO, txt, dapi, dbFirst } from './util.js';

const CADENA_CANALES = ['desarrollo', 'logs', 'staff'];
const VERDE = 0x57f287;
const AZUL = 0x5865f2;
const MORADO = 0x9b59b6;
const GRIS = 0x99aab5;
const MAX_BODY = 5 * 1024 * 1024;

// Despliegues y publicaciones: se avisan también cuando salen bien.
const FLUJO_DESPLIEGUE = /deploy|desplieg|desplegar|release|publica|build y publicaci/i;

const esBot = (u) => /\[bot\]$/i.test(String(u?.login || '')) || u?.type === 'Bot';
const corto = (sha) => String(sha || '').slice(0, 7);
const primeraLinea = (s) => String(s || '').split('\n')[0];

async function firmaValida(secreto, cuerpo, cabecera) {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(cabecera || ''));
  if (!secreto || !m) return false;
  const clave = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const firma = Buffer.from(await crypto.subtle.sign('HMAC', clave, cuerpo));
  const recibida = Buffer.from(m[1].toLowerCase(), 'hex');
  return recibida.length === firma.length && timingSafeEqual(recibida, firma);
}

/** Traduce un evento de GitHub a un embed de Discord, o null si no se avisa. */
export function mensajeGithub(evento, p) {
  const repo = txt(p?.repository?.full_name || '', 100);
  const autor = p?.sender?.login ? txt(p.sender.login, 60) : null;
  const base = (e) => ({
    ...e,
    footer: { text: `GitHub · ${repo || 'vants-oauth'}${autor ? ` · ${autor}` : ''}` },
    timestamp: new Date().toISOString(),
  });

  if (evento === 'installation' || evento === 'installation_repositories') {
    if (!['created', 'added', 'deleted', 'removed'].includes(p?.action)) return null;
    const cuenta = txt(p?.installation?.account?.login || '', 60);
    const repos = [...(p?.repositories || []), ...(p?.repositories_added || [])].map((r) => r.full_name);
    const quitada = ['deleted', 'removed'].includes(p.action);
    return base({
      title: quitada ? `🔌 vants-oauth quitada de ${cuenta}` : `🔌 vants-oauth instalada en ${cuenta}`,
      description: repos.length ? txt(repos.slice(0, 15).map((r) => `• ${r}`).join('\n'), 1500) : undefined,
      color: quitada ? GRIS : AZUL,
    });
  }

  if (evento === 'workflow_run') {
    const w = p?.workflow_run;
    if (p?.action !== 'completed' || !w) return null;
    const c = w.conclusion;
    if (['skipped', 'neutral', 'cancelled', 'action_required', 'stale'].includes(c)) return null;
    const ok = c === 'success';
    const despliegue = FLUJO_DESPLIEGUE.test(w.name || '');
    if (ok && !despliegue) return null; // los tests en verde no hacen ruido
    return base({
      title: ok ? `🚀 Despliegue OK · ${txt(w.name, 150)}` : `❌ Falló · ${txt(w.name, 150)}`,
      url: w.html_url,
      color: ok ? VERDE : ROJO,
      fields: [
        { name: 'Repo', value: repo || '—', inline: true },
        { name: 'Rama', value: txt(w.head_branch, 80), inline: true },
        { name: 'Commit', value: `\`${corto(w.head_sha)}\` ${txt(primeraLinea(w.head_commit?.message), 150)}`, inline: false },
      ],
    });
  }

  if (evento === 'release') {
    const r = p?.release;
    if (p?.action !== 'published' || !r) return null;
    return base({
      title: `🏷️ Nueva versión ${txt(r.tag_name, 60)}${r.prerelease ? ' (pre-release)' : ''} · ${repo}`,
      url: r.html_url,
      description: txt(r.name && r.name !== r.tag_name ? `**${r.name}**\n${r.body || ''}` : r.body || '', 1500) || undefined,
      color: MORADO,
    });
  }

  if (evento === 'pull_request') {
    const pr = p?.pull_request;
    if (!pr) return null;
    const n = `#${pr.number}`;
    const titulo = txt(pr.title, 150);
    if (p.action === 'closed' && pr.merged) {
      return base({ title: `✅ PR ${n} fusionado: ${titulo}`, url: pr.html_url, color: VERDE,
        fields: [{ name: 'Repo', value: repo || '—', inline: true }, { name: 'Hacia', value: txt(pr.base?.ref, 60), inline: true }] });
    }
    if (esBot(p.sender) || esBot(pr.user)) return null; // Dependabot y otros bots: solo cuando se fusionan
    if (p.action === 'opened' || p.action === 'reopened' || p.action === 'ready_for_review') {
      return base({
        title: `🔀 PR ${n} ${p.action === 'ready_for_review' ? 'listo para revisar' : 'abierto'}${pr.draft ? ' (borrador)' : ''}: ${titulo}`,
        url: pr.html_url,
        color: AZUL,
        description: pr.body ? txt(pr.body, 600) : undefined,
        fields: [{ name: 'Repo', value: repo || '—', inline: true }, { name: 'Rama', value: `${txt(pr.head?.ref, 60)} → ${txt(pr.base?.ref, 60)}`, inline: true }],
      });
    }
    if (p.action === 'closed') {
      return base({ title: `🗑️ PR ${n} cerrado sin fusionar: ${titulo}`, url: pr.html_url, color: GRIS });
    }
    return null;
  }

  if (evento === 'push') {
    const rama = String(p?.ref || '').replace(/^refs\/heads\//, '');
    const principal = p?.repository?.default_branch;
    const commits = Array.isArray(p?.commits) ? p.commits : [];
    if (!principal || rama !== principal || p.deleted || !commits.length || esBot(p.sender)) return null;
    const lineas = commits.slice(-5).reverse().map((c) =>
      `[\`${corto(c.id)}\`](${c.url}) ${txt(primeraLinea(c.message), 90)} — ${txt(c.author?.username || c.author?.name, 40)}`);
    if (commits.length > 5) lineas.push(`…y ${commits.length - 5} más`);
    return base({
      title: `📦 ${commits.length} commit${commits.length === 1 ? '' : 's'} en ${txt(rama, 60)} · ${repo}`,
      url: p.compare,
      description: txt(lineas.join('\n'), 1800),
      color: GRIS,
    });
  }

  return null;
}

async function canalDesarrollo(env) {
  for (const cat of CADENA_CANALES) {
    try {
      const f = await dbFirst(env, 'SELECT channel_id FROM discord_channels WHERE category = ? LIMIT 1', [cat]);
      if (f?.channel_id) return { id: String(f.channel_id), categoria: cat };
    } catch { /* sigue con el siguiente */ }
  }
  return null;
}

/** POST /github/webhook */
export async function rutaGithub(request, env) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  if (request.method !== 'POST') return json({ ok: false, reason: 'usa_post' }, 405);
  const secreto = String(env.GITHUB_WEBHOOK_SECRET || '');
  if (secreto.length < 32) return json({ ok: false, reason: 'webhook_no_configurado' }, 503);

  const largo = Number(request.headers.get('content-length') || 0);
  if (largo > MAX_BODY) return json({ ok: false, reason: 'demasiado_grande' }, 413);
  const cuerpo = new Uint8Array(await request.arrayBuffer());
  if (cuerpo.byteLength > MAX_BODY) return json({ ok: false, reason: 'demasiado_grande' }, 413);
  if (!(await firmaValida(secreto, cuerpo, request.headers.get('x-hub-signature-256')))) {
    return json({ ok: false, reason: 'firma_invalida' }, 401);
  }

  const evento = String(request.headers.get('x-github-event') || '');
  let p;
  try { p = JSON.parse(new TextDecoder().decode(cuerpo)); } catch { return json({ ok: false, reason: 'json_invalido' }, 400); }
  if (evento === 'ping') return json({ ok: true, pong: true, zen: txt(p?.zen, 120) });

  const embed = mensajeGithub(evento, p);
  if (!embed) return json({ ok: true, enviado: false, motivo: 'ignorado' });

  const token = String(env.DISCORD_BOT_TOKEN || '');
  if (!token) return json({ ok: false, enviado: false, motivo: 'falta_discord_bot_token' }, 200);
  const canal = await canalDesarrollo(env);
  if (!canal) return json({ ok: false, enviado: false, motivo: 'sin canal: configura /vants canal desarrollo' }, 200);

  const r = await dapi(token, 'POST', `/channels/${canal.id}/messages`, { embeds: [embed], allowed_mentions: { parse: [] } });
  return json({ ok: r.ok, enviado: r.ok, categoria: canal.categoria, ...(r.ok ? {} : { motivo: `discord_${r.status}` }) });
}
