/**
 * Provider: CineCalidad Dual-Site (cinecalidad.org nuevo + cinecalidad.am clásico)
 * Motor Híbrido:
 *   1. Streaming Online Directo: Vimeos HLS (gate pg_challenge + header X-XVS-Playback)
 *   2. Streaming P2P / Torrents: Nuvio Engine (Magnets Dual Latino 1080p / 720p desde .am)
 * Reglas Hermes: ES5 estricto, 100% Promesas, Zero-Dependencies, Fast Timeout (<= 2800ms)
 *
 * Cambios v3.1 (2026-12-23) - SERIES EN .org Y .am (HARs del 22-12, Garfield 2026):
 *  1) FIX org player de episodios: se llamaba con &d=1&s={s} y esa variante
 *     responde SOLO descargas cifradas (1fichier/mediafire/megaup con ?hackstore=,
 *     no reproducibles) -> "0 embeds online". La variante correcta (HAR
 *     cinecalidad.org 22-40-48) es SIN s NI d:
 *     /player?demo=0&parentType=tvshows&postId={id} -> data.embeds[] con
 *     vimeos (embed-{code}.html, Dual 1080p) + videoapp.zip/e/tv/{tmdb}/{s}/{e}.
 *  2) FIX matching de episodio: episodes/list con paginacion por defecto (15)
 *     deja fuera episodios y el orden NO es secuencial (Garfield S1: E1 = _id
 *     78759 aparece DESPUES de E17; el respaldo posicional posts[e-1] tomaba
 *     el post de E3 para un pedido de E1). Ahora: postsPerPage=100 (HAR: los
 *     17 eps en 1 pagina, last_page=1) + match por episode_number/season_number
 *     (campos de la API), slug como respaldo, y si last_page>1 se itera hasta
 *     3 paginas. Respaldo posicional ELIMINADO.
 *  3) SERIES .am: los episodios ya no se enlazan como {slug}-{s}x{e} sino
 *     /ver-el-episodio/tmdb-{tmdbId}-s{s}-e{e}/ (HAR www.cinecalidad.am
 *     22-38-54: tmdb-255834-s1-e1). La pagina de episodio trae el player
 *     dooplay con li[data-option] (vimeos + videoapp, sin btoa: el zopass lo
 *     arma el JS del cliente). Ahora se construye la URL DIRECTA desde el
 *     tmdbId (1 peticion, sin busqueda ni pagina de serie); scrapeEpisodeLink
 *     queda como respaldo y aprende el patron tmdb-{id}-s{s}-e{e}.
 *
 * Cambios v3.0-NUVIOTV (2026-12) - rediseño del sitio y nuevo gate de Vimeos:
 *  1) NUEVO SITIO cinecalidad.org (React SPA + FastAPI wp-api/v1, catálogo más
 *     actualizado; .am sigue vivo pero ya no recibe estrenos). Peliculas:
 *     /single/movies?slug={titulo-limpio}-{anio} (determinista, verificado con
 *     Río 2011 -> rio-2011 y Coraline 2009 -> coraline-y-la-puerta-secreta-2009);
 *     si el slug falla, fallback /search?postType=movies&q={titulo recortado a 16
 *     chars como hace la SPA} con scoring estricto (exacto 120 / prefijo+anio 100 /
 *     todas-las-palabras+anio 110, resto rechazado: "rio" ya no matchea "Terror en
 *     el rio (2025)"). Luego /player?postId={id}&demo=0 -> data.embeds[].
 *  2) FIX CRITICO DEL GATE DE VIMEOS (la causa de "se queda cargando" en
 *     cinecalidad, afecta a .am y .org por igual porque ambos usan vimeos.net):
 *     desde 2026-12 el embed NO devuelve el player directamente; responde con un
 *     formulario POST (op=embed, file_code, pg_challenge, pg_credential,
 *     pg_context, pg_retry_ticket) que el navegador auto-envia. El resolver v2.4
 *     (GET solo) recibia ese formulario, no encontraba m3u8 y devolvia null.
 *     Ahora: GET -> extraer campos -> POST a la misma URL con
 *     Content-Type: application/x-www-form-urlencoded y Origin: https://{host}
 *     (verificado: sin Origin responde 403 "Video authorization unavailable").
 *     La respuesta trae window.xvsPlayback = XVSPlaybackGuard.create({"url":
 *     "https://sN.vimeos.net/...master.m3u8?...", "credential":"<64hex>"}).
 *  3) HEADER OBLIGATORIO X-XVS-Playback (js/xvs-playback-guard-02p.js): TODA
 *     peticion HLS (master, variantes, segmentos) exige el header
 *     "X-XVS-Playback: <credential>". Verificado con curl: master sin el header
 *     -> 403 nginx; con el header -> 200 #EXTM3U (2 variantes RESOLUTION 480/720).
 *     El stream se entrega con headers {"X-XVS-Playback": cred, "User-Agent": UA};
 *     el Referer NO hace falta (CDN no lo valida, verificado).
 *  4) CHEQUEO DE SALUD DEL MASTER con el credential (leccion sololatino v2.1):
 *     200 con #EXTM3U -> vivo, calidad real desde RESOLUTION; 403/502 dos veces ->
 *     stream muerto descartado (antes entregaba URLs muertas y Nuvio quedaba en
 *     "cargando buffer" para siempre); timeout dos veces -> incierto, se conserva
 *     al final. videoapp.zip = wrapper firmado del MISMO embed Vimeos (JWT con
 *     tmdb id verificado) -> se extrae el codigo vimeos del iframe y se resuelve
 *     igual; dedupe por codigo evita resolver el mismo embed dos veces.
 *  5) SERIES: .am sigue siendo la fuente online (ver-serie -> ver-el-episodio ->
 *     vimeos, verificado The Last of Us 1x1). El player de episodios de .org solo
 *     expone descargas con tokens hackstore cifrados (utorrent.com/?hackstore=...)
 *     que no son reproducibles -> se omiten.
 *  6) TORRENTS (.am, solo peliculas): ?download= sigue entregando magnet en la
 *     respuesta (verificado Rio 2011 btih 944f2fa1 1080P-Dual). Se piden solo si
 *     quedan > 8s de presupuesto.
 *  7) Runtime v2.4 intacto: HAS_TIMER (QuickJS sin setTimeout), presupuesto global
 *     45s, timeout tambien sobre el cuerpo, contrato garantizado (getStreams SIEMPRE
 *     resuelve a Array), dedupe final por URL exacta.
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://www.cinecalidad.am";
var ORG_SITE = "https://cinecalidad.org";
var ORG_API = ORG_SITE + "/wp-api/v1";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var NETWORK_TIMEOUT = 2800;

var LOG_TAG = "[CineCalidad][v3.1]";

// ==========================================
// 1. HELPERS DE RED & STRINGS (HERMES / QUICKJS SAFE)
// En NuvioTV (QuickJS) NO existe setTimeout: OkHttp ya corta cada peticion
// (30s connect / 30s read) y el runtime mata el plugin a los 60s.
// ==========================================

var HAS_TIMER = (typeof setTimeout === "function");
var GLOBAL_BUDGET_MS = 45000;
var START_TS = 0;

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

var DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Referer": BASE_URL + "/"
};

var ORG_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "application/json, text/plain, */*",
    "Referer": ORG_SITE + "/"
};

