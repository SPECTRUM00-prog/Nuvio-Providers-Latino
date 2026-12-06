/**
 * Provider: AnimeJara (Anime Series y Películas en Sub, Latino y Castellano)
 * Motor: Multi-Catálogo Universal (TMDB, Cinemeta y Kitsu Safe)
 * Versión Oficial Restaurada: Basada en la arquitectura del 14 de Octubre (Probada en NuvioTV / Firestick)
 * Reglas Hermes: ES5 estricto, Zero-Dependencies, clearTimeout seguro (sin AbortController).
 * v1.0.1 (2026-12): fix NuvioTV QuickJS sin setTimeout (timerSet/timerClear con
 * degradación, mismo resultado que el guard HAS_TIMER del resto de providers)
 * + guard defensivo en normalize. Listo para reactivación cuando el sitio vuelva.
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://animejara.com";
var AJAX_URL = BASE_URL + "/wp-admin/admin-ajax.php";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var NETWORK_TIMEOUT = 2800;

var DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Referer": BASE_URL + "/"
};

// ==========================================
// 1. HELPERS DE RED & TIMEOUT (HERMES / QUICKJS / NUVIOTV SAFE)
// ==========================================

// FIX NuvioTV QuickJS (v1.0.1): el runtime de la TV NO expone setTimeout/
// clearTimeout (Hermes móvil sí). Antes, el setTimeout dentro del executor
// de la Promise lanzaba ReferenceError -> promesa rechazada al instante ->
// Promise.race rechazaba -> TODO fetch devolvía null en TV. Con try/catch el
// timeout local se degrada a no-op (mismo patrón HAS_TIMER de los otros 9
// providers); protegen el deadline y los timeouts del puente nativo OkHttp.
function timerSet(fn, ms) {
    try { return setTimeout(fn, ms); } catch (eT) { return null; }
}

function timerClear(t) {
    try { if (t) clearTimeout(t); } catch (eT) {}
}

// Regla 4: el body también puede colgarse tras recibir headers HTTP 200.
var MAX_BODY_CHARS = 1000000;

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
        if (typeof txt === "string" && txt.length > MAX_BODY_CHARS) return txt.slice(0, MAX_BODY_CHARS);
        return txt;
    });
}

function jsonWithTimeout(res, timeoutMs) {
    return bodyWithTimeout(res, "json", timeoutMs);
}

function fetchWithTimeout(url, options, timeoutMs) {
    var limit = timeoutMs || NETWORK_TIMEOUT;
    var timer = null;

    var timeoutPromise = new Promise(function(_, reject) {
        timer = timerSet(function() {
            reject(new Error("Timeout"));
        }, limit);
    });

    return Promise.race([fetch(url, options || {}), timeoutPromise])
        .then(function(res) {
            timerClear(timer);
            return res;
        })
        .catch(function() {
            timerClear(timer);
            return null;
        });
}

function decodeHtmlEntities(str) {
    if (!str) return "";
    return str
        .replace(/&quot;/g, '"')
        .replace(/&#038;/g, "&")
        .replace(/&amp;/g, "&")
        .replace(/&#039;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
}

function cleanTitle(str) {
    if (!str) return "";
    var norm = decodeHtmlEntities(str).toLowerCase();
    // Guard defensivo: si el runtime no soporta normalize, seguir sin él.
    try {
        norm = norm.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    } catch (eNorm) {}
    return norm
        .replace(/[^a-z0-9\s-]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function hasAsianChars(str) {
    if (!str) return false;
    return /[\u3000-\u303f\u3040-\u309f\u30a0-\u30ff\uff00-\uff9f\u4e00-\u9faf\uac00-\ud7af]/.test(str);
}

function scoreAnime(item, titles, year, sNum) {
    if (!item) return 0;
    var rawName = item.title || item.titulo || item.name || item.slug || "";
    var tItem = cleanTitle(rawName);
    var score = 0;

    for (var i = 0; i < titles.length; i++) {
        var t = cleanTitle(titles[i]);
        if (!t) continue;

        if (tItem === t) {
            score = Math.max(score, 100);
            continue;
        }

        var words = t.split(/\s+/).filter(function(w) { return w.length > 2; });
        var matches = 0;
        for (var j = 0; j < words.length; j++) {
            if (tItem.indexOf(words[j]) !== -1) {
                matches++;
            }
        }

        if (words.length > 0 && matches > 0) {
            var ratio = (matches / words.length) * 80;
            score = Math.max(score, ratio);
        }
    }

    var itemYear = item.year || item.anio || item.release_date || "";
    if (score > 0 && year && String(itemYear).indexOf(String(year)) !== -1) {
        score += 15;
    }

    var slugLow = (item.slug || "").toLowerCase();
    if (sNum && sNum > 1) {
        if (slugLow.indexOf("season-" + sNum) !== -1 || slugLow.indexOf("temporada-" + sNum) !== -1 || slugLow.indexOf("-" + sNum) !== -1) {
            score += 20;
        }
    }

    return score;
}

// ==========================================
// 2. MATEMÁTICAS UNIVERSALES (TMDB / CINEMETA / KITSU)
// ==========================================

function calculateAbsoluteEp(seasons, sNum, eNum) {
    if (!seasons || seasons.length === 0 || sNum <= 1) return eNum;
    var totalPrevious = 0;
    for (var i = 0; i < seasons.length; i++) {
        var s = seasons[i];
        if (s.season_number > 0 && s.season_number < sNum) {
            totalPrevious += (s.episode_count || 0);
        }
    }
    return totalPrevious + eNum;
}

function decomposeAbsoluteEp(seasons, absEp) {
    if (!seasons || seasons.length === 0) return { season: 1, episode: absEp };
    var accumulated = 0;
    for (var i = 0; i < seasons.length; i++) {
        var s = seasons[i];
        if (s.season_number > 0) {
            var count = s.episode_count || 0;
            if (accumulated + count >= absEp) {
                return {
                    season: s.season_number,
                    episode: absEp - accumulated
                };
            }
            accumulated += count;
        }
    }
    return { season: 1, episode: absEp };
}

function unpackDeanEdwards(p, a, c, k) {
    if (arguments.length === 1 && typeof p === "string") {
        var html = p;
        var match = html.match(/eval\(function\(p,a,c,k,e,[a-zA-Z0-9_]\)\{[\s\S]+?\}\(\s*['"]([\s\S]+?)['"]\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*['"]([\s\S]+?)['"]\.split\('\|'\)/);
        if (!match) {
            match = html.match(/eval\(function\(p,a,c,k,e,[rd]\)\{[\s\S]+?\}\('(.*?)',\s*(\d+),\s*(\d+),\s*'([^']+)'\.split\('\|'\)/);
        }
        if (!match) return "";
        p = match[1];
        a = parseInt(match[2], 10);
        c = parseInt(match[3], 10);
        k = match[4].split("|");
    }

    if (!k || !Array.isArray(k)) return "";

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

    return p.replace(/\b([0-9a-zA-Z]+)\b/g, function(token) {
        var index = decodeBase(token, a);
        if (isNaN(index) || index >= k.length) return token;
        return (k[index] && k[index] !== "") ? k[index] : token;
    });
}

function probeM3u8Quality(m3u8Url, headers) {
    if (!m3u8Url || m3u8Url.indexOf(".m3u8") === -1) return Promise.resolve("720p");

    return fetchWithTimeout(m3u8Url, { headers: headers || { "User-Agent": USER_AGENT }, redirect: "follow" }, 2800)
        .then(function(res) {
            if (!res || !res.ok) return "720p";
            return textWithTimeout(res);
        })
        .then(function(text) {
            if (!text || text.indexOf("#EXT-X-STREAM-INF") === -1) {
                if (m3u8Url.indexOf("1080") !== -1) return "1080p";
                if (m3u8Url.indexOf("720") !== -1) return "720p";
                return "720p";
            }

            var maxH = 0;
            var resRegex = /RESOLUTION=\d+x(\d+)/gi;
            var match;
            while ((match = resRegex.exec(text)) !== null) {
                var h = parseInt(match[1], 10);
                if (h > maxH) maxH = h;
            }

            if (maxH >= 2160) return "4K";
            if (maxH >= 1080) return "1080p";
            if (maxH >= 720) return "720p";
            if (maxH >= 480) return "480p";
            return "720p";
        })
        .catch(function() {
            return "720p";
        });
}

function getServerLabel(url) {
    if (!url) return "Online";
    var u = url.toLowerCase();
    if (u.indexOf("byse") !== -1 || u.indexOf("filemoon") !== -1) return "Filemoon";
    if (u.indexOf("hgcloud") !== -1 || u.indexOf("streamwish") !== -1 || u.indexOf("hlswish") !== -1 || u.indexOf("flaswish") !== -1 || u.indexOf("audinifer") !== -1 || u.indexOf("vibuxer") !== -1 || u.indexOf("playerwish") !== -1) return "StreamWish";
    if (u.indexOf("vidhide") !== -1 || u.indexOf("filelions") !== -1 || u.indexOf("minochinos") !== -1 || u.indexOf("callistanise") !== -1 || u.indexOf("morencius") !== -1) return "VidHide";
    if (u.indexOf("mp4upload") !== -1) return "MP4Upload";
    if (u.indexOf("streamtape") !== -1 || u.indexOf("tapecontent") !== -1) return "Streamtape";
    if (u.indexOf("yourupload") !== -1 || u.indexOf("nyuu.streamhj") !== -1) return "YourUpload";
    return "Online";
}

// ==========================================
// 3. RESOLVERS DE VIDEO
// ==========================================

function resolveStreamWish(url) {
    var idMatch = url.match(/\/(?:e|v|f)\/([a-zA-Z0-9]+)/);
    var targetUrl = idMatch ? "https://playerwish.com/e/" + idMatch[1] : url;

    return fetchWithTimeout(targetUrl, { headers: { "User-Agent": USER_AGENT, "Referer": targetUrl }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res) : ""; })
        .then(function(html) {
            var direct = html.match(/(?:file|sources|src)\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
            if (direct) {
                return probeM3u8Quality(direct[1], { "User-Agent": USER_AGENT, "Referer": targetUrl }).then(function(q) {
                    return { url: direct[1], quality: q, headers: { "User-Agent": USER_AGENT, "Referer": targetUrl } };
                });
            }
            var unpacked = unpackDeanEdwards(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) {
                    return probeM3u8Quality(m3u8[0], { "User-Agent": USER_AGENT, "Referer": targetUrl }).then(function(q) {
                        return { url: m3u8[0], quality: q, headers: { "User-Agent": USER_AGENT, "Referer": targetUrl } };
                    });
                }
            }
            return null;
        })
        .catch(function() { return null; });
}

function resolveFilemoon(url) {
    return fetchWithTimeout(url, { headers: { "User-Agent": USER_AGENT, "Referer": url }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res) : ""; })
        .then(function(html) {
            var direct = html.match(/(?:file|sources|src)\s*:\s*["']([^"']+\.m3u8[^"']*)["']/i);
            if (direct) {
                return probeM3u8Quality(direct[1], { "User-Agent": USER_AGENT, "Referer": url }).then(function(q) {
                    return { url: direct[1], quality: q, headers: { "User-Agent": USER_AGENT, "Referer": url } };
                });
            }
            var unpacked = unpackDeanEdwards(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) {
                    return probeM3u8Quality(m3u8[0], { "User-Agent": USER_AGENT, "Referer": url }).then(function(q) {
                        return { url: m3u8[0], quality: q, headers: { "User-Agent": USER_AGENT, "Referer": url } };
                    });
                }
            }
            return null;
        })
        .catch(function() { return null; });
}

function resolveVidHide(url) {
    return fetchWithTimeout(url, { headers: { "User-Agent": USER_AGENT, "Referer": url }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res) : ""; })
        .then(function(html) {
            var direct = html.match(/(?:file|source|src)\s*:\s*["'](https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*)["']/i);
            if (direct) {
                return probeM3u8Quality(direct[1], { "User-Agent": USER_AGENT, "Referer": url }).then(function(q) {
                    return { url: direct[1], quality: q, headers: { "User-Agent": USER_AGENT, "Referer": url } };
                });
            }
            var unpacked = unpackDeanEdwards(html);
            if (unpacked) {
                var m3u8 = unpacked.match(/https?:\/\/[^"'\s<>\\]+\.m3u8[^"'\s<>]*/i);
                if (m3u8) {
                    return probeM3u8Quality(m3u8[0], { "User-Agent": USER_AGENT, "Referer": url }).then(function(q) {
                        return { url: m3u8[0], quality: q, headers: { "User-Agent": USER_AGENT, "Referer": url } };
                    });
                }
            }
            return null;
        })
        .catch(function() { return null; });
}

