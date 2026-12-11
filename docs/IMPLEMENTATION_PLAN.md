# Plan de implementación — MVP plataforma de actividades en vivo

> Estado: **pendiente de elegir propuesta visual** y de completar `credentials.local.env`.
> Fecha: 2026-12-11

## 1. Alcance del MVP (decisiones tomadas)

| Tema | Decisión |
|---|---|
| Escala | 20 participantes por partida, 3 partidas simultáneas (el diseño soporta cientos sin cambios) |
| Modelo | Plataforma gratuita **multi-empresa**: cualquier empresa se registra y crea sus juegos; los datos de cada empresa están aislados |
| Contexto de uso | Participantes remotos en videollamada o streaming, viendo la pantalla compartida del host; juegan desde el celular |
| Identidad del participante | Solo apodo (sin cuenta, sin datos personales) |
| Primer tipo de juego | Quiz |
| Tipos de pregunta | Opción única, selección múltiple, verdadero/falso, ordenar |
| Imágenes | Opcionales por pregunta, guardadas en Cloudflare R2 |
| Puntaje | Puntos base por acertar + bono por velocidad; sin rachas; tiempo límite configurable por pregunta |
| Equipos | No (fuera del MVP) |
| Carga de preguntas | Manual en el editor (sin importación ni IA) |
| Resultados | Ranking, puntaje total, total de aciertos y fallos por participante; exporte CSV |
| Login de admins | Correo + contraseña |
| Idioma | Inglés por defecto, selector a español (UI de admin, host y jugador) |
| Personalización por cliente | No |
| Respaldo/alta disponibilidad | No para el MVP (backup diario de la base de datos sí) |
| Infraestructura | VPS Hostinger (Finlandia, 4 vCPU, 8 GB RAM, 20 GB libres) con Coolify; Cloudflare (DNS, proxy, R2); GitHub |
| Terceros | Solo Cloudflare (ya en uso). Sin Vercel, sin Supabase, sin proveedor de correo |

**Fuera del MVP:** equipos, importar preguntas, IA, recuperación de contraseña por correo, personalización de marca, otros tipos de juego (la arquitectura los permite desde el día 1).

## 2. Arquitectura

```
 Celulares (jugadores)        Pantalla host (compartida en la videollamada)
          │                                   │
          └────────────── HTTPS / WSS ────────┘
                              │
                     ┌────────▼────────┐
                     │   Cloudflare    │  DNS · TLS · CDN · WAF · rate limit
                     └────────┬────────┘
                              │                     ┌──────────────────┐
 ┌──────────── VPS (Coolify / Traefik) ─────────┐   │ Cloudflare R2    │
 │                                              │   │ imágenes de las  │
 │  Contenedor "app" (Node 22, 1 proceso)       │   │ preguntas        │
 │   ├─ Fastify: API REST + estáticos de la SPA │──▶│ (URL firmada     │
 │   ├─ Socket.IO: salas en tiempo real         │   │  para subir)     │
 │   └─ Game engine + registro de juegos        │   └──────────────────┘
 │        └─ quiz (v1)                          │
 │                    │                         │
 │  Contenedor "postgres" (Postgres 17)         │
 │   └─ backup diario (Coolify → R2)            │
 └──────────────────────────────────────────────┘
```

- **Servidor autoritativo:** el estado de cada partida vive en memoria en el proceso Node; el servidor controla temporizadores, recibe respuestas y calcula puntajes. Los clientes nunca reciben la respuesta correcta antes de la revelación.
- **Persistencia por fase:** en cada cambio de fase (inicio, fin de pregunta, fin de partida) se guarda un snapshot en Postgres. Si el contenedor se reinicia, la partida se puede reanudar desde la última pregunta cerrada.
- **Un solo dominio** para todo (evita CORS y simplifica las cookies):
  - `https://<dominio>/` → ingreso con PIN (vista de jugador, móvil primero)
  - `https://<dominio>/app/...` → panel de administración
  - `https://<dominio>/host/:sessionId` → pantalla del host
  - `https://games-media.infinipus.ai/...` → imágenes en R2 (dominio público del bucket; un subdominio de primer nivel porque el SSL universal de Cloudflare no cubre `media.games.infinipus.ai`)

## 3. Stack

