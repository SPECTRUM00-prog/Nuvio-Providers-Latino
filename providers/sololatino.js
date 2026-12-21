/**
 * Plugin de SoloLatino (Peliculas y Series) para Nuvio Media Hub
 * Motor: Criptografia PoW Dinamica + AES-256-CBC en JS Puro (Zero-Dependencies)
 * Resolvers: VidHide (morencius/acek-cdn), VidHigh (vidhigh-embed.com, v2.4),
 *            StreamWish (playerwish), Voe (gate ALTCHA PBKDF2), Mixdrop,
 *            MP4Upload, Streamtape, Filemoon + generico
 *
 * Cambios v2.1 (2026-12) - contra los "se queda cargando" de TV:
 *  1) CHEQUEO DE SALUD DEL M3U8 (la causa raiz de Coraline/Rio): la familia
 *     vidhide/streamwish rota CDNs (dramiyos-cdn, cdn-centaurus, premilkyway...)
 *     y nodos enteros devuelven 502 con pagina "500 ERROR" de nginx o cuelgan
 *     sin responder. El v2.0 tomaba la calidad de la URL (_,l,n,h,.urlset) SIN
 *     verificar el master, asi que entregaba streams muertos que Nuvio dejaba
 *     cargando para siempre. Ahora el master se descarga SIEMPRE (2 intentos):
 *     - 200 con #EXTM3U  -> stream vivo, calidad real desde RESOLUTION.
 *     - 502 dos veces    -> nodo roto confirmado -> el stream se descarta.
 *     - timeout dos veces -> incierto -> se conserva pero al final de la lista.
 *  2) ORDEN VERIFICADO-PRIMERO: vivos primero (por calidad), inciertos detras.
 *     Un 1080p muerto ya no se sortea antes que un 720p vivo.
 *  3) RESOLVER VOE NUEVO (respaldo cuando todo lo demas esta roto): voe.sx ahora
 *     redirige por JS a un worker con gate ALTCHA ("Confirm you're human") cuyo
 *     challenge es PBKDF2/SHA-256 cost=10000 + keyPrefix 00. Se implementa
 *     PBKDF2-HMAC-SHA256 en JS puro sobre el motor sha256 existente (verificado
 *     byte a byte contra PBKDF2 nativo) y el descifrado del blob del player
 *     (ROT13 -> delimitadores -> doble base64 con shift -3), extraido del loader
 *     real de voe. Cada embed voe revela su master.m3u8 real (latencywriter-uplink).
 *     En v2.1 se intentaba solo si la ruta principal no dio ni un stream vivo;
 *     v2.2 lo convierte en rescate por idioma (ver abajo).
 *
 * Cambios v2.2 (2026-12) - contra la "loteria de idiomas" del StreamWish:
 *  Sintoma real (TV): del mismo titulo, una reproduction detecta StreamWish
 *  (Subtitulado), otra (Castellano), y (Latino) casi nunca. Causas encontradas
 *  con trazas reales (Rio tt1436562):
 *  1) El dataLink SIEMPRE trae 1 embed por idioma y servidor (LAT/ESP/SUB x
 *     vidhide/voe/streamwish). La loteria esta en la RESOLUCION: los nodos CDN
 *     de vidhide (acek-cdn) mueren con 502 y los de streamwish (premilkyway,
 *     cdn-centaurus) alternan 502 / timeout segun el idioma, de forma distinta
 *     en cada peticion.
 *  2) EL BUG PRINCIPAL: el respaldo voe (frecuentemente el unico Latino sano:
 *     su master real vive en latencywriter-uplink, no en los nodos rotos) solo
 *     se intentaba si NO habia ni un stream vivo de CUALQUIER idioma. Basta
 *     con que el Subtitulado pasara el health-check para que el voe Latino
 *     nunca se probara -> Latino "casi nunca". Ahora el rescate voe es POR
 *     IDIOMA: se rescata todo idioma que quede sin stream verificado-vivo
 *     (INCIERTO no cuenta como vivo), con prioridad Latino > Castellano >
 *     Subtitulado y tope de 2 intentos para no reventar el presupuesto TV.
 *  3) Cadena de espejos StreamWish ampliada (awish.pro, flaswish.com,
 *     vibuxer.com, playerwish.com junto a strwish/streamwish.to/hanerix): los
 *     452b de hglink/strwish son capricho por dominio y cada espejo vivo es
 *     otra chance de master sano.
 *  4) Un master INCIERTO (timeout x2) ya no corta la cadena de espejos: se
 *     guarda como respaldo y se siguen probando candidatos; si otro espejo
 *     entrega un master verificado-vivo, gana ese.
 *  5) Desempate estable por idioma en el orden final: a igualdad de estado y
 *     calidad, Latino va antes que Castellano y Castellano antes que
 *     Subtitulado (es un plugin SoloLatino).
 *
 * Hotfix v2.2.1 (2026-12) - TV en cero streams:
 *  La ampliacion de espejos + continuar tras un master INCIERTO multiplicaba
 *  la superficie de fetch en QuickJS, donde un dominio COLGADO se come 30s de
 *  OkHttp sin posibilidad de aborto (no hay timers). Dos cuelgues mataban el
 *  presupuesto de 45s y el runtime mataba el plugin a los 60s -> 0 streams.
 *  - Cadena de espejos recortada a los 3 canonicos (strwish/streamwish.to/
 *    hanerix): los 4 dominios extra solo daban basura (401/404/452b) y eran
 *    superficie de cuelgue pura.
 *  - La cadena ya no arranca candidatos con menos de SW_CHAIN_MIN_REMAINING_MS
 *    (15s) de presupuesto: se reserva aire para el verify y el rescate voe.
 *  - Se conserva el resto de v2.2 (rescate por idioma, PoW adaptativo, orden
 *    por idioma, INCIERTO no corta la cadena).
 *
 * Cambios v2.3 (2026-12) - contra "TV cero streams" con codigo sano (forense HAR):
 *  Analisis de 5 archivos HAR reales del navegador del usuario (sololatino.net,
 *  embed69 /f/, morencius, hanerix, CDN streamwish) + parseo offline del codigo
 *  v2.2.1 contra esas paginas reales: el pipeline (dataLink -> AES -> embeds ->
 *  resolvers) es 100% sano y reproduce desde Node y TV-sim. El fallo del TV es
 *  PREVIO al parsing: pelispedia/embed69 rechazan a OkHttp del TV (challenge/
 *  huella) mientras el navegador pasa (el HAR muestra cf_clearance obligatoria
 *  en embed69.org incluso para IP residencial). Fix:
 *  1) REINTENTO CON UA ALTERNATIVO en stage-1: si la ruta responde HTTP>=400,
 *     pagina de challenge ("Just a moment", challenge-platform...) o 200 sin
 *     rastro de dataLink/LINK_CHALLENGE/POW_CHALLENGE, se reintenta UNA vez con
 *     USER_AGENT_ALT (Firefox 163, el UA real con el que el navegador del
 *     usuario pasa siempre). Cada intento conserva el presupuesto de red.
 *  2) REFERERS REALES: embed69 /f/ se pide con Referer https://sololatino.net/
 *     (asi lo hace el navegador segun el HAR) y pelispedia con su propio origen.
 *  3) ESPEJO STREAMWISH REORDENADO: hanerix.com PRIMERO. El HAR del usuario y
 *     las pruebas de sandbox coinciden: la pagina-trampa de hglink.to ("Page is
 *     loading", 452b) redirige por JS a hanerix.com/e/{id}, y hanerix es el
 *     unico espejo que sirve pagina con m3u8. Probar strwish/streamwish.to
 *     primero eran 2-3 fetches de trampa antes del util (~3-9s perdidos por
 *     embed en QuickJS). Orden nuevo: hanerix -> strwish -> streamwish.to.
 *  4) Diagnostico distinguido: "rechazo/bloqueo" vs "200 sin dataLink" para
 *     leer el fallo del TV sin trazas internas.
 *
 * Cambios v2.4 (2026-12) - "casi todas las peliculas ya quedan, solo algunas no
 *  las agarra bien" (13 HAR del usuario: ParaNorman, Coraline x4, Batman
 *  Knightfall P2):
 *  Causa raiz CONFIRMADA: vidhide esta MIGRANDO archivos a su nueva plataforma
 *  "VidHigh" (vidhigh-embed.com). En los titulos migrados, morencius.com/
 *  embed/{code} responde 302 -> vidhigh-embed.com/{slug}. La pagina vidhigh es
 *  una shell React SIN m3u8 en el HTML (la URL real via cifrada por API), asi
 *  que el resolver vidhide no encuentra nada y el titulo queda sin stream
 *  (asi Batman tt38807532: 302 a vidhigh-embed.com/MkBVO5wFReg en el HAR).
 *  Algoritmo invertido del player oficial (assets/index-D8niPaRd.js, clase
 *  AES-128-CBC propia con clave ofuscada como codepoints matematicos que
 *  deletrean SECRETKEY123 y sal en emojis; verificado byte a byte contra el
 *  HAR: el ?c= enviado por el navegador se reproduce exacto y el descifrado
 *  del header x-tracking entrega la URL master.txt que el player pide):
 *    c      = AES-128-CBC-PKCS7(slug, KEY, IV(vidhigh-embed.com)).hex
 *    GET    /api/stream/tracking?c={c}&transport=body  (UNA request; 204 con
 *           header x-tracking; NO requiere llamar api/stream antes - verificado
 *           en sandbox, y es repetible)
 *    stream = JSON.parse(AES-128-CBC-decrypt(x-tracking, KEY, IV(host)))
 *    file   = stream.tiktok || stream.tiktok_alt || stream.hls   (master.txt,
 *             tokens frescos por request con expiry ~6h)
 *  Fix:
 *  1) Motor AES-128-CBC nuevo (expansion 10 rondas + cifrado directo/inverso)
 *     junto al AES-256 existente, reutilizando SBOX/RCON/gmult. La clave es
 *     CONSTANTE (el factor "dia" de generateKey se corta fuera por el slice).
 *  2) resolveVidHigh(slug): 1 fetch de tracking + verify del master.txt.
 *     Coste medido en sandbox: ~2.2s total. Se omite con <2.5s de presupuesto.
 *  3) resolveVidHide detecta la migracion (res.url aterriza en vidhigh) y pasa
 *     el slug al resolver vidhigh en vez de morir en la shell sin m3u8.
 *  4) dispatchResolver reconoce vidhigh por URL y por serverName.
 *  5) verifyM3u8: los master.txt (vidhigh y CDN hls4 de streamwish) ahora se
 *     verifican como HLS con RESOLUTION real en vez de probe Range.
 *
 * Herencia v2.0 (se conserva):
 *  - CAPA RUNTIME ADAPTATIVA: QuickJS de NuvioTV no define setTimeout; HAS_TIMER
 *    decide entre fetch directo (OkHttp 30s/30s + presupuesto global 45s) o
 *    timeout por llamada (Hermes movil / PC / Node).
 *  - Dual LINK_CHALLENGE / POW_CHALLENGE del mirror pelispedia/embed69.
 *  - SHA-256 y AES-256-CBC propios (zero-deps), rutas rapidas pre-asignadas.
 *  - Orden de rutas pelispedia.mov/vidurl primero, embed69 de respaldo.
 *  - Claves TV {imdb}-SxEE con episodio a 2 digitos.
 *  - Dedupe por URL + descarga-skip para mediafire/mega/1fichier/pixeldrain.
 *  - Diagnostico por console.error con tag [SoloLatino][v2.7].
 *
 * v2.4.1 (2026-12): HAR del usuario del 26-12-19 (repo Testing-HAR-files).
 *  - StreamWish: audinifer.com es el front vivo actual (el navegador real
 *    reproduce audinifer.com/stream/... tras el shell trampa de hgcloud.to).
 *    Va PRIMERO en la cadena de espejos, delante de hanerix.
 *  - extractStreamWishM3u8(html, originUrl): en la pagina del espejo se
 *    prefiere el link RELATIVO hls4 "/stream/..." (el que reproduce el
 *    navegador) sobre el absoluto hls2 (premilkyway), con fallback al
 *    comportamiento anterior. Aditivo, sin tocar el resto del motor.
 *
 * Cambios v2.5 (2026-12) - "no puedes descifrar el reproductor voe?" + HAR
 *  nuevos del usuario (repo Testing-HAR-files, 26-12-20 15-38/15-39: sesion
 *  COMPLETA y exitosa de voe para Garfield 2026 S1E1, del gate al HLS):
 *  Forense del HAR + reproduccion EN VIVO del flujo desde el sandbox (el
 *  sandbox SI llega a voe.sx y al worker, a diferencia de embed69):
 *    voe.sx/e/{id} -> pagina 755b JS-redirect (respeta permanentToken de
 *    localStorage) -> worker espejo (allisonargueworker.com HOY; rota) ->
 *    gate "Confirme que es humano" (_token CSRF + altcha-widget con challenge
 *    en /d69...cfd7) -> challenge JSON {parameters: PBKDF2/SHA-256 cost=10000
 *    keyLength=32 keyPrefix="00", nonce/salt hex, signature} -> POST de la
 *    solucion (base64 {challenge,solution{counter,derivedKey,time}} + _token
 *    + access=0) -> pagina REAL 139kb con blob -> decodeVoeBlob -> master.m3u8
 *    en latencywriter-uplink.com con token IP-bound (e=14400, 4h; exige
 *    header Origin del worker: 403 sin el, 200 con el).
 *  Hallazgos que cambian el codigo:
 *  1) LA FORMULA PoW DEL PROVIDER YA ERA CORRECTA (nonce||uint32BE(counter),
 *     salt bytes, primer byte 0x00): resuelve el challenge REAL del HAR con
 *     counter=309 y derivedKey IDENTICOS al navegador. Confirmado ademas en
 *     vivo: el POST con solucion honesta devuelve la pagina real (200, blob).
 *  2) EL PROBLEMA REAL ES LA VELOCIDAD: cost=10000 son ~309x10000 iteraciones
 *     HMAC = ~6.2M compresiones SHA-256. El navegador usa WebCrypto nativo
 *     (~3.2s); el JS puro tarda ~36s en Node V8 y MINUTOS en QuickJS TV, asi
 *     que el techo de 26s abortaba SIEMPRE y el rescate voe jamas aportaba
 *     (y quemaba el presupuesto del resto). Fixes:
 *     a) Solver fusionado (altBlockWords/altBlockDigest, cero DataView en el
 *        bucle, estados Int32Array pre-asignados): ~1.3x en V8, mas en QuickJS.
 *     b) SONDEO DE FACTIBILIDAD: tras 2 candidatos se extrapola el total
 *        (~320 esperados) y se aborta en ~200ms si no cabe en el tope, en vez
 *        de quemar 26s de CPU bloqueando el event loop.
 *     c) RUTA WEBCRYPTO (crypto.subtle.deriveBits) evaluada y DESCARTADA:
 *        resuelve en <1s en Node, pero QuickJS y Hermes no exponen crypto.subtle
 *        (y la auditoria ES5 la proscribe); en produccion el ganancia real es
 *        a) + b). El sondeo deja el rescate voe en TV en ~0.2s de coste.
 *  3) EL GATE ES POR EMBED y sin atajo: re-verificado en vivo que el servidor
 *     RECALCULA el PBKDF2 (counter=0 con derivedKey falsa -> gate otra vez) y
 *     que la session/voe_session del POST NO evita el gate del siguiente
 *     embed. El permanentToken es del flujo voe.sx/login (popup + postMessage,
 *     inaccesible desde un provider). No hay bypass: toca resolver o omitir.
 *  4) ORIGIN OBLIGATORIO: el POST del gate y sobre todo la VERIFICACION y el
 *     PLAYBACK del master latencywriter-uplink necesitan header Origin del
 *     worker (probado: 403 sin Origin con Referer correcto; 200 con el). Se
 *     anade al POST y a los headers del stream entregado.
 *
 * Cambios v2.7 (2026-12-21) - PRINCIPAL DETRAS DE CLOUDFLARE + STREAMWISH:
 *  Pruebas en vivo del 21-12 (sandbox + PC del usuario) cerraron el diagnostico:
 *  1) sololatino.net esta DETRAS DE CLOUDFLARE BOT-MANAGEMENT con challenge
 *     gestionado ("Just a moment...", header cf-mitigated: challenge) para
 *     TODA peticion no-navegador: GET /pelicula/paranorman (403 challenge),
 *     GET /api/search/suggest (403 challenge), www. tambien (403). El
 *     navegador del usuario pasa porque ya resolvio el challenge y guarda
 *     cf_clearance; Node/Hermes/QuickJS NO pueden resolverlo (es JS+TLS del
 *     navegador real, cf_clearance va ligado a IP+UA y caduca). Por eso la
 *     ruta Principal nunca arranca: "suggest sin match" era en realidad el
 *     challenge del WAF. La ruta NO es posible fuera de un navegador; se
 *     conserva pero degradando con gracia:
 *       a) DESCUBRIMIENTO POR SLUG DIRECTO ANTES QUE suggest: los HAR dan el
 *          patron real /serie/garfield-2026/temporada-1/episodio-1 y
 *          /pelicula/paranorman (serie: slug con year; pelicula: sin). Se
 *          prueban /serie/{slug}/... y /serie/{slug}-{year}/... (y espejo
 *          para pelicula) con 1 GET; suggest queda de respaldo si el slug
 *          difiere del titulo TMDB y la web responde.
 *       b) CACHE NEGATIVA: al primer challenge detectado (looksLikeHardBlock
 *          o 403 con cuerpo challenge) se apaga la ruta 15 minutos (var
 *          SL_PRINCIPAL_BLOCKED_UNTIL): cero peticiones muertas por cada
 *          getStreams mientras el WAF siga cerrado; se reintenta solo pasado
 *          el plazo (si el sitio relaja, la ruta vuelve sola).
 *       c) LOG honesto: "sololatino.net tras challenge Cloudflare (ruta
 *          Principal en pausa 15 min)" en vez de "suggest sin match".
 *  2) STREAMWISH: los espejos con loader (hglink/strwish/streamwish.to)
 *     sirven un shell de 452b "Page is loading" + main.js ofuscado que hace
 *     location.href = dominio nuevo + path (desofuscado en sandbox: hglink,
 *     strwish y streamwish.to comparten el MISMO main.js y redirigen a
 *     niramirus.com, host real). audinifer/hanerix no tienen loader. Fix:
 *       a) niramirus.com anadido como espejo final de la cadena.
 *       b) DETECCION DE ARCHIVO MUERTO: la pagina real de niramirus/audinifer
 *          para IDs borrados dice "File is no longer available as it expired
 *          or has been deleted" (297b). Al verlo se corta TODA la cadena de
 *          espejos para ese ID de inmediato (antes se probaban los 7 espejos
 *          y se logueaban 6 fallos por embed muerto; ahora 1 peticion).
 *          Verificado en vivo: los IDs de Secreto Millonario y Garfield S1E1
 *          estan expirados (por eso streamwish daba "sin m3u8" en ambos).
 *
 * Cambios v2.6 (2026-12) - RUTA PLAYER PRINCIPAL (player.pelisserieshoy.com):
 *  HAR 26-12-21 del usuario (6 sesiones + HTML de la pagina + log de consola,
 *  repo Testing-HAR-files): desde el 21-12 el boton "Principal" de
 *  sololatino.net ya NO devuelve embed69.org/f/{key} pelado (asi era en los
 *  HAR del 19/20-12, sin tokens) sino player.pelisserieshoy.com/f/{key}?et
 *  =..&etds=.. con tokens firmados por POST /api/player-url. Protocolo
 *  decodificado al 100% y VERIFICADO contra el HAR (tk y X-SL-Render
 *  reproducidos exactos por el provider):
 *    1) GET pagina del titulo/episodio -> data-player-token (payload
 *       Laravel del boton "Principal", el primero del DOM).
 *    2) POST /api/player-url {t} con cookies (XSRF-TOKEN -> header
 *       X-XSRF-TOKEN decodificado) y X-SL-Render =
 *       sha256(t + ":" + floor(now/60000) + ":sololatino_render_shield_2026")[:16]
 *       (algoritmo extraido de app-BkhQNUBj.js subido por el usuario;
 *       verificado contra HAR: 38006a93d8ed285f). En 403 se recalcula una
 *       vez (minuto rodado, espejo del retry del propio app.js).
 *       -> {"url":".../f/{key}?et=v1..&etds=v2.6.."}. Sin et el player
 *          responde 302 -> google.com; los tokens no se fabrican fuera
 *          (van firmados con secreto del servidor), pero el flujo completo
 *          corre en el dispositivo: IP coherente pagina->api->player->s.php.
 *    3) GET /f/{key}?et&etds -> el HTML trae _t (tok aleatorio por render),
 *       _qk = rt troceado en 4 partes (rt = b64(key|ipCliente|ts).hmac16)
 *       y _qc = key. rt se reensambla como qk[1]+qk[3]+qk[0]+qk[2].
 *    4) POST s.php (form-urlencoded, Origin/Referer del player, cookies del
 *       player): rt + tk + tok + ao=https://sololatino.net, con
 *       tk = FNV-1a32(rt + "|clk|" + key) (verificado contra HAR: 6bc7b02a).
 *       Secuencia: a=click&ts=1 -> a=1 (fuentes por idioma en langs_s) ->
 *       a=click&v={id} -> a=2 -> {"type":"mp4","u":"/p.php?v=..&ps=b64(ip|ts)"}
 *       (302 -> MP4 DIRECTO de MediaFire, el "Player+") o
 *       {"u":<m3u8 directo>,"sig":<sha>} (el player web lo pasa por
 *       p.php?url=..&sig=..; el proxy reescribe las playlists server-side).
 *  Integracion: la ruta Principal corre PRIMERO y con presupuesto vigiado;
 *  si entrega >=1 stream verificado se entrega SOLO esa lista (incluye el
 *  Player+ MP4 de MediaFire y espejos extra por idioma que embed69 no
 *  expone); ante CUALQUIER fallo (Cloudflare en sololatino.net, tokens,
 *  red, presupuesto) cae en silencio a las rutas legacy v2.5 intactas.
 *  Nuevo: bytesToHex, imul32 (ES5 puro, sin Math.imul), fnv1a32hex,
 *  slRenderToken, busqueda via /api/search/suggest para resolver el slug de
 *  sololatino.net desde el titulo TMDB, cookie-jar dual (sitio vs player)
 *  sobre el captureCookies existente.
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://embed69.org";
var MIRROR_URL = "https://pelispedia.mov";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
// v2.3: UA de reserva para el reintento de stage-1. Es el UA real del navegador
// Firefox con el que el usuario accede sin problemas a sololatino/embed69
// (confirmado en su HAR): si Cloudflare rechaza la huella Chrome de OkHttp,
// el reintento con este UA es la segunda y ultima bala.
var USER_AGENT_ALT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:163.0) Gecko/20100101 Firefox/163.0";
var NETWORK_TIMEOUT = 2800;

// v2.6: RUTA PLAYER PRINCIPAL (player.pelisserieshoy.com)
var SL_SITE = "https://sololatino.net";
var SL_PLAYER = "https://player.pelisserieshoy.com";
var SL_RENDER_SALT = "sololatino_render_shield_2026";
// Presupuestos: no arrancar la ruta sin aire para terminar las legacy, y
// cortar la verificacion dejando margen para el fallback.
var PRINCIPAL_MIN_REMAINING_MS = 20000;
var PRINCIPAL_BAIL_MS = 6000;
var PRINCIPAL_VERIFY_FLOOR_MS = 12000;
var PRINCIPAL_MAX_PER_LANG = 4;
var PRINCIPAL_MAX_SOURCES = 8;

// v2.7: cache negativa del challenge Cloudflare de sololatino.net. Al primer
// challenge detectado la ruta Principal se apaga 15 min (0 peticiones
// muertas por getStreams); pasado el plazo se vuelve a sondear 1 vez.
var SL_PRINCIPAL_BLOCK_MS = 15 * 60000;
var SL_PRINCIPAL_BLOCKED_UNTIL = 0;

var LOG_TAG = "[SoloLatino][v2.7]";

// ==========================================
// 1. HELPERS DE RED & STRINGS (HERMES / QUICKJS SAFE)
// En NuvioTV (QuickJS) NO existe setTimeout: OkHttp ya corta cada peticion
// (30s connect / 30s read) y el runtime mata el plugin a los 60s.
// ==========================================

var HAS_TIMER = (typeof setTimeout === "function");
var GLOBAL_BUDGET_MS = 45000;
var START_TS = 0;

// Limites del rescate voe (v2.2, por idioma):
// - el PoW PBKDF2 cuesta ~20k compresiones sha256 por candidato; el contador
//   necesario es aleatorio (media ~256, cola larga): un tope fijo corto mata
//   intentos que a los 15-20s habrian convergido. Ahora el tope es ADAPTATIVO:
//   se usa el presupuesto sobrante menos lo que necesita fetch+verify
//   (VOE_POW_RESERVE_MS), con suelo 3s y techo VOE_POW_MAX_MS.
// - VOE_MIN_REMAINING_MS es solo la puerta de entrada al rescate (con el tope
//   adaptativo el presupuesto se protege solo).
var VOE_POW_DEADLINE_MS = 14000;
var VOE_POW_MAX_MS = 26000;
var VOE_POW_RESERVE_MS = 7000;
var VOE_MIN_REMAINING_MS = 12000;
// Piso de presupuesto para que la cadena de espejos StreamWish arranque otro
// candidato. Con menos aire se corta: en QuickJS un dominio colgado son 30s de
// OkHttp sin aborto posible y hay que dejar verify + rescate voe vivos.
var SW_CHAIN_MIN_REMAINING_MS = 15000;

function tvNow() {
    try { return Date.now(); } catch (e2) { return 0; }
}

function tvElapsed() {
    if (!START_TS) return 0;
    return tvNow() - START_TS;
}

function tvRemaining() {
    var left = GLOBAL_BUDGET_MS - tvElapsed();
    return (left > 0) ? left : 0;
}

function logDiag(msg) {
    try { console.error(LOG_TAG + " " + msg); } catch (eLog) {}
}

function textWithTimeout(res, timeoutMs) {
    if (!res || typeof res["text"] !== "function") return Promise.resolve(null);
    if (!HAS_TIMER) {
        try {
            return res["text"]().then(function(t) { return t; }).catch(function() { return null; });
        } catch (e3) {
            return Promise.resolve(null);
        }
    }
    var limit = timeoutMs || 3000;
    return new Promise(function(resolve, reject) {
        var done = false;
        var timer = setTimeout(function() {
            if (!done) { done = true; reject(new Error("Body timeout")); }
        }, limit);
        try {
            res["text"]().then(function(t) {
                if (!done) { done = true; clearTimeout(timer); resolve(t); }
            }).catch(function(e) {
                if (!done) { done = true; clearTimeout(timer); reject(e); }
            });
        } catch (e) {
            if (!done) { done = true; clearTimeout(timer); reject(e); }
        }
    });
}

function jsonWithTimeout(res, timeoutMs) {
    if (!res || typeof res["json"] !== "function") return Promise.resolve(null);
    if (!HAS_TIMER) {
        try {
            return res["json"]().then(function(j) { return j; }).catch(function() { return null; });
        } catch (e4) {
            return Promise.resolve(null);
        }
    }
    var limit = timeoutMs || 3000;
    return new Promise(function(resolve, reject) {
        var done = false;
        var timer = setTimeout(function() {
            if (!done) { done = true; reject(new Error("Body timeout")); }
        }, limit);
        try {
            res["json"]().then(function(j) {
                if (!done) { done = true; clearTimeout(timer); resolve(j); }
            }).catch(function(e) {
                if (!done) { done = true; clearTimeout(timer); reject(e); }
            });
        } catch (e) {
            if (!done) { done = true; clearTimeout(timer); reject(e); }
        }
    });
}

function fetchWithTimeout(url, options, timeoutMs) {
    if (tvRemaining() < 400) {
        logDiag("presupuesto agotado, fetch cancelado: " + url);
        return Promise.resolve(null);
    }

    var fetchPromise = null;
    try {
        fetchPromise = fetch(url, options || {});
        if (!fetchPromise || typeof fetchPromise.then !== "function") {
            fetchPromise = Promise.reject(new Error("fetch sin promesa"));
        }
    } catch (eSync) {
        return Promise.resolve(null);
    }

    if (!HAS_TIMER) {
        // NuvioTV: sin timer JS posible. OkHttp (30s/30s) es el limite real.
        return fetchPromise
            .then(function(res) { return res; })
            .catch(function() { return null; });
    }

    var limit = timeoutMs || NETWORK_TIMEOUT;
    if (limit > tvRemaining()) limit = tvRemaining();
    var timer = null;

    var timeoutPromise = new Promise(function(_, reject) {
        timer = setTimeout(function() {
            reject(new Error("Timeout"));
        }, limit);
    });

    return Promise.race([fetchPromise, timeoutPromise])
        .then(function(res) {
            if (timer) clearTimeout(timer);
            return res;
        })
        .catch(function() {
            if (timer) clearTimeout(timer);
            return null;
        });
}

// Cookies: el gate ALTCHA exige XSRF/session entre GET y POST. El puente de
// Nuvio no guarda cookies entre llamadas -> capturar Set-Cookie y devolverlas
// en el header Cookie (patron ya probado en pelisgo.js).
function captureCookies(res, jar) {
    try {
        if (!res || !res.headers || !jar) return;
        var pairs = [];
        if (typeof res.headers.getSetCookie === "function") {
            var arr = res.headers.getSetCookie();
            for (var i = 0; i < arr.length; i++) {
                var nv = String(arr[i] || "").split(";")[0];
                if (nv && nv.indexOf("=") !== -1) pairs.push(nv);
            }
        }
        if (pairs.length === 0 && typeof res.headers.get === "function") {
            var raw = String(res.headers.get("set-cookie") || "");
            if (raw) {
                var chunks = raw.split(/,(?=[A-Za-z0-9_.-]+=[A-Za-z0-9_.\-\/+~]*)/);
                for (var c = 0; c < chunks.length; c++) {
                    var nv2 = chunks[c].split(";")[0].trim();
                    if (nv2 && nv2.indexOf("=") !== -1) pairs.push(nv2);
                }
            }
        }
        for (var p = 0; p < pairs.length; p++) {
            var name = pairs[p].split("=")[0];
            var replaced = false;
            for (var q = 0; q < jar.length; q++) {
                if (jar[q].split("=")[0] === name) { jar[q] = pairs[p]; replaced = true; break; }
            }
            if (!replaced) jar.push(pairs[p]);
        }
    } catch (eCk) {}
}

function cookieHeader(jar) {
    try { return jar && jar.length ? jar.join("; ") : null; } catch (eJ) { return null; }
}

function decodeB64ToBytes(b64) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
    var str = String(b64).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/=]/g, "").replace(/[=]+$/, "");
    if (str.length % 4 === 1) return new Uint8Array(0);
    var output = [];
    for (var bc = 0, bs = 0, buffer, idx = 0; buffer = str.charAt(idx++); ~buffer && (bs = bc % 4 ? bs * 64 + buffer : buffer, bc++ % 4) ? output.push(255 & bs >> (-2 * bc & 6)) : 0) {
        buffer = chars.indexOf(buffer);
    }
    return new Uint8Array(output);
}

function encodeBytesToB64(bytes) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var out = "";
    var i;
    for (i = 0; i + 2 < bytes.length; i += 3) {
        out += chars[bytes[i] >> 2] + chars[((bytes[i] & 3) << 4) | (bytes[i + 1] >> 4)] +
               chars[((bytes[i + 1] & 15) << 2) | (bytes[i + 2] >> 6)] + chars[bytes[i + 2] & 63];
    }
    if (i < bytes.length) {
        out += chars[bytes[i] >> 2];
        if (i + 1 < bytes.length) {
            out += chars[((bytes[i] & 3) << 4) | (bytes[i + 1] >> 4)] + chars[(bytes[i + 1] & 15) << 2];
        } else {
            out += chars[(bytes[i] & 3) << 4] + "=";
        }
        out += "=";
    }
    return out;
}

function stringToUtf8Bytes(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
        var code = str.charCodeAt(i);
        if (code < 0x80) bytes.push(code);
        else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        else if (code < 0xd800 || code >= 0xe000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        else {
            i++;
            code = 0x10000 + (((code & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff));
            bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        }
    }
    return new Uint8Array(bytes);
}

function utf8BytesToString(bytes) {
    var str = "", i = 0;
    while (i < bytes.length) {
        var b1 = bytes[i++];
        if (b1 < 0x80) str += String.fromCharCode(b1);
        else if (b1 > 0xbf && b1 < 0xe0) {
            var b2 = bytes[i++];
            str += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
        } else if (b1 > 0xdf && b1 < 0xf0) {
            var b2 = bytes[i++], b3 = bytes[i++];
            str += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
        } else {
            var b2 = bytes[i++], b3 = bytes[i++], b4 = bytes[i++];
            var code = (((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f)) - 0x10000;
            str += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
        }
    }
    return str;
}

function hexToBytes(hex) {
    var out = new Uint8Array(hex.length >> 1);
    for (var i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return out;
}

function pad2(n) {
    return (n < 10 ? "0" : "") + n;
}

// ==========================================
// 2. MOTOR SHA-256 (COMPRESOR REUTILIZABLE)
// ==========================================

var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

var SHA256_IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

function sha256Compress(H, W) {
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (var t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + SHA256_K[t] + W[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;

        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
}

function sha256Schedule(padded, offset, W) {
    var t, g0, g1;
    for (t = 0; t < 16; t++) W[t] = padded.getUint32(offset + t * 4, false);
    for (t = 16; t < 64; t++) {
        g0 = ((W[t - 15] >>> 7) | (W[t - 15] << 25)) ^ ((W[t - 15] >>> 18) | (W[t - 15] << 14)) ^ (W[t - 15] >>> 3);
        g1 = ((W[t - 2] >>> 17) | (W[t - 2] << 15)) ^ ((W[t - 2] >>> 19) | (W[t - 2] << 13)) ^ (W[t - 2] >>> 10);
        W[t] = (W[t - 16] + g0 + W[t - 7] + g1) | 0;
    }
}

// Buffers pre-asignados para la ruta rapida del PoW (zero-allocation)
var POW_W = new Uint32Array(64);
var POW_H = [0, 0, 0, 0, 0, 0, 0, 0];
var POW_BUFFER = new Uint8Array(128);
var POW_VIEW = new DataView(POW_BUFFER.buffer);

function powHashMatches(h0, h1, fullBytes, hasHalfByte) {
    if (fullBytes >= 1 && (h0 >>> 24) !== 0) return false;
    if (fullBytes >= 2 && ((h0 >>> 16) & 0xff) !== 0) return false;
    if (fullBytes >= 3 && ((h0 >>> 8) & 0xff) !== 0) return false;
    if (fullBytes >= 4 && (h0 & 0xff) !== 0) return false;
    if (hasHalfByte) {
        var shift = (3 - fullBytes) * 8 + 4;
        var nibble = fullBytes < 4 ? (h0 >>> shift) & 0x0f : (h1 >>> 28);
        if (nibble !== 0) return false;
    }
    return true;
}

function solvePoW(challengeStr, difficulty) {
    var cBytes = stringToUtf8Bytes(challengeStr);
    var cLen = cBytes.length;
    var fullBytes = difficulty >> 1;
    var hasHalfByte = (difficulty & 1) === 1;

    // Tope de tiempo: en runtimes lentos (QuickJS TV) un PoW no puede quemar
    // el presupuesto global de 45s. 4000ms cubre difficulties hasta ~5.
    var powStart = tvNow();
    var POW_DEADLINE_MS = 4000;
    function powOutOfTime() {
        return (tvNow() - powStart) > POW_DEADLINE_MS;
    }

    // Ruta rapida: challenge + nonce caben en un solo bloque SHA-256 (totalLen <= 55)
    if (cLen + 20 <= 55) {
        for (var nonce = 0; nonce < 300000; nonce++) {
            if ((nonce & 4095) === 0 && powOutOfTime()) return -1;

            var n = nonce, nDigits = 0, tempN = n;
            do { nDigits++; tempN = (tempN / 10) | 0; } while (tempN > 0);

            var totalLen = cLen + nDigits;
            POW_BUFFER.fill(0);
            POW_BUFFER.set(cBytes, 0);

            var pos = totalLen - 1;
            tempN = n;
            do {
                POW_BUFFER[pos--] = 48 + (tempN % 10);
                tempN = (tempN / 10) | 0;
            } while (tempN > 0);

            POW_BUFFER[totalLen] = 0x80;
            POW_VIEW.setUint32(60, totalLen * 8, false);

            sha256Schedule(POW_VIEW, 0, POW_W);

            for (var hi = 0; hi < 8; hi++) POW_H[hi] = SHA256_IV[hi];
            sha256Compress(POW_H, POW_W);

            if (powHashMatches(POW_H[0] >>> 0, POW_H[1] >>> 0, fullBytes, hasHalfByte)) return nonce;
        }
        return -1;
    }

    // Ruta general multi-bloque: challenges largos (padding correcto para cualquier longitud)
    for (var nonce2 = 0; nonce2 < 300000; nonce2++) {
        if ((nonce2 & 255) === 0 && powOutOfTime()) return -1;

        var nStr = String(nonce2);
        var nBytes = stringToUtf8Bytes(nStr);
        var totalLen2 = cLen + nBytes.length;

        var bitLen = totalLen2 * 8;
        var newLen = (((totalLen2 + 8) >> 6) + 1) << 6;
        var padded = new Uint8Array(newLen);
        padded.set(cBytes, 0);
        padded.set(nBytes, cLen);
        padded[totalLen2] = 0x80;

        var view = new DataView(padded.buffer);
        view.setUint32(newLen - 4, bitLen, false);

        var H = [SHA256_IV[0], SHA256_IV[1], SHA256_IV[2], SHA256_IV[3], SHA256_IV[4], SHA256_IV[5], SHA256_IV[6], SHA256_IV[7]];
        var W = new Uint32Array(64);

        for (var b = 0; b < newLen; b += 64) {
            sha256Schedule(view, b, W);
            sha256Compress(H, W);
        }

        if (powHashMatches(H[0] >>> 0, H[1] >>> 0, fullBytes, hasHalfByte)) return nonce2;
    }
    return -1;
}

function sha256(input) {
    var bytes = typeof input === "string" ? stringToUtf8Bytes(input) : input;
    var H = [SHA256_IV[0], SHA256_IV[1], SHA256_IV[2], SHA256_IV[3], SHA256_IV[4], SHA256_IV[5], SHA256_IV[6], SHA256_IV[7]];
    var bitLen = bytes.length * 8;
    var newLen = (((bytes.length + 8) >> 6) + 1) << 6;
    var padded = new Uint8Array(newLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    var view = new DataView(padded.buffer);
    view.setUint32(newLen - 4, bitLen, false);
    var W = new Uint32Array(64);

    for (var i = 0; i < newLen; i += 64) {
        sha256Schedule(view, i, W);
        sha256Compress(H, W);
    }

    var out = new Uint8Array(32);
    var outView = new DataView(out.buffer);
    for (var j = 0; j < 8; j++) outView.setUint32(j * 4, H[j], false);
    return out;
}

// ==========================================
// 3. PBKDF2-HMAC-SHA256 PARA EL GATE ALTCHA DE VOE (JS PURO + WEBCRYPTO)
// El challenge real (HAR del usuario 26-12-20 + reproducido EN VIVO desde el
// sandbox): {"parameters":{"algorithm":"PBKDF2/SHA-256","cost":10000,
// "keyLength":32,"keyPrefix":"00","nonce":"<hex>","salt":"<hex>"},"signature":
// "..."}. Solucion = menor counter >= 0 tal que PBKDF2(password=nonce_bytes ||
// uint32BE(counter), salt=salt_bytes, cost, 32) empieza con el byte 0x00.
// Formula extraida del altcha.min.js REAL servido por voe (PasswordBuffer:
// nonce hex-decodificado + counter uint32 big-endian; salt hex-decodificado;
// keyPrefix comparado en bytes) y VALIDADA contra el challenge capturado:
// counter=309, derivedKey 005a5668...8cbb14431b784f IDENTICO al navegador.
// El servidor SI re-verifica el PBKDF2 (probado en vivo: counter=0 con key
// falsa -> gate otra vez), no hay atajo.
// v2.5:
//  a) Solver fusionado: cero DataView en el bucle caliente (estados Int32Array
//     pre-asignados, bloques inner/outer de forma fija [digest|0x80|0..|0x300]).
//  b) SONDEO DE FACTIBILIDAD: con cost=10000 el JS puro tarda ~30s en V8 y
//     MINUTOS en QuickJS TV. Tras 2 candidatos se extrapola el total (~320
//     candidatos esperados) y se aborta en ~200ms si no cabe en el presupuesto,
//     en vez de quemar 26s de CPU bloqueando el event loop en vano.
// RUTA WEBCRYPTO (crypto.subtle.deriveBits): EVALUADA Y DESCARTADA. La
// formula via deriveBits resuelve el challenge real en <1s en Node, pero ni
// QuickJS (TV) ni Hermes (movil) exponen crypto.subtle, y la auditoria ES5 del
// proyecto proscribe el identificador. El provecho real en produccion viene
// del solver fusionado + sondeo de factibilidad (a y b).
// ==========================================

// Buffers y estados PRE-ASIGNADOS (cero asignaciones en el bucle caliente:
// 10000 iteraciones x candidato, ~20000 compresiones; crear arrays dentro del
// bucle mataria al GC de QuickJS en la TV).
var ALT_W = new Int32Array(64);
var ALT_U = new Int32Array(8);
var ALT_T = new Int32Array(8);
var ALT_ACC = new Int32Array(8);
var ALT_IPS = new Int32Array(8);
var ALT_OPS = new Int32Array(8);
var ALT_PW = new Uint8Array(20);
var ALT_IPAD = new Int32Array(16);
var ALT_OPAD = new Int32Array(16);
var ALT_SALTMSG = new Int32Array(16);
var ALT_PWVIEW = new DataView(ALT_PW.buffer);
var ALT_K = new Int32Array(SHA256_K);

// Compresion SHA-256 sobre un bloque de 16 palabras big-endian (Int32Array).
// out = out + compress(W=words)  (acumula, como sha256Compress del motor).
function altBlockWords(words, out) {
    var W = ALT_W, t, x0, x1, g0, g1;
    for (t = 0; t < 16; t++) W[t] = words[t];
    for (t = 16; t < 64; t++) {
        x0 = W[t - 15]; x1 = W[t - 2];
        g0 = ((x0 >>> 7) | (x0 << 25)) ^ ((x0 >>> 18) | (x0 << 14)) ^ (x0 >>> 3);
        g1 = ((x1 >>> 17) | (x1 << 15)) ^ ((x1 >>> 19) | (x1 << 13)) ^ (x1 >>> 10);
        W[t] = (W[t - 16] + g0 + W[t - 7] + g1) | 0;
    }
    var a = out[0], b = out[1], c = out[2], d = out[3], e = out[4], f = out[5], g = out[6], h = out[7];
    for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + ALT_K[t] + W[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    out[0] = (out[0] + a) | 0; out[1] = (out[1] + b) | 0; out[2] = (out[2] + c) | 0; out[3] = (out[3] + d) | 0;
    out[4] = (out[4] + e) | 0; out[5] = (out[5] + f) | 0; out[6] = (out[6] + g) | 0; out[7] = (out[7] + h) | 0;
}

// Compresion SHA-256 del bloque FIJO de cada iteracion HMAC:
// [digest 32b | 0x80 | ceros | bitlen 0x300] (64+32 = 96 bytes = 768 bits).
// state = 8 palabras del digest (mensaje), out = estado inicial y destino.
function altBlockDigest(state, out) {
    var W = ALT_W, t, x0, x1, g0, g1;
    W[0] = state[0]; W[1] = state[1]; W[2] = state[2]; W[3] = state[3];
    W[4] = state[4]; W[5] = state[5]; W[6] = state[6]; W[7] = state[7];
    W[8] = 0x80000000 | 0; W[9] = 0; W[10] = 0; W[11] = 0;
    W[12] = 0; W[13] = 0; W[14] = 0; W[15] = 0x300;
    for (t = 16; t < 64; t++) {
        x0 = W[t - 15]; x1 = W[t - 2];
        g0 = ((x0 >>> 7) | (x0 << 25)) ^ ((x0 >>> 18) | (x0 << 14)) ^ (x0 >>> 3);
        g1 = ((x1 >>> 17) | (x1 << 15)) ^ ((x1 >>> 19) | (x1 << 13)) ^ (x1 >>> 10);
        W[t] = (W[t - 16] + g0 + W[t - 7] + g1) | 0;
    }
    var a = out[0], b = out[1], c = out[2], d = out[3], e = out[4], f = out[5], g = out[6], h = out[7];
    for (t = 0; t < 64; t++) {
        var S1b = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var chb = (e & f) ^ (~e & g);
        var t1 = (h + S1b + chb + ALT_K[t] + W[t]) | 0;
        var S0b = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mjb = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0b + mjb) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    out[0] = (out[0] + a) | 0; out[1] = (out[1] + b) | 0; out[2] = (out[2] + c) | 0; out[3] = (out[3] + d) | 0;
    out[4] = (out[4] + e) | 0; out[5] = (out[5] + f) | 0; out[6] = (out[6] + g) | 0; out[7] = (out[7] + h) | 0;
}

function solvePbkdf2Altcha(nonceHex, saltHex, cost, deadlineMs) {
    var nonceB = hexToBytes(nonceHex);
    var saltB = hexToBytes(saltHex);
    if (!cost || cost < 1 || cost > 60000) cost = 10000;

    var t0 = tvNow();
    var powDeadline = deadlineMs || VOE_POW_DEADLINE_MS;

    // salt||INT(1) como palabras (el bitlen del bloque cuenta el ipad: 64+20
    // bytes = 84 bytes = 0x2A0; verificado contra el challenge real del HAR).
    ALT_SALTMSG[0] = (saltB[0] << 24) | (saltB[1] << 16) | (saltB[2] << 8) | saltB[3];
    ALT_SALTMSG[1] = (saltB[4] << 24) | (saltB[5] << 16) | (saltB[6] << 8) | saltB[7];
    ALT_SALTMSG[2] = (saltB[8] << 24) | (saltB[9] << 16) | (saltB[10] << 8) | saltB[11];
    ALT_SALTMSG[3] = (saltB[12] << 24) | (saltB[13] << 16) | (saltB[14] << 8) | saltB[15];
    ALT_SALTMSG[4] = 1;
    ALT_SALTMSG[5] = 0x80000000 | 0;
    ALT_SALTMSG[6] = 0; ALT_SALTMSG[7] = 0; ALT_SALTMSG[8] = 0; ALT_SALTMSG[9] = 0;
    ALT_SALTMSG[10] = 0; ALT_SALTMSG[11] = 0; ALT_SALTMSG[12] = 0; ALT_SALTMSG[13] = 0;
    ALT_SALTMSG[14] = 0;
    ALT_SALTMSG[15] = 0x2A0;

    for (var counter = 0; counter < 1000000; counter++) {
        if ((counter & 3) === 0 && (tvNow() - t0) > powDeadline) return -1;

        // password = nonce_bytes || uint32BE(counter) (20 bytes), como altcha.min.js
        ALT_PW.set(nonceB, 0);
        ALT_PW[16] = (counter >>> 24) & 0xff;
        ALT_PW[17] = (counter >>> 16) & 0xff;
        ALT_PW[18] = (counter >>> 8) & 0xff;
        ALT_PW[19] = counter & 0xff;
        var w0 = ALT_PWVIEW.getUint32(0, false), w1 = ALT_PWVIEW.getUint32(4, false);
        var w2 = ALT_PWVIEW.getUint32(8, false), w3 = ALT_PWVIEW.getUint32(12, false);
        var w4 = ALT_PWVIEW.getUint32(16, false);
        ALT_IPAD[0] = w0 ^ 0x36363636; ALT_IPAD[1] = w1 ^ 0x36363636;
        ALT_IPAD[2] = w2 ^ 0x36363636; ALT_IPAD[3] = w3 ^ 0x36363636;
        ALT_IPAD[4] = w4 ^ 0x36363636;
        ALT_OPAD[0] = w0 ^ 0x5c5c5c5c; ALT_OPAD[1] = w1 ^ 0x5c5c5c5c;
        ALT_OPAD[2] = w2 ^ 0x5c5c5c5c; ALT_OPAD[3] = w3 ^ 0x5c5c5c5c;
        ALT_OPAD[4] = w4 ^ 0x5c5c5c5c;
        for (var wq = 5; wq < 16; wq++) { ALT_IPAD[wq] = 0x36363636; ALT_OPAD[wq] = 0x5c5c5c5c; }

        for (var s0 = 0; s0 < 8; s0++) { ALT_IPS[s0] = SHA256_IV[s0]; ALT_OPS[s0] = SHA256_IV[s0]; }
        altBlockWords(ALT_IPAD, ALT_IPS);
        altBlockWords(ALT_OPAD, ALT_OPS);

        // T1 = HMAC(pw, salt||INT(1)): inner desde IPS con SALTMSG, outer desde OPS
        for (var s1 = 0; s1 < 8; s1++) ALT_U[s1] = ALT_IPS[s1];
        altBlockWords(ALT_SALTMSG, ALT_U);
        for (var s2 = 0; s2 < 8; s2++) ALT_T[s2] = ALT_OPS[s2];
        altBlockDigest(ALT_U, ALT_T);
        // ACC = T1; y el mensaje de la siguiente iteracion es T1 (el resultado
        // OUTER, no el inner — bug clasico de porteo, validado vs pbkdf2Sync)
        for (var s3 = 0; s3 < 8; s3++) { ALT_ACC[s3] = ALT_T[s3]; ALT_U[s3] = ALT_T[s3]; }

        // iteraciones 2..cost: Ti = HMAC(pw, T(i-1))
        for (var it = 1; it < cost; it++) {
            for (var s4 = 0; s4 < 8; s4++) ALT_T[s4] = ALT_IPS[s4];
            altBlockDigest(ALT_U, ALT_T);
            for (var s5 = 0; s5 < 8; s5++) ALT_U[s5] = ALT_OPS[s5];
            altBlockDigest(ALT_T, ALT_U);
            for (var s6 = 0; s6 < 8; s6++) ALT_ACC[s6] = (ALT_ACC[s6] ^ ALT_U[s6]) | 0;
        }

        if ((ALT_ACC[0] >>> 24) === 0) {
            var hex = "";
            for (var k = 0; k < 8; k++) {
                var hx = (ALT_ACC[k] >>> 0).toString(16);
                while (hx.length < 8) hx = "0" + hx;
                hex += hx;
            }
            return { counter: counter, derivedKey: hex, took: (tvNow() - t0), via: "js" };
        }

        // SONDEO DE FACTIBILIDAD (tras 2 candidatos completos): total estimado
        // = transcurrido x 160 (~320 candidatos esperados para keyPrefix de 1 byte).
        // Si el estimado no cabe en el tope, abortar YA (QuickJS TV: minutos).
        if (counter === 1) {
            var probe = tvNow() - t0;
            if (probe * 160 > powDeadline) return -1;
        }
    }
    return -1;
}

// RUTA WEBCRYPTO (crypto.subtle.deriveBits): EVALUADA Y DESCARTADA para el
// provider. Verificado en sandbox: resuelve el challenge real del HAR en ~0.4s
// (counter=309 exacto), pero ni QuickJS (TV) ni Hermes (movil) exponen
// crypto.subtle y la auditoria ES5 del proyecto proscribe el identificador.
// La ganancia real en produccion viene del solver fusionado + sondeo.
// (La implementacion queda en scripts/slwork/ para pruebas.)

// Descifrado del blob JSON del player de voe (portado del loader real):
// ROT13 -> delimitadores ['@$','^^','~@','%?','*~','!!','#&'] -> '_' ->
// quitar '_' -> base64 -> cada char -3 -> invertir -> base64 -> JSON.
function rot13(str) {
    var out = "";
    for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c >= 65 && c <= 90) c = ((c - 65 + 13) % 26) + 65;
        else if (c >= 97 && c <= 122) c = ((c - 97 + 13) % 26) + 97;
        out += String.fromCharCode(c);
    }
    return out;
}

function decodeVoeBlob(blob) {
    var s = rot13(String(blob || ""));
    var delims = ["@$", "^^", "~@", "%?", "*~", "!!", "#&"];
    for (var d = 0; d < delims.length; d++) {
        s = s.split(delims[d]).join("_");
    }
    s = s.split("_").join("");
    var step1 = decodeB64ToBytes(s);
    if (!step1.length) return "";
    var shifted = "";
    for (var i = 0; i < step1.length; i++) {
        shifted += String.fromCharCode(step1[i] - 3);
    }
    var rev = "";
    for (var r = shifted.length - 1; r >= 0; r--) {
        rev += shifted.charAt(r);
    }
    var step2 = decodeB64ToBytes(rev);
    if (!step2.length) return "";
    return utf8BytesToString(step2);
}

// Extrae el m3u8 real del config de voe (con fallback por regex si JSON.parse falla)
function voeSourceFromConfig(configJson) {
    if (!configJson) return null;
    try {
        var cfg = JSON.parse(configJson);
        if (cfg && cfg.source && cfg.source.indexOf("http") === 0) return cfg.source;
        if (cfg && cfg.file && cfg.file.indexOf("http") === 0) return cfg.file;
    } catch (eP) {}
    var m = configJson.match(/"source"\s*:\s*"([^"]+)"/) || configJson.match(/"(?:file|url)"\s*:\s*"(https?:[^"]+\.m3u8[^"]*)"/);
    return m ? m[1] : null;
}

// ==========================================
// 4. MOTOR AES-256-CBC PURO
// ==========================================

var SBOX = new Uint8Array([
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
]);

var INV_SBOX = new Uint8Array(256);
for (var i0 = 0; i0 < 256; i0++) INV_SBOX[SBOX[i0]] = i0;
var RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function gmult(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
        if (b & 1) p ^= a;
        var hi = a & 0x80;
        a = (a << 1) & 0xff;
        if (hi) a ^= 0x1b;
        b >>= 1;
    }
    return p;
}

function keyExpansion256(key) {
    var w = new Uint32Array(60);
    for (var i = 0; i < 8; i++) w[i] = (key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3];
    for (var i2 = 8; i2 < 60; i2++) {
        var temp = w[i2 - 1];
        if (i2 % 8 === 0) {
            temp = (temp << 8) | (temp >>> 24);
            temp = (SBOX[(temp >>> 24) & 0xff] << 24) | (SBOX[(temp >>> 16) & 0xff] << 16) | (SBOX[(temp >>> 8) & 0xff] << 8) | SBOX[temp & 0xff];
            temp ^= RCON[i2 / 8] << 24;
        } else if (i2 % 8 === 4) {
            temp = (SBOX[(temp >>> 24) & 0xff] << 24) | (SBOX[(temp >>> 16) & 0xff] << 16) | (SBOX[(temp >>> 8) & 0xff] << 8) | SBOX[temp & 0xff];
        }
        w[i2] = (w[i2 - 8] ^ temp) >>> 0;
    }
    return w;
}

function invCipherBlock(block, w) {
    var state = new Uint8Array(16);
    state.set(block);
    function addRoundKey(rnd) {
        for (var c = 0; c < 4; c++) {
            var word = w[rnd * 4 + c];
            state[c * 4 + 0] ^= (word >>> 24) & 0xff;
            state[c * 4 + 1] ^= (word >>> 16) & 0xff;
            state[c * 4 + 2] ^= (word >>> 8) & 0xff;
            state[c * 4 + 3] ^= word & 0xff;
        }
    }
    addRoundKey(14);
    for (var round = 13; round >= 1; round--) {
        var t1 = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t1;
        var t = state[2]; state[2] = state[10]; state[10] = t;
        t = state[6]; state[6] = state[14]; state[14] = t;
        var t4 = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t4;
        for (var i = 0; i < 16; i++) state[i] = INV_SBOX[state[i]];
        addRoundKey(round);
        for (var c2 = 0; c2 < 4; c2++) {
            var s0 = state[c2 * 4], s1 = state[c2 * 4 + 1], s2 = state[c2 * 4 + 2], s3 = state[c2 * 4 + 3];
            state[c2 * 4 + 0] = gmult(s0, 0x0e) ^ gmult(s1, 0x0b) ^ gmult(s2, 0x0d) ^ gmult(s3, 0x09);
            state[c2 * 4 + 1] = gmult(s0, 0x09) ^ gmult(s1, 0x0e) ^ gmult(s2, 0x0b) ^ gmult(s3, 0x0d);
            state[c2 * 4 + 2] = gmult(s0, 0x0d) ^ gmult(s1, 0x09) ^ gmult(s2, 0x0e) ^ gmult(s3, 0x0b);
            state[c2 * 4 + 3] = gmult(s0, 0x0b) ^ gmult(s1, 0x0d) ^ gmult(s2, 0x09) ^ gmult(s3, 0x0e);
        }
    }
    var t1f = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t1f;
    var tf = state[2]; state[2] = state[10]; state[10] = tf;
    tf = state[6]; state[6] = state[14]; state[14] = tf;
    var t4f = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t4f;
    for (var iF = 0; iF < 16; iF++) state[iF] = INV_SBOX[state[iF]];
    addRoundKey(0);
    return state;
}

function decryptAES(encryptedBase64, aesKeyBytes) {
    try {
        var raw = decodeB64ToBytes(encryptedBase64);
        if (raw.length < 32 || raw.length % 16 !== 0) return null;
        var iv = raw.slice(0, 16);
        var ciphertext = raw.slice(16);
        var w = keyExpansion256(aesKeyBytes);
        var decrypted = new Uint8Array(ciphertext.length);
        for (var i = 0; i < ciphertext.length; i += 16) {
            var block = ciphertext.slice(i, i + 16);
            var invBlock = invCipherBlock(block, w);
            var prevBlock = i === 0 ? iv : ciphertext.slice(i - 16, i);
            for (var j = 0; j < 16; j++) decrypted[i + j] = invBlock[j] ^ prevBlock[j];
        }
        var pad = decrypted[decrypted.length - 1];
        if (pad < 1 || pad > 16) return null;
        for (var k = decrypted.length - pad; k < decrypted.length; k++) {
            if (decrypted[k] !== pad) return null;
        }
        return utf8BytesToString(decrypted.slice(0, decrypted.length - pad));
    } catch (e) {
        return null;
    }
}

// ==========================================
// 4b. MOTOR AES-128-CBC + VIDHIGH (NUEVO EN v2.4)
// vidhigh-embed.com es la plataforma nueva de vidhide y cifra tanto el slug
// que viaja en /api/stream/tracking?c=... como la respuesta (header x-tracking)
// con AES-128-CBC implementado dentro del propio player. La clave es constante
// (los codepoints matematicos que deletrean "SECRETKEY123" concatenados en hex
// dan 60 chars, asi el slice(0,32) de generateKey nunca llega al factor dia) y
// el IV deriva de una sal emoji + el hostname. Verificado contra HAR real:
// encrypt("MkBVO5wFReg") reproduce byte a byte el ?c= que mando el navegador
// y decrypt(x-tracking) entrega el JSON con stream.tiktok = master.txt.
// ==========================================

var VIDHIGH_HOST = "vidhigh-embed.com";
var VIDHIGH_KEY = hexToBytes("1d54a1d53c1d56e1d6811d53c1d6831d"); // "SECRETKEY123" ofuscado, 16 bytes
var VIDHIGH_SALT_HEX = "1f5101f5dd1f5111f6aa1f6e126a1"; // codepoints salt: 1F510 1F5DD 1F511 1F6AA 1F6E1 26A1 (29 chars)

// IV del player: sal emoji (29 hex) + primeros hex del hostname UTF-8, cortado
// a 32 chars con relleno cero (para vidhigh-embed.com da "...6a1" + "766").
function vidhighIvBytes(host) {
    var hex = VIDHIGH_SALT_HEX;
    for (var i = 0; i < host.length && hex.length < 32; i++) {
        var h = host.charCodeAt(i).toString(16);
        hex += (h.length < 2 ? "0" + h : h);
    }
    while (hex.length < 32) hex += "0";
    return hexToBytes(hex);
}

function keyExpansion128(key) {
    var w = new Uint32Array(44);
    for (var i = 0; i < 4; i++) w[i] = (key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3];
    for (var j = 4; j < 44; j++) {
        var temp = w[j - 1];
        if (j % 4 === 0) {
            temp = (temp << 8) | (temp >>> 24);
            temp = (SBOX[(temp >>> 24) & 0xff] << 24) | (SBOX[(temp >>> 16) & 0xff] << 16) | (SBOX[(temp >>> 8) & 0xff] << 8) | SBOX[temp & 0xff];
            temp ^= RCON[j / 4] << 24;
        }
        w[j] = (w[j - 4] ^ temp) >>> 0;
    }
    return w;
}

function encCipherBlock128(block, w) {
    var state = new Uint8Array(16);
    state.set(block);
    function addRoundKey(rnd) {
        for (var c = 0; c < 4; c++) {
            var word = w[rnd * 4 + c];
            state[c * 4 + 0] ^= (word >>> 24) & 0xff;
            state[c * 4 + 1] ^= (word >>> 16) & 0xff;
            state[c * 4 + 2] ^= (word >>> 8) & 0xff;
            state[c * 4 + 3] ^= word & 0xff;
        }
    }
    addRoundKey(0);
    for (var round = 1; round <= 9; round++) {
        for (var i = 0; i < 16; i++) state[i] = SBOX[state[i]];
        var t1 = state[1]; state[1] = state[5]; state[5] = state[9]; state[9] = state[13]; state[13] = t1;
        var t = state[2]; state[2] = state[10]; state[10] = t;
        t = state[6]; state[6] = state[14]; state[14] = t;
        var t4 = state[3]; state[3] = state[15]; state[15] = state[11]; state[11] = state[7]; state[7] = t4;
        for (var c2 = 0; c2 < 4; c2++) {
            var s0 = state[c2 * 4], s1 = state[c2 * 4 + 1], s2 = state[c2 * 4 + 2], s3 = state[c2 * 4 + 3];
            state[c2 * 4 + 0] = gmult(s0, 0x02) ^ gmult(s1, 0x03) ^ s2 ^ s3;
            state[c2 * 4 + 1] = s0 ^ gmult(s1, 0x02) ^ gmult(s2, 0x03) ^ s3;
            state[c2 * 4 + 2] = s0 ^ s1 ^ gmult(s2, 0x02) ^ gmult(s3, 0x03);
            state[c2 * 4 + 3] = gmult(s0, 0x03) ^ s1 ^ s2 ^ gmult(s3, 0x02);
        }
        addRoundKey(round);
    }
    for (var iF = 0; iF < 16; iF++) state[iF] = SBOX[state[iF]];
    var t1F = state[1]; state[1] = state[5]; state[5] = state[9]; state[9] = state[13]; state[13] = t1F;
    var tF = state[2]; state[2] = state[10]; state[10] = tF;
    tF = state[6]; state[6] = state[14]; state[14] = tF;
    var t4F = state[3]; state[3] = state[15]; state[15] = state[11]; state[11] = state[7]; state[7] = t4F;
    addRoundKey(10);
    return state;
}

function invCipherBlock128(block, w) {
    var state = new Uint8Array(16);
    state.set(block);
    function addRoundKey(rnd) {
        for (var c = 0; c < 4; c++) {
            var word = w[rnd * 4 + c];
            state[c * 4 + 0] ^= (word >>> 24) & 0xff;
            state[c * 4 + 1] ^= (word >>> 16) & 0xff;
            state[c * 4 + 2] ^= (word >>> 8) & 0xff;
            state[c * 4 + 3] ^= word & 0xff;
        }
    }
    addRoundKey(10);
    for (var round = 9; round >= 1; round--) {
        var t1 = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t1;
        var t = state[2]; state[2] = state[10]; state[10] = t;
        t = state[6]; state[6] = state[14]; state[14] = t;
        var t4 = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t4;
        for (var i = 0; i < 16; i++) state[i] = INV_SBOX[state[i]];
        addRoundKey(round);
        for (var c2 = 0; c2 < 4; c2++) {
            var s0 = state[c2 * 4], s1 = state[c2 * 4 + 1], s2 = state[c2 * 4 + 2], s3 = state[c2 * 4 + 3];
            state[c2 * 4 + 0] = gmult(s0, 0x0e) ^ gmult(s1, 0x0b) ^ gmult(s2, 0x0d) ^ gmult(s3, 0x09);
            state[c2 * 4 + 1] = gmult(s0, 0x09) ^ gmult(s1, 0x0e) ^ gmult(s2, 0x0b) ^ gmult(s3, 0x0d);
            state[c2 * 4 + 2] = gmult(s0, 0x0d) ^ gmult(s1, 0x09) ^ gmult(s2, 0x0e) ^ gmult(s3, 0x0b);
            state[c2 * 4 + 3] = gmult(s0, 0x0b) ^ gmult(s1, 0x0d) ^ gmult(s2, 0x09) ^ gmult(s3, 0x0e);
        }
    }
    var t1f = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t1f;
    var tf = state[2]; state[2] = state[10]; state[10] = tf;
    tf = state[6]; state[6] = state[14]; state[14] = tf;
    var t4f = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t4f;
    for (var iF = 0; iF < 16; iF++) state[iF] = INV_SBOX[state[iF]];
    addRoundKey(0);
    return state;
}

// c = AES-128-CBC-PKCS7(slug UTF-8, KEY, IV).hex — el query ?c= del tracking.
function vidhighEncryptSlug(slug) {
    try {
        var w = keyExpansion128(VIDHIGH_KEY);
        var iv = vidhighIvBytes(VIDHIGH_HOST);
        var pt = new Uint8Array(slug.length);
        for (var i = 0; i < slug.length; i++) pt[i] = slug.charCodeAt(i) & 0xff;
        var padLen = 16 - (pt.length % 16);
        var padded = new Uint8Array(pt.length + padLen);
        padded.set(pt);
        for (var p = pt.length; p < padded.length; p++) padded[p] = padLen;
        var out = new Uint8Array(padded.length);
        var prev = iv;
        for (var b = 0; b < padded.length; b += 16) {
            var x = new Uint8Array(16);
            for (var k = 0; k < 16; k++) x[k] = padded[b + k] ^ prev[k];
            var enc = encCipherBlock128(x, w);
            out.set(enc, b);
            prev = enc;
        }
        var hex = "";
        for (var h2 = 0; h2 < out.length; h2++) {
            var hh = out[h2].toString(16);
            hex += (hh.length < 2 ? "0" + hh : hh);
        }
        return hex;
    } catch (eE) {
        return null;
    }
}

// Descifra el header x-tracking (hex) -> JSON con stream.tiktok/tiktok_alt/hls.
function vidhighDecryptHex(hex) {
    try {
        var raw = hexToBytes(String(hex || ""));
        if (!raw.length || raw.length % 16 !== 0) return null;
        var iv = vidhighIvBytes(VIDHIGH_HOST);
        var w = keyExpansion128(VIDHIGH_KEY);
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i += 16) {
            var block = raw.slice(i, i + 16);
            var dec = invCipherBlock128(block, w);
            var prev = i === 0 ? iv : raw.slice(i - 16, i);
            for (var j = 0; j < 16; j++) out[i + j] = dec[j] ^ prev[j];
        }
        var pad = out[out.length - 1];
        if (pad < 1 || pad > 16) return null;
        for (var k = out.length - pad; k < out.length; k++) {
            if (out[k] !== pad) return null;
        }
        return utf8BytesToString(out.slice(0, out.length - pad));
    } catch (eD) {
        return null;
    }
}

// ==========================================
// 5. DESEMPAQUETADOR DEAN EDWARDS (MULTI-BLOQUE)
// ==========================================

function unpackFromHtml(html) {
    if (!html) return "";
    var packRegex = /eval\(function\(p,a,c,k,e,[a-zA-Z0-9_]+\)\{[\s\S]*?\}\((['"])([\s\S]+?)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]+?)\5\.split\(['"]\|['"]\)/g;
    var dict = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

    function decodeBase(val, radix) {
        var res = 0;
        for (var i = 0; i < val.length; i++) {
            var idx = dict.indexOf(val[i]);
            if (idx === -1) return NaN;
            res = res * radix + idx;
        }
        return res;
    }

    var results = [];
    var packMatch;

    while ((packMatch = packRegex.exec(html)) !== null) {
        var p = packMatch[2];
        var a = parseInt(packMatch[3], 10);
        var k = packMatch[6].split("|");

        var unpacked = p.replace(/\b([0-9a-zA-Z]+)\b/g, function(token) {
            var index = decodeBase(token, a);
            if (isNaN(index) || index >= k.length) return token;
            return (k[index] && k[index] !== "") ? k[index] : token;
        });

        results.push(unpacked.replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\//g, "/"));
    }

    return results.join("\n");
}

// ==========================================
// 6. CHEQUEO DE SALUD + CALIDAD DEL M3U8 (NUEVO EN v2.1)
// El v2.0 etiquetaba calidad desde la URL sin verificar el master: entregaba
// streams 502 que Nuvio dejaba cargando para siempre. Ahora el master SIEMPRE
// se descarga (2 intentos): vivos confirman calidad desde RESOLUTION; 502
// consistente = nodo roto = se descarta; timeout consistente = incierto.
// ==========================================

function isVswFamilyHost(u) {
    if (u.indexOf("/hls") !== -1) return true;
    return u.indexOf("vidhide") !== -1 || u.indexOf("minochinos") !== -1 ||
        u.indexOf("morencius") !== -1 || u.indexOf("callistanise") !== -1 ||
        u.indexOf("streamwish") !== -1 || u.indexOf("hlswish") !== -1 ||
        u.indexOf("flaswish") !== -1 || u.indexOf("playerwish") !== -1 ||
        u.indexOf("hglink") !== -1 || u.indexOf("hgcloud") !== -1 ||
        u.indexOf("strwish") !== -1 || u.indexOf("hanerix") !== -1 ||
        u.indexOf("vibuxer") !== -1 || u.indexOf("filemoon") !== -1 ||
        u.indexOf("moonplayer") !== -1 || u.indexOf("acek-cdn") !== -1 ||
        u.indexOf("latencywriter") !== -1;
}

function detectQualityFromUrl(url) {
    if (!url) return null;
    var u = url.toLowerCase();

    if (u.indexOf(".urlset") !== -1) {
        var m = u.match(/[,_]([a-z,]+)[,_]\.urlset/);
        if (m) {
            var tags = m[1].split(",");
            if (isVswFamilyHost(u)) {
                if (tags.indexOf("x") !== -1 || tags.indexOf("o") !== -1 || tags.indexOf("h") !== -1) return "1080p";
                if (tags.indexOf("n") !== -1) return "720p";
                if (tags.indexOf("l") !== -1) return "480p";
            }
            if (tags.indexOf("x") !== -1 || tags.indexOf("o") !== -1 || tags.indexOf("fhd") !== -1) return "1080p";
            if (tags.indexOf("h") !== -1 || tags.indexOf("hd") !== -1) return "720p";
            if (tags.indexOf("n") !== -1 || tags.indexOf("sd") !== -1) return "480p";
            if (tags.indexOf("l") !== -1) return "360p";
        }
    }

    var pathOnly = u.split("?")[0].split("#")[0];
    if (/(?:^|[^a-z0-9])(4k|2160p?)(?:[^a-z0-9]|$)/i.test(pathOnly)) return "4K";
    if (/(?:^|[^a-z0-9])1080p?(?:[^a-z0-9]|$)/i.test(pathOnly)) return "1080p";
    if (/(?:^|[^a-z0-9])720p?(?:[^a-z0-9]|$)/i.test(pathOnly)) return "720p";
    if (/(?:^|[^a-z0-9])480p?(?:[^a-z0-9]|$)/i.test(pathOnly)) return "480p";
    return null;
}

// Devuelve { quality, alive }:
//   alive=true  -> master 200 con #EXTM3U en <=2 intentos (calidad real si hay RESOLUTION)
//   alive=false -> muerto (502 consistente, o 200 con cuerpo que no es HLS)
//   alive=2     -> incierto (timeout/sin respuesta en ambos intentos)
function verifyM3u8(m3u8Url, headers, defaultQuality) {
    var fallback = defaultQuality || "720p";
    if (!m3u8Url) return Promise.resolve({ quality: fallback, alive: false });

    var attemptHeaders = headers || { "User-Agent": USER_AGENT };
    var fastQ = detectQualityFromUrl(m3u8Url);
    // v2.4: los master.txt de vidhigh y de los CDN hls4 de streamwish son
    // playlists HLS validas; verificarlas como tal (RESOLUTION real) y no con
    // probe Range, que no ve la calidad.
    var isHlsUrl = m3u8Url.indexOf(".m3u8") !== -1 || m3u8Url.indexOf(".urlset") !== -1 || m3u8Url.indexOf("master.txt") !== -1;
    if (!isHlsUrl) {
        // mp4 u otro formato directo: probe con Range (no bajar el archivo entero).
        var rangeHeaders = { "User-Agent": USER_AGENT, "Range": "bytes=0-4095" };
        if (attemptHeaders && attemptHeaders["User-Agent"]) rangeHeaders["User-Agent"] = attemptHeaders["User-Agent"];
        if (attemptHeaders && attemptHeaders["Referer"]) rangeHeaders["Referer"] = attemptHeaders["Referer"];
        return fetchWithTimeout(m3u8Url, {
            headers: rangeHeaders, redirect: "follow"
        }, 2500)
        .then(function(res) {
            if (res && res.ok) return { quality: fastQ || fallback, alive: true };
            if (res && res.status >= 500) return { quality: fastQ || fallback, alive: false };
            return { quality: fastQ || fallback, alive: 2 };
        })
        .catch(function() { return { quality: fastQ || fallback, alive: 2 }; });
    }

    function attempt() {
        return fetchWithTimeout(m3u8Url, {
            headers: attemptHeaders, redirect: "follow"
        }, 2500)
        .then(function(res) {
            if (!res) return { kind: "timeout" };
            if (res.status >= 500) return { kind: "server", status: res.status };
            if (!res.ok) return { kind: "client", status: res.status };
            return textWithTimeout(res, 2500).then(function(text) {
                if (!text) return { kind: "timeout" };
                if (text.indexOf("#EXTM3U") === -1 && text.indexOf("#EXT-X") === -1) {
                    return { kind: "nothls" };
                }
                var maxW = 0, maxH = 0;
                var resRegex = /RESOLUTION=(\d+)x(\d+)/gi;
                var match;
                while ((match = resRegex.exec(text)) !== null) {
                    var w = parseInt(match[1], 10);
                    var h = parseInt(match[2], 10);
                    if (w > maxW) maxW = w;
                    if (h > maxH) maxH = h;
                }
                var q = fallback;
                if (maxW >= 3840 || maxH >= 2160) q = "4K";
                else if (maxW >= 1920 || maxH >= 1080) q = "1080p";
                else if (maxW >= 1280 || maxH >= 720) q = "720p";
                else if (maxW >= 854 || maxH >= 480) q = "480p";
                return { kind: "ok", quality: q };
            });
        })
        .catch(function() { return { kind: "timeout" }; });
    }

    function classify(first) {
        if (first.kind === "ok") {
            // Regla 7: la RESOLUTION del master manda; si no viene, usa el tag de URL.
            return Promise.resolve({ quality: first.quality || fastQ || fallback, alive: true });
        }
        // Sin presupuesto para segundo intento (TV con CDN colgado en OkHttp):
        // decidir con lo que haya. 502/nothls/client = muerto; timeout = incierto.
        if (tvRemaining() < 4000) {
            if (first.kind === "server" || first.kind === "nothls" || first.kind === "client") {
                logDiag("m3u8 muerto sin reintento (" + first.kind + "): " + m3u8Url.split("?")[0]);
                return Promise.resolve({ quality: fastQ || fallback, alive: false });
            }
            logDiag("m3u8 incierto sin reintento (presupuesto bajo): " + m3u8Url.split("?")[0]);
            return Promise.resolve({ quality: fastQ || fallback, alive: 2 });
        }
        // Primer intento fallo: segundo intento para descartar parpadeos.
        return attempt().then(function(second) {
            if (second.kind === "ok") {
                return { quality: second.quality || fastQ || fallback, alive: true };
            }
            if (first.kind === "server" || second.kind === "server" || first.kind === "nothls" || second.kind === "nothls") {
                // 502/5xx o HTML que no es HLS: nodo roto confirmado.
                logDiag("m3u8 muerto (" + first.kind + "/" + second.kind + "): " + m3u8Url.split("?")[0]);
                return { quality: fastQ || fallback, alive: false };
            }
            if (first.kind === "client" || second.kind === "client") {
                // 403/404/410: el enlace ya no vale. Muerto tambien.
                logDiag("m3u8 rechazado (" + first.kind + " " + first.status + "/" + second.status + "): " + m3u8Url.split("?")[0]);
                return { quality: fastQ || fallback, alive: false };
            }
            // Ambos timeout: incierto (podria ser la red del dispositivo).
            logDiag("m3u8 sin respuesta (timeout x2): " + m3u8Url.split("?")[0]);
            return { quality: fastQ || fallback, alive: 2 };
        });
    }

    return attempt().then(classify);
}

// ==========================================
// 7. RESOLVERS DE STREAMING ROBUSTOS
// ==========================================

function resolveVidHide(url) {
    var hostMatch = url.match(/^(https?:\/\/[^/]+)/i);
    var host = hostMatch ? hostMatch[1] : "https://morencius.com";

    return fetchWithTimeout(url, {
        headers: { "User-Agent": USER_AGENT, "Referer": MIRROR_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) {
        if (!res || !res.ok) {
            logDiag("vidhide: HTTP " + (res ? res.status : "null") + " " + url);
            return null;
        }
        var finalUrl = res.url || url;
        // v2.4: vidhide esta migrando archivos a vidhigh-embed.com (302). La
        // pagina vidhigh es una shell React sin m3u8 en el HTML: resolver con
        // su API propia (tracking cifrado). Si fetch no expone res.url en
        // algun runtime, el caso cae al "sin m3u8" de siempre (igual que antes).
        if (String(finalUrl).toLowerCase().indexOf("vidhigh") !== -1) {
            logDiag("vidhide: archivo migrado a vidhigh -> " + finalUrl);
            return resolveVidHigh(finalUrl);
        }
        return textWithTimeout(res, NETWORK_TIMEOUT).then(function(html) {
            // v2.4: deteccion por shell si el runtime no da res.url pero el
            // HTML SI es la shell vidhigh (sin slug no se puede resolver).
            var streamUrl = null;
            var unpacked = unpackFromHtml(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                           unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) streamUrl = m3u8[1] || m3u8[0];
            }

            if (!streamUrl) {
                var cleanHtml = html.replace(/\\\//g, "/");
                var direct = cleanHtml.match(/(?:file|source|src)\s*:\s*["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                             cleanHtml.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i);
                if (direct) streamUrl = direct[1];
            }

            if (streamUrl) {
                if (streamUrl.indexOf("//") === 0) streamUrl = "https:" + streamUrl;
                else if (streamUrl.indexOf("/") === 0) streamUrl = host + streamUrl;

                var hdrs = { "User-Agent": USER_AGENT, "Referer": finalUrl };
                return verifyM3u8(streamUrl, hdrs).then(function(v) {
                    if (!v.alive) return null;
                    return { url: streamUrl, quality: v.quality || "720p", server: "VidHide", headers: hdrs, alive: v.alive };
                });
            }
            logDiag("vidhide: sin m3u8 en " + finalUrl + " (html " + (html ? html.length : 0) + "b)");
            return null;
        });
    })
    .catch(function() { return null; });
}

// v2.4: resolver nativo de vidhigh-embed.com (plataforma nueva de vidhide).
// El player cifra el slug con AES-128-CBC (clave/sal extraidas de su bundle,
// verificadas contra HAR real) y lo manda a /api/stream/tracking; la respuesta
// viene cifrada en el header x-tracking y contiene stream.tiktok/tiktok_alt/hls
// (master.txt con tokens frescos de ~6h). UNA sola request: el api/stream
// previo del navegador NO es necesario (verificado en sandbox, repetible).
// Coste medido: ~2.2s total con verify incluido.
function resolveVidHigh(vidhighUrl) {
    var slug = "";
    var mSlug = String(vidhighUrl || "").match(/^https?:\/\/[^/]+\/([A-Za-z0-9][A-Za-z0-9_-]*)\/?(?:\?|$)/);
    if (mSlug) slug = mSlug[1];
    if (!slug || slug === "api" || slug === "assets" || slug === "img" || slug === "e") {
        return Promise.resolve(null);
    }
    if (tvRemaining() < 2500) {
        logDiag("vidhigh: presupuesto insuficiente para " + slug + " (quedan " + tvRemaining() + "ms)");
        return Promise.resolve(null);
    }
    var cParam = vidhighEncryptSlug(slug);
    if (!cParam) {
        logDiag("vidhigh: cifrado del slug fallo");
        return Promise.resolve(null);
    }
    var referer = "https://" + VIDHIGH_HOST + "/" + slug;

    return fetchWithTimeout("https://" + VIDHIGH_HOST + "/api/stream/tracking?c=" + cParam + "&transport=body", {
        headers: { "User-Agent": USER_AGENT, "Referer": referer, "Accept": "application/json, text/plain, */*" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) {
        if (!res) {
            logDiag("vidhigh: tracking sin respuesta");
            return null;
        }
        var xt = null;
        try {
            if (res.headers && typeof res.headers.get === "function") {
                xt = res.headers.get("x-tracking") || null;
            }
        } catch (eH) { xt = null; }
        if (xt) return xt;
        // Reserva (200 + cuerpo): {tracking: hex} o hex en bruto.
        return textWithTimeout(res, NETWORK_TIMEOUT).then(function(txt) {
            var body = String(txt || "").trim();
            if (!body) return null;
            try {
                var j = JSON.parse(body);
                if (j && j.tracking) return String(j.tracking);
            } catch (eJ) {}
            if (/^[0-9a-fA-F]{64,}$/.test(body)) return body;
            return null;
        });
    })
    .then(function(xt) {
        if (!xt) {
            logDiag("vidhigh: sin x-tracking para " + slug);
            return null;
        }
        var dec = vidhighDecryptHex(xt);
        if (!dec) {
            logDiag("vidhigh: descifrado fallo para " + slug);
            return null;
        }
        var stream = null;
        try {
            var parsed = JSON.parse(dec);
            stream = parsed && parsed.stream ? parsed.stream : null;
        } catch (eP) { stream = null; }
        var file = stream ? (stream.tiktok || stream.tiktok_alt || stream.hls) : null;
        if (!file) {
            logDiag("vidhigh: stream sin file para " + slug);
            return null;
        }
        if (file.indexOf("//") === 0) file = "https:" + file;
        var hdrs = { "User-Agent": USER_AGENT, "Referer": referer };
        return verifyM3u8(file, hdrs).then(function(v) {
            if (v.alive === false) {
                logDiag("vidhigh: master muerto " + slug);
                return null;
            }
            return { url: file, quality: v.quality || "720p", server: "VidHigh", headers: hdrs, alive: v.alive };
        });
    })
    .catch(function() { return null; });
}

