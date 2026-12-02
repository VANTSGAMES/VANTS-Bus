// Validación: importa los módulos del Worker y verifica el menú de comandos
import { COMANDOS } from './src/defs.js';
import { construir } from './src/index.js';
import { ia } from './src/openai.js';
import { esStaff, PERM } from './src/util.js';
import { comandoScout, comandoIaCore, botonAi } from './src/aiBridge.js';
import { anunciarEventoBus } from './src/bus.js';

const ESPERADOS = [
  'ayuda', 'perfil', 'ranking', 'torneos', 'eventos', 'calendario', 'planes',
  'reglas', 'soporte', 'ia', 'scout', 'vants', 'warn',
  'kick', 'ban', 'mute', 'unmute', 'clear', 'lock', 'unlock', 'informe',
];

const nombres = COMANDOS.map((c) => c.name);
const falta = ESPERADOS.filter((n) => !nombres.includes(n));
const sobra = nombres.filter((n) => !ESPERADOS.includes(n));
if (falta.length || sobra.length) {
  console.error('FALTA:', falta, 'SOBRA:', sobra);
  process.exit(1);
}

// Verificar subcomandos y choices
const vants = COMANDOS.find((c) => c.name === 'vants');
const subs = vants.options.map((o) => o.name);
console.assert(subs.join(',') === 'canal,estado,rol', 'subcomandos vants mal');
const grupoRol = vants.options.find((o) => o.name === 'rol');
console.assert(grupoRol.type === 2 && grupoRol.options.map((o) => o.name).join(',') === 'agregar,quitar,lista', 'grupo /vants rol mal');
console.assert(grupoRol.options[0].options[0].type === 8, 'opción rol debe ser type 8 (ROLE)');
const choices = vants.options[0].options[0].choices.map((c) => c.value);
console.assert(choices.join(',') === 'anuncios,registros,ranked,staff,logs,directos,resultados,agenda,clips', 'choices mal');
const soporte = COMANDOS.find((c) => c.name === 'soporte');
console.assert(soporte.options[0].name === 'pregunta' && soporte.options[0].required === false, 'soporte pregunta mal');
const cmdIa = COMANDOS.find((c) => c.name === 'ia');
console.assert(cmdIa.options[0].name === 'pregunta' && cmdIa.options[0].required === true, 'ia pregunta mal');
console.assert(
  cmdIa.options[1].choices.map((c) => c.value).join(',') === 'nano,mini,sol,astra,terra,luna',
  'choices de modelo de /ia mal',
);
const cmdScout = COMANDOS.find((c) => c.name === 'scout');
console.assert(cmdScout.options[0].name === 'nick' && cmdScout.options[0].required === false, 'scout nick mal');

// default_member_permissions: los 10 de staff ocultos para miembros, los demás públicos
const PERMISOS_ESPERADOS = {
  vants: '32', informe: '32',
  warn: '1099511627776', kick: '2', ban: '4', mute: '1099511627776',
  unmute: '1099511627776', clear: '8192', lock: '16', unlock: '16',
};
for (const c of COMANDOS) {
  const esperado = PERMISOS_ESPERADOS[c.name] ?? null;
  console.assert((c.default_member_permissions ?? null) === esperado, `default_member_permissions de /${c.name} mal`);
}
console.assert(Object.keys(PERMISOS_ESPERADOS).length === 10, 'deben ser 10 comandos de staff ocultos');

// esStaff: pasa por bit de Discord, por rol de D1 o por admin; niega al resto
const dbStaff = {
  prepare(sql) {
    return {
      bind: (...p) => ({
        all: async () => (sql.includes('roles_admin') ? { results: [{ role_id: 'rol-staff-1' }] } : { results: [] }),
        first: async () => null,
        run: async () => ({ meta: { changes: 1 } }),
      }),
    };
  },
};
const bodyStaff = { guild_id: 'g1', member: { user: { id: 'u1' }, permissions: '0', roles: ['rol-staff-1'] } };
console.assert((await esStaff({ DB: dbStaff }, bodyStaff, PERM.MANAGE_GUILD)) === true, 'esStaff por rol D1 mal');
console.assert((await esStaff({ DB: dbStaff }, { guild_id: 'g1', member: { user: { id: 'u1' }, permissions: '0', roles: ['otro'] } }, PERM.MANAGE_GUILD)) === false, 'esStaff niega sin rol mal');
console.assert((await esStaff({ DB: dbStaff }, { member: { user: { id: 'u1' }, permissions: '8' } }, PERM.MANAGE_GUILD)) === true, 'esStaff por admin mal');
console.assert((await esStaff({ DB: dbStaff }, { member: { user: { id: 'u1' }, permissions: '0' } }, PERM.MANAGE_GUILD)) === false, 'esStaff sin roles ni permiso mal');

