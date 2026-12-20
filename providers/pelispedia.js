/**
 * Provider: PelisPedia (Películas, Series y Anime en Latino, Castellano y Sub)
 * Dominio: https://pelispedia.mov
 * Motor: 100% Cadenas de Promesas (Hermes / FireTV / Android TV / Desktop Safe)
 * Criptografía: SHA-256 + AES-256-CBC nativo sobre TypedArrays (LINK_CHALLENGE / PoW Fallback)
 *
 * Cambios v1.3 (2026-12) - Mejora StreamWish del HAR del usuario del
 * 26-12-19 (repo Testing-HAR-files, captura de jkanime):
 *  - audinifer.com es el front vivo actual de StreamWish (el navegador
 *    real reproduce audinifer.com/stream/... tras el shell trampa
 *    "Loading" de hgcloud.to). Va PRIMERO en la cadena de espejos,
 *    delante de hanerix.
 *  - extractStreamWishM3u8(html, originUrl): en la pagina del espejo se
 *    prefiere el link RELATIVO hls4 "/stream/..." (el que reproduce el
 *    navegador) sobre el absoluto hls2 (premilkyway), con fallback al
 *    comportamiento anterior. Aditivo, sin tocar el resto del motor.
 *    Marcador logcat: [PelisPedia][v1.3].
 *
 * Cambios v1.2-VIDHIGH (2026-12) - FIX de "algunas peliculas no agarran",
 * diagnosticado con los HARs reales del usuario (repo Testing-HAR-files).
 * Fallo reproducido: ParaNorman tt1623288 en pelispedia.js v1.1 devolvia
 * un solo stream con master 502 muerto (vidhide LAT) y nulls (streamwish
 * playerwish caido, vidhide SUB/ESP migrados a vidhigh). Motor de
 * resolvers portado de sololatino v2.4, validado byte-a-byte contra HAR:
 *  1) VIDHIGH: vidhide migra archivos a vidhigh-embed.com (302 desde
 *     morencius.com/embed/{code}; HAR: tt38807532 -> MkBVO5wFReg). El
 *     player cifra el slug con AES-128-CBC y la respuesta viaja cifrada
 *     en el header x-tracking con stream.tiktok/tiktok_alt/hls. Se porta
 *     el motor AES-128 + resolver nativo (encrypt del slug reproduce el
 *     ?c= del HAR exacto y decrypt(x-tracking) entrega el JSON).
 *  2) VIDHIDE v2.4: deteccion de migracion (res.url aterriza en vidhigh
 *     o shell React en el HTML) + verifyM3u8: master 502-consistente o
 *     no-HLS = muerto; timeout x2 = incierto (reserva, no se entrega como
 *     vivo). El v1.1 entregaba masters 502 sin verificar.
 *  3) STREAMWISH v2.3: cadena de espejos hanerix -> strwish ->
 *     streamwish.to (el v1.1 solo probaba playerwish, caido) con corte
 *     por presupuesto y reserva INCIERTA mientras quedan espejos.
 *  4) VOE: los embeds voe.sx ahora se resuelven (blob rot13 + gate
 *     ALTCHA PBKDF2 con tope adaptativo por presupuesto) como RESCATE POR
 *     IDIOMA: Latino > Castellano > Subtitulado, tope 2 intentos, solo si
 *     el idioma no tiene stream verificado-vivo (motor v2.2 sololatino).
 *  5) ORDEN FINAL: vivo>incierto, calidad, Latino>Castellano>Subtitulado.
 *  6) SERIES: pagina de episodio 404/cambio de formato ya no bloquea el
 *     fallback /vidurl/{imdb}-SxEp/ (v1.1 lo saltaba -> 0 streams en
 *     series; verificado live: /vidurl/tt0944947-1x1/ trae dataLink).
 *     Contrato y capa runtime v1.1 intactos (HAS_TIMER, presupuesto 45s).
 *
 * Cambios v1.1-NUVIOTV (2026-11) - capa runtime portada de jkanime v2.9 / sololatino v2.0 /
 * cinecalidad v2.4-NUVIOTV / animeav1 v1.2-NUVIOTV. Sitio verificado live 2026-11:
 * /search, pagina de titulo, /vidurl/{imdb}/ y /vidurl/{imdb}-SxEp/ responden 200 con
 * dataLink + LINK_CHALLENGE/LINK_SALT, sin regresion de sitio.
 *  1) FIX CRITICO DE TV: el QuickJS de NuvioTV (dokar quickjs-kt + polyfill de
 *     PluginRuntime.kt) NO define setTimeout/clearTimeout. La v1.0 los usaba sin
 *     condicion dentro de fetchWithTimeout -> el executor de la promesa lanzaba
 *     TypeError al instante y getStreams devolvia [] SOLO en TV (en PC/Hermes
 *     funcionaba). Ahora HAS_TIMER detecta el runtime: si hay timer (Hermes movil /
 *     PC / Node) se conserva el timeout por llamada; si no hay (TV) fetch directo
 *     con el limite real de OkHttp (30s connect / 30s read).
 *  2) PRESUPUESTO GLOBAL Date.now() de 45s (el runtime mata el plugin a los 60s):
 *     cada fetch verifica tvRemaining() y se cancela con null si queda < 400ms;
 *     el fallback PoW (CPU pura) se salta si queda < 8s de presupuesto; y en TV el
 *     probe m3u8 solo corre si quedan >= 25s (el probe va sin cancelacion JS y
 *     OkHttp tarda hasta 30s en cortar una lectura colgada; verificado live:
 *     playerwish tarda ~21s de TTFB y su CDN de m3u8 puede colgar -> sin este
 *     guard el flujo llegaba a ~52s, a un paso del kill de 60s).
 *  3) PUENTE __native_fetch (NuvioTV 1.1.1): fetch(url, options || {}) y try/catch
 *     sincrono: el puente puede rechazar opciones nulas (la v1.0 pasaba null en la
 *     peticion a TMDB) o lanzar de forma sincrona, cortando la cadena en silencio.
 *  4) TIMEOUT TAMBIEN SOBRE EL CUERPO: textWithTimeout / jsonWithTimeout. Headers
 *     200 con cuerpo colgado ya no congelan la cadena (TMDB, /search, /vidurl/ y
 *     paginas de VidHide/StreamWish/Filemoon).
 *  5) DIAGNOSTICO por console.error (NuvioTV/FireOS silencia console.log) +
 *     CONTRATO GARANTIZADO: getStreams SIEMPRE devuelve una Promesa que resuelve a
 *     Array (try/catch sincrono + catch final). Fallos de red/timeout resuelven
 *     null y todos los call sites toleran null.
 *  6) LOGICA DE SCRAPING INTACTA (v1.0): motor SHA-256 + AES-256-CBC propio,
 *     desencriptacion /vidurl/ (dataLink + LINK_CHALLENGE + LINK_SALT, con fallback
 *     PoW), busqueda /search?s= con scoring de slugs (umbral 35), fallback
 *     /vidurl/{imdb}/ y /vidurl/{imdb}-SxEp/, resolvers VidHide / StreamWish
 *     (hglink/hanerix/hlswish/... -> playerwish) / Filemoon y probe de calidad m3u8.
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://pelispedia.mov";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var NETWORK_TIMEOUT = 2600;

var VOE_POW_DEADLINE_MS = 14000;
var VOE_POW_MAX_MS = 26000;
var VOE_POW_RESERVE_MS = 7000;
var VOE_MIN_REMAINING_MS = 12000;
var SW_CHAIN_MIN_REMAINING_MS = 15000;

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


var DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
    "Referer": BASE_URL + "/"
};

// ==========================================
// 1. CAPA DE EJECUCION (HERMES / QUICKJS / NUVIOTV SAFE)
// En NuvioTV (QuickJS) NO existe setTimeout: OkHttp ya corta cada peticion
// (30s connect / 30s read) y el runtime mata el plugin a los 60s.
// ==========================================

var HAS_TIMER = (typeof setTimeout === "function");
var GLOBAL_BUDGET_MS = 45000;
var START_TS = 0;

var LOG_TAG = "[PelisPedia][v1.3]";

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

function padZero(num) {
    var n = parseInt(num, 10) || 0;
    return n < 10 ? "0" + n : String(n);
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

function cleanText(str) {
    if (!str) return "";
    var norm = str;
    try {
        norm = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    } catch (e) {}
    return norm.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

function cleanSlug(urlOrSlug) {
    if (!urlOrSlug) return "";
    var path = urlOrSlug.replace(/^https?:\/\/[^/]+/i, "");
    path = path.replace(/^\/(?:serie|pelicula|anime)\//i, "").replace(/\/.*$/, "");
    return cleanText(path);
}

function scoreSlugCandidate(slugOrTitle, titles, year) {
    if (!slugOrTitle) return 0;
    var cleanS = cleanSlug(slugOrTitle);
    if (!cleanS) return 0;

    var slugWords = cleanS.split(/\s+/);
    var score = 0;

    for (var i = 0; i < titles.length; i++) {
        var t = cleanText(titles[i]);
        if (!t) continue;

        if (cleanS === t || (year && cleanS === t + " " + String(year))) {
            score = Math.max(score, 100);
            continue;
        }

        if (cleanS.indexOf(t + " ") === 0) {
            score = Math.max(score, 85);
            continue;
        }

        var words = t.split(/\s+/).filter(function(w) { return w.length > 2; });
        var targetWords = words.length > 0 ? words : t.split(/\s+/);
        var matches = 0;

        for (var j = 0; j < targetWords.length; j++) {
            if (slugWords.indexOf(targetWords[j]) !== -1) {
                matches++;
            }
        }

        if (targetWords.length > 0 && matches > 0) {
            var ratio = (matches / targetWords.length) * 85;
            score = Math.max(score, ratio);
        }
    }

    if (score > 0 && year && slugWords.indexOf(String(year)) !== -1) {
        score += 15;
    }

    return score;
}

// ==========================================
// 2. MOTOR SHA-256 ZERO-ALLOCATION (PoW + KEY)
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

var POW_W = new Uint32Array(64);
var POW_BUFFER = new Uint8Array(128);
var POW_VIEW = new DataView(POW_BUFFER.buffer);

function solvePoW(challengeStr, difficulty) {
    var cBytes = stringToUtf8Bytes(challengeStr);
    var cLen = cBytes.length;
    var fullBytes = difficulty >> 1;
    var hasHalfByte = (difficulty & 1) === 1;

    for (var nonce = 0; nonce < 200000; nonce++) {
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

        for (var t = 0; t < 16; t++) POW_W[t] = POW_VIEW.getUint32(t * 4, false);
        for (var t = 16; t < 64; t++) {
            var g0 = ((POW_W[t - 15] >>> 7) | (POW_W[t - 15] << 25)) ^ ((POW_W[t - 15] >>> 18) | (POW_W[t - 15] << 14)) ^ (POW_W[t - 15] >>> 3);
            var g1 = ((POW_W[t - 2] >>> 17) | (POW_W[t - 2] << 15)) ^ ((POW_W[t - 2] >>> 19) | (POW_W[t - 2] << 13)) ^ (POW_W[t - 2] >>> 10);
            POW_W[t] = (POW_W[t - 16] + g0 + POW_W[t - 7] + g1) | 0;
        }

        var a = 0x6a09e667, b = 0xbb67ae85, c = 0x3c6ef372, d = 0xa54ff53a;
        var e = 0x510e527f, f = 0x9b05688c, g = 0x1f83d9ab, h = 0x5be0cd19;

        for (var t = 0; t < 64; t++) {
            var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
            var ch = (e & f) ^ (~e & g);
            var temp1 = (h + S1 + ch + SHA256_K[t] + POW_W[t]) | 0;
            var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
            var maj = (a & b) ^ (a & c) ^ (b & c);
            var temp2 = (S0 + maj) | 0;

            h = g; g = f; f = e; e = (d + temp1) | 0;
            d = c; c = b; b = a; a = (temp1 + temp2) | 0;
        }

        var h0 = (0x6a09e667 + a) >>> 0;
        var h1 = (0xbb67ae85 + b) >>> 0;

        var match = true;
        if (fullBytes >= 1 && (h0 >>> 24) !== 0) match = false;
        if (match && fullBytes >= 2 && ((h0 >>> 16) & 0xff) !== 0) match = false;
        if (match && fullBytes >= 3 && ((h0 >>> 8) & 0xff) !== 0) match = false;
        if (match && fullBytes >= 4 && (h0 & 0xff) !== 0) match = false;
        if (match && hasHalfByte) {
            var shift = (3 - fullBytes) * 8 + 4;
            var nibble = fullBytes < 4 ? (h0 >>> shift) & 0x0f : (h1 >>> 28);
            if (nibble !== 0) match = false;
        }

        if (match) return nonce;
    }
    return -1;
}

function sha256(input) {
    var bytes = typeof input === "string" ? stringToUtf8Bytes(input) : input;
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var bitLen = bytes.length * 8;
    var newLen = (((bytes.length + 8) >> 6) + 1) << 6;
    var padded = new Uint8Array(newLen);
    padded.set(bytes);
    padded[bytes.length] = 0x80;

    var view = new DataView(padded.buffer);
    view.setUint32(newLen - 4, bitLen, false);
    var W = new Uint32Array(64);

    for (var i = 0; i < newLen; i += 64) {
        for (var t = 0; t < 16; t++) W[t] = view.getUint32(i + t * 4, false);
        for (var t = 16; t < 64; t++) {
            var g0 = ((W[t - 15] >>> 7) | (W[t - 15] << 25)) ^ ((W[t - 15] >>> 18) | (W[t - 15] << 14)) ^ (W[t - 15] >>> 3);
            var g1 = ((W[t - 2] >>> 17) | (W[t - 2] << 15)) ^ ((W[t - 2] >>> 19) | (W[t - 2] << 13)) ^ (W[t - 2] >>> 10);
            W[t] = (W[t - 16] + g0 + W[t - 7] + g1) | 0;
        }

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

    var out = new Uint8Array(32);
    var outView = new DataView(out.buffer);
    for (var i = 0; i < 8; i++) outView.setUint32(i * 4, H[i], false);
    return out;
}

// ==========================================
// 3. MOTOR AES-256-CBC PURO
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
for (var i = 0; i < 256; i++) INV_SBOX[SBOX[i]] = i;
var RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];


// ==========================================
// 5b. MOTOR PORTADO DE SOLOLATINO v2.4 (HAR-VALIDADO 2026-12)
// Cookies (voe), base64/hex, compresor SHA-256 reutilizable, PoW ALTCHA
// PBKDF2 (voe), motor AES-128-CBC + resolver vidhigh-embed.com,
// verifyM3u8 (vida del master) y orden por idioma/calidad.
// ==========================================

var SHA256_IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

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

function hexToBytes(hex) {
    var out = new Uint8Array(hex.length >> 1);
    for (var i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
    }
    return out;
}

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

// Idioma bonito: LAT/ESP/SUB -> Latino/Castellano/Subtitulado.
function langPretty(code) {
    var c = String(code || "").toUpperCase();
    if (c === "LAT") return "Latino";
    if (c === "ESP") return "Castellano";
    if (c === "SUB") return "Subtitulado";
    return code ? code : "VO";
}

function langRankOf(stream) {
    var t = stream && stream.title ? stream.title : "";
    if (t.indexOf("(Latino)") !== -1) return 0;
    if (t.indexOf("(Castellano)") !== -1) return 1;
    if (t.indexOf("(Subtitulado)") !== -1) return 2;
    return 3;
}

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
    for (var i = 8; i < 60; i++) {
        var temp = w[i - 1];
        if (i % 8 === 0) {
            temp = (temp << 8) | (temp >>> 24);
            temp = (SBOX[(temp >>> 24) & 0xff] << 24) | (SBOX[(temp >>> 16) & 0xff] << 16) | (SBOX[(temp >>> 8) & 0xff] << 8) | SBOX[temp & 0xff];
            temp ^= RCON[i / 8] << 24;
        } else if (i % 8 === 4) {
            temp = (SBOX[(temp >>> 24) & 0xff] << 24) | (SBOX[(temp >>> 16) & 0xff] << 16) | (SBOX[(temp >>> 8) & 0xff] << 8) | SBOX[temp & 0xff];
        }
        w[i] = (w[i - 8] ^ temp) >>> 0;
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
        for (var c = 0; c < 4; c++) {
            var s0 = state[c * 4], s1 = state[c * 4 + 1], s2 = state[c * 4 + 2], s3 = state[c * 4 + 3];
            state[c * 4 + 0] = gmult(s0, 0x0e) ^ gmult(s1, 0x0b) ^ gmult(s2, 0x0d) ^ gmult(s3, 0x09);
            state[c * 4 + 1] = gmult(s0, 0x09) ^ gmult(s1, 0x0e) ^ gmult(s2, 0x0b) ^ gmult(s3, 0x0d);
            state[c * 4 + 2] = gmult(s0, 0x0d) ^ gmult(s1, 0x09) ^ gmult(s2, 0x0e) ^ gmult(s3, 0x0b);
            state[c * 4 + 3] = gmult(s0, 0x0b) ^ gmult(s1, 0x0d) ^ gmult(s2, 0x09) ^ gmult(s3, 0x0e);
        }
    }
    var t1 = state[13]; state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t1;
    var t = state[2]; state[2] = state[10]; state[10] = t;
    t = state[6]; state[6] = state[14]; state[14] = t;
    var t4 = state[3]; state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t4;
    for (var i = 0; i < 16; i++) state[i] = INV_SBOX[state[i]];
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
        for (var i = decrypted.length - pad; i < decrypted.length; i++) {
            if (decrypted[i] !== pad) return null;
        }
        return utf8BytesToString(decrypted.slice(0, decrypted.length - pad));
    } catch (e) {
        return null;
    }
}

// ==========================================
// 4. DESEMPAQUETADOR MULTI-BLOQUE (DEAN EDWARDS)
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
// 5. DETECCIÓN DINÁMICA DE CALIDAD (REGLA 6)
// ==========================================

var QUALITY_MAPS = {
    vidhide:    { x: "1080p", o: "1080p", h: "1080p", n: "720p", l: "480p" },
    streamwish: { x: "1080p", o: "1080p", h: "1080p", n: "720p", l: "480p" },
    filemoon:   { x: "1080p", o: "1080p", h: "720p", n: "480p", l: "360p" }
};
var QUALITY_ORDER = ["x", "o", "h", "n", "l"];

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

function probeM3u8Quality(m3u8Url, headers) {
    var fastQ = detectQualityFromUrl(m3u8Url);
    if (fastQ) return Promise.resolve(fastQ);

    if (!m3u8Url || m3u8Url.indexOf(".m3u8") === -1) return Promise.resolve("720p");

    if (!HAS_TIMER && tvRemaining() < 25000) {
        // NuvioTV: el probe corre SIN cancelacion JS (no hay timer) y OkHttp tarda
        // hasta 30s en cortar una lectura colgada. Se lanza solo si quedan >= 25s
        // de presupuesto, para que el corte se asiente como maximo a los 50s,
        // con margen frente al kill del runtime (60s). Si no: fast path / "720p".
        logDiag("presupuesto insuficiente para probe m3u8 (" + tvRemaining() + "ms), calidad por defecto");
        return Promise.resolve("720p");
    }

    return fetchWithTimeout(m3u8Url, {
        headers: headers || { "User-Agent": USER_AGENT },
        redirect: "follow"
    }, 2500)
    .then(function(res) {
        if (!res || !res.ok) return "720p";
        return textWithTimeout(res, 2500);
    })
    .then(function(text) {
        if (!text || text.indexOf("#EXT-X-STREAM-INF") === -1) {
            var pathOnly = m3u8Url.split("?")[0];
            if (/(?:^|[^a-z0-9])1080p?(?:[^a-z0-9]|$)/i.test(pathOnly)) return "1080p";
            if (/(?:^|[^a-z0-9])720p?(?:[^a-z0-9]|$)/i.test(pathOnly)) return "720p";
            return "720p";
        }
        var maxW = 0;
        var maxH = 0;
        var resRegex = /RESOLUTION=(\d+)x(\d+)/gi;
        var match;
        while ((match = resRegex.exec(text)) !== null) {
            var w = parseInt(match[1], 10);
            var h = parseInt(match[2], 10);
            if (w > maxW) maxW = w;
            if (h > maxH) maxH = h;
        }

        if (maxW >= 3840 || maxH >= 2160) return "4K";
        if (maxW >= 1920 || maxH >= 1080) return "1080p";
        if (maxW >= 1280 || maxH >= 720) return "720p";
        if (maxW >= 854 || maxH >= 480) return "480p";
        return "720p";
    })
    .catch(function() {
        return "720p";
    });
}

// ==========================================
// 6. RESOLVERS DE STREAMING (PROMISE BASED)
// ==========================================

function resolveVidHide(url, refererUrl) {
    var hostMatch = url.match(/^(https?:\/\/[^/]+)/i);
    var host = hostMatch ? hostMatch[1] : "https://morencius.com";

    return fetchWithTimeout(url, {
        headers: { "User-Agent": USER_AGENT, "Referer": refererUrl || (BASE_URL + "/") },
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

// v2.4: resolver nativo de vidhigh-embed.com (portado de sololatino).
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

function extractStreamWishM3u8(html, originUrl) {
    if (!html) return null;
    var cleanHtml = html.replace(/\\\//g, "/");
    var directMatch = cleanHtml.match(/(?:file|sources|src)\s*:\s*["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                      cleanHtml.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i);
    if (directMatch) return directMatch[1];

    var unpacked = unpackFromHtml(html);
    if (unpacked) {
        // v1.3 (HAR 26-12-19): en la pagina del espejo el unpack revela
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

function resolveStreamWish(url, refererUrl) {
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
        // v1.3: audinifer.com PRIMERO. HAR del usuario del 26-12-19 (repo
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
            headers: { "User-Agent": USER_AGENT, "Referer": refererUrl || (BASE_URL + "/") },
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

function resolveFilemoon(url, refererUrl) {
    return fetchWithTimeout(url, {
        headers: { "User-Agent": USER_AGENT, "Referer": refererUrl || url },
        redirect: "follow"
    }, 2600)
    .then(function(res) {
        if (!res || !res.ok) return null;
        var finalUrl = res.url || url;
        return textWithTimeout(res, 6000).then(function(html) {
            if (!html) return null;
            var streamUrl = null;
            var cleanHtml = html.replace(/\\\//g, "/");
            var directMatch = cleanHtml.match(/(?:file|sources|src)\s*:\s*["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i);
            if (directMatch) streamUrl = directMatch[1];

            if (!streamUrl) {
                var unpacked = unpackFromHtml(html);
                if (unpacked) {
                    var m3u8 = unpacked.match(/["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i) ||
                               unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                    if (m3u8) streamUrl = m3u8[1] || m3u8[0];
                }
            }

            if (streamUrl) {
                var headers = { "User-Agent": USER_AGENT, "Referer": finalUrl };
                return probeM3u8Quality(streamUrl, headers).then(function(q) {
                    return { url: streamUrl, quality: q || "720p", server: "Filemoon", headers: headers };
                });
            }
            return null;
        });
    })
    .catch(function() { return null; });
}

function resolveVoe(embedUrl, langLabel) {
    var jar = [];
    var workerUrl = null;

    // Paso 1: pagina del embed (voe.sx o espejo). Puede traer blob directo,
    // un JS redirect al worker, o ya ser el player.
    return fetchText(embedUrl, BASE_URL + "/", jar).then(function(step1) {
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

function dispatchDirectResolver(item, playerPageUrl) {
    if (!item || !item.url) return Promise.resolve(null);
    var u = item.url.toLowerCase();
    var sName = (item.server || "").toLowerCase();
    var promise = null;

    // v1.2: orden de despacho de sololatino v2.4 (voe -> vidhigh -> streamwish
    // -> vidhide -> filemoon). vidhigh por URL cubre migraciones ya resueltas.
    if (sName.indexOf("voe") !== -1 || u.indexOf("voe.sx") !== -1 || u.indexOf("voeun") !== -1) {
        promise = resolveVoe(item.url, langPretty(item.lang));
    } else if (u.indexOf("vidhigh") !== -1) {
        promise = resolveVidHigh(item.url);
    } else if (
        sName.indexOf("streamwish") !== -1 ||
        u.indexOf("streamwish") !== -1 ||
        u.indexOf("hglink") !== -1 ||
        u.indexOf("hlswish") !== -1 ||
        u.indexOf("hanerix") !== -1 ||
        u.indexOf("flaswish") !== -1 ||
        u.indexOf("vibuxer") !== -1 ||
        u.indexOf("playerwish") !== -1 ||
        u.indexOf("strwish") !== -1 ||
        u.indexOf("hgcloud") !== -1
    ) {
        promise = resolveStreamWish(item.url, playerPageUrl);
    } else if (
        sName.indexOf("vidhide") !== -1 ||
        u.indexOf("vidhide") !== -1 ||
        u.indexOf("morencius") !== -1 ||
        u.indexOf("callistanise") !== -1 ||
        u.indexOf("minochinos") !== -1
    ) {
        promise = resolveVidHide(item.url, playerPageUrl);
    } else if (sName.indexOf("filemoon") !== -1 || u.indexOf("filemoon") !== -1) {
        promise = resolveFilemoon(item.url, playerPageUrl);
    }

    if (promise) {
        return promise.then(function(res) {
            if (res && res.url) {
                return {
                    name: "PelisPedia",
                    title: res.quality + " \u00b7 " + res.server + " (" + langPretty(item.lang) + ")",
                    quality: res.quality,
                    url: res.url,
                    headers: res.headers || { "User-Agent": USER_AGENT, "Referer": item.url },
                    alive: res.alive === undefined ? true : res.alive
                };
            }
            return null;
        });
    }
    return Promise.resolve(null);
}

// ==========================================
// 7. MOTOR DE DESCIFRADO /VIDURL/ (SIN ANUBIS)
// ==========================================

function fetchAndDecryptPlayer(playerUrl, refererUrl) {
    return fetchWithTimeout(playerUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": refererUrl || (BASE_URL + "/") },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
    .then(function(res) {
        if (!res || !res.ok) return [];
        return textWithTimeout(res, 6000);
    })
    .then(function(html) {
        if (!html) return [];

        var dataLinkMatch = html.match(/(?:let|var|const)\s+dataLink\s*=\s*(\[[\s\S]*?\])\s*;/i);
        if (!dataLinkMatch) return [];

        var dataLink = null;
        try {
            dataLink = JSON.parse(dataLinkMatch[1]);
        } catch (e) {
            return [];
        }

        var aesKey = null;

        // Modo 1 (Actual): LINK_CHALLENGE + LINK_SALT directo sin PoW
        var linkChallengeMatch = html.match(/(?:const|let|var)\s+LINK_CHALLENGE\s*=\s*['"]([^'"]+)['"]/i);
        var linkSaltMatch = html.match(/(?:const|let|var)\s+LINK_SALT\s*=\s*['"]([^'"]+)['"]/i);

        if (linkChallengeMatch) {
            var lSalt = linkSaltMatch ? linkSaltMatch[1] : "";
            aesKey = sha256(linkChallengeMatch[1] + lSalt);
        } else {
            // Modo 2 (Fallback): Reto PoW tradicional
            var powChallengeMatch = html.match(/(?:const|let|var)\s+POW_CHALLENGE\s*=\s*['"]([^'"]+)['"]/i);
            var powDifficultyMatch = html.match(/(?:const|let|var)\s+POW_DIFFICULTY\s*=\s*(\d+)/i);
            var powSaltMatch = html.match(/(?:const|let|var)\s+POW_SALT\s*=\s*['"]([^'"]+)['"]/i);
            if (!powChallengeMatch) return [];

            var challenge = powChallengeMatch[1];
            var difficulty = parseInt(powDifficultyMatch ? powDifficultyMatch[1] : "3", 10);
            var pSalt = powSaltMatch ? powSaltMatch[1] : "";

            if (tvRemaining() < 8000) {
                logDiag("presupuesto insuficiente para PoW (" + tvRemaining() + "ms), saltando");
                return [];
            }

            var nonce = solvePoW(challenge, difficulty);
            if (nonce === -1) return [];

            aesKey = sha256(challenge + nonce + pSalt);
        }

        var embeds = [];
        for (var i = 0; i < dataLink.length; i++) {
            var file = dataLink[i];
            var lang = file.video_language === "LAT" ? "LAT" : file.video_language === "ESP" ? "ESP" : "SUB";
            if (file.sortedEmbeds) {
                for (var j = 0; j < file.sortedEmbeds.length; j++) {
                    var embed = file.sortedEmbeds[j];
                    var decryptedUrl = decryptAES(embed.link, aesKey);
                    if (decryptedUrl) {
                        var cleanUrl = decryptedUrl.replace(/`/g, "").trim();
                        embeds.push({ url: cleanUrl, server: embed.servername, lang: lang, playerPageUrl: playerUrl });
                    }
                }
            }
        }
        return embeds;
    })
    .catch(function() { return []; });
}

// ==========================================
// 8. BÚSQUEDA Y EXTRACCIÓN PELISPEDIA
// ==========================================

function searchPelisPedia(query) {
    var searchUrl = BASE_URL + "/search?s=" + encodeURIComponent(query).replace(/%20/g, "+");

    return fetchWithTimeout(searchUrl, { headers: DEFAULT_HEADERS }, NETWORK_TIMEOUT)
        .then(function(res) { return (res && res.ok) ? textWithTimeout(res, 6000) : ""; })
        .then(function(html) {
            var results = [];
            var seen = [];

            var linkRegex = /<a\s+[^>]*href=["']((?:https?:\/\/[^"']*)?\/(?:serie|pelicula|anime)\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
            var match;

            while ((match = linkRegex.exec(html)) !== null) {
                var rawLink = match[1];
                var innerHtml = match[2];
                var fullLink = rawLink.indexOf("http") === 0 ? rawLink : BASE_URL + rawLink;

                if (seen.indexOf(fullLink) !== -1) continue;
                seen.push(fullLink);

                var titleMatch = innerHtml.match(/<h[456][^>]*class=["'][^"']*line-clamp-2[^"']*["'][^>]*>([^<]+)<\/h[456]>/i) ||
                                 innerHtml.match(/alt=["']([^"']+)["']/i) ||
                                 innerHtml.match(/title=["']([^"']+)["']/i);

                var title = titleMatch ? titleMatch[1].trim() : cleanSlug(fullLink);
                results.push({ url: fullLink, title: title });
            }

            return results;
        })
        .catch(function() { return []; });
}

function extractVidUrlsFromHtml(html) {
    var urls = [];
    var iframeRegex = /<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/gi;
    var match;

    while ((match = iframeRegex.exec(html)) !== null) {
        var src = match[1];
        if (src.indexOf("/vidurl/") !== -1) {
            var full = src.indexOf("http") === 0 ? src : (BASE_URL + (src.indexOf("/") === 0 ? src : "/" + src));
            if (urls.indexOf(full) === -1) urls.push(full);
        }
    }
    return urls;
}

// ==========================================
// 9. FUNCIÓN PRINCIPAL EXPORTADA (getStreams)
// ==========================================

function getStreamsInner(tmdbId, mediaType, season, episode) {
    var isMovie = mediaType === "movie";
    var sNum = parseInt(season, 10) || 1;
    var eNum = isMovie ? 1 : (parseInt(episode, 10) || 1);
    var epPadded = padZero(eNum);

    var tmdbUrl = "https://api.themoviedb.org/3/" + (isMovie ? "movie" : "tv") + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&language=es-MX&append_to_response=alternative_titles,external_ids";

    return fetchWithTimeout(tmdbUrl, {}, 2500)
        .then(function(res) {
            if (!res || !res.ok) throw new Error("TMDB HTTP " + (res ? res.status : "null"));
            return jsonWithTimeout(res, 5000);
        })
        .then(function(meta) {
            if (!meta) throw new Error("TMDB JSON vacio");
            var imdbId = meta.imdb_id || (meta.external_ids && meta.external_ids.imdb_id) || "";
            var title = isMovie ? (meta.title || meta.original_title) : (meta.name || meta.original_name);
            var origTitle = isMovie ? meta.original_title : meta.original_name;
            var year = (isMovie ? meta.release_date : meta.first_air_date || "").slice(0, 4);

            logDiag("TMDB ok: '" + (title || "?") + "' (" + year + ") imdb=" + imdbId + " timer=" + HAS_TIMER);

            var titles = [];
            if (title) titles.push(title);
            if (origTitle && origTitle !== title) titles.push(origTitle);

            var altTitles = (meta.alternative_titles && (meta.alternative_titles.results || meta.alternative_titles.titles)) || [];
            for (var i = 0; i < altTitles.length; i++) {
                var alt = altTitles[i].title || "";
                if (alt && titles.indexOf(alt) === -1) {
                    titles.push(alt);
                }
            }

            var queries = [];
            if (title) queries.push(title);
            if (origTitle && origTitle !== title) queries.push(origTitle);

            function trySearch(idx) {
                if (idx >= queries.length) return Promise.resolve([]);
                return searchPelisPedia(queries[idx]).then(function(res) {
                    if (res && res.length > 0) return res;
                    return trySearch(idx + 1);
                });
            }

            return trySearch(0).then(function(candidates) {
                var valid = [];
                for (var c = 0; c < candidates.length; c++) {
                    var cand = candidates[c];
                    var sc = Math.max(scoreSlugCandidate(cand.url, titles, year), scoreSlugCandidate(cand.title, titles, year));
                    if (sc >= 35) {
                        valid.push({ url: cand.url, title: cand.title, score: sc });
                    }
                }

                if (valid.length > 0) {
                    valid.sort(function(a, b) { return b.score - a.score; });
                    var targetItem = valid[0];
                    var pageUrl = targetItem.url;

                    if (!isMovie) {
                        var cleanBase = pageUrl.replace(/\/temporada\/\d+\/capitulo\/\d+/i, "").replace(/\/$/, "");
                        pageUrl = cleanBase + "/temporada/" + sNum + "/capitulo/" + eNum;
                    }

                    return fetchWithTimeout(pageUrl, { headers: DEFAULT_HEADERS }, NETWORK_TIMEOUT)
                        .then(function(res) {
                            // v1.2: si la pagina del episodio falla (404 o cambio
                            // de formato de URL), el fallback a /vidurl/{imdb}-SxEp/
                            // SIEMPRE se dispara con imdbId (el v1.1 lo saltaba y
                            // las series quedaban sin streams).
                            if (!res || !res.ok) {
                                logDiag("pagina de episodio HTTP " + (res ? res.status : "null") + " -> fallback vidurl imdb");
                                var fb0 = [];
                                if (imdbId) {
                                    var directId0 = isMovie ? imdbId : (imdbId + "-" + sNum + "x" + epPadded);
                                    fb0.push(BASE_URL + "/vidurl/" + directId0 + "/");
                                }
                                return { urls: fb0, referer: pageUrl };
                            }
                            return textWithTimeout(res, 6000).then(function(html) {
                                if (!html) html = "";
                                var found = extractVidUrlsFromHtml(html);
                                if (found.length === 0 && imdbId) {
                                    var directId = isMovie ? imdbId : (imdbId + "-" + sNum + "x" + epPadded);
                                    found.push(BASE_URL + "/vidurl/" + directId + "/");
                                }
                                return { urls: found, referer: pageUrl };
                            });
                        });
                } else if (imdbId) {
                    var fallbackId = isMovie ? imdbId : (imdbId + "-" + sNum + "x" + epPadded);
                    return Promise.resolve({
                        urls: [BASE_URL + "/vidurl/" + fallbackId + "/"],
                        referer: BASE_URL + "/"
                    });
                }

                return Promise.resolve({ urls: [], referer: BASE_URL + "/" });
            }).then(function(playerInfo) {
                if (!playerInfo.urls || playerInfo.urls.length === 0) {
                    logDiag("sin paginas /vidurl/ que procesar");
                    return [];
                }
                logDiag("procesando " + playerInfo.urls.length + " pagina(s) /vidurl/ (" + Math.round(tvElapsed()) + "ms)");

                var decryptPromises = playerInfo.urls.map(function(pUrl) {
                    return fetchAndDecryptPlayer(pUrl, playerInfo.referer);
                });

                return Promise.all(decryptPromises).then(function(allResults) {
                    var allEmbeds = [];
                    for (var r = 0; r < allResults.length; r++) {
                        if (Array.isArray(allResults[r])) {
                            allEmbeds = allEmbeds.concat(allResults[r]);
                        }
                    }

                    if (allEmbeds.length === 0) return [];

                    // v1.2: separar voe (gate ALTCHA costoso) del resto; los
                    // principales van en paralelo y voe entra como rescate por
                    // idioma (motor portado de sololatino v2.2/v2.4).
                    var mainEmbeds = [];
                    var voeEmbeds = [];
                    for (var vi = 0; vi < allEmbeds.length; vi++) {
                        var itV = allEmbeds[vi];
                        var isVoe = String(itV.server || "").toLowerCase().indexOf("voe") !== -1 ||
                                    itV.url.toLowerCase().indexOf("voe.") !== -1 ||
                                    itV.url.toLowerCase().indexOf("voeun") !== -1;
                        if (isVoe) voeEmbeds.push(itV);
                        else mainEmbeds.push(itV);
                    }
                    logDiag("resolviendo " + mainEmbeds.length + " embeds principales en paralelo" + (voeEmbeds.length ? " (+" + voeEmbeds.length + " voe en reserva)" : "") + "...");

                    var resolvePromises = mainEmbeds.map(function(item) {
                        var sNameL = (item.server || "?").toLowerCase();
                        return dispatchDirectResolver(item, item.playerPageUrl)
                            .then(function(res) {
                                if (res && res.url) {
                                    logDiag("resolver " + sNameL + " [" + (item.lang || "?") + "] -> " + (res.alive === 2 ? "INCIERTO " : "OK ") + (res.quality || "?") + " (" + Math.round(tvElapsed()) + "ms)");
                                    return res;
                                }
                                logDiag("resolver " + sNameL + " [" + (item.lang || "?") + "] -> SIN resultado (" + Math.round(tvElapsed()) + "ms)");
                                return null;
                            })
                            .catch(function(eR) {
                                logDiag("resolver " + sNameL + " [" + (item.lang || "?") + "] -> EXCEPCION " + (eR && eR.message ? eR.message : ""));
                                return null;
                            });
                    });

                    return Promise.all(resolvePromises).then(function(results) {
                        var streams = [];
                        var seen = [];
                        var order = [];
                        for (var i = 0; i < results.length; i++) {
                            if (results[i] && results[i].url && seen.indexOf(results[i].url) === -1) {
                                seen.push(results[i].url);
                                order.push(results[i].url);
                                streams.push(results[i]);
                            }
                        }

                        // Rescate voe POR IDIOMA: cada idioma sin stream
                        // verificado-vivo se rescata con su embed voe.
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
                            var lg = langPretty(voeEmbeds[fb].lang);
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
                                        var lg2 = langPretty(voeItem.lang);
                                        var yaVivo = false;
                                        for (var z = 0; z < cur.length; z++) {
                                            if (cur[z].alive === true && langNameOf(cur[z]) === lg2) {
                                                yaVivo = true; break;
                                            }
                                        }
                                        if (yaVivo) return cur;
                                        if (tvRemaining() < VOE_MIN_REMAINING_MS) return cur;
                                        return dispatchDirectResolver(voeItem, voeItem.playerPageUrl).then(function(res) {
                                            if (res && res.url && seen.indexOf(res.url) === -1) {
                                                logDiag("rescate voe [" + lg2 + "] -> " + (res.alive === 2 ? "INCIERTO " : "OK ") + (res.quality || "?"));
                                                seen.push(res.url);
                                                order.push(res.url);
                                                cur.push(res);
                                            } else if (!res) {
                                                logDiag("rescate voe [" + lg2 + "] -> SIN resultado");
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
        })
        .catch(function(eStage) {
            logDiag("fallo de etapa: " + (eStage && eStage.message ? eStage.message : eStage));
            return [];
        });
}

// Contrato: getStreams SIEMPRE devuelve una Promesa que resuelve a un Array.
function getStreams(tmdbId, mediaType, season, episode) {
    try {
        START_TS = tvNow();
        logDiag("getStreams tmdbId=" + tmdbId + " type=" + mediaType + " s=" + season + " e=" + episode);
        if (!tmdbId) return Promise.resolve([]);
        return getStreamsInner(tmdbId, mediaType, season, episode);
    } catch (eSync) {
        logDiag("excepcion sincrona: " + (eSync && eSync.message ? eSync.message : eSync));
        return Promise.resolve([]);
    }
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
}