| Capa | Tecnología |
|---|---|
| Lenguaje | TypeScript en todo el monorepo |
| Monorepo | pnpm workspaces |
| Servidor | Node 22, Fastify 5, Socket.IO 4, Zod |
| Base de datos | PostgreSQL 17 + Drizzle ORM (migraciones versionadas) |
| Auth de admins | Sesiones en base de datos con cookie `httpOnly`, hash de contraseñas con scrypt (incluido en Node, sin dependencias nativas) |
| Frontend | React 19 + Vite, React Router, Tailwind CSS, i18next (en/es), cliente de Socket.IO |
| Imágenes | Cloudflare R2 vía API S3 (`@aws-sdk/client-s3` + URL firmadas para subir desde el navegador) |
| Tests | Vitest (unitarios + motor de juego), Playwright (end-to-end con varios "celulares" simulados) |
| CI | GitHub Actions: lint, tipos, tests y build en cada push/PR |
| Despliegue | Dockerfile multi-stage → Coolify (auto-deploy al hacer push a `main`) |
| Desarrollo local | Postgres embebido (`embedded-postgres`/PGlite) porque no hay Docker en la máquina local |

### Estructura del repo

```
/apps
  /server        Fastify + Socket.IO + game engine
  /web           SPA React: jugador, host y panel admin
/packages
  /protocol      Esquemas Zod de mensajes cliente↔servidor (fuente única de tipos)
  /game-sdk      Contrato que implementa cada tipo de juego + utilidades
  /games/quiz    Lógica del quiz (servidor) + componentes (Editor, Host, Player)
  /db            Esquema Drizzle, migraciones, seed
  /i18n          Traducciones en/es compartidas
/docs            Este plan y decisiones de arquitectura
Dockerfile
```

## 4. Contrato para tipos de juego (extensibilidad)

La plataforma resuelve lo común a todos los juegos: PIN, ingreso, apodos, reconexión, lobby, presencia, temporizadores, ranking, persistencia y reportes. Cada tipo de juego es un paquete que implementa:

```ts
interface GameDefinition<Config, State, PlayerAction, HostCommand> {
  id: string;                                   // "quiz"
  configSchema: ZodType<Config>;                // valida lo que guarda el editor
  init(config: Config, ctx: GameContext): State;
  onHostCommand(state: State, cmd: HostCommand, ctx: GameContext): State;
  onPlayerAction(state: State, playerId: string, action: PlayerAction, ctx: GameContext): State;
  onTimer(state: State, timerId: string, ctx: GameContext): State;
  hostView(state: State): unknown;              // lo que se proyecta en la pantalla compartida
  playerView(state: State, playerId: string): unknown; // solo lo que ese jugador puede ver
  results(state: State): PlayerResult[];        // puntaje, aciertos, fallos
}
```

`GameContext` da la hora del servidor, temporizadores, generador aleatorio con semilla (para tests deterministas) y la lista de jugadores. En el frontend, cada juego registra `Editor`, `HostScreen` y `PlayerScreen`. Agregar un juego nuevo = un paquete nuevo en `/packages/games`, sin tocar el núcleo.

## 5. Modelo de datos

```
organizations   id, name, created_at
users           id, organization_id, email (único), password_hash, name, role(owner|admin), locale, created_at
auth_sessions   id, user_id, expires_at, created_at
activities      id, organization_id, created_by, game_type, title, config jsonb, created_at, updated_at, archived_at
media           id, organization_id, r2_key, mime, bytes, created_at
game_sessions   id, organization_id, activity_id, host_user_id, pin, status(lobby|running|finished|aborted),
                config_snapshot jsonb, state_snapshot jsonb, started_at, finished_at
participants    id, game_session_id, nickname, reconnect_token_hash, joined_at, left_at
responses       id, game_session_id, participant_id, round_index, answer jsonb, is_correct,
                response_ms, points, received_at
results         game_session_id, participant_id, rank, total_points, correct_count, incorrect_count
```

- Todas las consultas del panel filtran por `organization_id` de la sesión (aislamiento entre empresas).
- `config_snapshot` congela el quiz al lanzarlo: editar el quiz después no altera partidas en curso ni reportes.
- PIN de 6 dígitos, único solo entre partidas activas; se libera al terminar.

## 6. Quiz: reglas

**Configuración de cada pregunta:** texto, tipo, opciones (2–4 para única/múltiple; 2 fijas para V/F; 2–6 ítems para ordenar), respuesta(s) correcta(s), tiempo límite (5–120 s, por defecto 20 s), imagen opcional.

**Puntaje (calculado solo en el servidor):**

```
si es correcta:  puntos = 500 + round(500 × (1 − tiempo_respuesta / tiempo_límite))
si no:           puntos = 0
```

