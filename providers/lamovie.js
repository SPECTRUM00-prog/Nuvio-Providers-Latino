/**
 * Provider: LaMovie (Películas y SERIES en Español Latino y Dual)
 * Motor: FastApi v1 (lamovie.org) + Multi-Resolver (Vimeos con gate pg_challenge, StreamWish, Filemoon)
 * Reglas Hermes: ES5 estricto, 100% Promesas, Zero-Dependencies, Fast Timeout (<= 2800ms)
 *
 * Cambios v2.5 (2026-12-23) - SERIES (HARs lamovie.org del 22-12, Garfield 2026):
 *  1) SOPORTE TV: lamovie.org ya sirve series con el MISMO protocolo wp-api/v1
 *     que las peliculas (HAR 22-41-34): /search?postType=any&q={titulo} trae
 *     posts de type "tvshows" (_id 107696 para Garfield) ->
 *     /single/episodes/list?_id={show}&season={s}&page=1&postsPerPage=100
 *     (posts con season_number/episode_number; con 15 por pagina la temporada
 *     se parte en 2 paginas) -> /player?postId={ep}&demo=0 -> data.embeds[]
 *     con vimeos (embed-{code}.html?tt= firmado) + videoapp.zip/e/tv/{tmdb}/{s}/{e}.
 *  2) MATCH por episode_number (campo de la API) + slug como respaldo, NUNCA
 *     por posicion; si last_page>1 se itera hasta 3 paginas.
 *  3) La resolucion de embeds (dos fases, dedupe por codigo vimeos, health-check
 *     X-XVS-Playback) es IDENTICA a la de peliculas: extraida a
 *     lmResolveEmbedList() y compartida por ambas rutas.
 *  4) TMDB endpoint tv/{id} (name/original_name/first_air_date) para TV;
 *     movie/{id} intacto para peliculas.
 *
 * Cambios v2.4-NUVIOTV (2026-12) - FIX del gate pg_challenge de vimeos.net:
 *  1) CAUSA RAIZ: desde 2026-12 vimeos.net ya NO entrega el player con un GET;
 *     responde un formulario POST (op=embed, file_code, pg_challenge,
 *     pg_credential, pg_context, pg_retry_ticket) que el navegador auto-envia.
 *     El resolver v2.3 (GET solo) recibia ese formulario, no encontraba m3u8 y
 *     devolvía null -> "no hay streams". Afecta a lamovie Y cinecalidad (mismo
 *     servidor de embeds).
 *  2) FLUJO NUEVO: GET -> extraer campos -> POST a la misma URL con
 *     Content-Type: application/x-www-form-urlencoded y Origin: https://{host}
 *     (sin Origin responde 403 "Video authorization unavailable", verificado).
 *     La respuesta trae window.xvsPlayback = XVSPlaybackGuard.create({"url":
 *     "https://sN.vimeos.net/...master.m3u8?...", "credential":"<64hex>"}).
 *  3) HEADER OBLIGATORIO X-XVS-Playback: TODA petición HLS (master, variantes,
 *     segmentos) exige "X-XVS-Playback: <credential>" (verificado: sin el header
 *     -> 403 nginx; con él -> 200 #EXTM3U). El stream se entrega con ese header;
 *     el Referer NO hace falta (CDN no lo valida).
 *  4) CHEQUEO DE SALUD DEL MASTER con el credential (lección sololatino v2.1):
 *     200 #EXTM3U -> vivo, calidad real desde RESOLUTION; 403/502 x2 -> descartado;
 *     timeout x2 -> incierto, se conserva al final.
 *  5) videoapp.zip (wrapper firmado del mismo embed) ahora SE RESUELVE como
 *     respaldo: se extrae el código vimeos del iframe; si ya se resolvió el
 *     embed directo se omite (dedupe por código, dos fases).
 *  6) Runtime v2.3 intacto (HAS_TIMER, presupuesto 45s, timeout en cuerpo,
 *     contrato Array, scoring umbral 35 + anio +20, dispatcher StreamWish/Filemoon).
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://lamovie.org";
var API_BASE = BASE_URL + "/wp-api/v1";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var NETWORK_TIMEOUT = 2800;

var DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "application/json, text/plain, */*",
    "Referer": BASE_URL + "/"
};

var LOG_TAG = "[LaMovie][v2.5]";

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

// ==========================================
// 2. SCORING Y DESEMPAQUETADOR (v2.2 intacto)
// ==========================================

