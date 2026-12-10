# VANTS-Bus · `vantsbot` — Bot oficial de Discord de VANTS GAMES (`bot.vants.cc`)

> Este repo se llamaba `VANTSbot-cf`. Aquí vive el Worker **`vantsbot`** (bot.vants.cc), que se conecta al bus de eventos `vants-bus`.

<sub>PROJECT STATUS: ACTIVE · CLOUDFLARE WORKERS + D1 · AI GATEWAY BRIDGE</sub>

Bot oficial de **VANTS GAMES** ejecutado 100 % en **Cloudflare Workers + D1** (HTTP Interactions Endpoint, sin gateway WebSocket ni servidor externo), conectado al bus de eventos (`vants-bus`), a integraciones (`vants-integraciones`) y al **AI Gateway** (`gateway.vants.cc`).

- **Dominio oficial:** `https://bot.vants.cc`
- **Web oficial:** `https://vants.cc` · **Consola IA:** `https://vants.cc/ai/`
- **Bus de eventos:** `https://bus.vants.cc` (Service Binding `VANTS_BUS_SERVICE` → `vants-bus`, sin error 1042)
- **Integraciones:** Service Binding `VANTS_INT_SERVICE` → `vants-integraciones`
- **Base de datos:** Cloudflare D1 (`DB` → `vants-db` · `11e5d82c-307b-44ba-9682-501d8df593d3`)
- **Discord App ID:** `1564805627979632730` · **Servidor:** `1546641331927908472`

<!-- ecosistema-vants:inicio -->
## Ecosistema VANTS

Estás en **`VANTSGAMES/VANTS-Bus`** (en rojo en el diagrama). Todos los productos se llaman **VANTS** o **VANTS GAMES**.

```mermaid
flowchart LR
  jug(["Jugadores"])
  subgraph PC["En el PC o el móvil"]
    desktop["VANTS PC · Windows<br/>VANTS-desktop"]
    clipper["VANTS Clipper<br/>VANTS-Clipper"]
    mobile["VANTS Android<br/>VANTSmobile"]
  end
  subgraph NUBE["Cloudflare"]
    web["vants.cc + int.vants.cc<br/>VANTSGames-web"]
    core["ai.vants.cc · gateway<br/>vantscore"]
    bot["Bot Discord · bot.vants.cc<br/>VANTS-Bus"]
    cloud["clips.vants.cc<br/>VANTScloud"]
    faceit["Webhook FACEIT<br/>VANTS-faceit-webhook"]
    bus[("vants-bus<br/>bus de eventos")]
    d1[("D1 vants-db")]
  end
  subgraph APARTE["Proyectos aparte"]
    studio["servicios.vants.cc<br/>VANTSstudio"]
    track["VANTS Track<br/>VANTStrack"]
  end
  releases["Descargas<br/>Vants-Releases"]
  store["Microsoft Store"]
  discord["Discord"]
  fit["FACEIT"]

  jug --> desktop & web & mobile & discord
  clipper -.->|va dentro del instalador| desktop
  desktop -->|tag vX.Y.Z| releases
  clipper -->|tag clipper-vX.Y.Z| releases
  releases -->|descarga y auto-actualización| desktop
  desktop -.->|paquete MSIX| store
  desktop -->|login, Shield, perfiles| web
  desktop & clipper -->|subir clips| cloud
  cloud --> web
  mobile --> web
  web --> d1
  web -->|consola IA| core
  core <--> bus
  bot <--> bus
  bot <--> discord
  fit --> faceit --> bus
  faceit --> d1

  classDef actual fill:#dc2626,stroke:#fff,color:#fff,stroke-width:2px
  class bot actual
```

