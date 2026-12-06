# 🌌 Nuvio-Spectrum-Latino

> *"Si comprar no es poseer, el acceso libre y la preservación digital son una necesidad."*  
> Suite de plugins de alto rendimiento sin dependencias externas en **Español Latino, Castellano y Anime** para **Nuvio Media Hub** (Windows Desktop, Android TV y Amazon FireTV).

---

## 📖 Manifiesto

Este proyecto proporciona scrapers de alto rendimiento para **Nuvio Media Hub** con resolución de streams en paralelo y compatibilidad estricta con diferentes dispositivos. Cada plugin funciona en los **dos runtimes** de Nuvio: el motor **Hermes JS** de React Native (móvil) y el motor **QuickJS** de NuvioTV 1.1.0 (FireTV / Android TV), sin excepciones.

---

## 📦 Proveedores Incluidos & Estado

*(Sincronizado con `manifest.json` v2.12.0 — 14 scrapers)*

| ID del Scraper | Nombre | Películas | Series | Anime | Idiomas | Estado |
|---|---|:---:|:---:|:---:|---|:---:|
| `cinecalidad` | **CineCalidad** | ✅ | ✅ | ❌ | Latino | 🟢 Operativo |
| `pelisgo` | **PelisGO** | ✅ | ✅ | ❌ | Latino / Castellano | 🟢 Operativo |
| `lamovie` | **LaMovie** | ✅ | ❌ | ❌ | Latino / Sub | 🟢 Operativo |
| `sololatino` | **SoloLatino / Embed69** | ✅ | ✅ | ❌ | Latino / Castellano | 🟢 Operativo |
| `hackstore` | **HackStore2** | ✅ | ✅ | ❌ | Latino | 🟢 Operativo |
| `pelisforte` | **PelisForte** | ✅ | ✅ | ❌ | Latino / Castellano / Sub | 🟢 Operativo |
| `pelispedia` | **PelisPedia** | ✅ | ✅ | ✅ | Latino | 🟢 Operativo |
| `jkanime` | **JKAnime (AniList Engine)** | ✅ | ✅ | ✅ | Sub Español | 🟢 Operativo |
| `animeav1` | **AnimeAV1 (AniList Engine)** | ✅ | ✅ | ✅ | Sub / Latino | 🟢 Operativo |
| `latanime` | **Latanime** | ❌ | ✅ | ✅ | Castellano | 🟢 Operativo |
| `cinezo` | **Cinezo** | ✅ | ✅ | ❌ | Latino | 🟢 Operativo |
| `tubepelis` | **TubePelis** | ✅ | ❌ | ❌ | Latino | 🟢 Operativo |
| `animejara` | **AnimeJara** | — | — | — | Sub / Latino / Castellano | 🔴 Sitio caído (deshabilitado) |
| `animeonlineninja` | **AnimeOnlineNinja** | — | — | — | Sub / Castellano | 🟡 En espera del sitio (deshabilitado) |

**Notas de estado:**

- **Latanime** (v1.0.1): anime en **Castellano** con catálogo alfabético sin Cloudflare. OK.ru HLS H.264 144p–720p con resolución real por perfil + MP4Upload + DoodStream. NANA, Tougen Anki y Novia de alquiler verificados.
- **Cinezo** (v1.0.1): HLS directo por TMDB-ID (punkflix 4K + Flikhub), sin búsqueda ni matching de títulos.
- **AnimeJara**: el sitio está caído; el scraper permanece en el manifest con `enabled: false` por si regresa.
- **AnimeOnlineNinja** (v1.0.1): código completo y probado contra mock (Dooplay + gate WSSplash con mini-DOM ES5), pero la DB del sitio aún apunta a un host de player NXDOMAIN y su TLS sirve un certificado inválido para clientes. El provider lee el host del player dinámicamente: cuando el sitio se repare, basta con activarlo en el manifest.

---

## ⚡ Servidores & Resolvers Nativos

Todos los reproductores son decodificados bit a bit en **JavaScript Puro**, sin librerías externas:

- **Zilla HLS** (`player.zilla-networks.com`) → Extracción directa `.m3u8` Full HD 1080p.
- **Vimeos** (`vimeos.net`, `p2.vimeos.zip`) → Desempaquetador Dean Edwards Base 36/62.
- **GoodStream** (`goodstream.one`) → Inspección de playlist maestra y CDN `.urlset`.
- **KeKi Direct HLS** → Sesión + playlist maestra directa (PelisGO).
- **Gateway mp4.nu** → Películas y series por TMDB-ID sin scraping de catálogo (PelisForte).
- **StreamWish / Hgcloud / Hlswish / Flaswish** → Extracción HLS 1080p.
- **VidHide / Filelions / Minochinos** → Extracción HLS 1080p.
- **fastream** (wrapper `trembed`) → HLS ~720p vía trid/trtype (PelisPedia).
- **Filemoon / Byse** (`filemoon.sx`, `bysekoze.com`) → Extracción directa HLS 1080p.
- **MP4Upload** (`mp4upload.com`) → Detección dinámica FHD 1080p y enlaces `.mp4`.
- **Streamtape** (`streamtape.com`) → Extracción de tokens `robotlink` `.mp4` en claro.
- **OK.ru** → Decodificación de entidades + `hlsManifestUrl` y perfiles MP4 por resolución (H.264 144p–720p, compatible con TV) (Latanime).
- **DoodStream** → Patrón estándar `pass_md5` + CDN (Latanime, TubePelis).
- **PunkFlix 4K / Flikhub** → HLS directo construido por TMDB-ID, 4K/1080p (Cinezo).
- **Byse PoW + AES** → Minado síncrono de Proof-of-Work SHA-256 y descifrado AES-256-CBC en ES5 puro (TubePelis).
- **SoloLatino AES/PoW** → Minado síncrono de Proof-of-Work SHA-256 (< 4ms) y descifrado AES-256-CBC puro.
- **WSSplash mini-DOM** → Ejecución del script del gate con stubs ES5 para capturar la URL del XHR (AnimeOnlineNinja).
- **AniList Engine** → Búsqueda por AniList + normalización TMDB para anime (JKAnime, AnimeAV1).

