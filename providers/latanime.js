/**
 * Provider: Latanime (Anime en Castellano — catálogo por letra + OK.ru/Dood)
 * Dominio:  https://latanime.org
 * Motor:    100% Cadenas de Promesas (Hermes / QuickJS / NuvioTV Firestick Safe)
 *
 * ARQUITECTURA (reverse verificado en sandbox, 2026-12):
 *  - Latanime publica cada versión de idioma como ENTRADA SEPARADA:
 *      /anime/nana-castellano  (/ver/nana-castellano-episodio-N, 50 eps)
 *      /anime/tougen-anki-s2-castellano, /anime/fool-night-castellano, ...
 *    → el slug del sitio ya resuelve "castellano" sin búsqueda interna.
 *  - /buscar?q= está detrás de Cloudflare (403 para IP de datacenter) → NO se
 *    usa. Descubrimiento del slug (Regla 6), en este orden:
 *      1) Guess directo: normalizeSlug(título TMDB) + "-castellano" (y variantes).
 *      2) Catálogo alfabético: /animes?letra=<X> (SIN Cloudflare, verificado)
 *         con scoring por palabras + bonus castellano (umbral 35).
 *      3) Enriquecimiento AniList (romaji/english) para deducir letras
 *         adicionales cuando el título es-MX/en no coincide con el del sitio.
 *  - Página de episodio: N servidores en <a class="play-video"
 *    data-player="<base64>"> → decodificación base64 local (sin atob, Regla 2).
 *    EXTRACTABLES (sondeados 2026-12 con episodios reales):
 *      ok.ru/videoembed  -> HLS ladder H.264 144p-720p + MP4 directos (PRINCIPAL)
 *      mp4upload.com     -> MP4 directo en el HTML del embed (sin packer, sin CF)
 *      doodstream.com    -> /pass_md5 (patrón TubePelis v1.0; CF solo a DC)
 *      resto             -> resolver genérico (unpacker Dean Edwards + 1 iframe)
 *    NO EXTRAÍBLES (descartados tras sondeo): voe.sx (shell JS 753B),
 *    mixdrop/mxdrop (MDCore.wurl se llena tras JS+timer), hexload (challenge),
 *    savefiles (403), filemoon (SPA vite), embedv (404), lulustream (shell),
 *    playmogo (CF), mega (descarga manual). Byse (POW+AES) excluido de v1:
 *    pendiente de diagnóstico del fallo reportado en TubePelis.
 *  - SERVIDOR PRINCIPAL OK.ru (verificado end-to-end, E1/E20/E47):
 *      embed HTML (41 KB) → decodificar entidades (&quot; &amp; \u0026) →
 *      JSON con "hlsManifestUrl" (master m3u8) + videos mp4 por nombre
 *      (mobile/lowest/low/sd/hd). El master trae por variante
 *      QUALITY=sd ... RESOLUTION=852x480 → mapeo REAL nombre→resolución
 *      (Regla 7). Escalera verificada: 256x144 / 426x240 / 640x360 /
 *      852x480 / 1280x720 — H.264 + AAC, compatible Fire TV 4K (NO AV1).
 *      MP4 directo respondió 206 video/mp4 con Range (probe real).
 *  - SERVIDOR SECUNDARIO DoodStream: extractor /pass_md5 (mismo patrón
 *    verificado en TubePelis v1.0). Dood pone Cloudflare a IP de datacenter
 *    (403 en sandbox) pero responde desde IP residencial (Fire TV) — queda
 *    aislado (.catch -> null) y si falla no afecta a OK.ru (Regla 8).
 *  - filemoon (SPA vite, sin m3u8 en HTML), embedv (404) y lulustream (shell
 *    vacía) NO son extraíbles sin JS → fuera del alcance v1.
 *  - Deadline 10000 ms (Regla 4) acotando SOLO la fase profunda (resolución
 *    de embeds + sondas HLS); la cadena principal nunca se corta por deadline.
 *
 *  ⚠ NuvioTV: cada vez que cambie este archivo hay que SUBIR el campo
 *    "version" de manifest.json (cachea bytecode QuickJS por versión).
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://latanime.org";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var NETWORK_TIMEOUT = 2800;      // Regla 4 (valor JKAnime/Firestick OK)
var GLOBAL_DEADLINE_MS = 10000;  // Regla 4: presupuesto SOLO de la fase profunda
var HLS_PROBE_TIMEOUT = 2500;
var MAX_BODY_CHARS = 1000000;    // Regla 4: tope ~1 MB por respuesta
var DISCOVERY_BUDGET_MS = 9000;  // techo suave de la fase de descubrimiento
var MATCH_THRESHOLD = 35;        // Regla 6: umbral de matching
var CASTELLANO_BONUS = 10;       // el objetivo del provider es doblaje castellano
var MAX_GUESS_SLUGS = 6;
var MAX_LETTERS = 4;

// Escalera canónica de OK.ru (fallback si el master no trae QUALITY/RESOLUTION).
var OK_LADDER = { mobile: 144, lowest: 240, low: 360, sd: 480, hd: 720, full: 1080 };

var DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "es-MX,es;q=0.9,ja;q=0.8,en;q=0.7"
};

// ==========================================
// 1. HELPERS DE RED (capa SoloLatino v1.3 / JKAnime — verificada en NuvioTV)
// ==========================================

// FIX NuvioTV QuickJS (v1.0.1): el runtime de la TV NO expone setTimeout/
// clearTimeout (el móvil Hermes sí). Antes, el setTimeout dentro del executor
// de la Promise lanzaba ReferenceError -> la promesa de timeout quedaba
// rechazada al instante -> Promise.race rechazaba -> TODO fetch devolvía null
// en TV. Con try/catch el timeout local se degrada a no-op y la llamada queda
// protegida por el deadline global (Date.now) y por los timeouts internos del
// puente nativo (OkHttp).
function timerSet(fn, ms) {
    try { return setTimeout(fn, ms); } catch (eT) { return null; }
}

function timerClear(t) {
    try { if (t) clearTimeout(t); } catch (eT) {}
}

function fetchWithTimeout(url, options, timeoutMs) {
    var limit = timeoutMs || NETWORK_TIMEOUT;
    var timer = null;

    var timeoutPromise = new Promise(function (_, reject) {
        timer = timerSet(function () {
            reject(new Error("Timeout " + limit + "ms"));
        }, limit);
    });

    var fetchPromise;
    try {
        fetchPromise = fetch(url, options || {});
    } catch (eSync) {
        timerClear(timer);
        return Promise.resolve(null);
    }

    return Promise.race([fetchPromise, timeoutPromise])
        .then(function (res) {
            timerClear(timer);
            return res;
        })
        .catch(function () {
            timerClear(timer);
            return null;
        });
}

// Regla 4: el body también puede colgarse tras recibir headers HTTP 200.
function bodyWithTimeout(res, method, timeoutMs) {
    var limit = timeoutMs || NETWORK_TIMEOUT;
    return new Promise(function (resolve) {
        var settled = false;
        var timer = timerSet(function () {
            if (!settled) { settled = true; resolve(null); }
        }, limit);
        try {
            res[method]().then(function (data) {
                if (!settled) { settled = true; timerClear(timer); resolve(data); }
            }).catch(function () {
                if (!settled) { settled = true; timerClear(timer); resolve(null); }
            });
        } catch (e) {
            if (!settled) { settled = true; timerClear(timer); resolve(null); }
        }
    });
}

function textWithTimeout(res, timeoutMs) {
    return bodyWithTimeout(res, "text", timeoutMs).then(function (txt) {
        if (typeof txt === "string" && txt.length > MAX_BODY_CHARS) {
            return txt.slice(0, MAX_BODY_CHARS);
        }
        return txt;
    });
}

function jsonWithTimeout(res, timeoutMs) {
    return bodyWithTimeout(res, "json", timeoutMs);
}

function isResOk(res) {
    return !!res && (res.ok === true || (typeof res.status === "number" && res.status >= 200 && res.status < 300));
}

function ctxTimeLeft(ctx) {
    if (!ctx || !ctx.deadline) return 60000;
    return ctx.deadline - Date.now();
}

function discoveryTimeLeft(ctx) {
    if (!ctx || !ctx.start) return DISCOVERY_BUDGET_MS;
    return DISCOVERY_BUDGET_MS - (Date.now() - ctx.start);
}

function toAbsolute(href, base) {
    if (!href) return "";
    var h = String(href).replace(/^\s+|\s+$/g, "");
    if (h.indexOf("https://") === 0 || h.indexOf("http://") === 0) return h;
    if (h.indexOf("//") === 0) return "https:" + h;
    if (h.indexOf("/") === 0) return base + h;
    return base + "/" + h;
}

function hostOf(url) {
    var m = String(url || "").match(/^https?:\/\/([^\/?#]+)/i);
    return m ? m[1].toLowerCase() : "";
}

// ==========================================
// 2. BASE64 ES5 PURO (sin atob — Regla 2)
// ==========================================

var B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function b64Decode(input) {
    try {
        var s = String(input || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
        while (s.length % 4 !== 0) s += "=";
        var out = "";
        var bits = 0, acc = 0;
        for (var i = 0; i < s.length; i++) {
            var ch = s.charAt(i);
            if (ch === "=") break;
            var v = B64_ALPHABET.indexOf(ch);
            if (v < 0) return "";
            acc = (acc << 6) | v;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out += String.fromCharCode((acc >> bits) & 0xff);
            }
        }
        return out;
    } catch (e) {
        return "";
    }
}

// ==========================================
// 3. NORMALIZACIÓN Y SCORING (Regla 6, umbral 35)
// ==========================================

function cleanText(str) {
    if (!str) return "";
    var norm = str;
    try {
        norm = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    } catch (e) { norm = str; }
    return norm.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeSlug(text) {
    return cleanText(text).replace(/\s+/g, "-");
}

// Palabras de relleno típicas de latanime tras el título base.
var FILLER_WORDS = { castellano: 1, latino: 1, sub: 1, espanol: 1, ova: 1, especial: 1, pelicula: 1, movie: 1, serie: 1, temporada: 1 };

function isFillerWord(w) {
    if (FILLER_WORDS[w]) return true;
    if (/^s\d+$/.test(w) || /^temporada\d+$/.test(w)) return true;
    return false;
}

// Score de un slug del catálogo contra los títulos candidatos.
// 100 exacto | 85 prefijo limpio | 70 prefijo + 1 palabra extra | 55 prefijo
// con varias | 60 * solapamiento de palabras. +10 castellano. +25/-15 por
// temporada correcta/incorrecta (s2, temporada 2...). Penalización por año
// distinto (Regla 6).
function scoreSlugAgainst(slug, titles, year, sNum) {
    var cleanS = cleanText(slug);
    if (!cleanS) return 0;
    var slugWords = cleanS.split(/\s+/);
    var score = 0;

    for (var i = 0; i < titles.length; i++) {
        var t = cleanText(titles[i]);
        if (!t || t.length < 2) continue;

        if (cleanS === t) { score = Math.max(score, 100); continue; }

        if (cleanS.indexOf(t + " ") === 0) {
            var rest = cleanS.slice(t.length + 1);
            var restWords = rest.split(/\s+/);
            var extra = 0;
            for (var r = 0; r < restWords.length; r++) {
                if (restWords[r].length > 2 && !isFillerWord(restWords[r])) extra++;
            }
            var base = extra === 0 ? 85 : (extra === 1 ? 70 : 55);
            score = Math.max(score, base);
            continue;
        }

        var words = t.split(/\s+/).filter(function (w) { return w.length > 2; });
        var targetWords = words.length > 0 ? words : t.split(/\s+/);
        var matches = 0;
        for (var j = 0; j < targetWords.length; j++) {
            if (slugWords.indexOf(targetWords[j]) !== -1) matches++;
        }
        if (targetWords.length > 0 && matches > 0) {
            var ratio = (matches / targetWords.length) * 60;
            score = Math.max(score, ratio);
        }
    }

    if (score > 0 && slugWords.indexOf("castellano") !== -1) {
        score += CASTELLANO_BONUS;
    }

    // Desempate por temporada: latanime separa "novia-de-alquiler-s2/3/4".
    if (score > 0 && sNum > 1) {
        var wantS = "s" + sNum;
        var wantT = "temporada" + sNum;
        var hasWant = slugWords.indexOf(wantS) !== -1 || slugWords.indexOf(wantT) !== -1;
        var hasOther = false;
        for (var so = 0; so < slugWords.length; so++) {
            if (/^s\d+$/.test(slugWords[so]) && slugWords[so] !== wantS) hasOther = true;
            if (/^temporada\d+$/.test(slugWords[so]) && slugWords[so] !== wantT) hasOther = true;
        }
        if (hasWant) score += 25;
        else if (hasOther) score -= 15;
    }

    if (score > 0 && year) {
        var targetYear = String(year);
        if (slugWords.indexOf(targetYear) !== -1) {
            score += 10;
        } else {
            for (var y = 0; y < slugWords.length; y++) {
                var wY = slugWords[y];
                if (/^(19|20)\d{2}$/.test(wY) && wY !== targetYear) {
                    score = Math.max(0, score - 25);
                    break;
                }
            }
        }
    }

    return score;
}

function pickBestSlug(slugs, titles, year, sNum) {
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < slugs.length; i++) {
        var s = scoreSlugAgainst(slugs[i], titles, year, sNum);
        if (s > bestScore) {
            bestScore = s;
            best = slugs[i];
        }
    }
    if (best && bestScore >= MATCH_THRESHOLD) return { slug: best, score: bestScore };
    return null;
}

// ==========================================
// 4. TMDB (Regla 6) + ENRIQUECIMIENTO ANILIST (romaji para slugs latanime)
// ==========================================

function tmdbMeta(tmdbIdStr, isMovie) {
    var tmdbUrl = "https://api.themoviedb.org/3/" + (isMovie ? "movie" : "tv") + "/" + tmdbIdStr +
        "?api_key=" + TMDB_API_KEY + "&language=es-MX&append_to_response=alternative_titles";
    return fetchWithTimeout(tmdbUrl, null, 2500)
        .then(function (res) {
            if (!isResOk(res)) return null;
            return jsonWithTimeout(res, 2500);
        })
        .then(function (meta) {
            if (!meta) return null;
            var title = isMovie ? (meta.title || meta.original_title) : (meta.name || meta.original_name);
            var origTitle = isMovie ? meta.original_title : meta.original_name;
            var year = ((isMovie ? meta.release_date : meta.first_air_date) || "").slice(0, 4);

            var titles = [];
            if (title) titles.push(title);
            if (origTitle && titles.indexOf(origTitle) === -1) titles.push(origTitle);

            var altArr = (meta.alternative_titles && meta.alternative_titles.results) || [];
            for (var i = 0; i < altArr.length && i < 5; i++) {
                var altT = altArr[i].title;
                if (altT && titles.indexOf(altT) === -1) titles.push(altT);
            }
            return { titles: titles, year: year, name: title || origTitle || "Anime" };
        })
        .catch(function () { return null; });
}

// AniList da el título romaji ("Nanatsu no Taizai") que es el que usa latanime
// en sus slugs cuando TMDB es-MX trae la traducción ("Los Siete Pecados...").
// Aislado: si falla no pasa nada (Regla 8).
function anilistTitles(query) {
    var q = String(query || "").replace(/["\\]/g, " ").trim();
    if (!q) return Promise.resolve(null);
    var body = '{"query":"query($s:String){Media(search:$s,type:ANIME){title{romaji english native}}}","variables":{"s":"' + q + '"}}';
    return fetchWithTimeout("https://graphql.anilist.co", {
        method: "POST",
        headers: {
            "User-Agent": USER_AGENT,
            "Content-Type": "application/json",
            "Accept": "application/json"
        },
        body: body
    }, 2500)
        .then(function (res) {
            if (!isResOk(res)) return null;
            return jsonWithTimeout(res, 2500);
        })
        .then(function (data) {
            var media = data && data.data && data.data.Media;
            if (!media || !media.title) return null;
            var out = [];
            if (media.title.romaji) out.push(media.title.romaji);
            if (media.title.english && out.indexOf(media.title.english) === -1) out.push(media.title.english);
            return out.length > 0 ? out : null;
        })
        .catch(function () { return null; });
}

// ==========================================
// 5. DESCUBRIMIENTO DEL SLUG (guess directo -> catálogo /animes?letra=)
// ==========================================

function fetchAnimePage(slug) {
    return fetchWithTimeout(BASE_URL + "/anime/" + slug, { headers: DEFAULT_HEADERS, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return "";
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return "";
            // Validación: la ficha real enlaza sus episodios /ver/<slug>-episodio-*
            if (html.indexOf("/ver/" + slug) !== -1 || html.indexOf("/ver/" + slug + "-") !== -1) return html;
            return "";
        })
        .catch(function () { return ""; });
}

function guessSlug(titles, sNum, ctx) {
    var candidates = [];
    for (var i = 0; i < titles.length && candidates.length < MAX_GUESS_SLUGS; i++) {
        var base = normalizeSlug(titles[i]);
        if (!base) continue;
        // Conciencia de temporada: latanime separa temporadas como
        // "tougen-anki-s2-castellano" o "tougen-anki-temporada-2".
        if (sNum > 1) {
            var sCast = base + "-s" + sNum + "-castellano";
            var tCast = base + "-temporada-" + sNum + "-castellano";
            if (candidates.indexOf(sCast) === -1) candidates.push(sCast);
            if (candidates.length >= MAX_GUESS_SLUGS) break;
            if (candidates.indexOf(tCast) === -1) candidates.push(tCast);
            if (candidates.length >= MAX_GUESS_SLUGS) break;
        }
        var cast = base + "-castellano";
        if (candidates.indexOf(cast) === -1) candidates.push(cast);
        if (candidates.length >= MAX_GUESS_SLUGS) break;
        if (candidates.indexOf(base) === -1) candidates.push(base);
    }

    function tryNext(idx) {
        if (idx >= candidates.length) return Promise.resolve(null);
        if (discoveryTimeLeft(ctx) < 2500) return Promise.resolve(null);
        var slug = candidates[idx];
        return fetchAnimePage(slug).then(function (html) {
            if (html) return { slug: slug, page: html };
            return tryNext(idx + 1);
        });
    }
    return tryNext(0);
}

function catalogSlugsFor(letter) {
    return fetchWithTimeout(BASE_URL + "/animes?letra=" + letter, { headers: DEFAULT_HEADERS, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return [];
            var re = /href="https?:\/\/latanime\.org\/anime\/([a-z0-9\-]+)"/gi;
            var m, slugs = [], seen = {};
            while ((m = re.exec(html)) !== null) {
                if (!seen[m[1]]) { seen[m[1]] = 1; slugs.push(m[1]); }
            }
            return slugs;
        })
        .catch(function () { return []; });
}

function findSlugByCatalog(titles, year, sNum, ctx) {
    // Letras candidatas: primeras palabras significativas de cada título.
    // "Una novia de alquiler" aporta U y N (stopword saltada) — necesario
    // porque latanime titula "Novia de alquiler" mientras TMDB es-MX dice
    // "Rent-a-Girlfriend" (el alt MX de TMDB trae la traducción).
    var STOPWORDS = { una: 1, un: 1, el: 1, la: 1, los: 1, las: 1, the: 1, a: 1, an: 1, of: 1, de: 1, del: 1, no: 1 };
    var letters = [];
    for (var i = 0; i < titles.length && letters.length < 8; i++) {
        var words = cleanText(titles[i]).split(/\s+/);
        for (var w = 0; w < words.length && w < 2; w++) {
            var c = words[w].charAt(0);
            if (!c || !/[a-z]/.test(c)) break;
            var up = c.toUpperCase();
            if (letters.indexOf(up) === -1) letters.push(up);
            if (!STOPWORDS[words[w]]) break;
        }
    }

    function tryLetter(idx) {
        if (idx >= letters.length || idx >= MAX_LETTERS) return Promise.resolve(null);
        if (discoveryTimeLeft(ctx) < 2500) return Promise.resolve(null);
        return catalogSlugsFor(letters[idx]).then(function (slugs) {
            if (slugs.length > 0) {
                var hit = pickBestSlug(slugs, titles, year, sNum);
                if (hit) return hit;
            }
            return tryLetter(idx + 1);
        });
    }
    return tryLetter(0);
}

// ==========================================
// 6. PÁGINA DE EPISODIO -> SERVIDORES (data-player base64)
// ==========================================

function episodeServers(slug, eNum) {
    var url = BASE_URL + "/ver/" + slug + "-episodio-" + eNum;
    return fetchWithTimeout(url, { headers: DEFAULT_HEADERS, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return [];
            // Regex tolerante al orden de atributos (verificado en NANA E1/E20/E47).
            var re = /<a[^>]*data-player="([A-Za-z0-9+\/=]{8,300})"[^>]*>([^<]{1,50})</gi;
            var m, servers = [], seen = {};
            while ((m = re.exec(html)) !== null) {
                var dec = b64Decode(m[1]);
                if (dec.indexOf("http") !== 0) continue;
                if (seen[dec]) continue;
                seen[dec] = 1;
                var label = String(m[2] || "").replace(/^\s+|\s+$/g, "").toLowerCase();
                servers.push({ url: dec, label: label });
            }
            return servers;
        })
        .catch(function () { return []; });
}

// ==========================================
// 7. EXTRACTOR OK.RU (cadena verificada probe_nana12 + master Regla 7)
// ==========================================

function decodeOkEntities(html) {
    return String(html)
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\\u0026/g, '&');
}

// Lee el master m3u8 y devuelve { map: {sd:"480p",...}, best: "720p" }.
function probeOkMaster(hlsUrl) {
    return fetchWithTimeout(hlsUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": "https://ok.ru/" },
        redirect: "follow"
    }, HLS_PROBE_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return null;
            return textWithTimeout(res, HLS_PROBE_TIMEOUT);
        })
        .then(function (txt) {
            if (!txt) return null;
            var chunks = txt.split("#EXT-X-STREAM-INF:");
            var map = {};
            var bestH = 0, bestW = 0;
            for (var i = 1; i < chunks.length; i++) {
                var q = (chunks[i].match(/QUALITY=([\w-]+)/i) || [])[1];
                var rm = chunks[i].match(/RESOLUTION=(\d+)x(\d+)/i);
                if (!rm) continue;
                var w = parseInt(rm[1], 10);
                var h = parseInt(rm[2], 10);
                if (q) map[String(q).toLowerCase()] = { w: w, h: h };
                if (w * h > bestW * bestH) { bestW = w; bestH = h; }
            }
            return {
                map: map,
                best: bestH > 0 ? classifyResolution(bestW, bestH) : ""
            };
        })
        .catch(function () { return null; });
}

function okNameToQuality(name, masterInfo) {
    var n = String(name || "").toLowerCase();
    // Regla 7: altura REAL leída del master (QUALITY=sd -> RESOLUTION=852x480).
    if (masterInfo && masterInfo.map && masterInfo.map[n] && masterInfo.map[n].h) {
        return String(masterInfo.map[n].h) + "p";
    }
    if (OK_LADDER[n]) return String(OK_LADDER[n]) + "p";
    return "";
}

// Devuelve streams[] del servidor OK.ru — aislado (nunca rechaza).
function resolveOkru(embedUrl, ctx) {
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Accept": "text/html,*/*;q=0.8" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return [];
            var b = decodeOkEntities(html);
            var hls = (b.match(/"hlsManifestUrl":"([^"]+)"/) || [])[1] || "";
            if (hls.indexOf("//") === 0) hls = "https:" + hls;
            if (hls.indexOf("https://") !== 0) return [];

            var vids = [];
            var vre = /"name":"([^"]{1,20})","url":"([^"]+)"/g;
            var vm;
            while ((vm = vre.exec(b)) !== null && vids.length < 8) {
                var u = vm[2];
                if (u.indexOf("//") === 0) u = "https:" + u;
                if (u.indexOf("https://") === 0) vids.push({ name: vm[1], url: u });
            }
            if (vids.length === 0) {
                vre = /"url":"([^"]+)","name":"([^"]{1,20})"/g;
                while ((vm = vre.exec(b)) !== null && vids.length < 8) {
                    var u2 = vm[1];
                    if (u2.indexOf("//") === 0) u2 = "https:" + u2;
                    if (u2.indexOf("https://") === 0) vids.push({ name: vm[2], url: u2 });
                }
            }

            return probeOkMaster(hls).then(function (masterInfo) {
                var streams = [];
                // 1) HLS master adaptativo (calidad real del mayor RESOLUTION).
                streams.push({
                    kind: "hls",
                    url: hls,
                    quality: (masterInfo && masterInfo.best) || "720p",
                    label: "OK.ru HLS",
                    referer: "https://ok.ru/"
                });
                // 2) MP4 directos de las 2 mejores pistas con nombre conocido.
                var wantNames = ["hd", "sd", "full", "low"];
                for (var wi = 0; wi < wantNames.length; wi++) {
                    for (var vi = 0; vi < vids.length; vi++) {
                        if (String(vids[vi].name).toLowerCase() !== wantNames[wi]) continue;
                        var qual = okNameToQuality(vids[vi].name, masterInfo);
                        if (!qual) break;
                        streams.push({
                            kind: "mp4",
                            url: vids[vi].url,
                            quality: qual,
                            label: "OK.ru MP4",
                            referer: "https://ok.ru/"
                        });
                        break;
                    }
                    if (streams.length >= 3) break; // master + 2 mp4 máximo
                }
                return streams;
            });
        })
        .catch(function () { return []; });
}

