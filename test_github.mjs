import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { rutaGithub, mensajeGithub } from './src/github.js';

const SECRETO = 'g'.repeat(40);

function d1Falsa(canales) {
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE discord_channels (category TEXT PRIMARY KEY, channel_id TEXT)');
  for (const [cat, id] of Object.entries(canales)) sql.prepare('INSERT INTO discord_channels VALUES (?, ?)').run(cat, id);
  const stmt = (q, args = []) => ({
    bind: (...a) => stmt(q, a),
    first: async () => sql.prepare(q).get(...args) ?? null,
    run: async () => sql.prepare(q).run(...args),
    all: async () => ({ results: sql.prepare(q).all(...args) }),
  });
  return { prepare: (q) => stmt(q) };
}

const llamadas = [];
globalThis.fetch = async (url, init = {}) => {
  llamadas.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
  return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
};

const env = { GITHUB_WEBHOOK_SECRET: SECRETO, DISCORD_BOT_TOKEN: 'bot-test', DB: d1Falsa({ desarrollo: '111', logs: '222' }) };
const firmar = (cuerpo, secreto = SECRETO) => 'sha256=' + crypto.createHmac('sha256', secreto).update(cuerpo).digest('hex');
const req = (evento, payload, { firma, secreto } = {}) => {
  const cuerpo = JSON.stringify(payload);
  return new Request('https://bot.vants.cc/github/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': evento, 'X-Hub-Signature-256': firma ?? firmar(cuerpo, secreto) },
    body: cuerpo,
  });
};
const repo = { full_name: 'VANTSGAMES/VANTS-desktop', default_branch: 'main' };
const humano = { login: 'feispla', type: 'User' };
const dependabot = { login: 'dependabot[bot]', type: 'Bot' };
const enviar = async (evento, payload, e = env) => {
  llamadas.length = 0;
  const r = await rutaGithub(req(evento, payload), e);
  return { status: r.status, d: await r.json(), msg: llamadas[0]?.body, url: llamadas[0]?.url };
};

// 1. Sin secreto configurado: no acepta nada
{
  const r = await rutaGithub(req('ping', { zen: 'x' }), { ...env, GITHUB_WEBHOOK_SECRET: '' });
  assert.equal(r.status, 503);
}

// 2. Firma inválida o ausente: 401 y no toca Discord
{
  llamadas.length = 0;
  assert.equal((await rutaGithub(req('push', {}, { secreto: 'otro-secreto-de-40-caracteres-xxxxxxxxx' }), env)).status, 401);
  assert.equal((await rutaGithub(req('push', {}, { firma: '' }), env)).status, 401);
  assert.equal((await rutaGithub(req('push', {}, { firma: 'sha1=abc' }), env)).status, 401);
  assert.equal(llamadas.length, 0);
}

// 3. ping de GitHub al guardar la app
{
  const { status, d } = await enviar('ping', { zen: 'Keep it logically awesome.' });
  assert.equal(status, 200);
  assert.equal(d.pong, true);
  assert.equal(llamadas.length, 0);
}

// 4. Un flujo que falla avisa en rojo al canal de desarrollo
{
  const { d, msg, url } = await enviar('workflow_run', {
    action: 'completed', repository: repo, sender: humano,
    workflow_run: { name: 'vantsbot · tests', conclusion: 'failure', html_url: 'https://github.com/x/actions/runs/1', head_branch: 'main', head_sha: 'abcdef1234567', head_commit: { message: 'fix: algo\n\ndetalle' } },
  });
  assert.equal(d.enviado, true);
  assert.equal(d.categoria, 'desarrollo');
  assert.match(url, /\/channels\/111\/messages$/);
  const e = msg.embeds[0];
  assert.equal(e.title, '❌ Falló · vantsbot · tests');
  assert.equal(e.color, 0xe30613);
  assert.match(e.fields.find((f) => f.name === 'Commit').value, /`abcdef1` fix: algo$/);
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
}

// 5. Tests en verde: silencio. Despliegue en verde: aviso
{
  const run = (name) => ({ action: 'completed', repository: repo, sender: humano, workflow_run: { name, conclusion: 'success', html_url: 'u', head_branch: 'main', head_sha: '1234567' } });
  assert.equal((await enviar('workflow_run', run('vantsbot · tests'))).d.motivo, 'ignorado');
  assert.equal((await enviar('workflow_run', { ...run('x'), workflow_run: { ...run('x').workflow_run, conclusion: 'cancelled' } })).d.motivo, 'ignorado');
  const { msg } = await enviar('workflow_run', run('Deploy VANTS AI Gateway (Cloudflare Worker · gateway.vants.cc)'));
  assert.match(msg.embeds[0].title, /^🚀 Despliegue OK · Deploy VANTS AI Gateway/);
  assert.match((await enviar('workflow_run', run('Release Windows + WinGet (VANTSGAMES.VANTS)'))).msg.embeds[0].title, /^🚀/);
}