---

## 🛠️ Reglas Técnicas & Compatibilidad Hermes (móvil) + QuickJS (NuvioTV)

Los plugins de este repositorio cumplen estrictamente las restricciones de los dos motores de Nuvio:

1. **Zero Asynchronous Dynamic Evaluation:** Prohibido el uso de `async / await` o generadores en los scrapers. Todos los flujos usan **Cadenas de Promesas tradicionales (`.then()` / `.catch())`** y sintaxis ES5 pura.
2. **Zero Dependencies:** Sin `require('axios')`, `require('cheerio')`, `require('crypto')` ni `Buffer`.
3. **Zero Timers en QuickJS (NuvioTV):** el runtime de la TV **no expone `setTimeout` / `clearTimeout`**. Los timeouts locales usan los helpers `timerSet` / `timerClear` con `try / catch`: si el runtime no tiene timers, el timeout se degrada y protegen el deadline global y los timeouts del puente nativo (OkHttp). Sin este patrón, cada `fetch` devolvía `null` en TV (fix v1.0.1 en `latanime`, `cinezo`, `tubepelis` y `animeonlineninja`).
4. **Prohibido `new URL()`, `URLSearchParams` y APIs de navegador:** todo el parsing de URLs, HTML y JSON se hace con regex y operaciones de cadena ES5.
5. **Red blindada:** `fetchWithTimeout` (2400–2800 ms) + timeout en el cuerpo tras headers 200 + **deadline global de 8000–10000 ms** medido con `Date.now()` + límite de ~1 MB por cuerpo.
6. **Criptografía Pura:** Implementación de Base64 URL-safe, SHA-256 y AES-256 en arrays tipados nativos (`Uint8Array` / `DataView`).
7. **Filtro Anti-Falsos Positivos:** Validación estricta por umbral de puntuación (`score >= 35`) contra la metadata de TMDB para evitar películas ajenas cuando no hay resultados.
8. **Detección Dinámica de Calidad:** Inspección real de directivas `#EXT-X-STREAM-INF` y tags de CDN para garantizar resoluciones legítimas (1080p / 720p / 4K).
9. **Resolvers Aislados:** cada extractor termina en `.catch → null / []`; un host caído o con Cloudflare nunca rompe el provider completo.
10. **Export y versionado:** forma estándar `module.exports = { getStreams: getStreams }` y **bump obligatorio de versión** en `manifest.json` al cambiar cualquier archivo (invalida el caché de bytecode de NuvioTV).

---

## 🧪 Pruebas, Ejemplos de Uso & URL del Manifest

El repositorio incluye un **Runner & Auditor de Streams** que valida conectividad en vivo, mide latencia en milisegundos y verifica la respuesta `HTTP 200/206` de cada CDN.

```bash
# Probar una película con un proveedor
node test.js <TMDB_ID> movie <proveedor>

# Probar una serie con temporada y episodio
node test.js <TMDB_ID> tv <temporada> <episodio> <proveedor>

# Probar TODOS los proveedores en paralelo simultáneamente
node test.js <TMDB_ID> <movie|tv> [temporada] [episodio] all

# Ejemplos reales
node test.js 533535 movie all
node test.js 56568 tv 1 1 latanime      # NANA en castellano (Latanime)
node test.js 27205 movie cinezo         # El Origen 4K (Cinezo)
```

🔗 **URL del Manifest para Nuvio Media Hub:**

Para instalar o actualizar este repositorio en Nuvio Media Hub, agrega la siguiente URL en la sección de Plugins:

```
https://raw.githubusercontent.com/SPECTRUM00-prog/Nuvio-Providers-Latino/main/manifest.json
```

> 💡 Si un provider dejó de funcionar en TV tras una actualización, vuelve a importar el manifest y **cierra y reabre la app**: el bump de versión obliga a NuvioTV a recompilar el scraper y descartar el caché de bytecode.

---

## ⚖️ Disclaimer

- **Ningún contenido es alojado ni almacenado por este repositorio.**
- Los proveedores (scrapers) únicamente indexan y obtienen enlaces de contenido disponible públicamente en sitios web de terceros.
- Los usuarios finales son los únicos responsables del uso del software y del cumplimiento de las leyes locales aplicables en su región.
- Para asuntos, reclamaciones o avisos relacionados con derechos de autor (DMCA), comuníquese directamente con los servidores y servicios web donde se encuentra alojado el contenido real.