// ==========================================
// 8. EXTRACTOR DOODSTREAM (patrón /pass_md5 verificado en TubePelis v1.0)
//    CF de dood bloquea IP de datacenter; desde Fire TV (IP residencial)
//    responde. Aislado: si falla, OK.ru ya cubrió el episodio.
// ==========================================

function randomToken(len) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    var s = "";
    for (var i = 0; i < len; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
}

function resolveDood(embedUrl, ctx) {
    if (ctxTimeLeft(ctx) < 2500) return Promise.resolve([]);
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Accept": "text/html,*/*;q=0.8" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            var pageUrl = res.url || embedUrl;
            return textWithTimeout(res).then(function (html) {
                if (!html) return [];
                var m = html.match(/pass_md5["']?\s*[:,=]\s*["'](\/pass_md5\/[a-z0-9]+)["']/i) ||
                        html.match(/(["'])(\/pass_md5\/[a-z0-9]+)\1/i);
                if (!m) return [];
                var host = hostOf(pageUrl);
                if (!host) return [];
                var md5Url = "https://" + host + m[2];
                if (md5Url.indexOf("/pass_md5/") === -1) return [];
                return fetchWithTimeout(md5Url, {
                    headers: { "User-Agent": USER_AGENT, "Referer": pageUrl },
                    redirect: "follow"
                }, NETWORK_TIMEOUT)
                    .then(function (r2) {
                        if (!isResOk(r2)) return [];
                        return textWithTimeout(r2).then(function (body) {
                            if (!body || body.indexOf("http") !== 0) return [];
                            var tok = randomToken(10);
                            return [{
                                kind: "mp4",
                                url: body + "?token=" + tok + "&expiry=" + tok,
                                quality: "Auto",
                                label: "DoodStream",
                                referer: pageUrl
                            }];
                        });
                    });
            });
        })
        .catch(function () { return []; });
}

// ==========================================
// 9. EXTRACTOR MP4UPLOAD (mp4 directo en el HTML del embed — sondeado 2026-12)
//    El embed (16 KB) trae la URL final del CDN (a1/a2/a3.mp4upload.com:183)
//    sin packer ni Cloudflare. Verificado con 2 episodios reales de latanime.
// ==========================================

function resolveMp4Upload(embedUrl, ctx) {
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Accept": "text/html,*/*;q=0.8" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            var pageUrl = res.url || embedUrl;
            return textWithTimeout(res).then(function (html) {
                if (!html) return [];
                // El URL del CDN aparece ENTRE COMILLAS en el player:
                //   "https://a3.mp4upload.com:183/d/<hash>/video.mp4"
                // (anclar por comillas evita el falso ".mp4" de "mp4upload.com").
                var m = html.match(/["'](https?:\/\/[^"'\s]+\.mp4)["']/i);
                if (!m) {
                    // fallback sin comillas: .mp4 NO seguido de alfanumérico
                    m = html.match(/https?:\/\/[^"'\s]+\.mp4(?![a-z0-9])/i);
                    if (m) m = [m[0]];
                }
                if (!m) return [];
                var u = m[1] || m[0];
                if (u.indexOf("http") !== 0) return [];
                return [{
                    kind: "mp4",
                    url: u,
                    quality: "Auto",
                    label: "MP4Upload",
                    referer: pageUrl
                }];
            });
        })
        .catch(function () { return []; });
}