function resolveMp4upload(url) {
    var embedUrl = url;
    if (embedUrl.indexOf("embed-") === -1) {
        var idMatch = embedUrl.match(/mp4upload\.com\/(?:embed-|v\/)?([a-zA-Z0-9]+)/);
        if (idMatch) {
            embedUrl = "https://www.mp4upload.com/embed-" + idMatch[1] + ".html";
        }
    }

    return fetchWithTimeout(embedUrl, { headers: { "User-Agent": USER_AGENT, "Referer": "https://www.mp4upload.com/" }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res) : ""; })
        .then(function(html) {
            if (!html) return null;

            var quality = "720p";
            if (html.indexOf("FHD") !== -1 || html.indexOf("1080") !== -1) {
                quality = "1080p";
            } else if (html.indexOf("HD") !== -1 || html.indexOf("720") !== -1) {
                quality = "720p";
            } else if (html.indexOf("SD") !== -1 || html.indexOf("480") !== -1) {
                quality = "480p";
            }

            var directMatch = html.match(/(?:src|file)\s*:\s*["'](https?:\/\/[a-zA-Z0-9.-]*mp4upload\.com(?::\d+)?\/[^"'\s<>]+\.mp4(?:\?[^"'\s<>]*)?)["']/i);
            if (directMatch) {
                return { url: directMatch[1], quality: quality, headers: { "User-Agent": USER_AGENT, "Referer": embedUrl } };
            }

            return null;
        })
        .catch(function() { return null; });
}

