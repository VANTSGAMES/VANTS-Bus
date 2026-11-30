// vantsbot-cf · Cliente IGDB vía Cloudflare Service Binding (VANTS_INT_SERVICE) + fallback D1
// Cero credenciales de IGDB en vantsbot-cf; todo pasa por vants-integraciones.

const INT_BASE = 'https://int.vants.cc';

async function fetchIntegraciones(env, path) {
  const url = `${INT_BASE}${path}`;
  if (env && env.VANTS_INT_SERVICE && typeof env.VANTS_INT_SERVICE.fetch === 'function') {
    return env.VANTS_INT_SERVICE.fetch(new Request(url, { method: 'GET' }));
  }
  return fetch(url, { method: 'GET' });
}

export async function searchIgdbGames(env, query, limit = 5, size = 't_cover_big') {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  try {
    const qs = new URLSearchParams({ q, limit: String(limit), size });
    const res = await fetchIntegraciones(env, `/api/igdb/search?${qs.toString()}`);
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.games) ? data.games : [];
  } catch {
    return [];
  }
}

export async function getIgdbGameById(env, igdbId, size = 't_cover_big') {
  const id = Number(igdbId);
  if (!Number.isInteger(id) || id <= 0) return null;
  try {
    const res = await fetchIntegraciones(env, `/api/igdb/game/${id}?size=${encodeURIComponent(size)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.game ? data.game : null;
  } catch {
    return null;
  }
}

/**
 * Enriquece un embed de Discord con la carátula oficial y metadatos normalizados de IGDB
 * para anuncios de torneos, resultados y webhooks de disputas.
 */
export async function enrichDiscordEmbedWithIgdb(env, embed, gameNameOrId) {
  if (!embed || !gameNameOrId) return embed;
  const game = typeof gameNameOrId === 'number' || /^\d+$/.test(String(gameNameOrId))
    ? await getIgdbGameById(env, Number(gameNameOrId), 't_cover_big')
    : (await searchIgdbGames(env, String(gameNameOrId), 1, 't_cover_big'))[0] || null;
  if (!game) return embed;

  const enriched = { ...embed };
  if (game.cover_url && !enriched.thumbnail) {
    enriched.thumbnail = { url: game.cover_url };
  }
  if (game.banner_url && !enriched.image) {
    enriched.image = { url: game.banner_url };
  }
  const metaParts = [game.name];
  if (Array.isArray(game.genres) && game.genres.length) metaParts.push(game.genres.slice(0, 2).join(' · '));
  if (Array.isArray(game.platforms) && game.platforms.length) metaParts.push(game.platforms.slice(0, 3).join('/'));
  if (!enriched.footer) {
    enriched.footer = { text: `VANTS GAMES · ${metaParts.join(' | ')}` };
  }
  return enriched;
}