- Mínimo 500 por acertar, máximo 1000 si es instantáneo.
- `tiempo_respuesta` se mide desde que el celular confirma que **mostró** la pregunta (ack), para no castigar conexiones lentas; si el ack no llega, se usa el envío del servidor + la latencia medida (RTT/2).
- **Selección múltiple:** correcta solo si marcó exactamente todas las correctas (todo o nada).
- **Ordenar:** correcta solo si el orden completo coincide (todo o nada).
- Sin respuesta dentro del tiempo = fallo.

**Flujo de una partida:**

1. El admin abre el quiz y pulsa **Host live** → se crea la sesión con PIN y se abre la pantalla host (lobby con PIN, QR y apodos entrando).
2. El jugador abre el dominio en el celular → ingresa el PIN → ingresa el apodo (único por partida, con filtro de groserías) → queda en espera.
3. El host pulsa **Start**. Por cada pregunta:
   - **Cuenta regresiva** de 3 s ("Get ready").
   - **Pregunta:** host y celulares muestran la pregunta y las opciones (en el celular también, por el retraso de la videollamada). Temporizador visible en ambos.
   - La pregunta se cierra al acabar el tiempo o cuando todos respondieron.
   - **Revelación:** el host muestra la respuesta correcta y la distribución; cada celular muestra correcto/incorrecto, puntos ganados y su posición actual.
   - **Ranking parcial:** top 5 en el host.
4. **Podio final** en el host (top 3) y en cada celular su posición, puntaje, aciertos y fallos.
5. Los resultados quedan en el panel: ranking completo, puntaje, aciertos y fallos, exporte CSV.

**Controles del host:** iniciar, saltar al siguiente, expulsar jugador, terminar partida. (Pausar el temporizador quedó fuera del MVP.)

## 7. Tiempo real y celulares

- Socket.IO con reconexión automática. El jugador guarda un `reconnectToken` en `localStorage`; al volver de otra app (iOS corta el socket en segundo plano) se re-une a la misma partida con su puntaje. El lugar se conserva 10 minutos.
- Sincronización de reloj: ping/pong al conectar para estimar el desfase y el RTT; los temporizadores se muestran con la hora del servidor corregida.
- Wake Lock API para que la pantalla no se apague; vibración al revelar (Android).
- La vista de jugador se carga como un bundle aparte y liviano (objetivo < 120 KB gzip).
- La pantalla host está pensada para verse bien comprimida por Zoom/Meet/streaming: texto grande, alto contraste, sin animaciones finas que el códec destruya.
- Latencia: el VPS está en Finlandia; desde Latinoamérica el RTT ronda 150–250 ms. Para un quiz es aceptable gracias al ack de "mostrada" y a que el bono de velocidad se mide de forma relativa.

## 8. Seguridad

- Contraseñas con scrypt; cookies `httpOnly`, `Secure`, `SameSite=Lax`; protección CSRF en la API de admin.
- Rate limit en el ingreso con PIN (por IP) y en login/registro; reglas de Cloudflare WAF como segunda capa.
- Validación con Zod de **todo** mensaje entrante del socket; un jugador no puede enviar comandos de host.
- Respuesta correcta nunca incluida en `playerView`/`hostView` antes de la fase de revelación (con tests que lo verifican).
- Subida de imágenes: URL firmada de R2 con tamaño máximo (5 MB) y tipos permitidos (jpg, png, webp); claves de R2 solo en el servidor.
- Sin datos personales de participantes (solo apodo); las partidas terminadas se pueden borrar desde el panel.
- **Sin correo en el MVP:** no hay "olvidé mi contraseña". Un superadmin puede restablecer contraseñas con un comando del servidor. Se agrega envío de correo en una fase posterior.

## 9. Infraestructura y despliegue

1. **GitHub:** repo privado `multiplayer-games`; rama `main` protegida por CI.
2. **Coolify:**
   - Recurso Postgres 17 con volumen persistente y backup diario programado hacia un bucket de R2 (`<bucket>-backups`), retención de 14 días.
   - Aplicación desde el repo de GitHub con el Dockerfile del repo, auto-deploy en push a `main`, healthcheck `/healthz`, variables de entorno cargadas por API.
   - Apagado ordenado (graceful shutdown): avisa a las salas activas y guarda snapshots antes de reiniciar.
3. **Cloudflare:**
   - DNS `A` del dominio (y `www` si aplica) → IP del VPS, con proxy activado.
   - SSL/TLS en modo **Full (strict)**; WebSockets activados.
   - Bucket R2 `livegames-media` con dominio público `games-media.infinipus.ai` y CORS limitado al dominio de la app.
   - Regla de rate limit para `/socket.io` y `/api/auth/*`.
