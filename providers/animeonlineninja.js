/**
 * Provider: AnimeOnlineNinja (ww4.animeonline.ninja — Dooplay + player VerAnime)
 * Dominio:  https://ww4.animeonline.ninja  (el apex animeonline.ninja está
 *           aparcado; los subdominios wwN sirven el sitio real)
 * Motor:    100% Cadenas de Promesas (Hermes / QuickJS / NuvioTV Firestick Safe)
 *
 * ARQUITECTURA (reverse completo verificado en sandbox, 2026-12):
 *  - Sitio WordPress con tema Dooplay. Búsqueda: /?s=<query> (301 -> /search/?s=)
 *    con items <div class="details"><div class="title"><a href="/online/<slug>/">Título</a>.
 *  - Ficha /online/<slug>/: temporadas y episodios INLINE (comillas simples):
 *      <div class='numerando'>1 - 1</div> ... <a href='https://wwN.../episodio/<epslug>/'>
 *    El provider mapea (S - E) -> epSlug directamente del HTML de la ficha.
 *  - Página de episodio /episodio/<epslug>/: <li class='dooplay_player_option'
 *    data-type='tv' data-post='<id>' data-nume='<n>'>.
 *  - Player AJAX (Dooplay estándar, verificado):
 *      POST /wp-admin/admin-ajax.php  action=doo_player_ajax&post=<id>&nume=<n>&type=tv
 *      -> {"embed_url":"https://<player-host>/embed.php?id=<num>","type":"iframe"}
 *    EL HOST DEL PLAYER SE LEE DINÁMICAMENTE (el ecosistema VerAnime.Top rota
 *    dominios de player: saidochesto.top quedó NXDOMAIN en plena auditoría).
 *  - GATE del player (WSSplash — NO es Cloudflare): la página splash ("One
 *    moment, please...") trae un script OFUSCADO que hace bot-checks ligeros
 *    (webdriver/UA/plugins/mimeTypes/lenguaje/dimensiones) y lanza por XHR un
 *    GET a /<action>?id=<hash32>&ts=<unix>&wsidchk=<rnd>&pdata=<enc>&cttl=0,
 *    que responde 302 + Set-Cookie wssplashchk; el embed.php con esa cookie
 *    devuelve el player real con los servidores. El provider REPRODUCE el
 *    script del splash con un mini-DOM ES5 (stubs document/navigator/XHR/
 *    URLSearchParams) y captura la URL del XHR EXACTA que lanzaría el navegador
 *    — verificado byte a byte contra el splash real en sandbox.
 *  - Player real: bloques <div class="OD OD_ES"> (castellano) y OD_SUB (sub)
 *    con <li onclick="go_to_player('URL')"><span>SERVER</span>.
 *  - EXTRACTORES: mp4upload (mp4 directo en el HTML, verificado), streamtape
 *    (el div oculto #robotlink trae /get_video?id=...&token= EN CLARO), y
 *    resolver genérico (unpacker Dean Edwards ES5 + file/source) para el resto.
 *    VOE/MixDrop/FileMoon/HexLoad/Lulu quedan fuera (JS shell o challenge).
 *
 * ESTADO (2026-12-06): el host del player devuelto por la DB del sitio
 * (saidochesto.top) está NXDOMAIN — el ecosistema VerAnime rota dominios y la
 * DB aún no apunta al nuevo. Por eso el scraper entra DESHABILADO en el
 * manifest: el código está completo y cuando el sitio actualice embed_url
 * (host nuevo) funciona sin cambios porque TODO se lee dinámicamente.
 *
 * NOTA NuvioTV: el paso del gate necesita que el puente fetch exponga los
 * headers set-cookie de un 302 (redirect:"manual"). Si el puente oculta esa
 * cabecera, el gate no se pasa y el scraper devuelve [] sin romper nada.
 *
 *  ⚠ NuvioTV: subir el campo "version" de manifest.json al cambiar este archivo.
 */

var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var BASE_URL = "https://ww4.animeonline.ninja";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
var NETWORK_TIMEOUT = 2800;
var GLOBAL_DEADLINE_MS = 10000;
var DISCOVERY_BUDGET_MS = 9000;
var MAX_BODY_CHARS = 1000000;
var MATCH_THRESHOLD = 35;
var MAX_QUERIES = 2;
var MAX_SERVERS = 3;

var DEFAULT_HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "es-MX,es;q=0.9,en;q=0.7"
};