function cleanTitle(str) {
    if (!str) return "";
    var normalized = str;
    try {
        normalized = str.normalize("NFD");
    } catch (e) {}
    return normalized
        .toLowerCase()
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9\s]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function scoreCandidate(itemTitle, targetTitles, targetYear) {
    if (!itemTitle) return 0;
    var cTitle = cleanTitle(itemTitle);
    var score = 0;

    for (var i = 0; i < targetTitles.length; i++) {
        var t = cleanTitle(targetTitles[i]);
        if (!t) continue;

        if (cTitle === t || cTitle.indexOf(t) === 0) {
            score = Math.max(score, 100);
            continue;
        }

        var words = t.split(/\s+/).filter(function(w) { return w.length > 2; });
        var matches = 0;
        for (var j = 0; j < words.length; j++) {
            if (cTitle.indexOf(words[j]) !== -1) {
                matches++;
            }
        }

        if (words.length > 0 && matches > 0) {
            var ratio = (matches / words.length) * 80;
            score = Math.max(score, ratio);
        }
    }

    if (score > 0 && targetYear && cTitle.indexOf(String(targetYear)) !== -1) {
        score += 20;
    }

    return score;
}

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

// ==========================================
// 3. DETECCIÓN DE CALIDAD (v2.2 intacto: mapa propio de vimeos)
// ==========================================

function detectQualityFromUrl(url) {
    if (!url) return null;
    var u = url.toLowerCase();
    if (u.indexOf("vimeos") !== -1) {
        var urlsetMatch = u.match(/[,_]([a-z,]+)[,_]\.urlset/);
        if (urlsetMatch) {
            var tags = urlsetMatch[1].split(",");
            if (tags.indexOf("x") !== -1 || tags.indexOf("o") !== -1) return "1080p";
            if (tags.indexOf("h") !== -1) return "720p";
            if (tags.indexOf("n") !== -1) return "480p";
            if (tags.indexOf("l") !== -1) return "360p";
        }
    }
    if (u.indexOf("4k") !== -1 || u.indexOf("2160") !== -1) return "4K";
    if (u.indexOf("1080") !== -1) return "1080p";
    if (u.indexOf("720") !== -1) return "720p";
    if (u.indexOf("480") !== -1) return "480p";
    return null;
}

// Chequeo de salud del master (lección sololatino v2.1, aplicada al gate X-XVS):
// 200 con playlist -> { alive, quality por RESOLUTION }; 403/502 x2 -> muerto;
// red sin respuesta x2 -> incierto (se conserva al final).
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
            if (res || n > 0) {
                if (n > 0) return { alive: false, quality: null };
                return attempt(n + 1);
            }
            if (n > 0) return { alive: true, uncertain: true, quality: fastQ || "720p" };
            return attempt(n + 1);
        });
    }

    return attempt(0).catch(function() {
        return { alive: true, uncertain: true, quality: fastQ || "720p" };
    });
}

// ==========================================
// 4. RESOLVERS (v2.2 intacto + reescritura playerwish en StreamWish)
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

function vimeosCodeOf(url) {
    var cm = String(url || "").match(/embed-([a-z0-9]+)\.html/i);
    return cm ? cm[1].toLowerCase() : "";
}

function streamKey(s) {
    var u = s && s.url ? String(s.url) : "";
    if (!u) return "";
    if (u.indexOf("/hls2/") !== -1) {
        // .../hls2/pg/03/00000/jxqkpu1eo9nb_,n,h,.urlset -> jxqkpu1eo9nb
        var m = u.match(/\/([a-z0-9]+)_[a-z,]*\.urlset/i);
        if (m) return "v:" + m[1].toLowerCase();
    }
    return u;
}