4. **Disco:** 20 GB libres alcanzan (imágenes en R2). Limpieza semanal de imágenes Docker viejas desde Coolify.
5. **Monitoreo:** Uptime Kuma en Coolify (o el healthcheck de Coolify) + logs JSON (pino).

## 10. Fases de implementación

Cada fase termina con algo desplegado y verificable.

### Fase 0 — Cimientos
- Monorepo pnpm, TypeScript estricto, ESLint/Prettier, Vitest.
- Esquema de base de datos y migraciones con Drizzle.
- Dockerfile + `/healthz`; GitHub Actions (lint, tipos, tests, build).
- Repo en GitHub, Postgres y app en Coolify, DNS y SSL en Cloudflare, bucket R2.
- **Listo cuando:** `https://<dominio>/healthz` responde desde el VPS y cada push a `main` despliega.

### Fase 1 — Cuentas y panel
- Registro de empresa + usuario dueño, login/logout, sesión.
- Panel: lista de actividades (crear, duplicar, archivar), selector de idioma en/es.
- **Listo cuando:** dos empresas registradas no ven los datos de la otra (test e2e).

### Fase 2 — Núcleo en tiempo real
- Game engine: salas en memoria, PIN, ciclo lobby → running → finished, temporizadores, snapshots.
- `game-sdk` y registro de juegos; un juego de prueba ("echo") para validar el contrato.
- Ingreso de jugador (PIN → apodo → lobby), reconexión con token, expulsar jugador.
- Pantalla host: lobby con PIN, QR y lista de jugadores.
- **Listo cuando:** 20 clientes simulados entran a una sala, se desconectan y reconectan sin perder su lugar.

### Fase 3 — Quiz
- Editor de quiz: los 4 tipos de pregunta, tiempo límite, imagen (subida a R2), reordenar preguntas, validación.
- Lógica del quiz en el servidor: fases, cierre anticipado cuando todos responden, puntaje, todo-o-nada para múltiple y ordenar.
- `HostScreen`: cuenta regresiva, pregunta, temporizador, contador de respuestas, revelación con distribución, top 5, podio.
- `PlayerScreen`: pregunta + opciones táctiles, ordenar por arrastre (con botones subir/bajar como alternativa accesible), feedback, posición, resumen final.
- **Listo cuando:** una partida completa de 10 preguntas con 20 jugadores simulados termina con el ranking correcto (test e2e).

### Fase 4 — Resultados
- Historial de partidas por empresa; detalle con ranking, puntaje total, aciertos y fallos por participante.
- Exporte CSV.
- **Listo cuando:** los números del reporte coinciden con los de la partida en el e2e.

### Fase 5 — Endurecimiento y salida
- Prueba de carga: 3 partidas × 20 jugadores (y margen ×5) con clientes Socket.IO simulados.
- Pruebas en celulares reales (iOS Safari, Android Chrome), conexión lenta y cambio de app.
- Rate limits, WAF, revisión de seguridad, backup y restauración probados.
- Textos en/es completos.
- **Listo cuando:** checklist de salida en verde y una partida real de prueba con personas.

### Después del MVP (no se implementa ahora)
Recuperación de contraseña por correo, invitar admins a una empresa, equipos, importar desde Excel/CSV, nuevos tipos de juego (encuesta, nube de palabras), marca por cliente.

## 11. Qué necesito para ejecutarlo sin intervención

Completar `credentials.local.env` en la raíz del proyecto (ya está en `.gitignore`). Lo único que no puedo hacer yo es crear los tokens: después de eso, el repo, Coolify, DNS, R2, despliegue y pruebas los hago por API/CLI.

## Decisiones tomadas durante la implementación

- **Diseño:** colores y composición de la propuesta 03 (Broadcast: negro, verde lima `#C6FF3D`, rojo "en vivo" `#FF4D6D`) con la tipografía de la 02 (Manrope, autoalojada, sin Google Fonts).
- **Nombre provisional:** "ronda". Se cambia en `apps/web/src/i18n.ts` (`app.name`) y `apps/web/index.html`.
- **Contraseñas:** scrypt de Node en lugar de argon2id, para no depender de módulos nativos en la imagen.
- **Imagen Docker:** el servidor se empaqueta en un solo bundle con esbuild; la imagen final no lleva `node_modules`.
- **Base local:** PGlite (Postgres embebido) para desarrollo y pruebas; en producción, Postgres en Coolify.