| Repositorio | Qué es | Dónde corre | Cómo se publica |
| --- | --- | --- | --- |
| [`VANTSGAMES/VANTSGames-web`](https://github.com/VANTSGAMES/VANTSGames-web) | Web oficial y API: torneos, perfiles, clips, VANTS Control | vants.cc · int.vants.cc (Workers `vants` y `vants-integraciones`) | Push a `main` → despliega vants.cc |
| [`VANTSGAMES/VANTS-desktop`](https://github.com/VANTSGAMES/VANTS-desktop) | VANTS PC: app de escritorio para Windows (Electron), incluye VANTS Clipper y VANTS Shield | PC del jugador (`VANTS.exe`) | Tag `vX.Y.Z` → instalador en Vants-Releases · MSIX a mano en Partner Center |
| [`VANTSGAMES/VANTS-Clipper`](https://github.com/VANTSGAMES/VANTS-Clipper) | VANTS Clipper: Instant Replay F8, clips y Shorts (Python) | PC del jugador, dentro de VANTS PC | Tag `vX.Y.Z` → `clipper-vX.Y.Z` en Vants-Releases |
| [`feispla/Vants-Releases`](https://github.com/feispla/Vants-Releases) | Descargas públicas: instaladores, `latest.yml` y checksums | GitHub Releases | Lo rellenan los workflows de VANTS-desktop y VANTS-Clipper |
| [`feispla/vantscore`](https://github.com/feispla/vantscore) | VANTS AI: consola multiagente y AI Gateway | ai.vants.cc · gateway.vants.cc | Push a `main` → despliega ai.vants.cc |
| **[`VANTSGAMES/VANTS-Bus`](https://github.com/VANTSGAMES/VANTS-Bus)** | Bot de Discord `vantsbot` conectado al bus de eventos | bot.vants.cc | Push a `main` → Cloudflare Workers Builds |
| [`feispla/VANTScloud`](https://github.com/feispla/VANTScloud) | Almacén de clips de VANTS PC y Clipper | clips.vants.cc (`vants-clipper-cloud`) | Push a `main` que toque `src/` → despliega |
| [`VANTSGAMES/VANTS-faceit-webhook`](https://github.com/VANTSGAMES/VANTS-faceit-webhook) | Recibe los webhooks de FACEIT y los pasa al bus | vants.cc/api/webhooks/faceit | Push a `main` → despliega |
| [`feispla/VANTSmobile`](https://github.com/feispla/VANTSmobile) | VANTS Android nativa (Kotlin + Compose) | Móvil Android (`com.vants.app`) | CI de GitHub genera el APK |
| [`feispla/VANTSstudio`](https://github.com/feispla/VANTSstudio) | Web de servicios (creación web, soporte, asistente 24/7) | servicios.vants.cc (`vants-servicios`) | `npm run deploy` a mano |
| [`feispla/VANTStrack`](https://github.com/feispla/VANTStrack) | VANTS Track: prototipo de tracker y perfil del jugador | Local (`node server.js`) | Sin despliegue automático |

**Nombres antiguos.** GitHub redirige los nombres viejos, pero usa siempre el actual:

| Antes | Ahora |
| --- | --- |
| `VANTSGAMES/banter`, «Banter» | `VANTSGAMES/VANTS-desktop` · **VANTS PC** |
| `VANTSGAMES/VANTSbot-cf`, `VANTSGAMES/vants-bus` | `VANTSGAMES/VANTS-Bus` (Worker `vantsbot`) |
| `feispla/App-Android` | `feispla/VANTSmobile` |
| `feispla/Clipper-Releases` | `feispla/VANTScloud` (los instaladores de Clipper están en `feispla/Vants-Releases`) |
| `feispla/VANTS-servicios` | `feispla/VANTSstudio` |
| WinGet `VANTSGAMES.Banter` | WinGet `VANTSGAMES.VANTS` |
<!-- ecosistema-vants:fin -->

---

## Arquitectura del Bot y Puente con AI Gateway

```mermaid
flowchart LR
  Discord["Discord Server\n(Slash Commands + Buttons)"] -->|Ed25519 POST /| Bot["vantsbot\nbot.vants.cc"]
  Kick["Kick Webhooks"] -->|HMAC-SHA256 POST /kick| Bot
  Cron["Cron * * * * *"] --> Bot

  Bot <-->|Service Binding| Bus["vants-bus\nbus.vants.cc"]
  Bot <-->|Service Binding| Int["vants-integraciones\nint.vants.cc"]
  Bot <-->|D1 Binding DB| D1[("vants-db")]

  Bus <-->|Event Bridge PR-5| GW["vants-ai-gateway\ngateway.vants.cc"]
  GW -->|Auto-Judge + Gemini| Bus
  Bot -->|DM / Canal Discord| Discord
```

---

## Flujo de Eventos (`/ia`, Growth/Support y Aprobaciones)

```mermaid
sequenceDiagram
  autonumber
  participant U as Jugador / Owner (Discord)
  participant B as vantsbot (bot.vants.cc)
  participant Bus as vants-bus
  participant GW as vants-ai-gateway (vantscore)

  U->>B: /ia <orden> o evento Growth / Support
  B->>B: Verifica firma Ed25519 + permisos D1
  B->>Bus: Publica evento en vants-bus (bridge PR-5)
  Bus->>GW: Entrega misión al AI Gateway
  GW->>GW: Gemini planifica + Auto-Judge evalúa seguridad (0-100)
  GW-->>Bus: Emite resultado (auto-aprobado o bloqueado)
  Bus-->>B: Cron / webhook consume respuesta
  B-->>U: Publica resultado en Discord / DM sin bloquear la interacción
```

---

## Rutas del Worker

| Ruta | Método | Autenticación | Función |
| --- | --- | --- | --- |
| `/` | `POST` | Firma **Ed25519** (`DISCORD_PUBLIC_KEY`) | Discord Interactions Endpoint (slash commands + botones de aprobación IA) |
| `/` · `/salud` | `GET` | Pública | Diagnóstico de estado y tablas D1 (sin exponer secretos) |
| `/kick` | `POST` | HMAC-SHA256 `timingSafeEqual` (**fail-closed**, `KICK_CLIENT_SECRET`) | Webhook de directos de Kick → anuncio en Discord + evento `stream.live` al `vants-bus` |
| `/setup` | `POST` | `x-vants-bot` (`VANTS_BOT_SECRET`) | Registra/actualiza los comandos slash en el servidor |
| `/tarea` | `POST` | `x-vants-bot` | Drena la cola `bot_alerts` → canales de Discord |
| `/bus-test` · `/kick-test` · `/evento-discord` · `/avisar` | `POST` | `x-vants-bot` | Pruebas y anuncios controlados |
| `/banter/*` · `/ads.txt` | Varios | Según ruta | Hub de VANTS PC y VANTS Clipper (registro, planes, clips) → D1 + `vants-bus`. La ruta conserva el nombre antiguo `/banter` porque la usan las apps ya instaladas. |

**Cron (`* * * * *`):** cada minuto consume eventos nuevos del `vants-bus` (`match.finished`, `match.scheduled`, `clip.published`, torneos, alertas, eventos Growth/Support de PR-5) y procesa `bot_alerts`.

---

## Comandos principales (23 slash commands)

- **Jugadores:** `/ayuda`, `/perfil`, `/ranking`, `/torneos`, `/eventos`, `/calendario`, `/planes`, `/reglas`, `/soporte`, `/ia`, `/scout` (OpenAI + respaldo Claude).
- **Staff (ocultos por permisos y roles D1):** `/vants canal|estado|rol`, `/warn`, `/kick`, `/ban`, `/mute`, `/unmute`, `/clear`, `/lock`, `/unlock`, `/informe`.

---

## Guía para Trabajadores IA (Reglas y Despliegue)

1. **Cloudflare Workers Builds (producción):**
   - El Worker `vantsbot` se despliega automáticamente desde `main` mediante **Cloudflare Workers Builds** (sin comando de build porque `src/index.js` es ESM puro, y con preview branch builds desactivado para evitar deploys duplicados).
   - No añadas un script `build` ficticio salvo que sea necesario; mantén `wrangler.toml` limpio y compatible con `npx wrangler deploy`.
2. **Pruebas obligatorias antes de hacer push:**
   ```bash
   node --check src/index.js
   node test_local.mjs
   node test_banter_hub.mjs
   ```
3. **Verificación post-despliegue:**
   - `GET https://bot.vants.cc/salud` → `HTTP 200`
   - `GET https://bot.vants.cc/banter/estado` → `HTTP 200`
4. **Secretos requeridos (`wrangler secret put` — nunca en el repo):**
   - `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY`, `VANTS_BOT_SECRET` (32+ caracteres)
   - `KICK_CLIENT_SECRET`, `VANTS_BUS_SECRET`
   - Opcionales: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AGENTE_TOKEN`, `SUPERVISOR_DM_ID`
5. **Seguridad:**
   - Nunca desactives la verificación Ed25519 en `/` ni HMAC-SHA256 fail-closed en `/kick`.
   - Toda acción de escritura iniciada por IA debe respetar el flujo `vants-bus` ↔ `vants-ai-gateway` (Auto-Judge).