function resolveStreamtape(url) {
    var targetUrl = url.replace("/v/", "/e/");
    if (targetUrl.indexOf("http") !== 0) targetUrl = "https://" + targetUrl.replace(/^\/\//, "");

    return fetchWithTimeout(targetUrl, { headers: { "User-Agent": USER_AGENT, "Referer": targetUrl }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res) : ""; })
        .then(function(html) {
            var match = html.match(/document\.getElementById\(['"](?:robotlink|ideoolink|noroot)['"]\)\.innerHTML\s*=\s*['"]([^'"]+)['"]\s*\+\s*(?:\(['"]([^'"]+)['"]\)\.substring\((\d+)\)|['"]([^'"]+)['"])/i);
            if (match) {
                var p2 = (match[2] && match[3]) ? match[2].substring(parseInt(match[3], 10)) : (match[4] || "");
                return { url: "https:" + match[1] + p2, quality: "720p", headers: { "User-Agent": USER_AGENT, "Referer": targetUrl } };
            }
            return null;
        })
        .catch(function() { return null; });
}

function resolveYourUpload(url) {
    var realUrl = url;
    if (realUrl.indexOf("go.php?v=") !== -1) {
        var vPart = realUrl.split("go.php?v=")[1];
        if (vPart) realUrl = decodeURIComponent(vPart);
    }

    return fetchWithTimeout(realUrl, { headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/" }, redirect: "follow" }, 2800)
        .then(function(res) { return res ? textWithTimeout(res) : ""; })
        .then(function(html) {
            var fileMatch = html.match(/file:\s*["']([^"']+\.mp4(?:\?[^"'\s\\]*)?)["']/i) ||
                            html.match(/property=["']og:video["']\s*content=["']([^"']+)["']/i);
            if (fileMatch) {
                return { url: fileMatch[1], quality: "720p", headers: { "User-Agent": USER_AGENT, "Referer": realUrl } };
            }
            return null;
        })
        .catch(function() { return null; });
}

function dispatchResolver(rawUrl) {
    if (!rawUrl) return Promise.resolve(null);
    var u = rawUrl.toLowerCase();

    if (u.indexOf("hgcloud") !== -1 || u.indexOf("streamwish") !== -1 || u.indexOf("hlswish") !== -1 || u.indexOf("flaswish") !== -1 || u.indexOf("audinifer") !== -1 || u.indexOf("vibuxer") !== -1 || u.indexOf("playerwish") !== -1) return resolveStreamWish(rawUrl);
    if (u.indexOf("byse") !== -1 || u.indexOf("filemoon") !== -1) return resolveFilemoon(rawUrl);
    if (u.indexOf("vidhide") !== -1 || u.indexOf("filelions") !== -1 || u.indexOf("minochinos") !== -1 || u.indexOf("callistanise") !== -1 || u.indexOf("morencius") !== -1) return resolveVidHide(rawUrl);
    if (u.indexOf("mp4upload") !== -1) return resolveMp4upload(rawUrl);
    if (u.indexOf("streamtape") !== -1 || u.indexOf("tapecontent") !== -1) return resolveStreamtape(rawUrl);
    if (u.indexOf("yourupload") !== -1 || u.indexOf("nyuu.streamhj") !== -1) return resolveYourUpload(rawUrl);

    return Promise.resolve(null);
}

// ==========================================
// 4. CONSULTAS API Y MULTIPLAYER MULTI-IDIOMA
// ==========================================

function searchAnimeJara(query) {
    if (!query || hasAsianChars(query)) return Promise.resolve([]);

    return fetchWithTimeout(AJAX_URL, {
        method: "POST",
        headers: {
            "User-Agent": USER_AGENT,
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            "Referer": BASE_URL + "/"
        },
        body: "action=live_search&s=" + encodeURIComponent(query)
    }, 2800)
    .then(function(res) { return res ? jsonWithTimeout(res) : null; })
    .then(function(json) {
        if (json && json.success && json.data && Array.isArray(json.data.animes)) {
            return json.data.animes;
        }
        return [];
    })
    .catch(function() { return []; });
}

function searchMultiQuery(queries) {
    function tryNext(idx) {
        if (idx >= queries.length) return Promise.resolve([]);
        return searchAnimeJara(queries[idx]).then(function(animes) {
            if (animes && animes.length > 0) return animes;
            return tryNext(idx + 1);
        });
    }
    return tryNext(0);
}

function extractMultiplayerUrlsFromHtml(html) {
    if (!html) return [];
    var multiplayers = [];

    var enlacesMatch = html.match(/(?:const|var|let)\s+enlaces\s*=\s*\[([\s\S]*?)\];/i);
    if (enlacesMatch) {
        var rawContent = enlacesMatch[1].replace(/\\\//g, "/");
        var urlRegex = /https?:\/\/[^"'\s,]+/g;
        var m;
        var idx = 0;
        var langOrder = ["LAT", "SUB", "CAS"];

        while ((m = urlRegex.exec(rawContent)) !== null) {
            var cleanUrl = m[0].replace(/&amp;/g, "&").replace(/&#038;/g, "&");
            var lang = (idx < langOrder.length) ? langOrder[idx] : "SUB";
            multiplayers.push({ url: cleanUrl, lang: lang });
            idx++;
        }
    }

    if (multiplayers.length === 0) {
        var ifMatch = html.match(/<iframe[^>]+id=["']iframe-video["'][^>]+src=["']([^"']+)["']/i) ||
                      html.match(/<iframe[^>]+src=["']([^"']*(?:multiplayer\.streamhj\.top)[^"']*)["']/i);
        if (ifMatch) {
            var src = ifMatch[1].replace(/&amp;/g, "&").replace(/&#038;/g, "&");
            if (src.indexOf("//") === 0) src = "https:" + src;
            multiplayers.push({ url: src, lang: "LAT" });
        }
    }

    return multiplayers;
}

function resolveEpisodeMultiplayers(animeItem, sNum, eNum, isMovie, absoluteEp) {
    var slug = animeItem.slug || "";
    var pageUrls = [];

    if (isMovie) {
        pageUrls.push(BASE_URL + "/movie/" + slug);
        pageUrls.push(BASE_URL + "/movie/" + slug + "/");
        pageUrls.push(BASE_URL + "/anime/" + slug);
    } else {
        pageUrls.push(BASE_URL + "/episode/" + slug + "-" + sNum + "x" + eNum + "/");
        pageUrls.push(BASE_URL + "/episode/" + slug + "-" + sNum + "x" + eNum);

        if (absoluteEp && absoluteEp !== eNum) {
            pageUrls.push(BASE_URL + "/episode/" + slug + "-1x" + absoluteEp + "/");
            pageUrls.push(BASE_URL + "/episode/" + slug + "-" + absoluteEp + "/");
        } else {
            pageUrls.push(BASE_URL + "/episode/" + slug + "-" + eNum + "/");
            pageUrls.push(BASE_URL + "/episode/" + slug + "-episodio-" + eNum + "/");
        }
    }

    function tryNextPage(pIdx) {
        if (pIdx >= pageUrls.length) return Promise.resolve([]);
        var targetPage = pageUrls[pIdx];

        return fetchWithTimeout(targetPage, { headers: DEFAULT_HEADERS, redirect: "follow" }, 2800)
            .then(function(res) { return res ? textWithTimeout(res) : ""; })
            .then(function(html) {
                if (!html || html.length < 150) return tryNextPage(pIdx + 1);

                var multiplayers = extractMultiplayerUrlsFromHtml(html);
                if (multiplayers.length > 0) return multiplayers;

                return tryNextPage(pIdx + 1);
            })
            .catch(function() {
                return tryNextPage(pIdx + 1);
            });
    }

    return tryNextPage(0);
}

function extractStreamsFromMultiplayerUrl(item) {
    var playerUrl = item.url;
    var defaultLang = item.lang || "SUB";

    return fetchWithTimeout(playerUrl, {
        headers: {
            "User-Agent": USER_AGENT,
            "Referer": BASE_URL + "/",
            "Origin": BASE_URL
        },
        redirect: "follow"
    }, 2800)
    .then(function(res) { return res ? textWithTimeout(res) : ""; })
    .then(function(html) {
        if (!html || html.length < 50) return [];

        var cleanHtml = decodeHtmlEntities(html).replace(/\\\//g, "/");
        var lang = defaultLang;

        var serverUrls = [];

        var playRegex = /playVideo\((?:&quot;|["'])(https?:\/\/[^"'\s<>]+?)(?:&quot;|["'])\)/gi;
        var pMatch;
        while ((pMatch = playRegex.exec(cleanHtml)) !== null) {
            var sUrl = pMatch[1].replace(/&amp;/g, "&").replace(/&#038;/g, "&");
            if (sUrl && serverUrls.indexOf(sUrl) === -1) {
                serverUrls.push(sUrl);
            }
        }

        var lockerRegex = /https?:\/\/[a-zA-Z0-9.-]*(?:streamwish|hlswish|flaswish|hgcloud|audinifer|vibuxer|playerwish|filemoon|byse|bysekoze|vidhide|filelions|minochinos|callistanise|morencius|mp4upload|streamtape|tapecontent|yourupload)\.[a-z]{2,8}(?::\d+)?\/[^\s"'<>]+/gi;
        var lMatch;
        while ((lMatch = lockerRegex.exec(cleanHtml)) !== null) {
            var directLocker = lMatch[0].replace(/&amp;/g, "&").replace(/&#038;/g, "&").replace(/\\/g, "");
            if (directLocker && serverUrls.indexOf(directLocker) === -1) {
                serverUrls.push(directLocker);
            }
        }

        if (serverUrls.length === 0) return [];

        var resolvePromises = serverUrls.map(function(sUrl) {
            var sName = getServerLabel(sUrl);
            return dispatchResolver(sUrl).then(function(res) {
                if (res && res.url) {
                    return {
                        name: "AnimeJara",
                        title: (res.quality || "1080p") + " · " + lang + " · " + sName,
                        quality: res.quality || "1080p",
                        url: res.url,
                        headers: res.headers || {}
                    };
                }
                return null;
            });
        });

        return Promise.all(resolvePromises).then(function(results) {
            return results.filter(function(st) { return st !== null; });
        });
    })
    .catch(function() { return []; });
}

// ==========================================
// 5. FUNCIÓN PRINCIPAL EXPORTADA
// ==========================================

function getStreams(tmdbId, mediaType, season, episode) {
    var isMovie = mediaType === "movie";
    var sNum = parseInt(season, 10) || 1;
    var eNum = isMovie ? 1 : (parseInt(episode, 10) || 1);
    var tmdbUrl = "https://api.themoviedb.org/3/" + (isMovie ? "movie" : "tv") + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&language=es-MX&append_to_response=alternative_titles";

    return fetchWithTimeout(tmdbUrl, {}, 2800)
        .then(function(res) {
            if (!res || !res.ok) throw new Error("TMDB Error");
            return jsonWithTimeout(res);
        })
        .then(function(meta) {
            var origLang = meta.original_language || "";
            var isAsianAnim = (origLang === "ja" || origLang === "zh" || origLang === "ko");

            if (!isAsianAnim && meta.origin_country) {
                for (var c = 0; c < meta.origin_country.length; c++) {
                    var co = meta.origin_country[c];
                    if (co === "JP" || co === "CN" || co === "KR" || co === "TW" || co === "HK") {
                        isAsianAnim = true;
                        break;
                    }
                }
            }

            if (!isAsianAnim) return [];

            var title = isMovie ? (meta.title || meta.original_title) : (meta.name || meta.original_name);
            var origTitle = isMovie ? meta.original_title : meta.original_name;
            var year = (isMovie ? meta.release_date : meta.first_air_date || "").slice(0, 4);

            var titles = [];
            if (title) titles.push(title);
            if (origTitle && origTitle !== title) titles.push(origTitle);

            var altArr = (meta.alternative_titles && (meta.alternative_titles.results || meta.alternative_titles.titles)) || [];
            for (var i = 0; i < altArr.length; i++) {
                if (altArr[i].title) titles.push(altArr[i].title);
            }

            var uniqueTitles = titles.filter(function(item, pos, self) {
                return item && self.indexOf(item) === pos;
            });

            var searchQueries = [];
            for (var j = 0; j < uniqueTitles.length; j++) {
                var rawT = uniqueTitles[j];
                if (!rawT || hasAsianChars(rawT)) continue;

                var clean = cleanTitle(rawT);
                if (clean && searchQueries.indexOf(clean) === -1) searchQueries.push(clean);

                var words = clean.split(/\s+/).filter(function(w) { return w.length > 2; });
                if (words.length >= 2) {
                    var twoWords = words.slice(0, 2).join(" ");
                    if (searchQueries.indexOf(twoWords) === -1) searchQueries.push(twoWords);
                }
            }

            var seasonsList = meta.seasons || [];
            var s1Count = (seasonsList[0] && seasonsList[0].episode_count) || 60;
            var effectiveSeason = sNum;
            var effectiveEpisode = eNum;
            var absoluteEp = eNum;

            if (!isMovie) {
                if (sNum === 1 && eNum > s1Count && seasonsList.length > 1) {
                    absoluteEp = eNum;
                    var decomp = decomposeAbsoluteEp(seasonsList, eNum);
                    effectiveSeason = decomp.season;
                    effectiveEpisode = decomp.episode;
                } else {
                    absoluteEp = calculateAbsoluteEp(seasonsList, sNum, eNum);
                    effectiveSeason = sNum;
                    effectiveEpisode = eNum;
                }
            }

            return searchMultiQuery(searchQueries).then(function(animes) {
                var scored = [];
                for (var a = 0; a < animes.length; a++) {
                    var sc = scoreAnime(animes[a], uniqueTitles, year, effectiveSeason);
                    if (sc >= 35) {
                        scored.push({ anime: animes[a], score: sc });
                    }
                }

                if (scored.length === 0) return [];

                scored.sort(function(a, b) {
                    return b.score - a.score;
                });

                var topCandidates = scored.slice(0, 2);

                function tryNextAnime(aIdx) {
                    if (aIdx >= topCandidates.length) return Promise.resolve([]);
                    var targetAnime = topCandidates[aIdx].anime;

                    return resolveEpisodeMultiplayers(targetAnime, effectiveSeason, effectiveEpisode, isMovie, absoluteEp).then(function(multiItems) {
                        if (!multiItems || multiItems.length === 0) {
                            return tryNextAnime(aIdx + 1);
                        }

                        var fetchPromises = multiItems.map(function(item) {
                            return extractStreamsFromMultiplayerUrl(item);
                        });

                        return Promise.all(fetchPromises).then(function(allResults) {
                            var streams = [];
                            for (var r = 0; r < allResults.length; r++) {
                                if (Array.isArray(allResults[r])) {
                                    streams = streams.concat(allResults[r]);
                                }
                            }

                            var seen = {};
                            var uniqueStreams = [];
                            for (var u = 0; u < streams.length; u++) {
                                var key = streams[u].url + "|" + streams[u].title;
                                if (!seen[key]) {
                                    seen[key] = true;
                                    uniqueStreams.push(streams[u]);
                                }
                            }

                            if (uniqueStreams.length > 0) return uniqueStreams;
                            return tryNextAnime(aIdx + 1);
                        });
                    });
                }

                return tryNextAnime(0);
            });
        })
        .then(function(streams) {
            return streams;
        })
        .catch(function(err) {
            return [];
        });
}

if (typeof module !== "undefined") {
    module.exports = { getStreams: getStreams };
} 
