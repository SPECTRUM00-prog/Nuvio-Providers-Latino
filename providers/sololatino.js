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
 *  - Diagnostico por console.error con tag [SoloLatino][v2.4.1].
 *
 * v2.4.1 (2026-12): HAR del usuario del 26-12-19 (repo Testing-HAR-files).
 *  - StreamWish: audinifer.com es el front vivo actual (el navegador real
 *    reproduce audinifer.com/stream/... tras el shell trampa de hgcloud.to).
 *    Va PRIMERO en la cadena de espejos, delante de hanerix.
 *  - extractStreamWishM3u8(html, originUrl): en la pagina del espejo se
 *    prefiere el link RELATIVO hls4 "/stream/..." (el que reproduce el
 *    navegador) sobre el absoluto hls2 (premilkyway), con fallback al
 *    comportamiento anterior. Aditivo, sin tocar el resto del motor.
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

var LOG_TAG = "[SoloLatino][v2.4.1]";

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
    if (!res || typeof res.text !== "function") return Promise.resolve(null);
    if (!HAS_TIMER) {
        try {
            return res.text().then(function(t) { return t; }).catch(function() { return null; });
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
            res.text().then(function(t) {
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
    if (!res || typeof res.json !== "function") return Promise.resolve(null);
    if (!HAS_TIMER) {
        try {
            return res.json().then(function(j) { return j; }).catch(function() { return null; });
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
            res.json().then(function(j) {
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
// 3. PBKDF2-HMAC-SHA256 PARA EL GATE ALTCHA DE VOE (JS PURO)
// El challenge real (verificado en vivo): {"parameters":{"algorithm":
// "PBKDF2/SHA-256","cost":10000,"keyLength":32,"keyPrefix":"00","nonce":"<hex>",
// "salt":"<hex>"},"signature":"..."}. Solucion = menor counter >= 0 tal que
// PBKDF2(password=nonce||uint32BE(counter), salt, cost, 32) empieza con 0x00.
// Se valida en Node contra pbkdf2Sync: counter y derivedKey identicos.
// Sin asignaciones en el bucle caliente (20000+ iteraciones por candidato).
// ==========================================

// Buffers y estados PRE-ASIGNADOS (cero asignaciones en el bucle caliente:
// 10000 iteraciones x candidato, ~20000 compresiones; crear arrays dentro del
// bucle mataria al GC de QuickJS en la TV).
var ALT_W = new Uint32Array(64);
var ALT_IPAD = new Uint8Array(64);
var ALT_OPAD = new Uint8Array(64);
var ALT_IPAD_VIEW = new DataView(ALT_IPAD.buffer);
var ALT_OPAD_VIEW = new DataView(ALT_OPAD.buffer);
var ALT_INNER = new Uint8Array(64);
var ALT_INNER_VIEW = new DataView(ALT_INNER.buffer);
var ALT_OUTER = new Uint8Array(64);
var ALT_OUTER_VIEW = new DataView(ALT_OUTER.buffer);
var ALT_SALTMSG = new Uint8Array(64);
var ALT_SALTMSG_VIEW = new DataView(ALT_SALTMSG.buffer);
var ALT_PW = new Uint8Array(20);
var ALT_IPS = [0, 0, 0, 0, 0, 0, 0, 0];
var ALT_OPS = [0, 0, 0, 0, 0, 0, 0, 0];
var ALT_U = [0, 0, 0, 0, 0, 0, 0, 0];
var ALT_I = [0, 0, 0, 0, 0, 0, 0, 0];
var ALT_ACC = [0, 0, 0, 0, 0, 0, 0, 0];

function solvePbkdf2Altcha(nonceHex, saltHex, cost, deadlineMs) {
    var nonceB = hexToBytes(nonceHex);
    var saltB = hexToBytes(saltHex);
    if (!cost || cost < 1 || cost > 60000) cost = 10000;

    var t0 = tvNow();
    var powDeadline = deadlineMs || VOE_POW_DEADLINE_MS;

    // salt || INT(1) ya con padding (bitlen fijo (64+20)*8 = 0x2A0)
    ALT_SALTMSG.set(saltB, 0);
    ALT_SALTMSG_VIEW.setUint32(16, 1, false);
    ALT_SALTMSG[20] = 0x80;
    ALT_SALTMSG_VIEW.setUint32(60, 0x2A0, false);
    // bloques de 64 bytes para iteraciones HMAC: [digest 32b][0x80][ceros][bitlen 0x300]
    ALT_INNER[32] = 0x80;
    ALT_INNER_VIEW.setUint32(60, 0x300, false);
    ALT_OUTER[32] = 0x80;
    ALT_OUTER_VIEW.setUint32(60, 0x300, false);

    var s, i;
    for (s = 0; s < 8; s++) ALT_IPS[s] = SHA256_IV[s];

    for (var counter = 0; counter < 1000000; counter++) {
        if ((counter & 3) === 0 && (tvNow() - t0) > powDeadline) return -1;

        ALT_PW.set(nonceB, 0);
        ALT_PW[16] = (counter >>> 24) & 0xff;
        ALT_PW[17] = (counter >>> 16) & 0xff;
        ALT_PW[18] = (counter >>> 8) & 0xff;
        ALT_PW[19] = counter & 0xff;

        for (i = 0; i < 20; i++) { ALT_IPAD[i] = ALT_PW[i] ^ 0x36; ALT_OPAD[i] = ALT_PW[i] ^ 0x5c; }
        for (i = 20; i < 64; i++) { ALT_IPAD[i] = 0x36; ALT_OPAD[i] = 0x5c; }

        for (s = 0; s < 8; s++) { ALT_IPS[s] = SHA256_IV[s]; ALT_OPS[s] = SHA256_IV[s]; }
        sha256Schedule(ALT_IPAD_VIEW, 0, ALT_W);
        sha256Compress(ALT_IPS, ALT_W);
        sha256Schedule(ALT_OPAD_VIEW, 0, ALT_W);
        sha256Compress(ALT_OPS, ALT_W);

        // U1 = HMAC(pw, salt||INT(1)): inner desde el estado ipad, outer desde opad
        for (s = 0; s < 8; s++) ALT_U[s] = ALT_IPS[s];
        sha256Schedule(ALT_SALTMSG_VIEW, 0, ALT_W);
        sha256Compress(ALT_U, ALT_W);
        for (s = 0; s < 8; s++) ALT_OUTER_VIEW.setUint32(s * 4, ALT_U[s] >>> 0, false);
        for (s = 0; s < 8; s++) ALT_U[s] = ALT_OPS[s];
        sha256Schedule(ALT_OUTER_VIEW, 0, ALT_W);
        sha256Compress(ALT_U, ALT_W);

        // acumulador XOR de PBKDF2 (T = U1 ^ U2 ^ ... ^ Uc)
        for (s = 0; s < 8; s++) ALT_ACC[s] = ALT_U[s];

        for (var it = 1; it < cost; it++) {
            for (s = 0; s < 8; s++) ALT_INNER_VIEW.setUint32(s * 4, ALT_U[s] >>> 0, false);
            for (s = 0; s < 8; s++) ALT_I[s] = ALT_IPS[s];
            sha256Schedule(ALT_INNER_VIEW, 0, ALT_W);
            sha256Compress(ALT_I, ALT_W);
            for (s = 0; s < 8; s++) ALT_OUTER_VIEW.setUint32(s * 4, ALT_I[s] >>> 0, false);
            for (s = 0; s < 8; s++) ALT_U[s] = ALT_OPS[s];
            sha256Schedule(ALT_OUTER_VIEW, 0, ALT_W);
            sha256Compress(ALT_U, ALT_W);
            for (s = 0; s < 8; s++) ALT_ACC[s] = (ALT_ACC[s] ^ ALT_U[s]) | 0;
        }

        if ((ALT_ACC[0] >>> 24) === 0) {
            var hex = "";
            for (var k = 0; k < 8; k++) {
                var hx = (ALT_ACC[k] >>> 0).toString(16);
                while (hx.length < 8) hx = "0" + hx;
                hex += hx;
            }
            return { counter: counter, derivedKey: hex, took: (tvNow() - t0) };
        }
    }
    return -1;
}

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
    }

    // v2.2: un master INCIERTO (timeout x2) ya no corta la cadena. Se guarda
    // como resultado de reserva y se siguen probando espejos; si otro espejo
    // del mismo ID entrega un master verificado-vivo, gana ese.
    var fallbackResult = null;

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

function fetchText(url, referer, jar) {
    var opts = { headers: { "User-Agent": USER_AGENT }, redirect: "follow" };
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
    return fetchText(embedUrl, MIRROR_URL + "/", jar).then(function(step1) {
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
        return fetchText(workerUrl, embedUrl, jar).then(function(step2) {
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
            return fetchText(chUrlM[1], workerUrl, jar).then(function(chRes) {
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
                logDiag("voe: resolviendo PoW ALTCHA (cost=" + params.cost + ", tope " + powTope + "ms)...");
                var sol = solvePbkdf2Altcha(params.nonce, params.salt, params.cost, powTope);
                if (sol === -1 || !sol) {
                    logDiag("voe: PoW sin solucion dentro del tope de tiempo");
                    return null;
                }
                logDiag("voe: PoW OK counter=" + sol.counter + " en " + sol.took + "ms");

                var payload = encodeBytesToB64(stringToUtf8Bytes(JSON.stringify({
                    challenge: { parameters: params, signature: signature },
                    solution: { counter: sol.counter, derivedKey: sol.derivedKey, time: sol.took }
                })));
                var form = "_token=" + encodeURIComponent(tokenM[1]) + "&access=0&altcha=" + encodeURIComponent(payload);
                var postOpts = {
                    method: "POST",
                    headers: {
                        "User-Agent": USER_AGENT,
                        "Referer": workerUrl,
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
        var hdrs = { "User-Agent": USER_AGENT, "Referer": workerUrl || embedUrl };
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