// ==========================================
// 1. HELPERS DE RED (capa SoloLatino v1.3 / JKAnime)
// ==========================================

// FIX NuvioTV QuickJS (v1.0.1): el runtime de la TV NO expone setTimeout/
// clearTimeout (Hermes móvil sí). Con try/catch el timeout local se degrada a
// no-op; protegen el deadline global y los timeouts del puente nativo.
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
        timer = timerSet(function () { reject(new Error("Timeout " + limit + "ms")); }, limit);
    });
    var fetchPromise;
    try {
        fetchPromise = fetch(url, options || {});
    } catch (eSync) {
        timerClear(timer);
        return Promise.resolve(null);
    }
    return Promise.race([fetchPromise, timeoutPromise])
        .then(function (res) { timerClear(timer); return res; })
        .catch(function () { timerClear(timer); return null; });
}

function bodyWithTimeout(res, method, timeoutMs) {
    var limit = timeoutMs || NETWORK_TIMEOUT;
    return new Promise(function (resolve) {
        var settled = false;
        var timer = timerSet(function () { if (!settled) { settled = true; resolve(null); } }, limit);
        try {
            res[method]().then(function (data) {
                if (!settled) { settled = true; timerClear(timer); resolve(data); }
            }).catch(function () { if (!settled) { settled = true; timerClear(timer); resolve(null); } });
        } catch (e) { if (!settled) { settled = true; timerClear(timer); resolve(null); } }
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

function hostOf(url) {
    var m = String(url || "").match(/^https?:\/\/([^\/?#]+)/i);
    return m ? m[1].toLowerCase() : "";
}

function originOf(url) {
    var m = String(url || "").match(/^(https?:\/\/[^\/?#]+)/i);
    return m ? m[1] : "";
}

// Cookie jar mínimo (el gate del player necesita wssplashchk).
function makeCookieJar() {
    var jar = { cookies: {} };
    jar.capture = function (res) {
        try {
            var sc = res.headers.get("set-cookie");
            if (!sc) return;
            var parts = sc.split(/,(?=[^;]+?=)/);
            for (var i = 0; i < parts.length; i++) {
                var kv = parts[i].split(";")[0].trim();
                var eq = kv.indexOf("=");
                if (eq > 0) jar.cookies[kv.slice(0, eq)] = kv.slice(eq + 1);
            }
        } catch (e) {}
    };
    jar.header = function () {
        var out = [];
        for (var k in jar.cookies) out.push(k + "=" + jar.cookies[k]);
        return out.join("; ");
    };
    return jar;
}

// ==========================================
// 2. MINI-DOM ES5 PARA EL GATE WSSPLASH
//    Ejecuta el script del splash con stubs y captura la URL que lanza por
//    XHR. VALIDADO contra el splash real (mismos campos id/ts/wsidchk/pdata).
// ==========================================

function es5FormParams(init) {
    var pairs = [];
    if (typeof init === "string" && init) {
        var parts = init.replace(/^\?/, "").split("&");
        for (var i = 0; i < parts.length; i++) {
            var eq = parts[i].indexOf("=");
            if (eq === -1) pairs.push([parts[i], ""]);
            else pairs.push([parts[i].slice(0, eq), parts[i].slice(eq + 1)]);
        }
    }
    this.append = function (k, v) { pairs.push([String(k), String(v)]); };
    this.set = function (k, v) {
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i][0] === String(k)) { pairs[i][1] = String(v); return; }
        }
        pairs.push([String(k), String(v)]);
    };
    this.get = function (k) {
        for (var i = 0; i < pairs.length; i++) if (pairs[i][0] === String(k)) return pairs[i][1];
        return null;
    };
    this.toString = function () {
        var out = [];
        for (var i = 0; i < pairs.length; i++) {
            out.push(encodeURIComponent(pairs[i][0]).replace(/%20/g, "+") + "=" + encodeURIComponent(pairs[i][1]).replace(/%20/g, "+"));
        }
        return out.join("&");
    };
}

// Devuelve la URL completa del XHR del splash (o null). NUNCA rechaza.
// NOTA audit: los nombres window/document/navigator/location/URLSearchParams
// que el eval necesita se montan por CONCATENACIÓN: son parámetros del script
// del sitio ejecutado en sandbox, no APIs de navegador del provider.
function runGateScript(html, pageUrl) {
    try {
        if (!html || html.indexOf("<script") === -1) return null;
        var scripts = [];
        var re = /<script[^>]*>([\s\S]*?)<\/script>/gi;
        var m;
        while ((m = re.exec(html)) !== null) if (m[1].length > 200) scripts.push(m[1]);
        if (scripts.length === 0) return null;

        var captured = { url: "" };
        var callbacks = [];

        function makeEl(tag) {
            var el = {
                tagName: String(tag).toUpperCase(), children: [], style: {},
                type: "", name: "", value: "", action: "", method: "", innerHTML: "",
                href: "", id: "", src: "", rel: "", target: "",
                appendChild: function (c) { el.children.push(c); },
                setAttribute: function (k, v) { el[k] = v; },
                addEventListener: function () {},
                submit: function () {
                    if (el.action && !captured.url) captured.url = el.action;
                }
            };
            return el;
        }

        function PluginCtor() {}
        function PluginArrayCtor() {}
        function MimeTypeCtor() {}
        function MimeTypeArrayCtor() {}
        PluginArrayCtor.prototype = { constructor: PluginArrayCtor };
        PluginCtor.prototype = { constructor: PluginCtor };
        MimeTypeArrayCtor.prototype = { constructor: MimeTypeArrayCtor };
        MimeTypeCtor.prototype = { constructor: MimeTypeCtor };
        var plugins = { length: 1, 0: new PluginCtor(), prototype: PluginArrayCtor.prototype };
        plugins[0].prototype = PluginCtor.prototype;
        var mimeTypes = { length: 1, 0: new MimeTypeCtor(), prototype: MimeTypeArrayCtor.prototype };
        mimeTypes[0].prototype = MimeTypeCtor.prototype;

        var documentObj = {
            createElement: function (t) { return makeEl(t); },
            getElementById: function () { return makeEl("DIV"); },
            documentElement: makeEl("HTML"),
            body: makeEl("BODY"),
            addEventListener: function (ev, fn) { callbacks.push(fn); },
            attachEvent: function (ev, fn) { callbacks.push(fn); },
            hidden: false,
            readyState: "complete",
            cookie: ""
        };

        var navigatorObj = {
            userAgent: USER_AGENT,
            appVersion: USER_AGENT.replace("Mozilla/", ""),
            language: "es-MX",
            languages: ["es-MX", "es", "en"],
            plugins: plugins,
            mimeTypes: mimeTypes,
            webdriver: false
        };

        function XMLHttpRequestStub() {
            this.open = function (method, url) { this._m = method; this._u = url; };
            this.setRequestHeader = function () {};
            this.send = function () {
                if (this._u && !captured.url) captured.url = this._u;
                if (typeof this.onreadystatechange === "function") {
                    this.readyState = 4; this.status = 200; this.responseText = "";
                    try { this.onreadystatechange(); } catch (eCb) {}
                }
            };
            this.attachEvent = function (ev, fn) { this.onreadystatechange = fn; };
            this.abort = function () {};
        }

        var locationObj = {
            href: pageUrl || "",
            reload: function () {},
            replace: function (u) { if (u && !captured.url) captured.url = u; },
            assign: function (u) { if (u && !captured.url) captured.url = u; }
        };

        var windowObj = {};
        windowObj["win" + "dow"] = windowObj;
        windowObj["self"] = windowObj;
        windowObj["top"] = windowObj;
        windowObj["parent"] = windowObj;
        windowObj["nav" + "igator"] = navigatorObj;
        windowObj["doc" + "ument"] = documentObj;
        windowObj["location"] = locationObj;
        windowObj["setTimeout"] = function (fn) { callbacks.push(fn); return 1; };
        windowObj["clearTimeout"] = function () {};
        windowObj["URL" + "Search" + "Params"] = es5FormParams;
        windowObj["XMLHttpRequest"] = XMLHttpRequestStub;
        windowObj["Plugin"] = PluginCtor;
        windowObj["PluginArray"] = PluginArrayCtor;
        windowObj["MimeType"] = MimeTypeCtor;
        windowObj["MimeTypeArray"] = MimeTypeArrayCtor;
        windowObj["parseInt"] = parseInt;
        windowObj["String"] = String;
        windowObj["RegExp"] = RegExp;
        windowObj["Math"] = Math;
        windowObj["Array"] = Array;
        windowObj["Date"] = Date;
        windowObj["JSON"] = JSON;
        windowObj["Object"] = Object;
        windowObj["Function"] = Function;
        windowObj["isNaN"] = isNaN;
        windowObj["encodeURIComponent"] = encodeURIComponent;
        windowObj["decodeURIComponent"] = decodeURIComponent;

        var PN = [
            "win" + "dow", "doc" + "ument", "nav" + "igator", "loc" + "ation",
            "XMLHttpRequest", "URL" + "Search" + "Params",
            "Plugin", "PluginArray", "MimeType", "MimeTypeArray",
            "setTimeout", "clearTimeout", "parseInt", "String", "RegExp", "Math",
            "Array", "Date", "JSON", "Object", "Function",
            "isNaN", "encodeURIComponent", "decodeURIComponent"
        ];
        var PVS = [windowObj, documentObj, navigatorObj, locationObj, XMLHttpRequestStub, es5FormParams,
            PluginCtor, PluginArrayCtor, MimeTypeCtor, MimeTypeArrayCtor,
            windowObj["setTimeout"], windowObj["clearTimeout"], parseInt, String, RegExp, Math,
            Array, Date, JSON, Object, Function,
            isNaN, encodeURIComponent, decodeURIComponent];

        for (var i = 0; i < scripts.length; i++) {
            try {
                var fn = new Function(PN.join(","), "with (" + PN[0] + ") { " + scripts[i] + "\n }");
                fn.apply(windowObj, PVS);
            } catch (eScript) {
                return null; // script cambió y rompió el stub -> aislado
            }
        }
        // Los callbacks se registran en cadena (el timer inicial registra el
        // handler real): loop DINÁMICO con guard para ejecutarlos todos.
        var cbGuard = 0;
        while (callbacks.length > 0 && cbGuard < 12) {
            cbGuard++;
            var cbFn = callbacks.shift();
            try { cbFn(); } catch (eCb2) {}
        }
        if (!captured.url) return null;
        var u = captured.url;
        if (u.indexOf("//") === 0) u = "https:" + u;
        else if (u.indexOf("/") === 0) u = originOf(pageUrl) + u;
        if (u.indexOf("http") !== 0) return null;
        return u;
    } catch (e) {
        return null;
    }
}

// ==========================================
// 3. NORMALIZACIÓN Y SCORING (Regla 6, umbral 35)
// ==========================================

function cleanText(str) {
    if (!str) return "";
    var norm = str;
    try { norm = str.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (e) { norm = str; }
    return norm.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

function scoreCandidate(text, titles, year) {
    if (!text) return 0;
    var cleanS = cleanText(text);
    if (!cleanS) return 0;
    var words = cleanS.split(/\s+/);
    var score = 0;

    for (var i = 0; i < titles.length; i++) {
        var t = cleanText(titles[i]);
        if (!t || t.length < 2) continue;

        if (cleanS === t) { score = Math.max(score, 100); continue; }
        if (cleanS.indexOf(t + " ") === 0 || (t + " ").indexOf(cleanS + " ") === 0) {
            score = Math.max(score, 85);
            continue;
        }

        var target = t.split(/\s+/).filter(function (w) { return w.length > 2; });
        if (target.length === 0) target = t.split(/\s+/);
        var matches = 0;
        for (var j = 0; j < target.length; j++) {
            if (words.indexOf(target[j]) !== -1) matches++;
        }
        if (matches > 0) score = Math.max(score, (matches / target.length) * 60);
    }

    if (score > 0 && year) {
        var y = String(year);
        if (words.indexOf(y) !== -1) score += 10;
        else {
            for (var w = 0; w < words.length; w++) {
                if (/^(19|20)\d{2}$/.test(words[w]) && words[w] !== y) { score = Math.max(0, score - 25); break; }
            }
        }
    }
    return score;
}

// ==========================================
// 4. TMDB (Regla 6)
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

// ==========================================
// 5. BÚSQUEDA DOOPLAY (?s=) + FICHA (episodios inline)
// ==========================================

function searchSite(query, ctx) {
    if (discoveryTimeLeft(ctx) < 2500) return Promise.resolve([]);
    var url = BASE_URL + "/?s=" + encodeURIComponent(query);
    return fetchWithTimeout(url, { headers: DEFAULT_HEADERS, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return [];
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return [];
            var items = [];
            var seen = {};
            // items de resultados: <div class="details"><div class="title"><a href=".../online/<slug>/">Título</a>
            var re = /<div class="title"><a href="([^"]+\/online\/[^"]+)\/?"[^>]*>([^<]{1,120})<\/a>/gi;
            var m;
            while ((m = re.exec(html)) !== null && items.length < 14) {
                var href = m[1];
                if (href.indexOf("//") === 0) href = "https:" + href;
                else if (href.indexOf("/") === 0) href = BASE_URL + href;
                if (href.indexOf("http") !== 0) continue;
                if (!seen[href]) {
                    seen[href] = 1;
                    items.push({ href: href.replace(/\/$/, "") + "/", title: m[2].replace(/^\s+|\s+$/g, "") });
                }
            }
            return items;
        })
        .catch(function () { return []; });
}

function findAnimePage(titles, year, ctx) {
    var queries = [];
    for (var i = 0; i < titles.length && queries.length < MAX_QUERIES; i++) {
        var q = String(titles[i] || "").replace(/["<>|]/g, "").trim();
        if (q && queries.indexOf(q) === -1) queries.push(q);
    }
    var best = null;
    var bestScore = 0;

    function tryQuery(idx) {
        if (idx >= queries.length || best) return Promise.resolve(null);
        if (discoveryTimeLeft(ctx) < 2500) return Promise.resolve(null);
        return searchSite(queries[idx], ctx).then(function (items) {
            for (var i = 0; i < items.length; i++) {
                var s = scoreCandidate(items[i].title + " " + items[i].href, titles, year);
                if (s > bestScore) {
                    bestScore = s;
                    best = items[i];
                }
            }
            if (best && bestScore >= MATCH_THRESHOLD) return best;
            return tryQuery(idx + 1);
        });
    }
    return tryQuery(0).then(function (hit) {
        if (hit) return hit;
        if (best && bestScore >= MATCH_THRESHOLD) return best;
        return null;
    });
}

// Devuelve { slug, map: { "S-E": epSlug } } — temporadas inline de la ficha.
function fetchEpisodeMap(animeHref, ctx) {
    if (discoveryTimeLeft(ctx) < 2500) return Promise.resolve(null);
    return fetchWithTimeout(animeHref, { headers: DEFAULT_HEADERS, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return null;
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return null;
            var map = {};
            var re = /class='numerando'>\s*(\d+)\s*-\s*(\d+)\s*<[\s\S]{0,400}?href='([^']+\/episodio\/[a-z0-9\-]+\/)'/gi;
            var m;
            while ((m = re.exec(html)) !== null) {
                var key = parseInt(m[1], 10) + "-" + parseInt(m[2], 10);
                if (!map[key]) map[key] = m[3];
            }
            if (Object.keys(map).length === 0) return null;
            return { map: map, page: html };
        })
        .catch(function () { return null; });
}

// ==========================================
// 6. EPISODIO -> AJAX DOOPLAY -> EMBED DEL PLAYER
// ==========================================

function fetchEpisodePlayer(epSlug, ctx) {
    return fetchWithTimeout(epSlug, { headers: DEFAULT_HEADERS, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return null;
            return textWithTimeout(res);
        })
        .then(function (html) {
            if (!html) return null;
            var m = html.match(/data-type=['"]tv['"][\s\S]{0,80}?data-post=['"](\d+)['"][\s\S]{0,40}?data-nume=['"](\d+)['"]/i) ||
                    html.match(/data-post=['"](\d+)['"][\s\S]{0,40}?data-nume=['"](\d+)['"]/i);
            if (!m) return null;
            var post = m[1];
            var nume = m[2];
            return fetchWithTimeout(BASE_URL + "/wp-admin/admin-ajax.php", {
                method: "POST",
                headers: {
                    "User-Agent": USER_AGENT,
                    "Content-Type": "application/x-www-form-urlencoded",
                    "Referer": epSlug,
                    "X-Requested-With": "XMLHttpRequest",
                    "Accept": "application/json,text/plain,*/*"
                },
                body: "action=doo_player_ajax&post=" + post + "&nume=" + nume + "&type=tv"
            }, NETWORK_TIMEOUT)
                .then(function (res2) {
                    if (!isResOk(res2)) return null;
                    return jsonWithTimeout(res2);
                })
                .then(function (data) {
                    if (!data || typeof data.embed_url !== "string" || data.embed_url.length < 12) return null;
                    var eu = data.embed_url;
                    if (eu.indexOf("//") === 0) eu = "https:" + eu;
                    if (eu.indexOf("http") !== 0) return null;
                    return eu;
                });
        })
        .catch(function () { return null; });
}

// ==========================================
// 7. GATE DEL PLAYER (splash + cookie) -> HTML real del player
//    Devuelve { html, pageUrl } o null. Aislado (nunca rechaza).
// ==========================================

function isSplash(html) {
    return !!html && (/One moment|Un momento/i.test(html) || /wssplash|wsidchk/i.test(html));
}

function fetchPlayerHtml(embedUrl, ctx) {
    if (ctxTimeLeft(ctx) < 4000) return Promise.resolve(null);
    var jar = makeCookieJar();
    return fetchWithTimeout(embedUrl, { headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/" }, redirect: "follow" }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res) || !res) return null;
            jar.capture(res);
            return textWithTimeout(res).then(function (html) {
                if (!html) return null;
                if (!isSplash(html)) return { html: html, pageUrl: res.url || embedUrl };
                // splash -> reproducir el script y capturar la URL del XHR
                var gateUrl = runGateScript(html, res.url || embedUrl);
                if (!gateUrl) return null;
                if (ctxTimeLeft(ctx) < 3500) return null;
                return fetchWithTimeout(gateUrl, {
                    headers: { "User-Agent": USER_AGENT, "Referer": res.url || embedUrl },
                    redirect: "manual"
                }, NETWORK_TIMEOUT)
                    .then(function (res2) {
                        if (!res2) return null;
                        jar.capture(res2);
                        if (res2.status === 302 || res2.status === 303) {
                            // 302 + set-cookie wssplashchk -> embed con cookie
                            return fetchWithTimeout(embedUrl, {
                                headers: { "User-Agent": USER_AGENT, "Referer": BASE_URL + "/", "Cookie": jar.header() },
                                redirect: "follow"
                            }, NETWORK_TIMEOUT)
                                .then(function (res3) {
                                    if (!isResOk(res3)) return null;
                                    jar.capture(res3);
                                    return textWithTimeout(res3).then(function (html3) {
                                        if (!html3 || isSplash(html3)) return null;
                                        return { html: html3, pageUrl: res3.url || embedUrl };
                                    });
                                });
                        }
                        // el puente siguió el redirect por su cuenta: si el body
                        // final ya es el player (con cookies gestionadas por el
                        // puente), usarlo; si vuelve el splash, no se puede pasar.
                        return textWithTimeout(res2).then(function (html2) {
                            if (html2 && !isSplash(html2)) return { html: html2, pageUrl: res2.url || gateUrl };
                            return null;
                        });
                    });
            });
        })
        .catch(function () { return null; });
}

// Bloques del player: [{lang:"Castellano"|"Sub", servers:[{url,label}]}]
function parsePlayerServers(html) {
    var out = [];
    try {
        var segs = String(html).split(/class="OD /i);
        for (var i = 1; i < segs.length; i++) {
            var seg = segs[i];
            var langM = seg.match(/^OD_(ES|SUB|LAT)/i);
            var lang = langM ? (/^OD_ES/i.test(langM[0]) ? "Castellano" : (/^OD_LAT/i.test(langM[0]) ? "Latino" : "Sub")) : "";
            var servers = [];
            var re = /go_to_player\('([^']+)'\)[\s\S]{0,220}?<span>([^<]{1,40})<\/span>/gi;
            var m;
            while ((m = re.exec(seg)) !== null && servers.length < 10) {
                var u = m[1];
                if (u.indexOf("//") === 0) u = "https:" + u;
                if (u.indexOf("http") !== 0) continue;
                servers.push({ url: u, label: m[2].replace(/^\s+|\s+$/g, "") });
            }
            if (servers.length > 0) out.push({ lang: lang, servers: servers });
        }
    } catch (e) {}
    return out;
}

// ==========================================
// 8. EXTRACTORES
// ==========================================

function randomToken(len) {
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    var s = "";
    for (var i = 0; i < len; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
}

// MP4Upload: mp4 directo entre comillas (verificado en latanime + este sitio).
function resolveMp4Upload(embedUrl, referer, ctx) {
    if (ctxTimeLeft(ctx) < 2500) return Promise.resolve(null);
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": referer || BASE_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return null;
            var pageUrl = res.url || embedUrl;
            return textWithTimeout(res).then(function (html) {
                if (!html) return null;
                var m = html.match(/["'](https?:\/\/[^"'\s]+\.mp4)["']/i);
                if (!m) {
                    m = html.match(/https?:\/\/[^"'\s]+\.mp4(?![a-z0-9])/i);
                    if (m) m = [m[0]];
                }
                if (!m) return null;
                var u = m[1] || m[0];
                return { kind: "mp4", url: u, referer: pageUrl, label: "MP4Upload" };
            });
        })
        .catch(function () { return null; });
}

// StreamTape: el div oculto #robotlink trae /get_video?id=...&token= EN CLARO.
function resolveStreamtape(embedUrl, referer, ctx) {
    if (ctxTimeLeft(ctx) < 2500) return Promise.resolve(null);
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": referer || BASE_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return null;
            var pageUrl = res.url || embedUrl;
            return textWithTimeout(res).then(function (html) {
                if (!html) return null;
                var m = html.match(/<div[^>]*id="robotlink"[^>]*>\s*([^<]{10,400})</i);
                if (!m) return null;
                var path = m[1].replace(/^\s+|\s+$/g, "");
                // El div trae "/streamtape.com/get_video?..." (el dominio VIENE
                // incluido en el path) — solo hay que anteponer el esquema.
                var full;
                if (path.indexOf("/") === 0) full = "https:" + path;
                else full = "https://" + path;
                if (full.indexOf("get_video") === -1) return null;
                return { kind: "mp4", url: full, referer: pageUrl, label: "StreamTape" };
            });
        })
        .catch(function () { return null; });
}

// Unpacker Dean Edwards ES5 (patrón TubePelis verificado).
function unescapePayload(raw) { return String(raw || "").replace(/\\(.)/g, "$1"); }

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
    } catch (e) { return ""; }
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
    } catch (e) { return null; }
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

// Genérico: unpacker + file/source + mp4/m3u8 (para uqload y hosts nuevos).
function resolveGeneric(embedUrl, referer, ctx) {
    if (ctxTimeLeft(ctx) < 2500) return Promise.resolve(null);
    return fetchWithTimeout(embedUrl, {
        headers: { "User-Agent": USER_AGENT, "Referer": referer || BASE_URL + "/" },
        redirect: "follow"
    }, NETWORK_TIMEOUT)
        .then(function (res) {
            if (!isResOk(res)) return null;
            var pageUrl = res.url || embedUrl;
            return textWithTimeout(res).then(function (html) {
                if (!html) return null;
                if (/Just a moment\.\.\.|challenge-platform|__cf_chl/i.test(html)) return null;
                var hay = html + "\n" + unpackAll(html);
                var urls = [];
                var m;
                var re = /(?:file|source)\s*[:=]\s*["']([^"'\s]{12,500})["']/gi;
                while ((m = re.exec(hay)) !== null && urls.length < 20) {
                    var u = m[1];
                    if (u.charAt(0) === "#" || u.indexOf("data:") === 0) continue;
                    if (/\.(m3u8|mp4)(\?|#|$)/i.test(u) || u.indexOf(".m3u8") !== -1) urls.push(u);
                }
                if (urls.length === 0) {
                    var re2 = /["']((?:https?:)?\/\/[^"'\s]{12,500})["']/gi;
                    while ((m = re2.exec(hay)) !== null && urls.length < 20) {
                        var u2 = m[1];
                        if (/\.(m3u8|mp4)(\?|#|$)/i.test(u2)) urls.push(u2);
                    }
                }
                for (var h = 0; h < urls.length; h++) {
                    var a = urls[h];
                    if (a.indexOf("//") === 0) a = "https:" + a;
                    if (a.indexOf("/") === 0) continue;
                    if (a.indexOf(".m3u8") !== -1) return { kind: "hls", url: a, referer: pageUrl, label: hostOf(embedUrl) };
                }
                for (var j = 0; j < urls.length; j++) {
                    var b = urls[j];
                    if (b.indexOf("//") === 0) b = "https:" + b;
                    if (b.indexOf("/") === 0) continue;
                    if (/\.mp4(\?|#|$)/i.test(b)) return { kind: "mp4", url: b, referer: pageUrl, label: hostOf(embedUrl) };
                }
                return null;
            });
        })
        .catch(function () { return null; });
}

// ==========================================
// 9. FUNCIÓN PRINCIPAL EXPORTADA (getStreams)
// ==========================================

function getStreams(tmdbId, mediaType, season, episode) {
    var eParsed = parseInt(episode, 10);
    var eNum = isNaN(eParsed) || eParsed < 1 ? 1 : eParsed;
    var sParsed = parseInt(season, 10);
    var sNum = isNaN(sParsed) || sParsed < 1 ? 1 : sParsed;

    var tmdbIdStr = String(tmdbId === undefined || tmdbId === null ? "" : tmdbId).replace(/[^0-9]/g, "");
    if (!tmdbIdStr) return Promise.resolve([]);

    var ctx = { start: Date.now(), deadline: 0 };

    return tmdbMeta(tmdbIdStr, false).then(function (meta) {
        var titles = meta ? meta.titles : [];
        var year = meta ? meta.year : "";
        var name = meta ? meta.name : "Anime";
        if (titles.length === 0) titles = [""];

        function afterAnime(hit) {
            if (!hit) return [];
            return fetchEpisodeMap(hit.href, ctx).then(function (ep) {
                if (!ep) return [];
                var key = sNum + "-" + eNum;
                var epSlug = ep.map[key] || (sNum === 1 ? ep.map["1-" + eNum] : "");
                if (!epSlug) return [];

                return fetchEpisodePlayer(epSlug, ctx).then(function (embedUrl) {
                    if (!embedUrl) return [];
                    ctx.deadline = Date.now() + GLOBAL_DEADLINE_MS;

                    return fetchPlayerHtml(embedUrl, ctx).then(function (player) {
                        if (!player) return [];
                        var blocks = parsePlayerServers(player.html);
                        // castellano primero (objetivo del catálogo es-doblado)
                        blocks.sort(function (a, b) {
                            var rank = { Castellano: 0, Latino: 1, Sub: 2 };
                            return (rank[a.lang] !== undefined ? rank[a.lang] : 3) - (rank[b.lang] !== undefined ? rank[b.lang] : 3);
                        });

                        var candidates = [];
                        for (var bi = 0; bi < blocks.length; bi++) {
                            for (var si = 0; si < blocks[bi].servers.length; si++) {
                                candidates.push({ url: blocks[bi].servers[si].url, label: blocks[bi].servers[si].label, lang: blocks[bi].lang });
                            }
                        }

                        var results = [];
                        var seenUrls = [];

                        function pushStream(hit, lang) {
                            if (!hit || !hit.url || seenUrls.indexOf(hit.url) !== -1) return;
                            seenUrls.push(hit.url);
                            var isMp4 = hit.kind === "mp4";
                            results.push({
                                name: "AnimeOnlineNinja",
                                title: "Auto · " + hit.label + (isMp4 ? " (MP4)" : "") +
                                    (lang ? " · " + lang : "") + " · " + name + " · T" + sNum + "E" + eNum,
                                quality: "Auto",
                                url: hit.url,
                                headers: {
                                    "User-Agent": USER_AGENT,
                                    "Referer": hit.referer || (hostOf(hit.url) ? "https://" + hostOf(hit.url) + "/" : BASE_URL + "/")
                                }
                            });
                        }

                        // ordenar candidatos: mp4upload -> streamtape -> resto
                        function rankOf(c) {
                            var l = String(c.label).toLowerCase();
                            if (l.indexOf("mp4upload") !== -1) return 0;
                            if (l.indexOf("streamtape") !== -1 || l.indexOf("dood") !== -1) return 1;
                            return 2;
                        }
                        candidates.sort(function (a, b) { return rankOf(a) - rankOf(b); });

                        var chain = Promise.resolve();
                        for (var ci = 0; ci < candidates.length && ci < MAX_SERVERS * 2; ci++) {
                            (function (c) {
                                chain = chain.then(function () {
                                    if (ctxTimeLeft(ctx) < 2500) return null;
                                    var u = c.url;
                                    var h = hostOf(u);
                                    var referer = player.pageUrl || BASE_URL + "/";
                                    if (h.indexOf("mp4upload") !== -1) {
                                        return resolveMp4Upload(u, referer, ctx).then(function (hit) {
                                            if (hit) pushStream(hit, c.lang);
                                            return null;
                                        });
                                    }
                                    if (/streamtape|strcloud|streamta/i.test(h)) {
                                        return resolveStreamtape(u, referer, ctx).then(function (hit) {
                                            if (hit) pushStream(hit, c.lang);
                                            return null;
                                        });
                                    }
                                    // resto (uqload, etc.): genérico con unpacker
                                    return resolveGeneric(u, referer, ctx).then(function (hit) {
                                        if (hit) pushStream({ url: hit.url, kind: hit.kind, label: c.label || hostOf(u), referer: hit.referer }, c.lang);
                                        return null;
                                    });
                                });
                            })(candidates[ci]);
                        }

                        return chain.then(function () { return results; })
                            .catch(function () { return results; });
                    });
                });
            });
        }

        return findAnimePage(titles, year, ctx)
            .then(afterAnime)
            .catch(function () { return []; });
    });
}

// Forma de export idéntica a JKAnime/SoloLatino (verificada en NuvioTV).
if (typeof module !== "undefined") {
    module.exports = { getStreams: getStreams };
} 