// Handler instalable
const handler = construir({ saltarFirma: true });
if (typeof handler !== 'function') throw new Error('handler no es función');

const fetchReal = globalThis.fetch;

// ── /ia con cerebro dual: OpenAI primario, Claude de respaldo ────────────────
const bodyIa = (id, modelo) => ({
  member: { user: { id }, permissions: '0' },
  data: { options: [{ name: 'pregunta', value: '¿cómo funciona VANTS?' }, ...(modelo ? [{ name: 'modelo', value: modelo }] : [])] },
});

// A) sin OPENAI_API_KEY pero con ANTHROPIC_API_KEY → responde Claude (respaldo)
globalThis.fetch = async (url) => (String(url).includes('anthropic')
  ? { status: 200, json: async () => ({ content: [{ type: 'text', text: 'Respuesta de Claude' }] }) }
  : { status: 200, json: async () => ({ choices: [{ message: { content: 'de openai' } }] }) });
let rIa = await ia({ ANTHROPIC_API_KEY: 'k' }, bodyIa('ia-a'));
console.assert(rIa.embeds?.[0]?.description === 'Respuesta de Claude', 'ia solo-claude mal');
console.assert(String(rIa.embeds?.[0]?.footer?.text).includes('respaldo'), 'ia solo-claude footer mal');

// B) OpenAI sin créditos (429) → Claude responde
globalThis.fetch = async (url) => (String(url).includes('anthropic')
  ? { status: 200, json: async () => ({ content: [{ type: 'text', text: 'Claude salva la pregunta' }] }) }
  : { status: 429, json: async () => ({ error: { code: 'insufficient_quota', message: 'insufficient_quota' } }) });