// ==========================================
// 10. RESOLVER GENÉRICO (unpacker Dean Edwards ES5 + 1 salto de iframe)
//     Último recurso para hosts nuevos; aislado y acotado por deadline.
// ==========================================

function unescapePayload(raw) {
    return String(raw || "").replace(/\\(.)/g, "$1");
}

function decToken(c, a) {
    var s = "";
    var n = c;
    while (n > 0) {
        var r = n % a;
        s = (r > 35 ? String.fromCharCode(r + 29) : r.toString(36)) + s;
        n = Math.floor(n / a);
    }
    return s === "" ? "0" : s;
}

function unpackOne(payloadRaw, base, count, keysRaw) {
    try {
        var payload = unescapePayload(payloadRaw);
        var keys = unescapePayload(keysRaw).split("|");
        var out = payload;
        for (var i = count - 1; i >= 0; i--) {
            var tok = decToken(i, base);
            if (!tok) continue;
            var rep = (typeof keys[i] === "string" && keys[i] !== "") ? keys[i] : tok;
            if (rep === tok) continue;
            var re = new RegExp("\\b" + tok + "\\b", "g");
            out = out.replace(re, function () { return rep; });
        }
        return out;
    } catch (e) {
        return "";
    }
}

function extractPackedArgs(src, fromPos) {
    try {
        var seg = String(src).slice(fromPos, fromPos + 300000);
        var qi = -1;
        for (var i = 0; i < seg.length && i < 200; i++) {
            var ch = seg.charAt(i);
            if (ch === "'" || ch === '"') { qi = i; break; }
            if (ch === ")") return null;
        }
        if (qi < 0) return null;
        seg = seg.slice(qi);
        var q = seg.charAt(0);
        var cls = "[\\\\" + q + "]";
        var reStr = "^" + q + "((?:\\\\.|" + cls + ")*)" + q +
            "\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*" + q +
            "((?:\\\\.|" + cls + ")*)" + q;
        var m = seg.match(new RegExp(reStr));
        if (!m) return null;
        var base = parseInt(m[2], 10);
        var count = parseInt(m[3], 10);
        if (!isFinite(base) || !isFinite(count) || base < 2 || base > 64 || count < 1 || count > 5000) return null;
        return { payload: m[1], base: base, count: count, keys: m[4] };
    } catch (e) {
        return null;
    }
}