function resolveVimeos(embedUrl, refererUrl) {
    if (!embedUrl) return Promise.resolve(null);
    var targetUrl = embedUrl;
    if (targetUrl.indexOf("http") !== 0) {
        targetUrl = "https://vimeos.net/embed-" + embedUrl + ".html";
    }
    var ref = refererUrl || BASE_URL + "/";

    // Extraer host para el Origin obligatorio del POST
    var hostMatch = targetUrl.match(/^https:\/\/([^\/~"']+)/i);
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

        // CASO B: player directo (si el gate se retira algún día) - lógica v2.3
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
// del iframe y resolver como embed vimeos normal (v2.4: antes se ignoraba).
function resolveVideoapp(videoappUrl, refererUrl) {
    return fetchWithTimeout(videoappUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": refererUrl || BASE_URL + "/" }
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

function resolveWishEmbed(targetUrl, originalUrl) {
    return fetchWithTimeout(targetUrl, { headers: { "User-Agent": USER_AGENT, "Referer": targetUrl }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res, 3000) : ""; })
        .then(function(html) {
            var direct = html.match(/(?:file|sources|src)\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
            if (direct) {
                return probeM3u8Quality(direct[1], { "User-Agent": USER_AGENT, "Referer": targetUrl }).then(function(q) {
                    return { url: direct[1], quality: q, server: "StreamWish", headers: { "User-Agent": USER_AGENT, "Referer": targetUrl } };
                });
            }
            var unpacked = unpackJS(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) {
                    return probeM3u8Quality(m3u8[0], { "User-Agent": USER_AGENT, "Referer": targetUrl }).then(function(q) {
                        return { url: m3u8[0], quality: q, server: "StreamWish", headers: { "User-Agent": USER_AGENT, "Referer": targetUrl } };
                    });
                }
            }
            return null;
        })
        .catch(function() { return null; });
}

function resolveStreamWish(url) {
    var idMatch = url.match(/\/(?:e|v|f)\/([a-zA-Z0-9]+)/);
    // Leccion jkanime/sololatino: hlswish.com da errores SSL -> playerwish.com.
    var targetUrl = idMatch ? "https://playerwish.com/e/" + idMatch[1] : url;

    return resolveWishEmbed(targetUrl, url).then(function(stream) {
        if (stream) return stream;
        if (targetUrl !== url) {
            logDiag("playerwish sin m3u8, reintentando con la URL original");
            return resolveWishEmbed(url, url);
        }
        return null;
    });
}

function resolveFilemoon(url) {
    return fetchWithTimeout(url, { headers: { "User-Agent": USER_AGENT, "Referer": url }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res, 3000) : ""; })
        .then(function(html) {
            var direct = html.match(/(?:file|sources|src)\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
            if (direct) {
                return probeM3u8Quality(direct[1], { "User-Agent": USER_AGENT, "Referer": url }).then(function(q) {
                    return { url: direct[1], quality: q, server: "Filemoon", headers: { "User-Agent": USER_AGENT, "Referer": url } };
                });
            }
            var unpacked = unpackJS(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) {
                    return probeM3u8Quality(m3u8[0], { "User-Agent": USER_AGENT, "Referer": url }).then(function(q) {
                        return { url: m3u8[0], quality: q, server: "Filemoon", headers: { "User-Agent": USER_AGENT, "Referer": url } };
                    });
                }
            }
            return null;
        })
        .catch(function() { return null; });
}

function dispatchResolver(rawUrl, refererUrl) {
    if (!rawUrl) return Promise.resolve(null);
    var u = rawUrl.toLowerCase();
    if (u.indexOf("videoapp.zip") !== -1) {
        // Wrapper firmado del mismo embed Vimeos -> resolverlo como respaldo.
        return resolveVideoapp(rawUrl, refererUrl);
    }
    if (u.indexOf("vimeos.") !== -1) return resolveVimeos(rawUrl, refererUrl);
    if (u.indexOf("hlswish") !== -1 || u.indexOf("streamwish") !== -1 ||
        u.indexOf("playerwish") !== -1 || u.indexOf("strwish") !== -1 ||
        u.indexOf("flaswish") !== -1 || u.indexOf("hglink") !== -1) {
        return resolveStreamWish(rawUrl);
    }
    if (u.indexOf("filemoon") !== -1) return resolveFilemoon(rawUrl);
    logDiag("embed sin resolver conocido: " + rawUrl);
    return Promise.resolve(null);
}

// ==========================================
// 5. FUNCIÓN PRINCIPAL DE NUVIO (getStreams)
// ==========================================

// ==========================================
// 6. SERIES (wp-api v1, HAR 22-12: Garfield 2026 -> _id 107696)
// ==========================================

// search?postType=any trae peliculas Y series; se filtra type "tvshows".
function lmFindShow(titles, year) {
    var q = cleanTitle(titles[0] || "");
    if (!q) return Promise.resolve(null);
    var url = API_BASE + "/search?postType=any&q=" + encodeURIComponent(q.substring(0, 20)) + "&postsPerPage=20";
    return fetchWithTimeout(url, { headers: DEFAULT_HEADERS }, 2800)
        .then(function(res) {
            if (!res || !res.ok) return null;
            return jsonWithTimeout(res, 3000);
        })
        .then(function(json) {
            var posts = (json && json.data && json.data.posts) || [];
            var best = null, bestScore = 0;
            for (var i = 0; i < posts.length; i++) {
                var post = posts[i];
                if (post.type && post.type !== "tvshows") continue;
                var sc = scoreCandidate(post.title, titles, year);
                if (sc > bestScore) { bestScore = sc; best = post; }
            }
            if (best && bestScore >= 35) {
                logDiag("tv serie: '" + best.title + "' (score " + bestScore + ")");
                return best;
            }
            logDiag("tv: sin serie con score >= 35 (" + posts.length + " posts)");
            return null;
        })
        .catch(function() { return null; });
}

// episodes/list: postsPerPage=100 para no partir la temporada (HAR: 17 eps,
// last_page=2 con 15/pagina); match por episode_number + season_number de la
// API, slug como respaldo, iterando hasta 3 paginas si hiciera falta. El orden
// NO se asume secuencial.
function lmFindEpisodePost(showId, seasonNum, episodeNum, page) {
    var pg = page || 1;
    var url = API_BASE + "/single/episodes/list?_id=" + showId + "&season=" + seasonNum + "&page=" + pg + "&postsPerPage=100";
    return fetchWithTimeout(url, { headers: DEFAULT_HEADERS }, 2800)
        .then(function(res) {
            if (!res || !res.ok) return null;
            return jsonWithTimeout(res, 3000);
        })
        .then(function(json) {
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
                return lmFindEpisodePost(showId, seasonNum, episodeNum, pg + 1);
            }
            return null;
        })
        .catch(function() { return null; });
}

function lmTvStreams(titles, year, seasonNum, episodeNum) {
    return lmFindShow(titles, year).then(function(show) {
        if (!show || !show._id) {
            logDiag("tv: serie no encontrada en lamovie");
            return [];
        }
        return lmFindEpisodePost(show._id, seasonNum, episodeNum, 1).then(function(target) {
            if (!target || !target._id) {
                logDiag("tv: episodio " + seasonNum + "x" + episodeNum + " no encontrado");
                return [];
            }
            logDiag("tv episodio OK: " + target._id + " (" + (target.slug || "?") + ")");
            return fetchWithTimeout(API_BASE + "/player?postId=" + target._id + "&demo=0", { headers: DEFAULT_HEADERS }, 2800)
                .then(function(r) { return r ? jsonWithTimeout(r, 3000) : null; })
                .then(function(playerJson) {
                    var embeds = (playerJson && playerJson.data && playerJson.data.embeds) || [];
                    logDiag("tv ep player: " + embeds.length + " embeds");
                    return lmResolveEmbedList(embeds, "tv");
                });
        });
    });
}

// Resolucion de una lista de embeds del player (peliculas Y series): dos fases
// con dedupe por codigo vimeos (embeds directos primero; videoapp.zip solo si
// su codigo no quedo resuelto), igual que v2.4.
function lmResolveEmbedList(embeds, tag) {
    if (!embeds || embeds.length === 0) {
        logDiag(tag + ": player sin embeds");
        return Promise.resolve([]);
    }

    var tasks = [];
    for (var ei = 0; ei < embeds.length; ei++) {
        var it = embeds[ei];
        if (it && it.url) {
            tasks.push({ url: it.url, lang: it.lang || "Latino" });
        }
    }
    var referer = BASE_URL + "/";

    var seenCodes = [];
    var direct = [];
    var wrapped = [];
    for (var t2 = 0; t2 < tasks.length; t2++) {
        var tk = tasks[t2];
        if (String(tk.url).toLowerCase().indexOf("videoapp.zip") !== -1) {
            wrapped.push(tk);
        } else {
            var c0 = vimeosCodeOf(tk.url);
            if (c0) {
                if (seenCodes.indexOf(c0) !== -1) {
                    logDiag("embed duplicado (" + c0 + "), se omite");
                    continue;
                }
                seenCodes.push(c0);
            }
            direct.push(tk);
        }
    }

    var phase1 = [];
    for (var d2 = 0; d2 < direct.length; d2++) {
        (function(task) {
            phase1.push(
                dispatchResolver(task.url, referer).then(function(stream) {
                    return { stream: stream, lang: task.lang };
                })
            );
        })(direct[d2]);
    }

    return Promise.all(phase1).then(function(results) {
        for (var r2 = 0; r2 < results.length; r2++) {
            if (results[r2] && results[r2].stream && results[r2].stream.url) {
                var k = streamKey(results[r2].stream);
                if (k && k.indexOf("v:") === 0 && seenCodes.indexOf(k.substring(2)) === -1) {
                    seenCodes.push(k.substring(2));
                }
            }
        }

        var chain = Promise.resolve(results);
        for (var w2 = 0; w2 < wrapped.length; w2++) {
            (function(task) {
                chain = chain.then(function(acc) {
                    return dispatchResolver(task.url, referer).then(function(stream) {
                        if (stream && stream.url) {
                            var k2 = streamKey(stream);
                            var c2 = (k2 && k2.indexOf("v:") === 0) ? k2.substring(2) : "";
                            if (c2 && seenCodes.indexOf(c2) !== -1) {
                                logDiag("videoapp repite el embed " + c2 + ", se omite");
                                return acc;
                            }
                            if (c2) seenCodes.push(c2);
                            acc.push({ stream: stream, lang: task.lang });
                        }
                        return acc;
                    });
                });
            })(wrapped[w2]);
        }
        return chain;
    }).then(function(results) {
        var valid = [];
        var seen = [];
        for (var v = 0; v < results.length; v++) {
            var st = results[v] && results[v].stream;
            var lang = results[v] ? results[v].lang : "Latino";
            if (st && st.url && seen.indexOf(st.url) === -1) {
                seen.push(st.url);
                logDiag(tag + " resolver -> OK " + st.quality + " (" + lang + " · " + st.server + ")");
                valid.push({
                    name: "LaMovie",
                    title: st.quality + " · " + lang + " · " + st.server,
                    quality: st.quality,
                    url: st.url,
                    headers: st.headers || {
                        "User-Agent": USER_AGENT,
                        "Referer": BASE_URL + "/"
                    },
                    uncertain: st.uncertain
                });
            }
        }
        logDiag(tag + " total " + valid.length + " streams de " + embeds.length + " embeds (" + Math.round(tvElapsed()) + "ms)");
        return valid;
    });
}

function getStreamsInner(tmdbId, mediaType, seasonNum, episodeNum) {
    var isTv = mediaType === "tv" || mediaType === "series";
    var s = parseInt(seasonNum || 1, 10);
    var e = parseInt(episodeNum || 1, 10);
    var tmdbUrl = "https://api.themoviedb.org/3/" + (isTv ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&language=es-MX&append_to_response=alternative_titles";

    return fetchWithTimeout(tmdbUrl, {}, 2500)
        .then(function(res) {
            if (!res || !res.ok) throw new Error("TMDB Error");
            return jsonWithTimeout(res, 3000);
        })
        .then(function(meta) {
            if (!meta) throw new Error("TMDB JSON vacio");
            var title = isTv ? (meta.name || meta.original_name || "") : (meta.title || meta.original_title || "");
            var origTitle = isTv ? (meta.original_name || "") : (meta.original_title || "");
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

            // ---------- SERIES (v2.5) ----------
            if (isTv) {
                return lmTvStreams(titles, year, s, e);
            }

            // ---------- PELICULAS (flujo v2.4 intacto) ----------
            var searchQuery = cleanTitle(title || origTitle);
            var searchUrl = API_BASE + "/search?q=" + encodeURIComponent(searchQuery);

            return fetchWithTimeout(searchUrl, { headers: DEFAULT_HEADERS }, 2800)
                .then(function(res) {
                    if (!res || !res.ok) return null;
                    return jsonWithTimeout(res, 3000);
                })
                .then(function(searchRes) {
                    var posts = (searchRes && searchRes.data && searchRes.data.posts) || [];
                    if (posts.length === 0) {
                        logDiag("sin posts en la busqueda");
                        return [];
                    }

                    var scored = [];
                    for (var p = 0; p < posts.length; p++) {
                        var post = posts[p];
                        var sc = scoreCandidate(post.title, titles, year);
                        if (sc >= 35) {
                            scored.push({ post: post, score: sc });
                        }
                    }

                    if (scored.length === 0) {
                        logDiag("sin candidatos con score >= 35");
                        return [];
                    }

                    scored.sort(function(a, b) { return b.score - a.score; });
                    var targetPostId = scored[0].post._id;
                    logDiag("post: '" + (scored[0].post.title || "?") + "' (score " + scored[0].score + ", " + posts.length + " posts)");

                    var playerUrl = API_BASE + "/player?postId=" + targetPostId + "&demo=0";

                    return fetchWithTimeout(playerUrl, { headers: DEFAULT_HEADERS }, 2800)
                        .then(function(r) { return r ? jsonWithTimeout(r, 3000) : null; })
                        .then(function(playerJson) {
                            var embeds = (playerJson && playerJson.data && playerJson.data.embeds) || [];
                            return lmResolveEmbedList(embeds, "movie");
                        });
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