rIa = await ia({ OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' }, bodyIa('ia-b'));
console.assert(rIa.embeds?.[0]?.description === 'Claude salva la pregunta', 'ia respaldo por quota mal');

// C) ambos fallan → aviso de OpenAI + nota de que Claude tampoco pudo
globalThis.fetch = async (url) => (String(url).includes('anthropic')
  ? { status: 500, json: async () => ({}) }
  : { status: 429, json: async () => ({ error: { code: 'insufficient_quota', message: 'sin créditos' } }) });
rIa = await ia({ OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' }, bodyIa('ia-c'));
console.assert(String(rIa.content).includes('no tiene créditos') && String(rIa.content).includes('respaldo de Claude'), 'ia doble fallo mal');

// D) OpenAI feliz → sin respaldo, footer de OpenAI
globalThis.fetch = async (url) => (String(url).includes('anthropic')
  ? { status: 500, json: async () => ({}) }
  : { status: 200, json: async () => ({ choices: [{ message: { content: 'Respuesta normal de OpenAI' } }] }) });
rIa = await ia({ OPENAI_API_KEY: 'k' }, bodyIa('ia-d'));
console.assert(String(rIa.embeds?.[0]?.footer?.text).includes('OpenAI') && !String(rIa.embeds?.[0]?.footer?.text).includes('respaldo'), 'ia normal footer mal');

globalThis.fetch = fetchReal; // restaurar red

// ── VANTS Core AI Bridge (/scout, /ia core, botones ai:approve/reject, bus) ─
{
  const llamadasAi = [];
  const fakeIntService = {
    async fetch(req) {
      const u = new URL(req.url);
      const body = await req.json();
      llamadasAi.push({ path: u.pathname, internal: req.headers.get('X-Vants-Internal'), body });
      if (u.pathname === '/ai/scout/jugador') {
        return new Response(JSON.stringify({
          ok: true,
          jugador: { pid: 'p1', nick: body.nick || 'Feis' },
          reporte: {
            performance_score: 88,
            tier_sugerido: 'VANTS Pro',
            rol_ideal: 'Entry Fragger',
            fortalezas: ['HS% alto'],
            areas_mejora: ['Utilidad'],
            recomendacion_fichaje: 'Fichaje recomendado',
          },
          cuota: { restantes: 2 },
        }), { status: 200 });
      }
      if (u.pathname === '/ai/dispatch') {
        return new Response(JSON.stringify({
          ok: true,
          task_id: '11111111-2222-3333-4444-555555555555',
          routing: { target_agent: 'community' },
          response: 'Respuesta unificada de VANTS Core AI.',
          requiere_aprobacion: false,
        }), { status: 200 });
      }
      if (u.pathname.endsWith('/approve')) {
        return new Response(JSON.stringify({ ok: true, ejecucion: { ejecutado: true } }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: false, error: 'no_encontrado' }), { status: 404 });
    },
  };
  const envAi = {
    DB: dbStaff,
    VANTS_INT_SERVICE: fakeIntService,
    VANTS_INTERNAL_SECRET: 'sec-interno-test-1234567890123456',
  };

  const rScout = await comandoScout(envAi, { member: { user: { id: 'u1' }, permissions: '0' }, data: { options: [{ name: 'nick', value: 'Feis' }] } });
  console.assert(String(rScout.embeds?.[0]?.title).includes('Feis'), 'comandoScout embed mal');

  const rCore = await comandoIaCore(envAi, { member: { user: { id: 'u1' }, permissions: '0' } }, '¿qué torneos hay?');
  console.assert(String(rCore?.embeds?.[0]?.title).includes('community'), 'comandoIaCore title mal');

  const rBtnNoStaff = await botonAi(envAi, { member: { user: { id: 'u2' }, permissions: '0', roles: [] }, data: { custom_id: 'ai:approve:11111111-2222-3333-4444-555555555555' } });
  console.assert(rBtnNoStaff.tipo === 4 && String(rBtnNoStaff.data?.content).includes('staff'), 'botonAi gate staff mal');

  const rBtnOk = await botonAi(envAi, { ...bodyStaff, data: { custom_id: 'ai:approve:11111111-2222-3333-4444-555555555555' } });
  console.assert(rBtnOk.tipo === 6 && typeof rBtnOk.trabajo === 'function', 'botonAi staff tipo 6 mal');
  const salBtn = await rBtnOk.trabajo();
  console.assert(String(salBtn.embeds?.[0]?.title).includes('Aprobado'), 'botonAi trabajo aprobado mal');

  // Evento ai.draft_created en bus.js adjunta botones ai:approve y ai:reject
  let busPayload = null;
  globalThis.fetch = async (_url, init) => {
    busPayload = JSON.parse(init.body);
    return { ok: true, status: 200, text: async () => '{}', json: async () => ({ id: 'msg1' }) };
  };
  const dbBus = {
    prepare() {
      return { bind: () => ({ first: async () => ({ channel_id: '999888777' }) }) };
    },
  };
  const rBus = await anunciarEventoBus(
    { DB: dbBus, DISCORD_BOT_TOKEN: 'tok' },
    { type: 'ai.draft_created', source: 'vants-ai', data: { task_id: '11111111-2222-3333-4444-555555555555', title: 'Borrador B2B', message: 'Propuesta' } },
  );
  globalThis.fetch = fetchReal;
  console.assert(rBus.enviado === true, 'anunciarEventoBus ai.draft_created mal');
  const idsBus = busPayload?.components?.[0]?.components?.map((c) => c.custom_id) ?? [];
  console.assert(
    idsBus.includes('ai:approve:11111111-2222-3333-4444-555555555555')
    && idsBus.includes('ai:reject:11111111-2222-3333-4444-555555555555'),
    'anunciarEventoBus botones ai mal',
  );

  // Fase 4/M2: evento tournament.dispute en bus.js enruta solo a #logs (para no duplicar el webhook directo de #staff)
  let disputePayload = null;
  const canalesConsultados = [];
  globalThis.fetch = async (_url, init) => {
    disputePayload = JSON.parse(init.body);
    return { ok: true, status: 200, text: async () => '{}', json: async () => ({ id: 'msg-dispute-1' }) };
  };
  const dbDispute = {
    prepare() {
      return {
        bind: (clave) => ({
          first: async () => {
            canalesConsultados.push(clave);
            return clave === 'logs' ? { channel_id: '777666555' } : null;
          },
        }),
      };
    },
  };
  const rDispute = await anunciarEventoBus(
    { DB: dbDispute, DISCORD_BOT_TOKEN: 'tok' },
    {
      type: 'tournament.dispute',
      source: 'vants-ai',
      data: {
        torneo_id: 'copa-cs2',
        torneo_nombre: 'Copa VANTS CS2',
        autor: 'PlayerX',
        consulta: 'El rival abusó de pausa ilegal',
        motivo: 'Sospecha de abuso de pausa técnica',
      },
    },
  );
  globalThis.fetch = fetchReal;
  console.assert(rDispute.enviado === true, 'anunciarEventoBus tournament.dispute mal');
  console.assert(canalesConsultados.length === 1 && canalesConsultados[0] === 'logs', 'tournament.dispute debe enrutar solo a logs');
  console.assert(disputePayload?.embeds?.[0]?.color === 15158332, 'tournament.dispute color rojo mal');
  console.assert(String(disputePayload?.embeds?.[0]?.title).includes('Disputa escalada'), 'tournament.dispute titulo mal');
}

// ── Avisos: los eventos públicos mencionan el rol «🔔 …» de la incorporación ──
{
  const { _reiniciarAvisos } = await import('./src/util.js');
  _reiniciarAvisos();
  const enviados = [];
  const fetchAntes = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/roles')) {
      return { ok: true, status: 200, json: async () => [{ id: '555', name: '🔔 Torneos' }, { id: '666', name: '🔔 Resultados' }] };
    }
    enviados.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ id: 'm1' }) };
  };
  const dbAvisos = { prepare: () => ({ bind: (cat) => ({ first: async () => (cat === 'anuncios' || cat === 'logs' ? { channel_id: '1' } : null) }) }) };
  const env = { DB: dbAvisos, DISCORD_BOT_TOKEN: 'tok' };
  await anunciarEventoBus(env, { type: 'tournament.inscriptions_opened', source: 'web', data: { title: 'Copa VANTS' } });
  console.assert(enviados[0]?.content === '<@&555>', 'aviso torneos sin mención de rol');
  console.assert(JSON.stringify(enviados[0]?.allowed_mentions) === JSON.stringify({ parse: [], roles: ['555'] }), 'allowed_mentions del aviso mal');
  await anunciarEventoBus(env, { type: 'tournament.dispute', source: 'ia', data: { title: 'Disputa' } });
  console.assert(!enviados[1]?.content && enviados[1]?.allowed_mentions?.parse?.length === 0, 'canal privado no debe mencionar');
  await anunciarEventoBus(env, { type: 'post.generated', source: 'ia', data: { title: 'Post' } });
  console.assert(!enviados[2]?.content, 'evento sin tema no debe mencionar');
  globalThis.fetch = fetchAntes;
  _reiniciarAvisos();
}

console.log(`OK: ${nombres.length} comandos → ${nombres.join(', ')}`);
console.log('OK: handler del Worker construido');
console.log('OK: 10 comandos de staff ocultos para miembros (default_member_permissions) + grupo /vants rol');
console.log('OK: avisos mencionan los roles 🔔 (solo canales públicos)');
console.log('OK: esStaff (permiso de Discord O rol de staff en D1 O admin)');
console.log('OK: /ia con cerebro dual (OpenAI primario · Claude respaldo · avisos legibles)');
console.log('OK: VANTS Core AI bridge (/scout, /ia core, botones ai:approve/reject y eventos bus + tournament.dispute)');