function unpackAll(html) {
    var out = [];
    var marker = "eval(function(p,a,c,k,e,";
    var pos = 0;
    var guard = 0;
    try {
        while (guard < 6) {
            guard++;
            var s = html.indexOf(marker, pos);
            if (s === -1) break;
            var open = html.indexOf("}(", s);
            if (open === -1) break;
            var argsStart = open + 2;
            pos = argsStart;
            var args = extractPackedArgs(html, argsStart);
            if (args) {
                var un = unpackOne(args.payload, args.base, args.count, args.keys);
                if (un) out.push(un);
            }
        }
    } catch (e) {}
    return out.join("\n");
}

function extractStreamFromHtml(html, pageUrl) {
    if (!html || !pageUrl) return null;
    if (/Just a moment\.\.\.|challenge-platform|__cf_chl/i.test(html)) return null;
    var hay = html + "\n" + unpackAll(html);
    var urls = [];
    var m;
    var re = /(?:file|source)\s*[:=]\s*["']([^"'\s]{12,500})["']/gi;
    while ((m = re.exec(hay)) !== null && urls.length < 24) {
        var u = m[1];
        if (u.charAt(0) === "#" || u.indexOf("data:") === 0) continue;
        if (/\.(m3u8|mp4)(\?|#|$)/i.test(u) || u.indexOf(".m3u8") !== -1) urls.push(u);
    }
    if (urls.length === 0) {
        var re2 = /["']((?:https?:)?\/\/[^"'\s]{12,500})["']/gi;
        while ((m = re2.exec(hay)) !== null && urls.length < 24) {
            var u2 = m[1];
            if (/\.(m3u8|mp4)(\?|#|$)/i.test(u2)) urls.push(u2);
        }
    }
    for (var h = 0; h < urls.length; h++) {
        if (/\.m3u8(\?|#|$)/i.test(urls[h]) || urls[h].indexOf(".m3u8") !== -1) {
            var a = urls[h].indexOf("//") === 0 ? "https:" + urls[h] : urls[h];
            if (a.indexOf("/") === 0) a = toAbsolute(a, pageUrl);
            return { url: a, kind: "hls" };
        }
    }
    for (var j = 0; j < urls.length; j++) {
        if (/\.mp4(\?|#|$)/i.test(urls[j])) {
            var b2 = urls[j].indexOf("//") === 0 ? "https:" + urls[j] : urls[j];
            if (b2.indexOf("/") === 0) b2 = toAbsolute(b2, pageUrl);
            return { url: b2, kind: "mp4" };
        }
    }
    return null;
}

function resolveGenericEmbed(embedUrl, referer, ctx) {
    if (ctxTimeLeft(ctx) < 3000) return Promise.resolve([]);
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": referer || BASE_URL + "/", "Accept": "text/html,*/*;q=0.8" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            var pageUrl = res.url || embedUrl;
            return textWithTimeout(res).then(function (html) {
                var hit = extractStreamFromHtml(html, pageUrl);
                if (hit) return [{
                    kind: hit.kind,
                    url: hit.url,
                    quality: "Auto",
                    label: "Directo " + hostOf(embedUrl),
                    referer: pageUrl
                }];
                return [];
                // (1 salto de iframe omitido en v1: presupuesto corto y los
                // hosts restantes del sitio son shells JS sin contenido.)
            });
        })
        .catch(function () { return []; });
}

// ==========================================
// 11. CALIDAD (Regla 7)
// ==========================================

function classifyResolution(w, h) {
    if (w >= 3840 || h >= 2160) return "4K";
    if (w >= 1920 || h >= 1080) return "1080p";
    if (w >= 1280 || h >= 720) return "720p";
    if (w >= 854 || h >= 480) return "480p";
    if (w > 0 || h > 0) return "Auto";
    return "Auto";
}

// ==========================================
// 12. FUNCIÓN PRINCIPAL EXPORTADA (getStreams)
// ==========================================

function getStreams(tmdbId, mediaType, season, episode) {
    // Latanime v1.1: SOLO series de anime (su catálogo /animes es episódico).
    var eParsed = parseInt(episode, 10);
    var eNum = isNaN(eParsed) || eParsed < 1 ? 1 : eParsed;
    var sParsed = parseInt(season, 10);
    var sNum = isNaN(sParsed) || sParsed < 1 ? 1 : sParsed;

    var tmdbIdStr = String(tmdbId === undefined || tmdbId === null ? "" : tmdbId).replace(/[^0-9]/g, "");
    if (!tmdbIdStr) return Promise.resolve([]);

    var ctx = { start: Date.now(), deadline: 0, probes: 0 };

    return tmdbMeta(tmdbIdStr, false).then(function (meta) {
        var titles = meta ? meta.titles : [];
        var year = meta ? meta.year : "";
        var name = meta ? meta.name : "Anime";
        if (titles.length === 0) titles = [""];

        function afterSlug(found) {
            if (!found) return [];
            var slug = found.slug;

            return episodeServers(slug, eNum).then(function (servers) {
                if (servers.length === 0) return [];

                // Clasificar servidores por familia (verificados en el sitio).
                var okru = [], mp4up = [], dood = [], generic = [];
                for (var i = 0; i < servers.length; i++) {
                    var u = servers[i].url;
                    var h = hostOf(u);
                    if (h.indexOf("ok.ru") !== -1 || h.indexOf("okcdn") !== -1) okru.push(u);
                    else if (h.indexOf("mp4upload") !== -1) mp4up.push(u);
                    else if (/dood/i.test(h) || /dood/i.test(u)) dood.push(u);
                    else if (/mega\.nz|playmogo|voe\.sx|mixdrop|mxdrop|hexload|savefiles|filemoon|luluvdoo|lulustream|embedv|listeamed/i.test(h)) {
                        // Familias no extraíbles sin JS o con challenge (sondeadas).
                    } else if (generic.length < 1) {
                        generic.push(u);
                    }
                }

                // Deadline SOLO para la fase profunda (resolución de embeds).
                ctx.deadline = Date.now() + GLOBAL_DEADLINE_MS;

                var results = [];
                var seenUrls = [];

                function pushStreams(streams, epLabel) {
                    for (var k = 0; k < streams.length; k++) {
                        var st = streams[k];
                        if (!st.url || seenUrls.indexOf(st.url) !== -1) continue;
                        seenUrls.push(st.url);
                        var isMp4 = st.kind === "mp4";
                        results.push({
                            name: "Latanime",
                            title: (st.quality || "Auto") + " · " + st.label +
                                (isMp4 ? " (MP4)" : "") + " · " + name + epLabel,
                            quality: st.quality || "Auto",
                            url: st.url,
                            headers: {
                                "User-Agent": USER_AGENT,
                                "Referer": st.referer || (hostOf(st.url) ? "https://" + hostOf(st.url) + "/" : BASE_URL + "/")
                            }
                        });
                    }
                }

                var epLabel = " · T" + sNum + "E" + eNum;

                // Orden: OK.ru (verificado, calidad real) -> MP4Upload -> Dood
                // -> genérico. Cada uno aislado (Regla 8).
                return resolveOkru(okru[0], ctx)
                    .then(function (okStreams) {
                        pushStreams(okStreams || [], epLabel);
                        return resolveMp4Upload(mp4up[0], ctx);
                    })
                    .then(function (mp4upStreams) {
                        pushStreams(mp4upStreams || [], epLabel);
                        return resolveDood(dood[0], ctx);
                    })
                    .then(function (doodStreams) {
                        pushStreams(doodStreams || [], epLabel);
                        return resolveGenericEmbed(generic[0], BASE_URL + "/", ctx);
                    })
                    .then(function (genStreams) {
                        pushStreams(genStreams || [], epLabel);
                        return results;
                    })
                    .catch(function () { return results; });
            });
        }

        // 1) Guess directo del slug (rápido, 1-2 requests en el caso típico).
        return guessSlug(titles, sNum, ctx)
            .then(function (hit) {
                if (hit) return { slug: hit.slug };
                // 2) Enriquecimiento AniList -> más títulos -> letras de catálogo.
                //    Los títulos AniList VAN PRIMERO: su romaji es el que latanime
                //    usa en slugs ("Nanatsu no Taizai") cuando TMDB es-MX trae la
                //    traducción ("Los Siete Pecados Capitales").
                return anilistTitles(titles[0]).then(function (ani) {
                    var allTitles = (ani || []).concat(titles);
                    return findSlugByCatalog(allTitles, year, sNum, ctx).then(function (hit2) {
                        return hit2 ? { slug: hit2.slug } : null;
                    });
                });
            })
            .then(afterSlug)
            .catch(function () { return []; });
    });
}

// Forma de export idéntica a JKAnime/SoloLatino (verificada en NuvioTV).
if (typeof module !== "undefined") {
    module.exports = { getStreams: getStreams };
}