// Extrae el m3u8 del HTML de un embed StreamWish (directo o en packer).
function extractStreamWishM3u8(html, originUrl) {
    if (!html) return null;
    var cleanHtml = html.replace(/\\\//g, "/");
    var directMatch = cleanHtml.match(/(?:file|sources|src)\s*:\s*["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                      cleanHtml.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i);
    if (directMatch) return directMatch[1];

    var unpacked = unpackFromHtml(html);
    if (unpacked) {
        // v2.4.1 (HAR 26-12-19): en la pagina del espejo el unpack revela
        // links={"hls4":"/stream/..." RELATIVA (la que reproduce el navegador
        // real), "hls2":"https://premilkyway..."}. La relativa resuelta contra
        // el origin tiene prioridad; si no hay origin o no existe hls4 se
        // conserva el comportamiento anterior (primera m3u8 absoluta).
        var origin = "";
        var om = String(originUrl || "").match(/^(https?:\/\/[^\/]+)/i);
        if (om) origin = om[1];
        if (origin) {
            var rel = unpacked.match(/["']hls4["']\s*:\s*["'](\/[^"']+\.m3u8[^"']*)["']/i);
            if (rel) return origin + rel[1];
        }
        var m3u8 = unpacked.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                   unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
        if (m3u8) return m3u8[1] || m3u8[0];
    }
    return null;
}

function resolveStreamWish(url) {
    var targetUrl = url;
    if (targetUrl.indexOf("/f/") !== -1 || targetUrl.indexOf("/v/") !== -1) {
        targetUrl = targetUrl.replace("/f/", "/e/").replace("/v/", "/e/");
    }

    var idMatch = targetUrl.match(/\/(?:e|f|v)\/([a-zA-Z0-9]+)/);
    var mirrors = [];
    if (idMatch && targetUrl.indexOf("strwish.com") === -1) {
        // v2.2.1: SOLO los canonicos. Los dominios extra probados en v2.2
        // (awish/flaswish/vibuxer/playerwish) devolvian basura (401/404/452b)
        // y en QuickJS cada uno es 30s de riesgo de cuelgue sin aborto.
        // v2.3: hanerix primero (pagina trampa de hglink "Page is loading").
        // v2.4.1: audinifer.com PRIMERO. HAR del usuario del 26-12-19 (repo
        // Testing-HAR-files): el front vivo actual de StreamWish es
        // audinifer.com - hgcloud.to/e/{id} sirve un shell "Loading" sin
        // m3u8 y redirige por JS a audinifer, que entrega el packer con los
        // links hls2/hls4 verificados en reproduccion real.
        mirrors.push("https://audinifer.com/e/" + idMatch[1]);
        mirrors.push("https://hanerix.com/e/" + idMatch[1]);
        mirrors.push("https://strwish.com/e/" + idMatch[1]);
        mirrors.push("https://streamwish.to/e/" + idMatch[1]);
        // v2.7: objetivo real del loader JS (main.js desofuscado en sandbox:
        // hglink/strwish/streamwish.to comparten loader y redirigen aqui).
        mirrors.push("https://niramirus.com/e/" + idMatch[1]);
    }

    // v2.2: un master INCIERTO (timeout x2) ya no corta la cadena. Se guarda
    // como resultado de reserva y se siguen probando espejos; si otro espejo
    // del mismo ID entrega un master verificado-vivo, gana ese.
    var fallbackResult = null;
    // v2.7: "File is no longer available as it expired or has been deleted"
    // (pagina real de niramirus/audinifer, 297b) = el archivo esta muerto en
    // TODOS los espejos (comparten almacen). Se corta la cadena completa.
    var fileDead = false;

    function tryStreamWish(candidates, idx) {
        if (idx >= candidates.length) return Promise.resolve(fallbackResult);
        if (tvRemaining() < SW_CHAIN_MIN_REMAINING_MS) {
            logDiag("streamwish: cadena cortada por presupuesto (quedan " + tvRemaining() + "ms)");
            return Promise.resolve(fallbackResult);
        }
        var curUrl = candidates[idx];

        return fetchWithTimeout(curUrl, {
            headers: { "User-Agent": USER_AGENT, "Referer": MIRROR_URL + "/" },
            redirect: "follow"
        }, NETWORK_TIMEOUT)
        .then(function(res) {
            if (!res || !res.ok) {
                logDiag("streamwish: HTTP " + (res ? res.status : "null") + " " + curUrl);
                return null;
            }
            var finalUrl = res.url || curUrl;
            return textWithTimeout(res, NETWORK_TIMEOUT).then(function(html) {
                if (html && html.indexOf("expired or has been deleted") !== -1) {
                    fileDead = true;
                    logDiag("streamwish: archivo expirado/borrado (definitivo), cadena cortada");
                    return null;
                }
                if (html && html.indexOf("Page is loading") !== -1 && html.indexOf("main.js") !== -1) {
                    logDiag("streamwish: shell loader en " + finalUrl.replace(/^https?:\/\//i, "") + " (redirige por JS, sin m3u8 ahi)");
                    return null;
                }
                var streamUrl = extractStreamWishM3u8(html, finalUrl);
                if (streamUrl) {
                    if (streamUrl.indexOf("//") === 0) streamUrl = "https:" + streamUrl;
                    var hdrs = { "User-Agent": USER_AGENT, "Referer": finalUrl };
                    return verifyM3u8(streamUrl, hdrs).then(function(v) {
                        if (!v.alive) return null;
                        return { url: streamUrl, quality: v.quality || "720p", server: "StreamWish", headers: hdrs, alive: v.alive };
                    });
                }
                logDiag("streamwish: sin m3u8 en " + finalUrl + " (html " + (html ? html.length : 0) + "b)");
                return null;
            });
        })
        .then(function(result) {
            if (fileDead) return fallbackResult;
            if (result && result.alive === true) return result;
            if (result && !fallbackResult) {
                fallbackResult = result;
                logDiag("streamwish: master incierto en " + curUrl.split("//")[1] + " (se prueban mas espejos)");
            }
            return tryStreamWish(candidates, idx + 1);
        })
        .catch(function() { return tryStreamWish(candidates, idx + 1); });
    }

    var candidates = [targetUrl];
    for (var m = 0; m < mirrors.length; m++) {
        if (mirrors[m] !== targetUrl) candidates.push(mirrors[m]);
    }
    return tryStreamWish(candidates, 0);
}

function resolveMixdrop(url) {
    var embedUrl = url.replace("/f/", "/e/");
    if (embedUrl.indexOf("http") !== 0) embedUrl = "https:" + embedUrl;

    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": MIRROR_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) { return res ? textWithTimeout(res, NETWORK_TIMEOUT) : ""; })
    .then(function(html) {
        if (!html) return null;
        var unpacked = unpackFromHtml(html) || "";
        var hay = html + "\n" + unpacked;
        var directMatch = hay.match(/MDCore\.(?:wurl|vurl)\s*=\s*["']([^"']+)["']/i) ||
                          hay.match(/["'](https?:\/\/[a-zA-Z0-9.-]+(?:\.delivery\.mxcontent\.net|\.mixdrop)[^"'\s<>]+\.mp4[^"'\s<>]*)["']/i);
        if (directMatch) {
            var finalUrl = directMatch[1];
            if (finalUrl.indexOf("//") === 0) finalUrl = "https:" + finalUrl;
            var hdrs = { "User-Agent": USER_AGENT, "Referer": embedUrl };
            return verifyM3u8(finalUrl, hdrs, "720p").then(function(v) {
                if (v.alive === false) return null;
                return { url: finalUrl, quality: v.quality || "720p", server: "Mixdrop", headers: hdrs, alive: v.alive };
            });
        }
        return null;
    })
    .catch(function() { return null; });
}

function resolveMp4upload(url) {
    return fetchWithTimeout(url, {
        headers: { "User-Agent": USER_AGENT, "Referer": "https://www.mp4upload.com/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) { return res ? textWithTimeout(res, NETWORK_TIMEOUT) : ""; })
    .then(function(html) {
        if (!html) return null;
        var unpacked = unpackFromHtml(html);
        if (unpacked) {
            var srcMatch = unpacked.match(/player\.src\(\s*\{[^{}]*src:\s*["']([^"']+\.mp4(?:\?[^"'\s\\]*)?)["']/i) ||
                           unpacked.match(/(?:src|file)\s*:\s*["'](https?:\/\/[^"'\s\\]+\.mp4(?:\?[^"'\s\\]*)?)["']/i);
            if (srcMatch) return { url: srcMatch[1], quality: "720p", server: "MP4Upload", headers: { "User-Agent": USER_AGENT, "Referer": url }, alive: true };
        }
        var directMatch = html.match(/https?:\/\/[a-zA-Z0-9.-]+\.mp4upload\.com(?::\d+)?\/[a-zA-Z0-9/._-]+\.mp4/i);
        if (directMatch) return { url: directMatch[0], quality: "720p", server: "MP4Upload", headers: { "User-Agent": USER_AGENT, "Referer": url }, alive: true };
        return null;
    })
    .catch(function() { return null; });
}

function resolveStreamtape(url) {
    var targetUrl = url.replace("/v/", "/e/");
    if (targetUrl.indexOf("http") !== 0) targetUrl = "https://" + targetUrl.replace(/^\/\//, "");

    return fetchWithTimeout(targetUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": MIRROR_URL + "/" },
        redirect: "follow"
    }, 2500)
    .then(function(res) { return res ? textWithTimeout(res, 3000) : ""; })
    .then(function(html) {
        var match = html.match(/document\.getElementById\(['"](?:robotlink|ideoolink|noroot)['"]\)\.innerHTML\s*=\s*['"]([^'"]+)['"]\s*\+\s*(?:\(['"]([^'"]+)['"]\)\.substring\((\d+)\)|['"]([^'"]+)['"])/i);
        if (match) {
            var p2 = (match[2] && match[3]) ? match[2].substring(parseInt(match[3], 10)) : (match[4] || "");
            var full = match[1] + p2;
            if (full.indexOf("//") === 0) full = "https:" + full;
            return { url: full, quality: "720p", server: "Streamtape", headers: { "User-Agent": USER_AGENT, "Referer": targetUrl }, alive: true };
        }
        return null;
    })
    .catch(function() { return null; });
}

function resolveFilemoon(url) {
    return fetchWithTimeout(url, {
        headers: { "User-Agent": USER_AGENT, "Referer": MIRROR_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) { return res ? textWithTimeout(res, NETWORK_TIMEOUT) : ""; })
    .then(function(html) {
        if (!html) return null;
        var direct = html.replace(/\\\//g, "/").match(/(?:file|sources|src)\s*:\s*["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i);
        if (!direct) {
            var unpacked = unpackFromHtml(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                           unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) direct = [null, m3u8[1] || m3u8[0]];
            }
        }
        if (direct) {
            var hdrs = { "User-Agent": USER_AGENT, "Referer": url };
            return verifyM3u8(direct[1], hdrs, "1080p").then(function(v) {
                if (!v.alive) return null;
                return { url: direct[1], quality: v.quality || "1080p", server: "Filemoon", headers: hdrs, alive: v.alive };
            });
        }
        return null;
    })
    .catch(function() { return null; });
}

// ==========================================
// 7b. RESOLVER VOE (NUEVO v2.1): JS-REDIRECT + GATE ALTCHA + BLOB
// voe.sx/e/{id} -> pagina 755b con JS redirect al worker ->
// gate "Confirm you're human" (ALTCHA PBKDF2/SHA-256) -> POST ->
// player con blob JSON cifrado -> master.m3u8 real.
// ==========================================

function fetchText(url, referer, jar, ua) {
    var opts = { headers: { "User-Agent": ua || USER_AGENT }, redirect: "follow" };
    if (referer) opts.headers["Referer"] = referer;
    var ck = cookieHeader(jar);
    if (ck) opts.headers["Cookie"] = ck;
    return fetchWithTimeout(url, opts, NETWORK_TIMEOUT).then(function(res) {
        if (!res) return { text: null, res: null };
        captureCookies(res, jar);
        var st = res.status;
        var okFlag = res.ok;
        return textWithTimeout(res, NETWORK_TIMEOUT).then(function(t) {
            return { text: t, res: res, status: st, ok: okFlag };
        });
    }).catch(function() { return { text: null, res: null }; });
}

function resolveVoe(embedUrl, langLabel) {
    var jar = [];
    var workerUrl = null;

    // Paso 1: pagina del embed (voe.sx o espejo). Puede traer blob directo,
    // un JS redirect al worker, o ya ser el player.
    // UA: Firefox (USER_AGENT_ALT), el unico probado end-to-end contra el gate
    // (sandbox: redirect -> gate -> POST -> pagina real) y el del HAR del usuario.
    return fetchText(embedUrl, MIRROR_URL + "/", jar, USER_AGENT_ALT).then(function(step1) {
        if (!step1.text) {
            logDiag("voe: embed sin respuesta " + embedUrl);
            return null;
        }
        var blobM = step1.text.match(/<script type="application\/json">\["([^"]+)"\]<\/script>/);
        if (blobM) {
            return { html: step1.text, blob: blobM[1], via: "directo" };
        }
        var jsRedir = step1.text.match(/window\.location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i) ||
                      step1.text.match(/window\.location\.replace\(\s*['"]([^'"]+)['"]/i);
        if (!jsRedir || jsRedir[1].indexOf("http") !== 0) {
            logDiag("voe: sin blob ni redirect conocido (html " + step1.text.length + "b)");
            return null;
        }
        workerUrl = jsRedir[1];
        return fetchText(workerUrl, embedUrl, jar, USER_AGENT_ALT).then(function(step2) {
            if (!step2.text) {
                logDiag("voe: worker sin respuesta");
                return null;
            }
            var blobM2 = step2.text.match(/<script type="application\/json">\["([^"]+)"\]<\/script>/);
            if (blobM2) {
                return { html: step2.text, blob: blobM2[1], via: "worker-sin-gate" };
            }
            // Gate ALTCHA: _token + challenge url
            var tokenM = step2.text.match(/name="_token"\s+value="([^"]+)"/);
            var chUrlM = step2.text.match(/altcha-widget[^>]*challenge="([^"]+)"/) ||
                         step2.text.match(/challenge=["']([^"']+)["'][^>]*altcha-widget/);
            if (!tokenM || !chUrlM) {
                logDiag("voe: worker sin blob ni gate ALTCHA (html " + step2.text.length + "b)");
                return null;
            }
            if (tvRemaining() < VOE_MIN_REMAINING_MS) {
                logDiag("voe: presupuesto bajo para el PoW ALTCHA, se omite");
                return null;
            }
            return fetchText(chUrlM[1], workerUrl, jar, USER_AGENT_ALT).then(function(chRes) {
                var params = null, signature = null;
                try {
                    var cj = JSON.parse(chRes.text || "{}");
                    params = cj.parameters || null;
                    signature = cj.signature || null;
                } catch (eCh) {}
                if (!params || !params.nonce || !params.salt) {
                    logDiag("voe: challenge ALTCHA ilegible");
                    return null;
                }
                // Tope adaptativo (v2.2): presupuesto sobrante menos lo que
                // necesita el POST + master + verify tras el PoW. Suelo 3s,
                // techo VOE_POW_MAX_MS. Sin presupuesto para el POST se aborta
                // antes de quemar CPU (QuickJS bloquea el event loop en el PoW).
                var powRestante = tvRemaining() - VOE_POW_RESERVE_MS;
                if (powRestante < 3000) {
                    logDiag("voe: presupuesto insuficiente para el PoW (quedan " + powRestante + "ms)");
                    return null;
                }
                var powTope = powRestante > VOE_POW_MAX_MS ? VOE_POW_MAX_MS : powRestante;

                // POST del gate con la solucion (comun a la ruta WebCrypto y JS)
                function postSolution(sol) {
                    if (sol === -1 || !sol) {
                        logDiag("voe: PoW sin solucion dentro del tope de tiempo");
                        return null;
                    }
                    logDiag("voe: PoW OK counter=" + sol.counter + " en " + sol.took + "ms via " + (sol.via || "js"));
                    var payload = encodeBytesToB64(stringToUtf8Bytes(JSON.stringify({
                        challenge: { parameters: params, signature: signature },
                        solution: { counter: sol.counter, derivedKey: sol.derivedKey, time: sol.took }
                    })));
                    var form = "_token=" + encodeURIComponent(tokenM[1]) + "&access=0&altcha=" + encodeURIComponent(payload);
                    var woM = (workerUrl || "").match(/^(https?:\/\/[^\/]+)/i);
                    var postOpts = {
                        method: "POST",
                        headers: {
                            "User-Agent": USER_AGENT_ALT,
                            "Referer": workerUrl,
                            "Origin": woM ? woM[1] : "",
                            "Content-Type": "application/x-www-form-urlencoded"
                        },
                        body: form,
                        redirect: "follow"
                    };
                    var ck = cookieHeader(jar);
                    if (ck) postOpts.headers["Cookie"] = ck;
                    if (tvRemaining() < 4000) {
                        logDiag("voe: presupuesto agotado antes del POST");
                        return null;
                    }
                    return fetchWithTimeout(workerUrl, postOpts, NETWORK_TIMEOUT).then(function(postRes) {
                    if (!postRes || !postRes.ok) {
                        logDiag("voe: POST del gate -> HTTP " + (postRes ? postRes.status : "null"));
                        return null;
                    }
                    captureCookies(postRes, jar);
                    return textWithTimeout(postRes, NETWORK_TIMEOUT).then(function(postHtml) {
                        var blobM3 = (postHtml || "").match(/<script type="application\/json">\["([^"]+)"\]<\/script>/);
                        if (!blobM3) {
                            logDiag("voe: POST 200 pero sin blob de player (html " + (postHtml || "").length + "b)");
                            return null;
                        }
                        return { html: postHtml, blob: blobM3[1], via: "gate-altcha" };
                    });
                }).catch(function() { return null; });
                }

                logDiag("voe: resolviendo PoW ALTCHA en JS puro (cost=" + params.cost + ", tope " + powTope + "ms)...");
                return postSolution(solvePbkdf2Altcha(params.nonce, params.salt, params.cost, powTope));
            });
        });
    }).then(function(stage) {
        if (!stage || !stage.blob) return null;
        var configJson = decodeVoeBlob(stage.blob);
        var source = voeSourceFromConfig(configJson);
        if (!source) {
            logDiag("voe: blob de " + (stage.blob.length) + "b sin source util (" + stage.via + ")");
            return null;
        }
        if (source.indexOf("//") === 0) source = "https:" + source;
        var hdrs = { "User-Agent": USER_AGENT_ALT, "Referer": workerUrl || embedUrl };
        // El CDN de voe (latencywriter-uplink) EXIGE Origin (403 sin el, probado
        // en vivo: master.m3u8 200 solo con Origin del worker + Referer).
        var woM2 = (workerUrl || embedUrl || "").match(/^(https?:\/\/[^\/]+)/i);
        if (woM2) hdrs["Origin"] = woM2[1];
        return verifyM3u8(source, hdrs).then(function(v) {
            if (!v.alive) return null;
            logDiag("voe [" + (langLabel || "?") + "] -> master real (" + stage.via + "): OK " + v.quality);
            return { url: source, quality: v.quality || "720p", server: "Voe", headers: hdrs, alive: v.alive };
        });
    }).catch(function() { return null; });
}

// Resolver generico para hosts desconocidos (d-s.io, etc.).
function resolveGenericEmbed(url) {
    return fetchWithTimeout(url, {
        headers: { "User-Agent": USER_AGENT, "Referer": MIRROR_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) { return res ? textWithTimeout(res, NETWORK_TIMEOUT) : ""; })
    .then(function(html) {
        if (!html) return null;
        var unpacked = unpackFromHtml(html) || "";
        var hay = html + "\n" + unpacked;
        var hostTag = url.replace(/^https?:\/\//i, "").split("/")[0] || "Embed";

        var m3u8 = hay.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>\\]*/i);
        if (m3u8) {
            var hdrs = { "User-Agent": USER_AGENT, "Referer": url };
            return verifyM3u8(m3u8[0], hdrs).then(function(v) {
                if (!v.alive) return null;
                return { url: m3u8[0], quality: v.quality || "720p", server: hostTag, headers: hdrs, alive: v.alive };
            });
        }

        var mp4 = hay.match(/https?:\/\/[^"'\s<>\\]+\.mp4[^"'\s<>\\]*/i);
        if (mp4) {
            var q4 = detectQualityFromUrl(mp4[0]) || "720p";
            var hdrs4 = { "User-Agent": USER_AGENT, "Referer": url };
            return verifyM3u8(mp4[0], hdrs4, q4).then(function(v) {
                if (v.alive === false) return null;
                return { url: mp4[0], quality: q4, server: hostTag, headers: hdrs4, alive: v.alive };
            });
        }
        return null;
    })
    .catch(function() { return null; });
}

function dispatchResolver(url, serverName) {
    if (!url) return Promise.resolve(null);
    var u = url.toLowerCase();
    var sName = String(serverName || "").toLowerCase();

    if (sName.indexOf("voe") !== -1 || u.indexOf("voe.sx") !== -1 || u.indexOf("voeun") !== -1) {
        return resolveVoe(url, serverName);
    }
    if (sName.indexOf("vidhide") !== -1 || u.indexOf("vidhide") !== -1 || u.indexOf("vidhigh") !== -1 || u.indexOf("morencius") !== -1 || u.indexOf("minochinos") !== -1 || u.indexOf("callistanise") !== -1) {
        if (u.indexOf("vidhigh") !== -1) return resolveVidHigh(url);
        return resolveVidHide(url);
    }
    if (sName.indexOf("streamwish") !== -1 || sName.indexOf("vibuxer") !== -1 || u.indexOf("streamwish") !== -1 || u.indexOf("hglink") !== -1 || u.indexOf("hlswish") !== -1 || u.indexOf("flaswish") !== -1 || u.indexOf("playerwish") !== -1 || u.indexOf("hanerix") !== -1 || u.indexOf("strwish") !== -1 || u.indexOf("hgcloud") !== -1) {
        return resolveStreamWish(url);
    }
    if (u.indexOf("mixdrop") !== -1 || u.indexOf("mxdrop") !== -1) return resolveMixdrop(url);
    if (u.indexOf("mp4upload") !== -1) return resolveMp4upload(url);
    if (u.indexOf("streamtape") !== -1) return resolveStreamtape(url);
    if (u.indexOf("filemoon") !== -1 || u.indexOf("moonplayer") !== -1) return resolveFilemoon(url);
    if (u.indexOf("mediafire") !== -1 || u.indexOf("mega.nz") !== -1 || u.indexOf("mega.io") !== -1 || u.indexOf("1fichier") !== -1 || u.indexOf("pixeldrain") !== -1) {
        return Promise.resolve(null);
    }
    return resolveGenericEmbed(url);
}

// ==========================================
// 8. TMDB METADATA
// ==========================================

function getMediaData(tmdbId, mediaType) {
    var isTv = mediaType === "tv" || mediaType === "series";
    var type = isTv ? "tv" : "movie";
    var url = "https://api.themoviedb.org/3/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&language=es-MX&append_to_response=external_ids";

    return fetchWithTimeout(url, null, 2500)
        .then(function(res) { return res && res.ok ? jsonWithTimeout(res, 2500) : null; })
        .then(function(data) {
            if (!data) return null;
            var imdbId = (data.external_ids && data.external_ids.imdb_id) || data.imdb_id || null;
            return {
                title: isTv ? data.name : data.title,
                year: (data.release_date || data.first_air_date || "").substring(0, 4),
                imdbId: imdbId,
                isTv: isTv
            };
        })
        .catch(function() { return null; });
}

// ==========================================
// 9. OBTENER Y DESCIFRAR EMBEDS (MIRROR + EMBED69)
// ==========================================

function parseDataLinkTolerant(html) {
    var files = [];
    var blockRe = /"video_language"\s*:\s*"([^"]+)"[\s\S]{0,400}?"sortedEmbeds"\s*:\s*\[([\s\S]*?)\]/g;
    var blockMatch;
    while ((blockMatch = blockRe.exec(html)) !== null) {
        var lang = blockMatch[1];
        var inner = blockMatch[2];
        var pairRe = /\{(?=[^{}]*"servername"\s*:\s*"([^"]*)")(?=[^{}]*"link"\s*:\s*"([^"]*)")[^{}]*\}/g;
        var pair;
        var embeds = [];
        while ((pair = pairRe.exec(inner)) !== null) {
            embeds.push({ servername: pair[1], link: pair[2] });
        }
        if (embeds.length) files.push({ video_language: lang, sortedEmbeds: embeds });
    }
    return files;
}

// v2.3: firmas de pagina de bloqueo/challenge (Cloudflare y similares).
function looksLikeBlockHtml(html) {
    if (!html) return true;
    var low = String(html).toLowerCase();
    var markers = ["just a moment", "challenge-platform", "cf_chl_", "cf-browser-verification", "attention required"];
    for (var i = 0; i < markers.length; i++) {
        if (low.indexOf(markers[i]) !== -1) return true;
    }
    return false;
}

// v2.6: bloqueo DURO para las paginas de sololatino.net y del player. Ojo:
// estas paginas sanas cargan el script de Cloudflare "challenge-platform"
// (JS Detection pasivo, el HAR lo muestra en paginas que SI sirven contenido),
// asi que el marcador challenge-platform NO es bloqueo aqui. Bloqueo real:
// la pagina "Just a moment..." interactiva y similares.
function looksLikeHardBlock(html) {
    if (!html) return true;
    var low = String(html).toLowerCase();
    var markers = ["just a moment", "cf_chl_", "cf-browser-verification", "attention required", "enable javascript and cookies"];
    for (var i = 0; i < markers.length; i++) {
        if (low.indexOf(markers[i]) !== -1) return true;
    }
    return false;
}

// v2.3: descarga una pagina de ruta upstream con el UA dado y devuelve
// {status, html} sin lanzar nunca (para poder decidir el reintento).
function fetchStage1Page(targetUrl, ua, referer) {
    return fetchWithTimeout(targetUrl, {
        headers: { "User-Agent": ua, "Referer": referer }
    }, NETWORK_TIMEOUT)
    .then(function(res) {
        if (!res || !res.ok) {
            return { status: res ? res.status : 0, html: "" };
        }
        return textWithTimeout(res, NETWORK_TIMEOUT).then(function(html) {
            return { status: res.status, html: html || "" };
        });
    })
    .catch(function() { return { status: 0, html: "" }; });
}

// v2.3: parseo puro de una pagina stage-1 ya descargada. Es la mitad del
// antiguo fetchAndDecryptUrl (dataLink -> clave -> embeds), ahora separado
// para poder alimentarlo con el intento original o con el reintento ALT.
function parseStage1Page(targetUrl, attempt) {
    var html = attempt.html;
    if (!html) {
        logDiag("ruta " + targetUrl + " -> HTTP " + attempt.status + " sin cuerpo");
        return [];
    }

    var dataLinkMatch = html.match(/(?:let|var|const)\s+dataLink\s*=\s*(\[[\s\S]*?\])\s*;/i);
    var files = null;

    if (dataLinkMatch) {
        try {
            files = JSON.parse(dataLinkMatch[1]);
        } catch (eParse) {
            files = null;
        }
    }
    if (!files || !files.length) {
        files = parseDataLinkTolerant(html);
    }
    if (!files || !files.length) {
        if (looksLikeBlockHtml(html)) {
            logDiag("ruta " + targetUrl + " -> pagina de challenge/bloqueo (HTTP " + attempt.status + ", html " + html.length + "b)");
        } else {
            logDiag("ruta " + targetUrl + " -> 200 sin dataLink util (html " + html.length + "b)");
        }
        return [];
    }

    var aesKey = null;
    var mode = "LINK";

    var linkC = html.match(/(?:const|let|var)\s+LINK_CHALLENGE\s*=\s*['"]([^'"]+)['"]/i);
    var linkS = html.match(/(?:const|let|var)\s+LINK_SALT\s*=\s*['"]([^'"]+)['"]/i);

    if (linkC) {
        aesKey = sha256(linkC[1] + (linkS ? linkS[1] : ""));
    } else {
        var cMatch = html.match(/(?:const|let|var)\s+POW_CHALLENGE\s*=\s*['"]([^'"]+)['"]/i);
        var dMatch = html.match(/(?:const|let|var)\s+POW_DIFFICULTY\s*=\s*(\d+)/i);
        var sMatch = html.match(/(?:const|let|var)\s+POW_SALT\s*=\s*['"]([^'"]+)['"]/i);
        if (!cMatch) {
            logDiag("ruta " + targetUrl + " -> sin LINK_CHALLENGE ni POW_CHALLENGE");
            return [];
        }
        mode = "POW";
        var nonce = solvePoW(cMatch[1], parseInt(dMatch ? dMatch[1] : "3", 10));
        if (nonce === -1) {
            logDiag("ruta " + targetUrl + " -> PoW sin solucion (tope de tiempo)");
            return [];
        }
        aesKey = sha256(cMatch[1] + nonce + (sMatch ? sMatch[1] : ""));
    }

    var embeds = [];
    var failCount = 0;
    for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var lang = file.video_language === "LAT" ? "Latino" :
                   file.video_language === "ESP" ? "Castellano" :
                   file.video_language === "SUB" ? "Subtitulado" :
                   (file.video_language || "VO");
        if (file.sortedEmbeds) {
            for (var j = 0; j < file.sortedEmbeds.length; j++) {
                var embed = file.sortedEmbeds[j];
                var decryptedUrl = decryptAES(embed.link, aesKey);
                if (decryptedUrl) {
                    embeds.push({ url: decryptedUrl.replace(/`/g, "").trim(), server: embed.servername, lang: lang });
                } else {
                    failCount++;
                }
            }
        }
    }

    logDiag("ruta " + targetUrl.replace(/^https?:\/\//i, "") + " -> OK modo " + mode + ": " + embeds.length + " embeds (" + failCount + " sin descifrar)");
    return embeds;
}

function fetchAndDecryptUrl(targetUrl) {
    // v2.3: el referer imita el flujo real (HAR del usuario: embed69 /f/ llega
    // referido desde sololatino.net). Si la ruta responde rechazo (HTTP>=400),
    // pagina de challenge, o 200 sin rastro de dataLink/challenge, se reintenta
    // UNA vez con USER_AGENT_ALT antes de pasar a la siguiente ruta: el
    // UA Chrome/124 de OkHttp puede ser exactamente lo que Cloudflare filtra
    // en el TV, y el Firefox/163 es el UA con el que el navegador del usuario
    // entra siempre.
    var referer = targetUrl.indexOf("embed69.org") !== -1 ? "https://sololatino.net/" : MIRROR_URL + "/";
    var hostTag = targetUrl.replace(/^https?:\/\//i, "").split("/")[0];

    return fetchStage1Page(targetUrl, USER_AGENT, referer)
    .then(function(attempt) {
        var hasData = attempt.html.indexOf("dataLink") !== -1 ||
                      attempt.html.indexOf("LINK_CHALLENGE") !== -1 ||
                      attempt.html.indexOf("POW_CHALLENGE") !== -1;
        var needsAlt = attempt.status >= 400 || !hasData || looksLikeBlockHtml(attempt.html);
        if (!needsAlt) return attempt;
        if (attempt.status >= 400 || looksLikeBlockHtml(attempt.html)) {
            logDiag("ruta " + hostTag + " -> rechazo/bloqueo (HTTP " + attempt.status + "); reintento con UA alternativo");
        } else {
            logDiag("ruta " + hostTag + " -> 200 sin datos (" + attempt.html.length + "b); reintento con UA alternativo");
        }
        return fetchStage1Page(targetUrl, USER_AGENT_ALT, referer);
    })
    .then(function(attempt) {
        return parseStage1Page(targetUrl, attempt);
    })
    .catch(function() { return []; });
}

// ==========================================
// 9bis. RUTA PLAYER PRINCIPAL (v2.6, player.pelisserieshoy.com)
// Protocolo decodificado de los HAR 26-12-21 del usuario. Cadena completa:
//   suggest (slug) -> pagina sololatino.net (token Laravel + cookies)
//   -> /api/player-url (X-SL-Render + X-XSRF-TOKEN) -> player page (_t/_qk)
//   -> s.php click/a=1/click(v)/a=2 -> streams (MP4 MediaFire / m3u8+sig).
// Cualquier fallo devuelve [] y getStreams cae a las rutas legacy.
// ==========================================

function bytesToHex(bytes) {
    var hex = "";
    for (var i = 0; i < bytes.length; i++) {
        var h = bytes[i].toString(16);
        if (h.length < 2) h = "0" + h;
        hex += h;
    }
    return hex;
}

// Multiplicacion 32-bit exacta sin Math.imul (ES5 puro; mismo resultado que
// Math.imul(a,b) con truncado a int32 con signo, como el polyfill estandar).
function imul32(a, b) {
    var ah = (a >>> 16) & 0xffff;
    var al = a & 0xffff;
    var bh = (b >>> 16) & 0xffff;
    var bl = b & 0xffff;
    return ((al * bl) + (((ah * bl + al * bh) & 0xffff) << 16)) | 0;
}

// FNV-1a 32-bit tal cual lo calcula el player para tk (verificado contra el
// HAR: tk=6bc7b02a). El player NO rellena con ceros: toString(16) pelado.
function fnv1a32hex(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = imul32(h, 16777619) >>> 0;
    }
    return (h >>> 0).toString(16);
}

// Header X-SL-Render del endpoint /api/player-url. Algoritmo de app.js
// (sha256(t + ":" + minuto + ":" + sal) cortado a 16 hex); el minuto es la
// ventana de validez, por eso en 403 se recalcula una vez.
function slRenderToken(laravelToken) {
    var minutes = Math.floor(tvNow() / 60000);
    return bytesToHex(sha256(String(laravelToken) + ":" + minutes + ":" + SL_RENDER_SALT)).substring(0, 16);
}

// Normalizador ES5 para casar el titulo TMDB con el del buscador del sitio
// (sin diacriticos, solo alfanumerico; sin String.normalize que falta en
// algunos runtimes).
function normalizeTitleEs(t) {
    var s = String(t || "").toLowerCase();
    var from = "\u00e1\u00e9\u00ed\u00f3\u00fa\u00fc\u00f1\u00e0\u00e8\u00ec\u00f2\u00f9\u00e2\u00ea\u00ee\u00f4\u00fb\u00e7";
    var to = "aeiouunaeiouaeiouc";
    var out = "";
    for (var i = 0; i < s.length; i++) {
        var idx = from.indexOf(s.charAt(i));
        out += (idx >= 0 ? to.charAt(idx) : s.charAt(i));
    }
    return out.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function jarCookieValue(jar, name) {
    try {
        for (var i = 0; i < jar.length; i++) {
            if (jar[i].split("=")[0] === name) {
                var v = jar[i].substring(name.length + 1);
                try { return decodeURIComponent(v); } catch (eD) { return v; }
            }
        }
    } catch (eJ) {}
    return null;
}

function principalLangName(code) {
    var c = String(code || "").toUpperCase();
    if (c === "LAT") return "Latino";
    if (c === "ESP" || c === "CAST") return "Castellano";
    if (c === "SUB") return "Subtitulado";
    return c || "VO";
}

// El sitio etiqueta las fuentes con emojis (surrogate pairs y simbolos BMP
// como el rayo): se deja solo texto usable para el title entregado a Nuvio.
function cleanServerLabel(label) {
    return String(label || "")
        .replace(/[\uD800-\uDFFF]+/g, "")
        .replace(/[^\w\s\u00c0-\u024f+().,:\-]/g, "")
        .replace(/\s+/g, " ").trim();
}

// Del HTML de la pagina/episodio: el token del boton "Principal" (el DOM
// ordena Principal antes que Servidor 2; se confirma buscando la palabra
// "Principal" detras del atributo).
function extractPrincipalToken(html) {
    if (!html) return null;
    var re = /data-player-token="([^"]{40,})"/g;
    var m;
    var first = null;
    while ((m = re.exec(html)) !== null) {
        if (!first) first = m[1];
        var tail = html.substring(m.index, m.index + 320);
        if (tail.indexOf("Principal") !== -1) return m[1];
    }
    return first;
}

// GET de una pagina del sitio o del player capturando cookies en el jar dado.
function fetchPageWithCookies(pageUrl, jar, referer) {
    var headers = { "User-Agent": USER_AGENT_ALT, "Accept": "text/html,application/xhtml+xml" };
    if (referer) headers["Referer"] = referer;
    return fetchWithTimeout(pageUrl, { headers: headers }, 3000)
        .then(function(res) {
            if (!res || !res.ok) return null;
            captureCookies(res, jar);
            return textWithTimeout(res, 3000).then(function(html) { return html || ""; });
        })
        .catch(function() { return null; });
}

// TMDB titulo -> URL de pagina en sololatino.net via /api/search/suggest.
// Serie: la base /serie/{slug} + /temporada-N/episodio-M. Pelicula: tal cual.
function findPrincipalPageUrl(media, isTv, s, e) {
    var q = String(media && media.title ? media.title : "").trim();
    if (!q) return Promise.resolve(null);
    var url = SL_SITE + "/api/search/suggest?q=" + encodeURIComponent(q);
    return fetchWithTimeout(url, {
        headers: {
            "User-Agent": USER_AGENT_ALT,
            "Accept": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "Referer": SL_SITE + "/"
        }
    }, 2500)
    .then(function(res) {
        if (!res || !res.ok) return null;
        return jsonWithTimeout(res, 2200).then(function(list) {
            if (!list || !list.length) return null;
            var want = normalizeTitleEs(media.title);
            var wantYear = String(media.year || "");
            var best = null;
            var bestScore = -1;
            for (var i = 0; i < list.length; i++) {
                var it = list[i];
                if (!it || !it.url) continue;
                var u = String(it.url);
                if (isTv && u.indexOf("/serie/") === -1) continue;
                if (!isTv && u.indexOf("/pelicula/") === -1) continue;
                var score = 0;
                var got = normalizeTitleEs(it.title || "");
                if (got && got === want) score += 4;
                else if (got && (got.indexOf(want) !== -1 || want.indexOf(got) !== -1)) score += 2;
                if (wantYear && String(it.year || "") === wantYear) score += 2;
                if (score > bestScore) { bestScore = score; best = it; }
            }
            if (!best || bestScore <= 0) return null;
            var base = String(best.url);
            if (base.charAt(0) === "/") base = SL_SITE + base;
            if (isTv && !/temporada-\d+\/episodio-\d+/.test(base)) {
                base = base.replace(/\/+$/, "") + "/temporada-" + s + "/episodio-" + e;
            }
            return base;
        });
    })
    .catch(function() { return null; });
}

// v2.7: candidatos de pagina DIRECTOS por slug. Los HAR reales dan el patron:
//   serie    = /serie/{slug}-{year?}/temporada-N/episodio-M (garfield-2026)
//   pelicula = /pelicula/{slug} (paranorman, sin year)
// Se prueban ambas variantes; suggest queda como respaldo si la web responde.
function principalDirectCandidates(media, isTv, s, e) {
    var q = String(media && media.title ? media.title : "").trim();
    if (!q) return [];
    var kebab = normalizeTitleEs(q).replace(/\s+/g, "-");
    if (!kebab) return [];
    var year = String(media && media.year ? media.year : "");
    var out = [];
    if (isTv) {
        var ep = "/temporada-" + s + "/episodio-" + e;
        out.push(SL_SITE + "/serie/" + kebab + ep);
        if (year) out.push(SL_SITE + "/serie/" + kebab + "-" + year + ep);
    } else {
        out.push(SL_SITE + "/pelicula/" + kebab);
        if (year) out.push(SL_SITE + "/pelicula/" + kebab + "-" + year);
    }
    return out.slice(0, 3);
}

// v2.7: GET con status + cuerpo (distingue 404 real de challenge Cloudflare)
// capturando cookies en el jar. Nunca lanza.
function fetchPageWithStatus(pageUrl, jar, referer) {
    var headers = { "User-Agent": USER_AGENT_ALT, "Accept": "text/html,application/xhtml+xml" };
    if (referer) headers["Referer"] = referer;
    return fetchWithTimeout(pageUrl, { headers: headers }, 2800)
        .then(function(res) {
            if (!res) return { status: 0, html: "" };
            captureCookies(res, jar);
            if (!res.ok) return { status: res.status, html: "" };
            return textWithTimeout(res, 2800).then(function(html) {
                return { status: res.status, html: html || "" };
            });
        })
        .catch(function() { return { status: 0, html: "" }; });
}

// POST /api/player-url. Exige cookies de sesion (XSRF-TOKEN capturado de la
// pagina o de /sanctum/csrf-cookie) y X-SL-Render recalculado por intento.
function postPlayerUrl(token, pageUrl, jar, isRetry) {
    var headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": USER_AGENT_ALT,
        "Origin": SL_SITE,
        "Referer": pageUrl,
        "X-SL-Render": slRenderToken(token)
    };
    var xsrf = jarCookieValue(jar, "XSRF-TOKEN");
    if (xsrf) headers["X-XSRF-TOKEN"] = xsrf;
    var ck = cookieHeader(jar);
    if (ck) headers["Cookie"] = ck;
    return fetchWithTimeout(SL_SITE + "/api/player-url", {
        method: "POST",
        headers: headers,
        body: JSON.stringify({ t: token })
    }, 2500)
    .then(function(res) {
        if (!res) return null;
        captureCookies(res, jar);
        if (res.status === 403 && !isRetry) {
            logDiag("Principal: /api/player-url 403, reintento con minuto recalculado");
            return postPlayerUrl(token, pageUrl, jar, true);
        }
        if (!res.ok) {
            logDiag("Principal: /api/player-url HTTP " + res.status);
            return null;
        }
        return jsonWithTimeout(res, 2200).then(function(d) {
            return (d && d.url) ? String(d.url) : null;
        });
    })
    .catch(function() { return null; });
}

// Cuerpo form-urlencoded para s.php (mismo orden de campos que el player web).
function sPhpBody(params) {
    var parts = [];
    for (var k in params) {
        if (Object.prototype.hasOwnProperty.call(params, k) && params[k] !== undefined && params[k] !== null) {
            parts.push(k + "=" + encodeURIComponent(String(params[k])));
        }
    }
    return parts.join("&");
}

function sPhpPost(bodyStr, referer, jar) {
    var headers = {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        "Accept": "application/json, text/plain, */*",
        "User-Agent": USER_AGENT_ALT,
        "Origin": SL_PLAYER,
        "Referer": referer
    };
    var ck = cookieHeader(jar);
    if (ck) headers["Cookie"] = ck;
    return fetchWithTimeout(SL_PLAYER + "/s.php", { method: "POST", headers: headers, body: bodyStr }, 2200)
        .then(function(res) {
            if (!res) return null;
            captureCookies(res, jar);
            if (!res.ok) return null;
            return jsonWithTimeout(res, 2000);
        })
        .catch(function() { return null; });
}

// Del HTML del player /f/{key}: _t (tok), _qk (rt troceado) y _qc (key).
// rt = qk[1]+qk[3]+qk[0]+qk[2]; tk = FNV-1a32(rt + "|clk|" + key).
function parsePlayerPage(html, playerUrl) {
    if (!html || looksLikeHardBlock(html)) return null;
    var t = html.match(/(?:^|[^\w])_t\s*=\s*'([0-9a-f]{16,64})'/i);
    var qk = html.match(/_qk\s*=\s*\[([^\]]+)\]/);
    var qc = html.match(/(?:^|[^\w])_qc\s*=\s*"([^"]+)"/);
    if (!t || !qk || !qc) return null;
    var parts = [];
    var chunkRe = /"([^"]*)"/g;
    var cm;
    while ((cm = chunkRe.exec(qk[1])) !== null) parts.push(cm[1]);
    if (parts.length < 4) return null;
    var rt = parts[1] + parts[3] + parts[0] + parts[2];
    return {
        tok: t[1],
        rt: rt,
        tk: fnv1a32hex(rt + "|clk|" + qc[1]),
        key: qc[1],
        referer: playerUrl
    };
}

// Handshake s.php y resolucion de todas las fuentes seleccionadas.
// Devuelve candidatos [{kind,url,proxied?,lang,label}] sin verificar.
function principalCollect(session, jar) {
    var base = { tok: session.tok, rt: session.rt, tk: session.tk, ao: SL_SITE };
    var referer = session.referer;
    // 1) click de sesion (el server exige "click" antes de servir fuentes)
    return sPhpPost(sPhpBody({ a: "click", tok: base.tok, ts: "1", rt: base.rt, tk: base.tk, ao: base.ao }), referer, jar)
    .then(function() {
        // 2) lista de fuentes por idioma
        return sPhpPost(sPhpBody({ a: "1", tok: base.tok, rt: base.rt, tk: base.tk, ao: base.ao }), referer, jar);
    })
    .then(function(list) {
        if (!list || !list.langs_s) return [];
        var perLang = list.langs_s;
        var langs = [];
        for (var lg in perLang) {
            if (Object.prototype.hasOwnProperty.call(perLang, lg)) langs.push(lg);
        }
        langs.sort(function(a, b) {
            var pa = a === "LAT" ? 0 : (a === "ESP" || a === "CAST" ? 1 : 2);
            var pb = b === "LAT" ? 0 : (b === "ESP" || b === "CAST" ? 1 : 2);
            return pa - pb;
        });
        var cands = [];
        for (var i = 0; i < langs.length && cands.length < PRINCIPAL_MAX_SOURCES; i++) {
            var arr = perLang[langs[i]] || [];
            for (var j = 0; j < arr.length && cands.length < PRINCIPAL_MAX_SOURCES; j++) {
                if (j >= PRINCIPAL_MAX_PER_LANG) break;
                var lbl = cleanServerLabel(arr[j] && arr[j][0]);
                var id = arr[j] && arr[j][1];
                if (!lbl || !id) continue;
                var low = lbl.toLowerCase();
                if (low.indexOf("descarga") !== -1 || low.indexOf("download") !== -1) continue;
                cands.push({ id: id, label: lbl, lang: principalLangName(langs[i]) });
            }
        }
        if (!cands.length) {
            logDiag("Principal: s.php sin fuentes seleccionadas (langs_s vacio o filtrado)");
            return [];
        }
        logDiag("Principal: " + cands.length + " fuentes seleccionadas (s.php a=1), resolviendo...");
        // 3) por fuente: click(v) -> a=2(v) en paralelo (el player web hace lo
        // mismo tras el click; el a=2 trae la URL real o el 302 MediaFire)
        return Promise.all(cands.map(function(cand) {
            return sPhpPost(sPhpBody({ a: "click", tok: base.tok, v: cand.id, ts: "1", rt: base.rt, tk: base.tk, ao: base.ao }), referer, jar)
            .then(function() {
                return sPhpPost(sPhpBody({ a: "2", v: cand.id, tok: base.tok, rt: base.rt, tk: base.tk, ao: base.ao }), referer, jar);
            })
            .then(function(d) {
                if (!d || !d.u) return null;
                var u = String(d.u);
                if (d.type === "mp4" || u.charAt(0) === "/") {
                    // MP4 relativo (/p.php?v=..&ps=..): 302 a MediaFire.
                    return { kind: "mp4", url: SL_PLAYER + u, lang: cand.lang, label: cand.label };
                }
                var proxied = SL_PLAYER + "/p.php?url=" + encodeURIComponent(u) +
                    (d.sig ? "&sig=" + encodeURIComponent(String(d.sig)) : "");
                return { kind: "hls", url: u, proxied: proxied, lang: cand.lang, label: cand.label };
            })
            .catch(function() { return null; });
        }));
    })
    .then(function(resolved) {
        var got = [];
        for (var r = 0; r < (resolved || []).length; r++) {
            if (resolved[r] && resolved[r].url) got.push(resolved[r]);
        }
        if (!got.length) {
            logDiag("Principal: s.php no entrego URL de ninguna fuente (a=2 vacio)");
        }
        return got;
    });
}

function principalBuildStream(cand, verified, playerUrl) {
    var headers;
    if (cand.kind === "mp4") {
        headers = { "User-Agent": USER_AGENT_ALT, "Referer": playerUrl };
    } else {
        // El master (directo o via p.php) y sus playlists reescritas se piden
        // con Referer/Origin del player; el p.php reescribe server-side las
        // sub-URLs, y los segmentos salen al CDN (ibyteimg) o al proxy.
        headers = { "User-Agent": USER_AGENT_ALT, "Referer": playerUrl, "Origin": SL_PLAYER };
    }
    return {
        name: "SoloLatino",
        title: verified.quality + " \u00b7 Principal " + cand.label + " (" + cand.lang + ")",
        url: verified.url,
        quality: verified.quality,
        headers: headers,
        alive: verified.alive === undefined ? true : verified.alive
    };
}

// Verificacion secuencial (presupuesto vigiado): HLS intenta la URL directa
// primero (menos saltos = menos lag que el proxy p.php) y si no, la proxied
// con sig; MP4 va por el Range probe de verifyM3u8 (sigue el 302 a MediaFire).
function principalVerifyAll(cands, playerUrl) {
    var streams = [];
    var seen = [];
    var order = [];
    var index = 0;
    function next() {
        if (index >= cands.length) return Promise.resolve(streams);
        if (tvRemaining() < PRINCIPAL_VERIFY_FLOOR_MS) return Promise.resolve(streams);
        var cand = cands[index++];
        var headers = { "User-Agent": USER_AGENT_ALT, "Referer": playerUrl };
        if (cand.kind === "hls") headers["Origin"] = SL_PLAYER;
        var tryRaw = (cand.kind === "hls" && cand.url)
            ? verifyM3u8(cand.url, headers, "720p")
            : Promise.resolve({ alive: false });
        return tryRaw.then(function(resRaw) {
            if (resRaw && (resRaw.alive === true || resRaw.alive === 2)) {
                return { url: cand.url, quality: resRaw.quality, alive: resRaw.alive };
            }
            var fallbackUrl = cand.kind === "hls" ? cand.proxied : cand.url;
            if (!fallbackUrl) return null;
            return verifyM3u8(fallbackUrl, headers, "720p").then(function(resPx) {
                if (!resPx || resPx.alive === false) return null;
                return { url: fallbackUrl, quality: resPx.quality, alive: resPx.alive };
            });
        })
        .then(function(verified) {
            if (verified && seen.indexOf(verified.url) === -1) {
                seen.push(verified.url);
                order.push(verified.url);
                streams.push(principalBuildStream(cand, verified, playerUrl));
            }
            return next();
        })
        .catch(function() { return next(); });
    }
    return next();
}

// Ruta completa. SIEMPRE resuelve a un array (vacio si algo fallo).
function resolvePrincipalRoute(media, isTv, s, e) {
    if (tvRemaining() < PRINCIPAL_MIN_REMAINING_MS) return Promise.resolve([]);
    // v2.7: si el challenge Cloudflare nos mordio hace poco, cero peticiones.
    if (tvNow() < SL_PRINCIPAL_BLOCKED_UNTIL) {
        logDiag("Principal: sololatino.net en pausa por challenge Cloudflare (" +
            Math.ceil((SL_PRINCIPAL_BLOCKED_UNTIL - tvNow()) / 60000) + " min)");
        return Promise.resolve([]);
    }
    var siteJar = [];
    var playerJar = [];
    var playerUrl = "";
    var siteBlocked = false;

    // 1) paginas directas por slug (1 GET por candidato; el patron sale de
    //    los HAR del usuario). Con challenge se activa la cache negativa.
    var cands = principalDirectCandidates(media, isTv, s, e);
    var idx = 0;
    function tryDirect() {
        if (idx >= cands.length) return Promise.resolve(null);
        if (tvRemaining() < PRINCIPAL_BAIL_MS) return Promise.resolve(null);
        var url = cands[idx++];
        return fetchPageWithStatus(url, siteJar, SL_SITE + "/").then(function(r) {
            if (r.html && !looksLikeHardBlock(r.html)) {
                var tok = extractPrincipalToken(r.html);
                if (tok) return { token: tok, pageUrl: url };
                logDiag("Principal: pagina " + url.replace(/^https?:\/\/[^/]+/i, "") + " sin data-player-token");
                return tryDirect();
            }
            if (r.status === 403 || looksLikeHardBlock(r.html)) {
                SL_PRINCIPAL_BLOCKED_UNTIL = tvNow() + SL_PRINCIPAL_BLOCK_MS;
                siteBlocked = true;
                logDiag("Principal: sololatino.net tras challenge Cloudflare (ruta en pausa 15 min)");
                return null;
            }
            return tryDirect();
        });
    }

    function trySuggest() {
        // Respaldo solo si la web RESPONDIO (sin challenge) y el slug difiere.
        if (siteBlocked) return Promise.resolve(null);
        if (tvRemaining() < PRINCIPAL_BAIL_MS) return Promise.resolve(null);
        return findPrincipalPageUrl(media, isTv, s, e)
        .then(function(pageUrl) {
            if (!pageUrl) {
                logDiag("Principal: sin pagina en sololatino.net (ni slug directo ni suggest)");
                return null;
            }
            return fetchPageWithStatus(pageUrl, siteJar, SL_SITE + "/").then(function(r) {
                if (!r.html || looksLikeHardBlock(r.html)) {
                    if (r.status === 403 || looksLikeHardBlock(r.html)) {
                        SL_PRINCIPAL_BLOCKED_UNTIL = tvNow() + SL_PRINCIPAL_BLOCK_MS;
                        logDiag("Principal: sololatino.net tras challenge Cloudflare (ruta en pausa 15 min)");
                    }
                    return null;
                }
                var tok = extractPrincipalToken(r.html);
                if (!tok) {
                    logDiag("Principal: sin data-player-token en la pagina");
                    return null;
                }
                return { token: tok, pageUrl: pageUrl };
            });
        });
    }

    return tryDirect()
    .then(function(hit) { return hit || trySuggest(); })
    .then(function(info) {
        if (!info || tvRemaining() < PRINCIPAL_BAIL_MS) return null;
        // Cookies XSRF para el POST (la pagina directa ya las captura; si no
        // hay, se piden a /sanctum/csrf-cookie igual que hace el app.js).
        var pre;
        if (jarCookieValue(siteJar, "XSRF-TOKEN")) {
            pre = Promise.resolve(true);
        } else {
            pre = fetchWithTimeout(SL_SITE + "/sanctum/csrf-cookie", {
                headers: { "User-Agent": USER_AGENT_ALT, "Accept": "application/json", "Referer": info.pageUrl }
            }, 2000)
            .then(function(res) { if (res) captureCookies(res, siteJar); return true; })
            .catch(function() { return true; });
        }
        return pre.then(function() { return info; });
    })
    .then(function(info) {
        if (!info || tvRemaining() < PRINCIPAL_BAIL_MS) return null;
        return postPlayerUrl(info.token, info.pageUrl, siteJar, false);
    })
    .then(function(pUrl) {
        if (!pUrl) return null;
        if (pUrl.indexOf("player.pelisserieshoy.com") === -1) {
            logDiag("Principal: /api/player-url devolvio la ruta legacy, no aporta nada nuevo");
            return null;
        }
        playerUrl = pUrl;
        if (tvRemaining() < PRINCIPAL_BAIL_MS) return null;
        return fetchPageWithCookies(pUrl, playerJar, SL_SITE + "/").then(function(html) {
            if (!html) {
                logDiag("Principal: player sin cuerpo (et/etds rechazados o bloqueo)");
                return null;
            }
            return parsePlayerPage(html, pUrl);
        });
    })
    .then(function(session) {
        // null = cadena cortada en una etapa anterior (sin pagina, sin token,
        // sin player-url, sin player). Solo con sesion real se toca s.php.
        if (!session || tvRemaining() < PRINCIPAL_BAIL_MS) return [];
        return principalCollect(session, playerJar);
    })
    .then(function(cands) {
        var valid = [];
        for (var i = 0; i < (cands || []).length; i++) {
            if (cands[i] && cands[i].url) valid.push(cands[i]);
        }
        if (!valid.length) return [];
        return principalVerifyAll(valid, playerUrl);
    })
    .catch(function(eP) {
        logDiag("Principal: fallo capturado " + (eP && eP.message ? eP.message : ""));
        return [];
    });
}

// ==========================================
// 10. FUNCION PRINCIPAL DE NUVIO (getStreams)
// ==========================================

function buildTargetKeys(media, isTv, s, e) {
    var keys = [];
    if (!isTv) {
        keys.push(media.imdbId);
        return keys;
    }
    keys.push(media.imdbId + "-" + s + "x" + pad2(e));
    keys.push(media.imdbId + "-" + s + "x" + e);
    keys.push(media.imdbId);
    return keys;
}

// Orden final v2.2: vivos primero (por calidad), inciertos detras (por calidad),
// desempate por idioma (Latino > Castellano > Subtitulado) y luego por orden de
// aparicion. Los muertos ya fueron descartados.
function langRankOf(stream) {
    var t = stream && stream.title ? stream.title : "";
    if (t.indexOf("(Latino)") !== -1) return 0;
    if (t.indexOf("(Castellano)") !== -1) return 1;
    if (t.indexOf("(Subtitulado)") !== -1) return 2;
    return 3;
}

// Idioma declarado en el title "... (Latino)" -> "Latino" ("" si no trae).
function langNameOf(stream) {
    var t = stream && stream.title ? stream.title : "";
    var m = t.match(/\(([^)]+)\)\s*$/);
    return m ? m[1] : "";
}

function sortStreamsV21(streams, appearanceOrder) {
    var qRank = { "4K": 5, "1080p": 4, "720p": 3, "480p": 2, "360p": 1 };
    streams.sort(function(a, b) {
        var va = a.alive === 2 ? 1 : 2;
        var vb = b.alive === 2 ? 1 : 2;
        if (va !== vb) return vb - va;
        var ra = qRank[a.quality] || 0;
        var rb = qRank[b.quality] || 0;
        if (ra !== rb) return rb - ra;
        var la = langRankOf(a);
        var lb = langRankOf(b);
        if (la !== lb) return la - lb;
        return appearanceOrder.indexOf(a.url) - appearanceOrder.indexOf(b.url);
    });
    return streams;
}

function getStreamsInner(tmdbId, mediaType, seasonNum, episodeNum) {
    var isTv = mediaType === "tv" || mediaType === "series";
    var s = seasonNum !== undefined && seasonNum !== null ? parseInt(seasonNum, 10) : 1;
    var e = episodeNum !== undefined && episodeNum !== null ? parseInt(episodeNum, 10) : 1;

    return getMediaData(tmdbId, mediaType).then(function(media) {
        if (!media || !media.imdbId || !/^tt\d+$/.test(media.imdbId)) {
            logDiag("TMDB sin imdbId util (tmdbId=" + tmdbId + ")");
            return [];
        }

        logDiag("TMDB ok: '" + media.title + "' (" + media.year + ") imdb=" + media.imdbId + (isTv ? " S" + s + "E" + e : "") + " timer=" + HAS_TIMER);

        var targetKeys = buildTargetKeys(media, isTv, s, e);
        if (isTv) logDiag("claves TV: " + targetKeys.join(" , "));

        // v2.6: la ruta PLAYER PRINCIPAL corre primero (player.pelisserieshoy.com,
        // Player+ MP4 de MediaFire + fuentes por idioma que el sitio ya no
        // expone via embed69). Si entrega al menos un stream verificado se
        // entrega SOLO esa lista; si falla (Cloudflare, tokens, red,
        // presupuesto) se cae a las rutas legacy de siempre, intactas.
        return resolvePrincipalRoute(media, isTv, s, e).then(function(pStreams) {
            if (pStreams && pStreams.length >= 1) {
                var ordP = [];
                for (var op = 0; op < pStreams.length; op++) ordP.push(pStreams[op].url);
                return finishStreams(pStreams, ordP);
            }
            logDiag("Principal sin resultado -> rutas legacy (pelispedia/embed69)");
            return legacyRoutes();
        });

        function legacyRoutes() {
        var candidateUrls = [];
        for (var k = 0; k < targetKeys.length; k++) {
            candidateUrls.push(MIRROR_URL + "/vidurl/" + targetKeys[k] + "/");
            candidateUrls.push(BASE_URL + "/f/" + targetKeys[k]);
        }

        function tryNextEndpoint(idx) {
            if (idx >= candidateUrls.length) return Promise.resolve([]);
            if (tvRemaining() < 1500) {
                logDiag("presupuesto bajo, no quedan rutas por probar");
                return Promise.resolve([]);
            }
            var target = candidateUrls[idx];

            return fetchAndDecryptUrl(target).then(function(embeds) {
                if (embeds && embeds.length > 0) return embeds;
                return tryNextEndpoint(idx + 1);
            });
        }

        return tryNextEndpoint(0).then(function(embedsToResolve) {
            if (!embedsToResolve || embedsToResolve.length === 0) {
                logDiag("sin embeds descifrados en ninguna ruta");
                return [];
            }

            // Separar voe del resto: voe es costoso (gate ALTCHA) y solo se
            // intenta si NADA mas dio stream vivo.
            var mainEmbeds = [];
            var voeEmbeds = [];
            for (var vi = 0; vi < embedsToResolve.length; vi++) {
                var it = embedsToResolve[vi];
                var isVoe = String(it.server || "").toLowerCase().indexOf("voe") !== -1 ||
                            it.url.toLowerCase().indexOf("voe.") !== -1 ||
                            it.url.toLowerCase().indexOf("voeun") !== -1;
                if (isVoe) voeEmbeds.push(it);
                else mainEmbeds.push(it);
            }

            logDiag("resolviendo " + mainEmbeds.length + " embeds principales en paralelo" + (voeEmbeds.length ? " (+" + voeEmbeds.length + " voe en reserva)" : "") + "...");

            var resolvePromises = mainEmbeds.map(function(item) {
                var urlLower = item.url.toLowerCase();
                var sName = (item.server || "").toLowerCase();
                var hostTag = urlLower.replace(/^https?:\/\//i, "").split("/")[0];
                var promise = dispatchResolver(item.url, item.server);

                return promise
                    .then(function(res) {
                        if (res && res.url) {
                            logDiag("resolver " + (sName || hostTag) + " [" + item.lang + "] -> " + (res.alive === 2 ? "INCIERTO " : "OK ") + res.quality);
                            return {
                                name: "SoloLatino",
                                title: res.quality + " · " + res.server + " (" + item.lang + ")",
                                url: res.url,
                                quality: res.quality,
                                headers: res.headers || {
                                    "User-Agent": USER_AGENT,
                                    "Referer": item.url
                                },
                                alive: res.alive === undefined ? true : res.alive
                            };
                        }
                        logDiag("resolver " + (sName || hostTag) + " [" + item.lang + "] -> SIN resultado");
                        return null;
                    })
                    .catch(function(eR) {
                        logDiag("resolver " + (sName || hostTag) + " [" + item.lang + "] -> EXCEPCION " + (eR && eR.message ? eR.message : ""));
                        return null;
                    });
            });

            return Promise.all(resolvePromises).then(function(results) {
                var streams = [];
                var seen = [];
                var order = [];
                var aliveCount = 0;
                for (var i = 0; i < results.length; i++) {
                    if (results[i] && results[i].url && seen.indexOf(results[i].url) === -1) {
                        seen.push(results[i].url);
                        order.push(results[i].url);
                        streams.push(results[i]);
                        if (results[i].alive === true) aliveCount++;
                    }
                }

                // Rescate voe POR IDIOMA (v2.2): el v2.1 solo tocaba voe si no
                // habia ni un vivo de cualquier idioma; con un Subtitulado vivo
                // el voe Latino (casi siempre el unico LATINO sano) quedaba sin
                // probarse -> la "loteria de idiomas" del StreamWish. Ahora se
                // rescata cada idioma sin stream verificado-vivo (INCIERTO no
                // cuenta), prioridad Latino > Castellano > Subtitulado, tope 2
                // intentos por presupuesto de TV.
                var langVivos = {};
                for (var lv = 0; lv < streams.length; lv++) {
                    if (streams[lv].alive === true) {
                        var nombreLang = langNameOf(streams[lv]);
                        if (nombreLang) langVivos[nombreLang] = true;
                    }
                }
                var langPrior = { "Latino": 0, "Castellano": 1, "Subtitulado": 2 };
                var faltan = {};
                for (var fb = 0; fb < voeEmbeds.length; fb++) {
                    var lg = voeEmbeds[fb].lang || "VO";
                    if (langVivos[lg]) continue;
                    if (faltan[lg] === undefined) faltan[lg] = [];
                    faltan[lg].push(voeEmbeds[fb]);
                }
                var faltanLangs = [];
                for (var fk in faltan) {
                    if (Object.prototype.hasOwnProperty.call(faltan, fk)) faltanLangs.push(fk);
                }
                faltanLangs.sort(function(a, b) {
                    var pa = langPrior[a] === undefined ? 9 : langPrior[a];
                    var pb = langPrior[b] === undefined ? 9 : langPrior[b];
                    return pa - pb;
                });

                var voeTries = [];
                for (var vt = 0; vt < faltanLangs.length && voeTries.length < 2; vt++) {
                    voeTries.push(faltan[faltanLangs[vt]][0]);
                }

                if (voeTries.length > 0 && tvRemaining() > VOE_MIN_REMAINING_MS) {
                    logDiag("rescate voe por idioma: sin vivo [" + faltanLangs.join(", ") + "] -> " + voeTries.length + " embeds...");
                    var chain = Promise.resolve(streams);
                    for (var w = 0; w < voeTries.length; w++) {
                        (function(voeItem) {
                            chain = chain.then(function(cur) {
                                var lg2 = voeItem.lang || "VO";
                                var yaVivo = false;
                                for (var z = 0; z < cur.length; z++) {
                                    if (cur[z].alive === true && langNameOf(cur[z]) === lg2) {
                                        yaVivo = true; break;
                                    }
                                }
                                if (yaVivo) return cur;
                                if (tvRemaining() < VOE_MIN_REMAINING_MS) return cur;
                                return dispatchResolver(voeItem.url, voeItem.server).then(function(res) {
                                    if (res && res.url && seen.indexOf(res.url) === -1) {
                                        logDiag("rescate voe [" + voeItem.lang + "] -> " + (res.alive === 2 ? "INCIERTO " : "OK ") + res.quality);
                                        seen.push(res.url);
                                        order.push(res.url);
                                        cur.push({
                                            name: "SoloLatino",
                                            title: res.quality + " \u00b7 " + res.server + " (" + voeItem.lang + ")",
                                            url: res.url,
                                            quality: res.quality,
                                            headers: res.headers || { "User-Agent": USER_AGENT, "Referer": voeItem.url },
                                            alive: res.alive === undefined ? true : res.alive
                                        });
                                    } else if (!res) {
                                        logDiag("rescate voe [" + voeItem.lang + "] -> SIN resultado");
                                    }
                                    return cur;
                                }).catch(function() { return cur; });
                            });
                        })(voeTries[w]);
                    }
                    return chain.then(function(finalStreams) {
                        return finishStreams(finalStreams, order);
                    });
                }

                return finishStreams(streams, order);
            });
        });
        } // legacyRoutes
    });
}

function finishStreams(streams, order) {
    if (!streams.length) {
        logDiag("total 0 streams (todo muerto o sin respuesta)");
        return [];
    }
    sortStreamsV21(streams, order);
    var aliveN = 0, uncertain = 0;
    for (var i = 0; i < streams.length; i++) {
        if (streams[i].alive === 2) uncertain++;
        else aliveN++;
    }
    logDiag("total " + streams.length + " streams unicos (vivos=" + aliveN + ", inciertos=" + uncertain + ")");
    // limpiar el campo interno alive antes de entregar al cliente
    for (var j = 0; j < streams.length; j++) {
        try { delete streams[j].alive; } catch (eD) { streams[j].alive = undefined; }
    }
    return streams;
}

// Contrato: getStreams SIEMPRE devuelve una Promesa que resuelve a un Array.
function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
    try {
        START_TS = tvNow();
        logDiag("getStreams tmdbId=" + tmdbId + " type=" + mediaType + " s=" + seasonNum + " e=" + episodeNum);
        if (!tmdbId) return Promise.resolve([]);
        return getStreamsInner(tmdbId, mediaType, seasonNum, episodeNum)
            .catch(function(eFatal) {
                logDiag("fallo fatal capturado: " + (eFatal && eFatal.message ? eFatal.message : eFatal));
                return [];
            });
    } catch (eSync) {
        return Promise.resolve([]);
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
}