// ==========================================
// 2. NORMALIZACIÓN Y SCORING
// ==========================================

function cleanTitle(str) {
    if (!str) return "";
    var normalized = str;
    try {
        normalized = str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    } catch (e) {}

    return normalized
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/g, " ")
        // el HTML de .am concatena título+año+synopsis sin separador ("Río 22014Es
        // una jungla..."): separar el año pegado a un dígito del título y los
        // dígitos de las letras para tokenizar bien
        .replace(/(\d)(19\d\d|20\d\d)(?!\d)/g, "$1 $2")
        .replace(/(\d)([a-zA-Z])/g, "$1 $2")
        .replace(/([a-zA-Z])(\d)/g, "$1 $2")
        .replace(/\s+/g, " ")
        .trim();
}

function slugifyTitle(str) {
    var c = cleanTitle(str);
    return c.replace(/\s+/g, "-");
}

// Scoring estricto para posts JSON de .org (title incluye "(anio)").
// "rio" NO debe matchear "Terror en el rio (2025)": sin exacto/prefijo se exige anio.
function scoreOrgPost(itemTitle, targetTitles, targetYear) {
    if (!itemTitle) return 0;
    var cTitle = cleanTitle(itemTitle);
    if (!cTitle) return 0;
    var best = 0;

    for (var i = 0; i < targetTitles.length; i++) {
        var t = cleanTitle(targetTitles[i]);
        if (!t) continue;

        if (cTitle === t) return 120;

        if (cTitle.indexOf(t) === 0) {
            // prefijo: exigir que el anio coincida (o que el candidato no traiga otro)
            if (!targetYear || cTitle.indexOf(String(targetYear)) !== -1) {
                best = Math.max(best, 100);
            }
            continue;
        }

        var words = t.split(/\s+/).filter(function(w) { return w.length > 2; });
        if (words.length === 0) continue;
        var matches = 0;
        for (var j = 0; j < words.length; j++) {
            if (cTitle.indexOf(words[j]) !== -1) matches++;
        }
        if (matches === words.length && targetYear && cTitle.indexOf(String(targetYear)) !== -1) {
            best = Math.max(best, 110);
        }
    }
    return best;
}

// ¿Sigue un número de secuela al título dentro de los tokens? ("rio" en
// [ver,pelicula,rio,2] -> sí; "rio" en [rio,2011] -> no, es año)
function hasSequelToken(tokens, t) {
    var parts = t.split(" ");
    var last = parts[parts.length - 1];
    if (!last) return false;
    for (var i = 0; i < tokens.length - 1; i++) {
        if (tokens[i] === last) {
            var nxt = tokens[i + 1];
            if (nxt && /^\d{1,3}$/.test(nxt) && !/^(19|20)\d\d$/.test(nxt)) return true;
        }
    }
    return false;
}

// Detectar secuela: el candidato empieza con el título y le sigue un número
// NO anual (p.ej. objetivo "Rio" -> candidato "Rio 2"). Los años (2011) no cuentan.
function isSequelMismatch(t, cTitle) {
    if (!t || !cTitle || cTitle.indexOf(t) !== 0) return false;
    var rest = cTitle.substring(t.length);
    var m = rest.match(/^\s+(\d{1,3})(\s|$)/);
    if (!m) return false;
    var n = m[1];
    if (/^(19|20)\d\d$/.test(n)) return false;
    return true;
}

// Guard combinado de secuela (tokens de URL/texto + prefijo del innerText)
function isSequelHit(t, urlTokens, textTokens, cleanInnerText) {
    return isSequelMismatch(t, cleanInnerText) ||
           hasSequelToken(urlTokens, t) ||
           hasSequelToken(textTokens, t);
}