// 6. Nueva versión del launcher
{
  const { msg } = await enviar('release', { action: 'published', repository: repo, sender: humano, release: { tag_name: 'v1.7.12', name: 'VANTS PC 1.7.12', body: 'Arreglos del instalador', html_url: 'https://github.com/r', prerelease: false } });
  assert.equal(msg.embeds[0].title, '🏷️ Nueva versión v1.7.12 · VANTSGAMES/VANTS-desktop');
  assert.match(msg.embeds[0].description, /\*\*VANTS PC 1\.7\.12\*\*\nArreglos del instalador/);
  assert.equal((await enviar('release', { action: 'created', repository: repo, release: {} })).d.motivo, 'ignorado');
}

// 7. PRs: Dependabot solo cuando se fusiona; humanos al abrir; @everyone neutralizado
{
  const pr = (extra) => ({ number: 48, title: 'bump electron', html_url: 'h', user: dependabot, base: { ref: 'main' }, head: { ref: 'dep' }, ...extra });
  assert.equal((await enviar('pull_request', { action: 'opened', repository: repo, sender: dependabot, pull_request: pr() })).d.motivo, 'ignorado');
  assert.equal((await enviar('pull_request', { action: 'closed', repository: repo, sender: dependabot, pull_request: pr({ merged: false }) })).d.motivo, 'ignorado');
  assert.equal((await enviar('pull_request', { action: 'closed', repository: repo, sender: humano, pull_request: pr({ merged: true }) })).msg.embeds[0].title, '✅ PR #48 fusionado: bump electron');
  const { msg } = await enviar('pull_request', { action: 'opened', repository: repo, sender: humano, pull_request: pr({ user: humano, title: 'feat: launcher @everyone', draft: true, body: 'cuerpo' }) });
  assert.match(msg.embeds[0].title, /^🔀 PR #48 abierto \(borrador\): feat: launcher @\u200beveryone$/);
  assert.equal((await enviar('pull_request', { action: 'synchronize', repository: repo, sender: humano, pull_request: pr({ user: humano }) })).d.motivo, 'ignorado');
}

// 8. Push: solo a la rama principal, con la lista de commits
{
  const commits = Array.from({ length: 7 }, (_, i) => ({ id: `${i}abcdef0000`, url: `https://c/${i}`, message: `cambio ${i}\nmás`, author: { username: 'feispla' } }));
  assert.equal((await enviar('push', { ref: 'refs/heads/claude/x', repository: repo, sender: humano, commits })).d.motivo, 'ignorado');
  assert.equal((await enviar('push', { ref: 'refs/heads/main', repository: repo, sender: humano, commits: [] })).d.motivo, 'ignorado');
  const { msg } = await enviar('push', { ref: 'refs/heads/main', repository: repo, sender: humano, commits, compare: 'https://github.com/compare' });
  const e = msg.embeds[0];
  assert.equal(e.title, '📦 7 commits en main · VANTSGAMES/VANTS-desktop');
  assert.match(e.description, /^\[`6abcdef`\]\(https:\/\/c\/6\) cambio 6 — feispla/);
  assert.match(e.description, /…y 2 más$/);
}

// 9. Instalación de la app y fallback de canal a `logs`
{
  const envLogs = { ...env, DB: d1Falsa({ logs: '222' }) };
  const { d, url, msg } = await enviar('installation', { action: 'created', sender: humano, installation: { account: { login: 'VANTSGAMES' } }, repositories: [{ full_name: 'VANTSGAMES/VANTS-Bus' }] }, envLogs);
  assert.equal(d.categoria, 'logs');
  assert.match(url, /\/channels\/222\//);
  assert.equal(msg.embeds[0].title, '🔌 vants-oauth instalada en VANTSGAMES');
  const sinCanal = await enviar('release', { action: 'published', repository: repo, release: { tag_name: 'v1' } }, { ...env, DB: d1Falsa({}) });
  assert.match(sinCanal.d.motivo, /configura \/vants canal desarrollo/);
}

// 10. Eventos desconocidos: ignorados sin error
{
  assert.equal(mensajeGithub('star', { action: 'created' }), null);
  assert.equal((await enviar('issues', { action: 'opened', repository: repo })).d.motivo, 'ignorado');
}

console.log('OK: GitHub App vants-oauth → canal de desarrollo (firma HMAC, despliegues, releases, PRs, push, instalación)');