// Scoring para anclas HTML de .am (URL + innerText) - versión v3.0 con tokens:
// "rio" ya no matchea "el-dia-rio-de-greg" (indexOf) ni "Rio 2" (secuela);
// las palabras deben aparecer como tokens completos.
function scoreCandidate(candidateUrl, candidateText, targetTitles, targetYear) {
    var cleanUrlText = cleanTitle(candidateUrl.replace(BASE_URL, "").replace(/\//g, " "));
    var cleanInnerText = cleanTitle(candidateText || "");
    var urlTokens = cleanUrlText.split(" ");
    var textTokens = cleanInnerText.split(" ");
    var score = 0;

    for (var i = 0; i < targetTitles.length; i++) {
        var t = cleanTitle(targetTitles[i]);
        if (!t) continue;

        var titleScore = 0;

        if (cleanInnerText === t || cleanUrlText === t) {
            titleScore = 120;
        } else if (cleanInnerText.indexOf(t) === 0 && !isSequelMismatch(t, cleanInnerText)) {
            titleScore = 100;
        } else if (urlTokens.indexOf(t) !== -1 && !isSequelHit(t, urlTokens, textTokens, cleanInnerText)) {
            titleScore = 100;
        } else {
            var words = t.split(/\s+/).filter(function(w) { return w.length > 2; });
            var matches = 0;
            for (var j = 0; j < words.length; j++) {
                if (urlTokens.indexOf(words[j]) !== -1 || textTokens.indexOf(words[j]) !== -1) {
                    matches++;
                }
            }
            if (words.length > 0 && matches === words.length && !isSequelHit(t, urlTokens, textTokens, cleanInnerText)) {
                titleScore = 90;
            } else if (words.length > 1 && matches > 0) {
                titleScore = (matches / words.length) * 60;
            }
        }

        // Si el candidato declara un año distinto al objetivo -> descartar
        // ("Rio 2 (2014)" para "Rio" 2011)
        if (titleScore > 0 && targetYear) {
            var years = (cleanInnerText + " " + cleanUrlText).match(/\b(?:19|20)\d\d\b/g);
            if (years && years.length > 0 && years.indexOf(String(targetYear)) === -1) {
                titleScore = 0;
            }
        }

        score = Math.max(score, titleScore);
    }

    if (score > 0 && targetYear) {
        if (cleanUrlText.indexOf(String(targetYear)) !== -1 || cleanInnerText.indexOf(String(targetYear)) !== -1) {
            score += 20;
        }
    }

    return score;
}

// ==========================================
// 3. DESEMPAQUETADOR Y DETECCIÓN DE CALIDAD
// ==========================================

function unpackJS(packed) {
    try {
        var regex = /eval\(function\(p,a,c,k,e,[r|d]\)\{[\s\S]*?\}\((['"][\s\S]+?['"]),\s*(\d+),\s*(\d+),\s*['"]([\s\S]+?)['"]\.split\('\|'\)/i;
        var match = packed.match(regex);
        if (!match) return null;

        var p = match[1].slice(1, -1);
        var a = match[2];
        var k = match[4];
        var words = k.split("|");
        var radix = parseInt(a, 10);

        var unbase = function(val, base) {
            var chars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
            if (base <= 36) return parseInt(val, base);
            var res = 0;
            for (var i = 0; i < val.length; i++) res = res * base + chars.indexOf(val[i]);
            return res;
        };

        return p.replace(/\b[0-9a-zA-Z]+\b/g, function(token) {
            var idx = unbase(token, radix);
            return words[idx] !== undefined && words[idx] !== "" ? words[idx] : token;
        });
    } catch (e) {
        return null;
    }
}

function detectQualityFromUrl(url) {
    if (!url) return null;
    var clean = url.split("?")[0].toLowerCase();

    if (clean.indexOf(".urlset") !== -1) {
        var urlsetMatch = clean.match(/[_,]([a-z,]+)\.urlset/i);
        if (urlsetMatch) {
            var tags = urlsetMatch[1].split(",");
            if (tags.indexOf("x") !== -1 || tags.indexOf("o") !== -1 || tags.indexOf("fhd") !== -1) return "1080p";
            if (tags.indexOf("h") !== -1 || tags.indexOf("hd") !== -1) return "720p";
            if (tags.indexOf("n") !== -1 || tags.indexOf("sd") !== -1) return "480p";
            if (tags.indexOf("l") !== -1) return "360p";
        }
    }

    if (/(?:[-_./]|^)(?:4k|2160p?)(?:[-_./]|$)/i.test(clean)) return "4K";
    if (/(?:[-_./]|^)(?:1080p?|fhd)(?:[-_./]|$)/i.test(clean)) return "1080p";
    if (/(?:[-_./]|^)(?:720p?)(?:[-_./]|$)/i.test(clean)) return "720p";
    if (/(?:[-_./]|^)(?:480p?)(?:[-_./]|$)/i.test(clean)) return "480p";

    return null;
}

// Chequeo de salud del master (lección sololatino v2.1):
//  - 200 con playlist -> { alive: true,  quality: por RESOLUTION }
//  - status !ok dos veces -> { alive: false } (stream muerto, se descarta)
//  - red sin respuesta dos veces -> { alive: true, uncertain: true } (se conserva al final)
function probeM3u8Health(m3u8Url, headers) {
    var fastQ = detectQualityFromUrl(m3u8Url);

    function attempt(n) {
        return fetchWithTimeout(m3u8Url, {
            headers: headers,
            redirect: "follow"
        }, 2500)
        .then(function(res) {
            if (res && res.ok) {
                return textWithTimeout(res, 2500).then(function(text) {
                    if (!text) return { alive: true, uncertain: true, quality: fastQ || "720p" };
                    if (text.indexOf("#EXTM3U") === -1 && text.indexOf("#EXTINF") === -1) {
                        return { alive: false, quality: null };
                    }

                    var maxH = 0;
                    var resRegex = /RESOLUTION=\d+x(\d+)/gi;
                    var match;
                    while ((match = resRegex.exec(text)) !== null) {
                        var h = parseInt(match[1], 10);
                        if (h > maxH) maxH = h;
                    }
                    var q = fastQ;
                    if (maxH >= 2160) q = "4K";
                    else if (maxH >= 1080) q = "1080p";
                    else if (maxH >= 720) q = "720p";
                    else if (maxH >= 480) q = "480p";
                    else if (!q) q = "720p";
                    return { alive: true, quality: q };
                });
            }
            // !ok: reintentar una vez antes de declarar el nodo muerto
            if (res || n > 0) {
                if (n > 0) return { alive: false, quality: null };
                return attempt(n + 1);
            }
            // res === null: red sin respuesta (timeout/corte). Reintento 1 vez.
            if (n > 0) return { alive: true, uncertain: true, quality: fastQ || "720p" };
            return attempt(n + 1);
        });
    }

    return attempt(0).catch(function() {
        return { alive: true, uncertain: true, quality: fastQ || "720p" };
    });
}

// ==========================================
// 4. RESOLVER VIMEOS v3 (gate pg_challenge + X-XVS-Playback)
// ==========================================

function decodeEntities(str) {
    if (!str) return "";
    return str.replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function extractChallengeFields(html) {
    var fields = [];
    var re = /<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["'][^>]*>/gi;
    var m;
    while ((m = re.exec(html)) !== null) {
        var name = m[1];
        if (name === "op" || name === "file_code" || name.indexOf("pg_") === 0) {
            fields.push({ name: name, value: decodeEntities(m[2]) });
        }
    }
    return fields;
}

function encodeFormBody(fields) {
    var parts = [];
    for (var i = 0; i < fields.length; i++) {
        parts.push(encodeURIComponent(fields[i].name) + "=" + encodeURIComponent(fields[i].value));
    }
    return parts.join("&");
}

function extractXvsGrant(html) {
    // window.xvsPlayback = XVSPlaybackGuard.create({"url":"...master.m3u8?...","credential":"<64hex>",...})
    var credMatch = html.match(/"credential"\s*:\s*"([0-9a-f]{64})"/i);
    var urlMatch = html.match(/"url"\s*:\s*"(https:\/\/[^"]+\.m3u8[^"]*)"/i);
    if (credMatch && urlMatch) {
        return { url: urlMatch[1].replace(/\\/g, ""), credential: credMatch[1] };
    }
    return null;
}

function resolveVimeos(embedUrl, refererUrl) {
    if (!embedUrl) return Promise.resolve(null);
    var targetUrl = embedUrl;
    if (targetUrl.indexOf("http") !== 0) {
        targetUrl = "https://vimeos.net/embed-" + embedUrl + ".html";
    }
    var ref = refererUrl || BASE_URL + "/";

    // Extraer host para el Origin obligatorio del POST
    var hostMatch = targetUrl.match(/^https:\/\/([^\/"']+)/i);
    var origin = hostMatch ? "https://" + hostMatch[1] : "https://vimeos.net";

    return fetchWithTimeout(targetUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": ref, "Accept": "text/html,*/*" }
    }, 2800)
    .then(function(res) { return res ? textWithTimeout(res, 2800) : null; })
    .then(function(html1) {
        if (!html1) return null;

        // CASO A: gate pg_challenge (estado normal desde 2026-12)
        if (html1.indexOf("pg_challenge") !== -1) {
            var fields = extractChallengeFields(html1);
            if (fields.length === 0) {
                logDiag("vimeos: formulario pg sin campos");
                return null;
            }
            return fetchWithTimeout(targetUrl, {
                method: "POST",
                headers: {
                    "User-Agent": USER_AGENT,
                    "Content-Type": "application/x-www-form-urlencoded",
                    "Origin": origin,
                    "Referer": targetUrl,
                    "Accept": "text/html,*/*"
                },
                body: encodeFormBody(fields)
            }, 2800)
            .then(function(res2) { return res2 ? textWithTimeout(res2, 2800) : null; })
            .then(function(html2) {
                if (!html2) {
                    logDiag("vimeos: POST del gate sin respuesta");
                    return null;
                }
                return finishVimeos(html2, ref);
            });
        }

        // CASO B: player directo (si el gate se retira algun dia) - lógica v2.4
        return finishVimeos(html1, ref);
    })
    .catch(function() { return null; });
}

function finishVimeos(html, ref) {
    var grant = extractXvsGrant(html);
    if (grant) {
        var hdrs = { "User-Agent": USER_AGENT, "X-XVS-Playback": grant.credential };
        logDiag("vimeos: grant OK (" + grant.url.substring(0, 60) + "...)");
        return probeM3u8Health(grant.url, hdrs).then(function(health) {
            if (!health.alive) {
                logDiag("vimeos: master muerto (403/502 x2), stream descartado");
                return null;
            }
            return {
                url: grant.url,
                quality: health.quality || "720p",
                server: "Vimeos",
                headers: hdrs,
                uncertain: !!health.uncertain
            };
        });
    }

    // Fallback: m3u8 empaquetado sin grant (player antiguo)
    var streamUrl = null;
    var unpacked = unpackJS(html);
    if (unpacked) {
        var m3u8Match = unpacked.match(/["']([^"']+\.m3u8[^"']*)['"]/i) ||
                        unpacked.match(/(https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)/i);
        if (m3u8Match) streamUrl = m3u8Match[1].replace(/\\/g, "");
    }
    if (!streamUrl) {
        var direct = html.match(/(?:file|sources|src)\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
        if (direct) streamUrl = direct[1].replace(/\\/g, "");
    }

    if (streamUrl) {
        var hdrs2 = { "User-Agent": USER_AGENT, "Referer": "https://vimeos.net/" };
        logDiag("vimeos: m3u8 sin grant (player antiguo)");
        return probeM3u8Health(streamUrl, hdrs2).then(function(health) {
            if (!health.alive) return null;
            return {
                url: streamUrl,
                quality: health.quality || "720p",
                server: "Vimeos",
                headers: hdrs2,
                uncertain: !!health.uncertain
            };
        });
    }

    logDiag("vimeos: ni grant ni m3u8 en la respuesta");
    return Promise.resolve(null);
}

// videoapp.zip = wrapper firmado (JWT) del mismo embed Vimeos: extraer el código
// del iframe y resolver como embed vimeos normal.
function resolveVideoapp(videoappUrl, refererUrl) {
    return fetchWithTimeout(videoappUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": refererUrl || ORG_SITE + "/" }
    }, 2800)
    .then(function(res) { return res ? textWithTimeout(res, 2800) : null; })
    .then(function(html) {
        if (!html) return null;
        var m = html.match(/https:\/\/vimeos[a-z0-9.-]*\.[a-z]{2,6}\/embed-([a-z0-9]+)\.html/i);
        if (!m) {
            logDiag("videoapp: sin embed vimeos en la página");
            return null;
        }
        logDiag("videoapp: código vimeos " + m[1]);
        return resolveVimeos("https://vimeos.net/embed-" + m[1] + ".html", refererUrl);
    })
    .catch(function() { return null; });
}

function dispatchEmbed(rawUrl, refererUrl) {
    if (!rawUrl) return Promise.resolve(null);
    var u = rawUrl.toLowerCase();
    if (u.indexOf("vimeos.") !== -1) return resolveVimeos(rawUrl, refererUrl);
    if (u.indexOf("videoapp.zip") !== -1) return resolveVideoapp(rawUrl, refererUrl);
    logDiag("embed sin resolver conocido: " + rawUrl);
    return Promise.resolve(null);
}

function vimeosCodeOf(url) {
    var cm = String(url || "").match(/embed-([a-z0-9]+)\.html/i);
    return cm ? cm[1].toLowerCase() : "";
}

// Resolución de una lista de embeds en dos fases para no resolver el mismo
// embed dos veces: videoapp.zip envuelve el MISMO embed vimeos que ya viene
// directo en la lista, y solo se descubre tras descargar su página.
//   fase 1: embeds directos (vimeos) en paralelo, dedupe por código
//   fase 2: videoapp.zip en cadena, descartando los códigos ya resueltos
// Cada tarea: { url, lang }. Devuelve [{ stream, lang }].
function resolveEmbedTasks(tasks, refererUrl, tag) {
    var direct = [];
    var wrapped = [];
    for (var i = 0; i < tasks.length; i++) {
        var t = tasks[i];
        if (!t || !t.url) continue;
        if (String(t.url).toLowerCase().indexOf("videoapp.zip") !== -1) wrapped.push(t);
        else direct.push(t);
    }

    var seenCodes = [];
    var phase1 = [];
    for (var d = 0; d < direct.length; d++) {
        (function(task) {
            var code = vimeosCodeOf(task.url);
            if (code) {
                if (seenCodes.indexOf(code) !== -1) {
                    logDiag(tag + ": embed duplicado (" + code + "), se omite");
                    return;
                }
                seenCodes.push(code);
            }
            phase1.push(
                dispatchEmbed(task.url, refererUrl).then(function(stream) {
                    return { stream: stream, lang: task.lang };
                })
            );
        })(direct[d]);
    }

    return Promise.all(phase1).then(function(results) {
        for (var r = 0; r < results.length; r++) {
            if (results[r] && results[r].stream && results[r].stream.url) {
                var k = streamKey(results[r].stream);
                if (k && k.indexOf("v:") === 0) {
                    var code2 = k.substring(2);
                    if (seenCodes.indexOf(code2) === -1) seenCodes.push(code2);
                }
            }
        }

        var chain = Promise.resolve(results);
        for (var w = 0; w < wrapped.length; w++) {
            (function(task) {
                chain = chain.then(function(acc) {
                    return dispatchEmbed(task.url, refererUrl).then(function(stream) {
                        if (stream && stream.url) {
                            var k2 = streamKey(stream);
                            var code3 = (k2 && k2.indexOf("v:") === 0) ? k2.substring(2) : "";
                            if (code3 && seenCodes.indexOf(code3) !== -1) {
                                logDiag(tag + ": videoapp repite el embed " + code3 + ", se omite");
                                return acc;
                            }
                            if (code3) seenCodes.push(code3);
                            acc.push({ stream: stream, lang: task.lang });
                        }
                        return acc;
                    });
                });
            })(wrapped[w]);
        }
        return chain;
    });
}

// =========================================================
// 5. CINECALIDAD.ORG (FastAPI wp-api/v1): búsqueda por slug + player
// =========================================================

function orgGetJson(url) {
    return fetchWithTimeout(url, { headers: ORG_HEADERS }, 2800)
        .then(function(res) {
            if (!res || !res.ok) return null;
            return jsonWithTimeout(res, 2800);
        })
        .catch(function() { return null; });
}

function orgFindPost(titles, year, postType) {
    // 1) Slug determinista con los primeros 2 títulos (título local + original)
    var slugs = [];
    for (var i = 0; i < titles.length && slugs.length < 2; i++) {
        var s = slugifyTitle(titles[i]);
        if (s && slugs.indexOf(s) === -1) slugs.push(s);
    }

    var chain = Promise.resolve(null);
    var used = null;
    for (var k = 0; k < slugs.length; k++) {
        (function(slug) {
            chain = chain.then(function(found) {
                if (found || used) return found;
                var url = ORG_API + "/single/" + postType + "?slug=" + encodeURIComponent(slug + "-" + year) + "&postType=" + postType;
                return orgGetJson(url).then(function(json) {
                    var data = json && json.data;
                    if (data && data._id && data.title) {
                        logDiag("org slug OK: " + slug + "-" + year + " -> " + data._id);
                        used = slug;
                        return data;
                    }
                    logDiag("org slug sin resultado: " + slug + "-" + year);
                    return null;
                });
            });
        })(slugs[k]);
    }

    // 2) Fallback búsqueda (q recortado a 16 chars como hace la SPA) + scoring estricto
    chain = chain.then(function(found) {
        if (found) return found;
        var q = (cleanTitle(titles[0]) || "").substring(0, 16);
        if (!q) return null;
        var url = ORG_API + "/search?postType=" + postType + "&q=" + encodeURIComponent(q) + "&postsPerPage=20";
        return orgGetJson(url).then(function(json) {
            var posts = (json && json.data && json.data.posts) || [];
            if (posts.length === 0) {
                logDiag("org search sin posts");
                return null;
            }
            var best = null, bestScore = 0;
            for (var p = 0; p < posts.length; p++) {
                var sc = scoreOrgPost(posts[p].title, titles, year);
                if (sc > bestScore) { bestScore = sc; best = posts[p]; }
            }
            if (best && bestScore >= 100) {
                logDiag("org search OK: " + best.title + " (score " + bestScore + ")");
                return best;
            }
            logDiag("org search sin candidato >= 100");
            return null;
        });
    });

    return chain;
}

function orgCollectStreams(embeds, refererUrl) {
    if (!embeds || embeds.length === 0) return Promise.resolve([]);

    var tasks = [];
    for (var i = 0; i < embeds.length; i++) {
        var item = embeds[i];
        var url = item && item.url;
        if (!url || url.indexOf("hackstore=") !== -1) continue; // descargas cifradas: no reproducibles
        var lang = (item.lang || "Latino");
        tasks.push({ url: url, lang: lang });
    }

    return resolveEmbedTasks(tasks, refererUrl, "org").then(function(pairs) {
        var valid = [];
        for (var v = 0; v < pairs.length; v++) {
            var st = pairs[v] && pairs[v].stream;
            var l = pairs[v] ? pairs[v].lang : "Latino";
            if (st && st.url) {
                logDiag("org resolver OK " + st.quality + " (" + l + " · " + st.server + ")");
                valid.push({
                    name: "CineCalidad",
                    title: st.quality + " · " + l + " · " + st.server,
                    quality: st.quality,
                    url: st.url,
                    headers: st.headers,
                    uncertain: st.uncertain
                });
            } else {
                logDiag("org resolver SIN resultado (" + l + ")");
            }
        }
        return valid;
    });
}

function orgMovieStreams(titles, year) {
    return orgFindPost(titles, year, "movies").then(function(post) {
        if (!post || !post._id) {
            logDiag("org: sin post de película");
            return [];
        }
        return orgGetJson(ORG_API + "/player?postId=" + post._id + "&demo=0").then(function(json) {
            var data = (json && json.data) || {};
            var embeds = data.embeds || [];
            logDiag("org player: " + embeds.length + " embeds");
            return orgCollectStreams(embeds, ORG_SITE + "/");
        });
    });
}

// Busca el post del episodio en episodes/list. postsPerPage=100 alcanza para
// una temporada entera en 1 pagina (HAR 22-12: 17 eps, last_page=1); si el
// sitio parte la lista, se itera hasta 3 paginas. Match por episode_number
// (campo de la API) porque el orden NO es secuencial (Garfield S1: E1 va
// despues de E17); el slug es respaldo. NUNCA por posicion: posts[e-1] tomaba
// el post de E3 para un pedido de E1.
function orgFindEpisodePost(showId, seasonNum, episodeNum, page) {
    var pg = page || 1;
    var url = ORG_API + "/single/episodes/list?_id=" + showId + "&season=" + seasonNum + "&page=" + pg + "&postsPerPage=100";
    return orgGetJson(url).then(function(json) {
        var data = (json && json.data) || {};
        var posts = data.posts || [];
        var target = null;
        for (var i = 0; i < posts.length; i++) {
            var p = posts[i];
            if (p && parseInt(p.season_number, 10) === seasonNum && parseInt(p.episode_number, 10) === episodeNum) {
                target = p;
                break;
            }
        }
        if (!target) {
            for (var j = 0; j < posts.length; j++) {
                var m = String(posts[j].slug || "").match(/episodio-(\d+)(?:-\d+)?$/);
                if (m && parseInt(m[1], 10) === episodeNum) { target = posts[j]; break; }
            }
        }
        if (target && target._id) return target;
        var pag = data.pagination || {};
        if (pg < (parseInt(pag.last_page, 10) || 1) && pg < 3) {
            return orgFindEpisodePost(showId, seasonNum, episodeNum, pg + 1);
        }
        return null;
    });
}

function orgEpisodeStreams(titles, year, seasonNum, episodeNum) {
    return orgFindPost(titles, year, "tvshows").then(function(post) {
        if (!post || !post._id) {
            logDiag("org: sin post de serie");
            return [];
        }
        return orgFindEpisodePost(post._id, seasonNum, episodeNum, 1).then(function(target) {
            if (!target || !target._id) {
                logDiag("org: episodio " + seasonNum + "x" + episodeNum + " no encontrado");
                return [];
            }
            logDiag("org episodio OK: " + target._id + " (" + (target.slug || "?") + ")");
            // HAR 22-12: el player de episodios SIN s NI d devuelve data.embeds
            // (vimeos + videoapp). Con d=1 responde SOLO descargas cifradas
            // (?hackstore=) y por eso salian "0 embeds online".
            return orgGetJson(ORG_API + "/player?postId=" + target._id + "&demo=0&parentType=tvshows").then(function(json2) {
                var data2 = (json2 && json2.data) || {};
                var embeds = data2.embeds || [];
                logDiag("org ep player: " + embeds.length + " embeds online");
                return orgCollectStreams(embeds, ORG_SITE + "/");
            });
        });
    });
}

// ==========================================
// 6. CINECALIDAD.AM (HTML clásico): embeds + torrents
// ==========================================

function scrapeEpisodeLink(pageHtml, s, e) {
    if (!pageHtml) return null;
    var epRegex = /href=["']([^"']*\/ver-el-episodio\/[^"']*)["']/gi;
    var exactSuffix = "-" + s + "x" + e + "/";
    var em;
    var loose = null;

    while ((em = epRegex.exec(pageHtml)) !== null) {
        var href = em[1].replace(/&amp;/g, "&");

        // Patron nuevo (2026-12): /ver-el-episodio/tmdb-{id}-s{s}-e{e}/
        var mNew = href.match(/tmdb-\d+-s(\d+)-e(\d+)/i);
        if (mNew) {
            if (parseInt(mNew[1], 10) === s && parseInt(mNew[2], 10) === e) return href;
            continue;
        }

        // Patron clasico: {slug}-{s}x{e}/
        var numMatch = href.match(/-(\d+)x(\d+)(?:-\d+)?\/?$/);
        if (!numMatch) continue;
        if (parseInt(numMatch[1], 10) !== s || parseInt(numMatch[2], 10) !== e) continue;

        // Match exacto (sin sufijo de duplicado tipo -1x9-2/)
        if (href.length >= exactSuffix.length && href.slice(href.length - exactSuffix.length) === exactSuffix) {
            return href;
        }
        if (!loose) loose = href;
    }
    return loose;
}

// URL de episodio DIRECTA desde el tmdbId (patron .am desde la migracion
// 2026-12, HAR 22-38-54): /ver-el-episodio/tmdb-{id}-s{s}-e{e}/. Sin busqueda
// ni pagina de serie: 1 peticion. Devuelve null si la pagina no existe o no
// trae player dooplay (playeroptionsul), para que el llamador caiga al flujo
// de busqueda.
function amEpisodePageDirect(tmdbId, s, e) {
    var url = BASE_URL + "/ver-el-episodio/tmdb-" + tmdbId + "-s" + s + "-e" + e + "/";
    return fetchWithTimeout(url, { headers: DEFAULT_HEADERS }, 2800)
        .then(function(res) {
            if (!res || !res.ok) return null;
            return textWithTimeout(res, 2800);
        })
        .then(function(html) {
            if (!html || html.indexOf("playeroptionsul") === -1) return null;
            logDiag("am episodio directo OK: tmdb-" + tmdbId + "-s" + s + "-e" + e);
            return { html: html, referer: url };
        })
        .catch(function() { return null; });
}

function extractStreamsFromPage(pageHtml, refererUrl, allowTorrents) {
    if (!pageHtml) return Promise.resolve([]);

    // 1. Embeds online (vimeos / videoapp) con el nuevo resolver
    var lRegex = /https?:\/\/[a-zA-Z0-9.-]*(?:vimeos|videoapp)\.[a-z]{2,6}\/[^\s"'<>]+/gi;
    var lm;
    var embedUrls = [];
    var tasks = [];

    while ((lm = lRegex.exec(pageHtml)) !== null) {
        var clk = lm[0].replace(/\\/g, "").replace(/&amp;/g, "&");
        if (embedUrls.indexOf(clk) === -1) {
            embedUrls.push(clk);
            tasks.push({ url: clk, lang: "Latino" });
        }
    }

    // 2. Torrents Duales (uTorrent) solo para películas
    var torrentPromises = [];
    if (allowTorrents) {
        var tRegex = /<a[^>]+href=["']([^"']*\?download=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        var tm;
        var candidateTorrents = [];

        while ((tm = tRegex.exec(pageHtml)) !== null) {
            var tHref = tm[1];
            var tText = tm[2].replace(/<[^>]+>/g, "").trim();

            if (tText.toLowerCase().indexOf("utorrent") !== -1 || tText.toLowerCase().indexOf("torrent") !== -1) {
                var tQuality = "1080p";
                if (tText.indexOf("4K") !== -1 || tText.indexOf("2160") !== -1) tQuality = "4K";
                else if (tText.indexOf("1080") !== -1) tQuality = "1080p";
                else if (tText.indexOf("720") !== -1) tQuality = "720p";
                else if (tText.indexOf("DVD") !== -1 || tText.indexOf("480") !== -1) tQuality = "480p";

                var label = tText.replace(/uTorrent/i, "").trim() || "Dual";
                candidateTorrents.push({ url: tHref, label: label, quality: tQuality });
            }
        }

        // Tomar los mejores 2 torrents para mantener tiempo < 2.8s
        var topTorrents = candidateTorrents.slice(0, 2);
        for (var ti = 0; ti < topTorrents.length; ti++) {
            torrentPromises.push(resolveTorrentMagnet(topTorrents[ti], refererUrl));
        }
    }

    // Resolver streams online y torrents en paralelo
    var onlineP = resolveEmbedTasks(tasks, refererUrl, "am").then(function(pairs) {
        var valid = [];
        for (var v = 0; v < pairs.length; v++) {
            var st = pairs[v] && pairs[v].stream;
            if (st && st.url) {
                logDiag("am resolver -> OK " + st.quality);
                valid.push({
                    name: "CineCalidad",
                    title: st.quality + " · Latino · " + st.server,
                    quality: st.quality,
                    url: st.url,
                    headers: st.headers,
                    uncertain: st.uncertain
                });
            } else {
                logDiag("am resolver -> SIN resultado");
            }
        }
        return valid;
    });

    return Promise.all([onlineP, Promise.all(torrentPromises)]).then(function(allResults) {
        var online = allResults[0] || [];
        var torrents = allResults[1] || [];
        var valid = [];
        var seen = [];
        for (var v = 0; v < online.length; v++) {
            if (online[v] && online[v].url) { valid.push(online[v]); seen.push(online[v].url); }
        }
        for (var w = 0; w < torrents.length; w++) {
            if (torrents[w] && torrents[w].url && seen.indexOf(torrents[w].url) === -1) {
                seen.push(torrents[w].url);
                valid.push(torrents[w]);
            }
        }
        logDiag("am total " + valid.length + " streams de " + tasks.length + " embeds + " + torrentPromises.length + " torrents (" + Math.round(tvElapsed()) + "ms)");
        return valid;
    });
}

function resolveTorrentMagnet(tItem, refererUrl) {
    return fetchWithTimeout(tItem.url, {
        headers: { "User-Agent": USER_AGENT, "Referer": refererUrl }
    }, 2500)
    .then(function(res) { return res ? textWithTimeout(res, 2500) : ""; })
    .then(function(html) {
        var magnetMatch = html.match(/magnet:\?xt=urn:btih:[a-zA-Z0-9]+[^"'\s<>]*/i);
        if (magnetMatch) {
            return {
                name: "CineCalidad",
                title: tItem.quality + " · " + tItem.label + " · P2P",
                quality: tItem.quality,
                url: magnetMatch[0],
                headers: {}
            };
        }
        return null;
    })
    .catch(function() { return null; });
}

// Busqueda HTML en .am + resolución de la página objetivo (película o serie).
// Series: primero URL directa tmdb-{id}-s{s}-e{e} (1 peticion, sin busqueda);
// si no existe, el flujo clasico de busqueda + scrape del enlace de episodio.
function amFindPage(titles, year, isTv, seasonNum, episodeNum, tmdbId) {
    if (isTv && tmdbId) {
        return amEpisodePageDirect(tmdbId, seasonNum, episodeNum).then(function(direct) {
            if (direct) return direct;
            return amFindPageSearch(titles, year, isTv, seasonNum, episodeNum);
        });
    }
    return amFindPageSearch(titles, year, isTv, seasonNum, episodeNum);
}

function amFindPageSearch(titles, year, isTv, seasonNum, episodeNum) {
    var searchQuery = cleanTitle(titles[0]);
    var searchUrl = BASE_URL + "/?s=" + encodeURIComponent(searchQuery);

    return fetchWithTimeout(searchUrl, { headers: DEFAULT_HEADERS }, 2800)
        .then(function(res) {
            if (!res || !res.ok) return "";
            return textWithTimeout(res, 2800);
        })
        .then(function(html) {
            if (!html) {
                logDiag("am: búsqueda sin respuesta");
                return null;
            }

            // El mismo href puede aparecer dos veces (ancla solo-imagen con
            // inner vacio + ancla con titulo/anio/synopsis). Agregar el innerText
            // MAS LARGO por href antes de puntuar: la variante vacia pierde el
            // anio y rompe el rechazo por anio (bug "Rio 1" -> rio-2).
            var anchorTexts = {};
            var anchorOrder = [];
            var regex = /<a[^>]+href=["']([^"']*(?:ver-pelicula|ver-serie)\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
            var m;

            while ((m = regex.exec(html)) !== null) {
                var href = m[1];
                var innerText = m[2].replace(/<[^>]+>/g, "").trim();
                if (!anchorTexts[href]) anchorOrder.push(href);
                if (!anchorTexts[href] || innerText.length > anchorTexts[href].length) {
                    anchorTexts[href] = innerText;
                }
            }

            var candidates = [];
            for (var ci = 0; ci < anchorOrder.length; ci++) {
                var candUrl = anchorOrder[ci];
                var candText = anchorTexts[candUrl];
                var sc = scoreCandidate(candUrl, candText, titles, year);
                if (sc >= 35) {
                    candidates.push({ url: candUrl, score: sc });
                }
            }

            if (candidates.length === 0) {
                logDiag("am: sin candidatos en la búsqueda");
                return null;
            }

            candidates.sort(function(a, b) { return b.score - a.score; });
            var targetUrl = candidates[0].url;
            logDiag("am: candidato " + targetUrl + " (score " + candidates[0].score + ", " + candidates.length + " candidatos)");

            if (targetUrl.indexOf("http") !== 0) {
                targetUrl = BASE_URL + (targetUrl.indexOf("/") === 0 ? "" : "/") + targetUrl;
            }

            return fetchWithTimeout(targetUrl, { headers: DEFAULT_HEADERS }, 2800)
                .then(function(r) { return r ? textWithTimeout(r, 2800) : ""; })
                .then(function(pageHtml) {
                    if (!pageHtml) return null;
                    if (!isTv) return { html: pageHtml, referer: targetUrl };

                    // Series: el episodio vive en /ver-el-episodio/{slug}-{s}x{e}/
                    var epUrl = scrapeEpisodeLink(pageHtml, seasonNum, episodeNum);
                    if (!epUrl) {
                        logDiag("am: sin enlace de episodio " + seasonNum + "x" + episodeNum);
                        return { html: pageHtml, referer: targetUrl };
                    }
                    logDiag("am: episodio " + epUrl);
                    return fetchWithTimeout(epUrl, { headers: DEFAULT_HEADERS }, 2800)
                        .then(function(r2) { return r2 ? textWithTimeout(r2, 2800) : ""; })
                        .then(function(epHtml) {
                            return { html: epHtml || pageHtml, referer: epUrl };
                        });
                });
        });
}

// ==========================================
// 7. FUNCIÓN PRINCIPAL DE NUVIO (getStreams)
// ==========================================

// Clave de dedupe: por URL exacta, y para HLS de vimeos por código del archivo
// (el mismo embed resuelto desde .org y .am produce URLs distintas pero el mismo
// código de archivo, p.ej. jxqkpu1eo9nb)
function streamKey(s) {
    var u = s && s.url ? String(s.url) : "";
    if (!u) return "";
    if (u.indexOf("/hls2/") !== -1) {
        // .../hls2/pg/03/00000/jxqkpu1eo9nb_,n,h,.urlset -> jxqkpu1eo9nb
        // .../hls2/pg/00013/9luwprit14lz_,n,h,.urlset    -> 9luwprit14lz
        var m = u.match(/\/([a-z0-9]+)_[a-z,]*\.urlset/i);
        if (m) return "v:" + m[1].toLowerCase();
    }
    return u;
}

function mergeResults(lists) {
    var valid = [];
    var seen = [];
    // Vivos verificados primero, inciertos después, torrents al final
    var rank = function(s) { return (s.url && s.url.indexOf("magnet:") === 0) ? 2 : (s.uncertain ? 1 : 0); };
    var all = [];
    for (var i = 0; i < lists.length; i++) {
        for (var j = 0; j < lists[i].length; j++) all.push(lists[i][j]);
    }
    all.sort(function(a, b) { return rank(a) - rank(b); });
    for (var k = 0; k < all.length; k++) {
        if (all[k] && all[k].url) {
            var key = streamKey(all[k]);
            if (seen.indexOf(key) === -1) {
                seen.push(key);
                valid.push(all[k]);
            }
        }
    }
    return valid;
}

function getStreamsInner(tmdbId, mediaType, seasonNum, episodeNum) {
    var isTv = mediaType === "tv" || mediaType === "series";
    var s = parseInt(seasonNum || 1, 10);
    var e = parseInt(episodeNum || 1, 10);
    var tmdbUrl = "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&language=es-MX&append_to_response=alternative_titles";

    return fetchWithTimeout(tmdbUrl, {}, 2500)
        .then(function(res) {
            if (!res || !res.ok) throw new Error("TMDB Error");
            return jsonWithTimeout(res, 2500);
        })
        .then(function(meta) {
            if (!meta) throw new Error("TMDB JSON vacio");
            var title = isTv ? (meta.name || meta.original_name) : (meta.title || meta.original_title);
            var origTitle = isTv ? meta.original_name : meta.original_title;
            var year = ((isTv ? meta.first_air_date : meta.release_date) || "").substring(0, 4);

            logDiag("TMDB ok: '" + (title || "?") + "' (" + year + ") " + (isTv ? "S" + s + "E" + e : "movie") + " timer=" + HAS_TIMER);

            var titles = [];
            if (title) titles.push(title);
            if (origTitle && origTitle !== title) titles.push(origTitle);

            var altArr = (meta.alternative_titles && (meta.alternative_titles.results || meta.alternative_titles.titles)) || [];
            for (var i = 0; i < altArr.length; i++) {
                if (altArr[i].title && titles.indexOf(altArr[i].title) === -1) {
                    titles.push(altArr[i].title);
                }
            }

            // ---------- PELÍCULAS ----------
            if (!isTv) {
                // 1) cinecalidad.org (catálogo nuevo) -> embeds online
                return orgMovieStreams(titles, year)
                    .then(function(orgStreams) {
                        if (orgStreams.length > 0) {
                            logDiag("org: " + orgStreams.length + " streams online");
                        }
                        // 2) torrents de .am (si el presupuesto lo permite)
                        if (tvRemaining() > 8000) {
                            return amFindPage(titles, year, false, s, e)
                                .then(function(page) {
                                    if (!page || !page.html) return orgStreams;
                                    return extractStreamsFromPage(page.html, page.referer, true)
                                        .then(function(amStreams) {
                                            return mergeResults([orgStreams, amStreams]);
                                        });
                                })
                                .catch(function() { return orgStreams; });
                        }
                        return orgStreams;
                    })
                    .then(function(merged) {
                        if (merged.length > 0) return merged;
                        // 3) último recurso: embeds online de .am (página clásica)
                        return amFindPage(titles, year, false, s, e)
                            .then(function(page) {
                                if (!page || !page.html) return [];
                                return extractStreamsFromPage(page.html, page.referer, false);
                            });
                    });
                // NOTA: .am online solo como último recurso; .org (slug exacto) manda.
            }

            // ---------- SERIES ----------
            // 1) .am: episodio directo tmdb-{id}-s{s}-e{e} (o busqueda clasica)
            return amFindPage(titles, year, true, s, e, tmdbId)
                .then(function(page) {
                    if (page && page.html) {
                        return extractStreamsFromPage(page.html, page.referer, false)
                            .then(function(amStreams) {
                                if (amStreams.length > 0) return amStreams;
                                return [];
                            });
                    }
                    return [];
                })
                .then(function(amStreams) {
                    if (amStreams.length > 0) return amStreams;
                    // 2) .org episodios (hoy solo descargas; se filtran a embeds online)
                    return orgEpisodeStreams(titles, year, s, e);
                });
        })
        .catch(function(eStage) {
            logDiag("fallo de etapa: " + (eStage && eStage.message ? eStage.message : eStage));
            return [];
        });
}

// Contrato: getStreams SIEMPRE devuelve una Promesa que resuelve a un Array.
function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
    try {
        START_TS = tvNow();
        logDiag("getStreams tmdbId=" + tmdbId + " type=" + mediaType + " s=" + seasonNum + " e=" + episodeNum);
        if (!tmdbId) return Promise.resolve([]);
        return getStreamsInner(tmdbId, mediaType, seasonNum, episodeNum);
    } catch (eSync) {
        return Promise.resolve([]);
    }
}

if (typeof module !== "undefined") {
    module.exports = { getStreams: getStreams };
}
