import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {
  AUTO_GRID_MIN_ROOMS,
  CATALOG_VIEW_STORAGE_KEY,
  effectiveCatalogView,
  isCatalogView,
  parseCatalogViewSetting,
  parseGuestCatalogView,
  resolveCatalogDefaultView,
} from "@/lib/roomsCatalogView";

/**
 * Вид каталога `/rooms` («Список» / «Сетка») и настройка «Вид каталога по умолчанию».
 *
 *   npm run check:catalog-view                  # логика, база, ручка, страница, браузер (dev-сервер)
 *   npm run check:catalog-view -- --skip-http   # только логика и база
 *   npm run check:catalog-view -- --skip-browser
 *
 * 1. Правила (`lib/roomsCatalogView.ts`): auto / list / grid, порог 3/4 на границах, явный выбор не зависит от числа категорий,
 *    выбор гостя приоритетнее настройки, мусор вместо настройки и вместо выбора гостя; исходники: выбор гостя — sessionStorage,
 *    вид не зависит от фильтров, карточки в разметке одни, переключатель вне панели фильтров.
 * 2. База (временная): нет строки / повреждённое значение / чужой тип → «Автоматически» без исключения; запись и чтение трёх
 *    значений; запись не трогает другие настройки, категории и продажу; в счёт «Автоматически» идут только опубликованные и
 *    в продаже (черновик и снятая с продажи не считаются) — по тому же читателю `getActiveRooms`, что отдаёт каталогу страница.
 * 3. Ручка `POST /api/admin/rooms/catalog-view`: без входа — 401, чужой и отсутствующий Origin при действующей сессии — 403 без
 *    записи, битое тело, лишние ключи и неизвестное значение — 400 без записи, верное — 200 и запись.
 * 4. Страница `/rooms`: начальный вид в разметке следует настройке и числу категорий, карточки в разметке одни (не дублируются),
 *    переключатель вне панели фильтров, скрипт `RoomsViewBootstrap` — обычный текст без экранирования; его код исполняется в
 *    песочнице `vm` на подставных `window` и `document` (выбор гостя, мусор, сбой хранилища, нет списка).
 * 5. Браузер (свой headless Chrome из командной строки, общий браузер не трогается; нет Chrome — шаг пропущен и сказано): через
 *    прокладку на страницу вставляется тестовый код (выставляет sessionStorage до сайта; после гидратации нажимает кнопки и
 *    записывает состояние в DOM). Гидратация без предупреждений даже когда выбор гостя расходится с серверной разметкой, ниже lg
 *    одна колонка и переключатель скрыт при сохранённом предпочтении, границы 1024/1023, клик по переключателю меняет только вид
 *    (страница не перезагружается, адрес, сортировка и подборка прежние), единственная карточка в сетке не растянута, хранилище
 *    недоступно — каталог работает с настройкой владельца.
 *
 * РАБОЧАЯ БАЗА НЕ ОТКРЫВАЕТСЯ: база и сервер — во временной папке ОС; пути заданы до импорта модулей базы. Падение — код 1.
 */

const SKIP_HTTP = process.argv.includes("--skip-http");
const SKIP_BROWSER = process.argv.includes("--skip-browser");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

// ── HTTP ─────────────────────────────────────────────────────────────────────

interface Reply {
  status: number;
  body: string;
  json: Record<string, unknown>;
}

let cookie = "";
function request(port: number, method: string, urlPath: string, body?: unknown, opts: { raw?: string; origin?: string | null; anon?: boolean } = {}): Promise<Reply> {
  const payload = opts.raw ?? (body === undefined ? "" : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const origin = opts.origin === undefined ? `http://127.0.0.1:${port}` : opts.origin;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: urlPath,
        agent: false,
        headers: {
          ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
          ...(cookie && !opts.anon ? { cookie } : {}),
          ...(origin ? { origin } : {}),
        },
      },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => {
          const setCookie = res.headers["set-cookie"];
          if (setCookie && !opts.anon) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
          const raw = Buffer.concat(parts).toString("utf8");
          let json: Record<string, unknown> = {};
          try {
            json = JSON.parse(raw);
          } catch {
            // не JSON — страница
          }
          resolve({ status: res.statusCode ?? 0, body: raw, json });
        });
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

// ── браузер: прокладка перед сайтом и тестовая вставка ───────────────────────

const CHROME_CANDIDATES = [process.env.CHROME_BIN ?? "", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
const findChrome = (): string | null => CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? null;

interface Injection {
  head: string;
  tail: string;
}

/**
 * Прокладка: переправляет запросы на сервер сайта и в ответ на страницу `/rooms` вставляет тестовый код — в начало (до всего
 * остального: хранилище гостя) и в конец (после гидратации: действия и запись результата в <pre id="__result">). Ответ сайта не
 * меняется ничем, кроме этой вставки.
 */
function startProxy(targetPort: number, inject: () => Injection): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      // Узкие окна: headless Chrome уже ~500 px не делает, поэтому страница показывается в iframe нужной ширины
      if ((req.url ?? "").startsWith("/__frame")) {
        const w = Number(new URL(req.url ?? "", "http://x").searchParams.get("w")) || 390;
        const h = Number(new URL(req.url ?? "", "http://x").searchParams.get("h")) || 900;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body style="margin:0"><iframe src="/rooms" style="border:0;width:${w}px;height:${h}px"></iframe></body></html>`);
        return;
      }
      const upstream = http.request(
        { host: "127.0.0.1", port: targetPort, method: req.method, path: req.url, headers: { ...req.headers, "accept-encoding": "identity" }, agent: false },
        (up) => {
          const isRooms = ["/rooms", "/about"].includes((req.url ?? "").split("?")[0] ?? "") && String(up.headers["content-type"] ?? "").includes("text/html");
          if (!isRooms) {
            res.writeHead(up.statusCode ?? 502, up.headers);
            up.pipe(res);
            return;
          }
          const parts: Buffer[] = [];
          up.on("data", (d) => parts.push(d));
          up.on("end", () => {
            const { head, tail } = inject();
            const html = Buffer.concat(parts)
              .toString("utf8")
              .replace(/<head[^>]*>/, (m) => `${m}<script>${head}</script>`)
              .replace(/<\/body>/, () => `<script>${tail}</script></body>`);
            const headers = { ...up.headers };
            delete headers["content-length"];
            delete headers["transfer-encoding"];
            res.writeHead(up.statusCode ?? 200, headers);
            res.end(html);
          });
        }
      );
      upstream.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    });
    // Горячая перезагрузка dev-сервера (WebSocket) идёт через ту же прокладку: без неё dev-страница не гидратируется
    server.on("upgrade", (req, socket, head) => {
      const upstream = net.connect(targetPort, "127.0.0.1", () => {
        const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
        upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
        if (head.length) upstream.write(head);
        socket.pipe(upstream);
        upstream.pipe(socket);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("error", () => upstream.destroy());
    });
    server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as net.AddressInfo).port, close: () => server.close() }));
  });
}

interface Snap {
  innerWidth: number;
  hydrated: boolean;
  scrollW: number;
  view: string | null;
  display: string | null;
  columns: number;
  articles: number;
  switchDisplay: string | null;
  pressed: string[];
  buttonLabels: string[];
  cardWidth: number;
  listWidth: number;
  cardTops: number[];
  cardHeights: number[];
  overflowing: number;
  photoHeights: number[];
  actionGaps: number[];
  photoGaps: number[];
  stored: string | null;
  shortlist: string | null;
  sort: string[];
  href: string;
  marker: string | null;
}

interface BrowserRun {
  result: { after: Snap; before?: Snap | null; afterGrid?: Snap; afterList?: Snap } | null;
  consoleProblems: string[];
  stderrTail: string;
}

/** Страница `/rooms` через прокладку в headless Chrome: DOM после работы тестовой вставки и сообщения консоли */
function runBrowser(chrome: string, proxyPort: number, width: number, height = 900, framed = false, urlPath = "/rooms"): Promise<BrowserRun> {
  const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "catalog-view-chrome-"));
  return new Promise((resolve) => {
    const proc = spawn(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        `--user-data-dir=${profile}`,
        `--window-size=${framed ? 1280 : width},${height}`,
        "--enable-logging=stderr",
        "--v=0",
        "--virtual-time-budget=60000",
        "--dump-dom",
        framed ? `http://localhost:${proxyPort}/__frame?w=${width}` : `http://localhost:${proxyPort}${urlPath}`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let dom = "";
    let err = "";
    proc.stdout.on("data", (d) => (dom += d));
    proc.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => proc.kill("SIGKILL"), 120_000);
    proc.on("close", () => {
      clearTimeout(timer);
      fs.rmSync(profile, { recursive: true, force: true });
      const m = dom.match(/<pre id="__result"[^>]*>([\s\S]*?)<\/pre>/);
      let result: BrowserRun["result"] = null;
      if (m) {
        const raw = m[1]!.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
        try {
          result = JSON.parse(raw);
        } catch {
          result = null;
        }
      }
      const consoleProblems = err
        .split("\n")
        .filter((line) => /CONSOLE/.test(line) && /(ERROR|WARNING|Warning:|hydrat|did not match|mismatch|Uncaught)/i.test(line))
        // горячая перезагрузка dev-сервера через прокладку не подключается — это не страница
        .filter((line) => !/WebSocket|_next\/webpack-hmr|favicon/i.test(line));
      resolve({ result, consoleProblems, stderrTail: err.slice(-6000) });
    });
  });
}

/** Снимок страницы `/rooms` для глаз (только при CATALOG_VIEW_SHOTS=<папка>): та же прокладка, окно нужной высоты */
function runShot(chrome: string, proxyPort: number, width: number, height: number, file: string, framed = false): Promise<void> {
  const profile = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "catalog-view-shot-"));
  return new Promise((resolve) => {
    const proc = spawn(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--hide-scrollbars",
        `--user-data-dir=${profile}`,
        `--window-size=${framed ? 1280 : width},${height}`,
        "--virtual-time-budget=60000",
        `--screenshot=${file}`,
        framed ? `http://localhost:${proxyPort}/__frame?w=${width}&h=${height}` : `http://localhost:${proxyPort}/rooms`,
      ],
      { stdio: "ignore" }
    );
    const timer = setTimeout(() => proc.kill("SIGKILL"), 120_000);
    proc.on("close", () => {
      clearTimeout(timer);
      fs.rmSync(profile, { recursive: true, force: true });
      resolve();
    });
  });
}

/** Общая часть тестовой вставки: снимок состояния страницы и запись результата */
const SNAPSHOT_FN = `
function store(key){ try { return sessionStorage.getItem(key); } catch (e) { return "ERR"; } }
function snap(){
  var list = document.querySelector("[data-rooms-list]");
  var group = document.querySelector('[role="group"][aria-label="Вид каталога"]');
  var btns = group ? Array.prototype.slice.call(group.querySelectorAll("button")) : [];
  var cs = list ? getComputedStyle(list) : null;
  var cards = list ? Array.prototype.slice.call(list.querySelectorAll("article")) : [];
  var first = cards[0];
  var sort = Array.prototype.slice.call(document.querySelectorAll("button[aria-haspopup=menu]")).map(function(b){return b.textContent.trim()});
  return {
    innerWidth: window.innerWidth,
    hydrated: !!list && Object.keys(list).some(function(k){return k.indexOf("__reactProps") === 0 || k.indexOf("__reactFiber") === 0}),
    scrollW: document.documentElement.scrollWidth,
    view: list ? list.getAttribute("data-view") : null,
    display: cs ? cs.display : null,
    columns: cs && cs.display === "grid" ? cs.gridTemplateColumns.split(" ").filter(Boolean).length : 0,
    articles: cards.length,
    switchDisplay: group ? getComputedStyle(group).display : null,
    pressed: btns.map(function(b){return b.getAttribute("aria-pressed")}),
    buttonLabels: btns.map(function(b){return b.getAttribute("aria-label")}),
    cardWidth: first ? Math.round(first.getBoundingClientRect().width) : 0,
    listWidth: list ? Math.round(list.getBoundingClientRect().width) : 0,
    cardTops: cards.map(function(c){return Math.round(c.getBoundingClientRect().top)}),
    cardHeights: cards.map(function(c){return Math.round(c.getBoundingClientRect().height)}),
    photoHeights: cards.map(function(c){var p = c.querySelector("div.grid > div"); return p ? Math.round(p.getBoundingClientRect().height) : 0}),
    photoGaps: cards.map(function(c){var g = c.querySelector("div.grid"); if (!g || g.children.length < 2) return -1; return Math.round(g.children[1].getBoundingClientRect().top - g.children[0].getBoundingClientRect().bottom)}),
    actionGaps: cards.map(function(c){var a = c.querySelector('[class*="container/actions"]'); return a ? Math.round(c.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom) : -1}),
    overflowing: cards.filter(function(c){return c.scrollWidth > c.clientWidth + 1}).length,
    stored: store(${JSON.stringify(CATALOG_VIEW_STORAGE_KEY)}),
    shortlist: store("panorama.roomsShortlist"),
    sort: sort,
    href: location.pathname + location.search,
    marker: window.__marker || null
  };
}
function finish(extra){
  var out = document.createElement("pre");
  out.id = "__result";
  out.textContent = JSON.stringify(Object.assign({after: snap()}, extra || {}));
  (window.parent !== window ? window.parent.document : document).body.appendChild(out);
}
function whenReady(fn){
  var n = 0;
  (function tick(){
    var s = snap();
    if ((s.hydrated && document.readyState === "complete") || n++ > 150) { setTimeout(fn, 800); } else { setTimeout(tick, 200); }
  })();
}
function clickSteps(labels, done, acc){
  acc = acc || [];
  if (!labels.length) { done(acc); return; }
  var group = document.querySelector('[role="group"][aria-label="Вид каталога"]');
  var btn = group && group.querySelector('button[aria-label="' + labels[0] + '"]');
  if (btn) btn.click();
  setTimeout(function(){ acc.push(snap()); clickSteps(labels.slice(1), done, acc); }, 700);
}
`;

const SEED_MARKER = "window.__marker = 'm1';";
const seedStorage = (key: string, value: string) => `try { sessionStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)}); } catch (e) {}`;

const scenario = {
  /** Ничего не выбрано: вид владельца и чистая гидратация */
  plain: (): Injection => ({ head: SEED_MARKER, tail: `${SNAPSHOT_FN} whenReady(function(){ finish({}); });` }),
  /** Гость уже выбирал: sessionStorage выставлен до сайта */
  stored: (view: string): Injection => ({ head: `${SEED_MARKER} ${seedStorage(CATALOG_VIEW_STORAGE_KEY, view)}`, tail: `${SNAPSHOT_FN} whenReady(function(){ finish({}); });` }),
  /** Подборка есть; «Сетка» → «Список» → «Сетка»: страница не перезагружается, подборка и сортировка прежние */
  clicks: (): Injection => ({
    head: `${SEED_MARKER} ${seedStorage("panorama.roomsShortlist", "standard")}`,
    tail: `${SNAPSHOT_FN}
      whenReady(function(){
        var before = snap();
        clickSteps(["Сетка", "Список", "Сетка"], function(steps){ finish({before: before, afterGrid: steps[0], afterList: steps[1], afterGrid2: steps[2]}); });
      });`,
  }),
  /** Контроль: тот же запрет хранилища на странице без каталога — откуда берутся ошибки консоли */
  blockedProbe: (): Injection => ({
    head: `try { Object.defineProperty(window, "sessionStorage", { configurable: true, get: function(){ throw new Error("denied"); } }); } catch (e) {}`,
    tail: `setTimeout(function(){ var o = document.createElement("pre"); o.id = "__result"; o.textContent = JSON.stringify({after: {ok: true}}); document.body.appendChild(o); }, 8000);`,
  }),
  /** sessionStorage недоступен (приватный режим, запрет сайта): обращение к нему бросает исключение */
  blocked: (): Injection => ({
    head: `${SEED_MARKER} try { Object.defineProperty(window, "sessionStorage", { configurable: true, get: function(){ throw new Error("denied"); } }); } catch (e) { window.__blockFailed = true; }`,
    tail: `${SNAPSHOT_FN}
      whenReady(function(){
        var before = snap();
        clickSteps(["Список", "Сетка"], function(steps){ finish({before: before, afterList: steps[0], afterGrid: steps[1], blockFailed: !!window.__blockFailed}); });
      });`,
  }),
};

// ── основная проверка ────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-catalog-view-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.mkdirSync(MEDIA, { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);

  const watched = ["data/hotel.db"].map((p) => path.resolve(p));
  const stamp = (p: string) => (fs.existsSync(p) ? `${fs.statSync(p).mtimeMs}:${fs.statSync(p).size}` : "нет");
  const before = watched.map(stamp);
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");

  // ═══ 1. Правила ═══════════════════════════════════════════════════════════════════════════
  console.log("\nПравила (без базы)");
  check(`порог: ${AUTO_GRID_MIN_ROOMS} категории — граница сетки`, AUTO_GRID_MIN_ROOMS === 4);
  const autoAt = (n: number) => resolveCatalogDefaultView("auto", n);
  check("«Автоматически»: 0, 1, 2, 3 категории → список", [0, 1, 2, 3].every((n) => autoAt(n) === "list"), [0, 1, 2, 3].map(autoAt).join());
  check("«Автоматически»: 4, 5, 10, 200 категорий → сетка", [4, 5, 10, 200].every((n) => autoAt(n) === "grid"), [4, 5, 10, 200].map(autoAt).join());
  check("«Список» и «Сетка» от числа категорий не зависят", [0, 1, 3, 4, 50].every((n) => resolveCatalogDefaultView("list", n) === "list" && resolveCatalogDefaultView("grid", n) === "grid"));
  check("выбор гостя приоритетнее настройки в обе стороны", effectiveCatalogView("grid", "list") === "grid" && effectiveCatalogView("list", "grid") === "list");
  check("нет выбора гостя — начальный вид", effectiveCatalogView(null, "grid") === "grid" && effectiveCatalogView(null, "list") === "list");
  const junk: unknown[] = [undefined, null, "", " ", "AUTO", "Grid", "tiles", "three", 0, 1, true, {}, [], ["grid"], "grid ", "list\n"];
  check("настройка: мусор, чужой тип и другой регистр → «Автоматически»", junk.every((v) => parseCatalogViewSetting(v) === "auto"), junk.map((v) => `${JSON.stringify(v)}→${parseCatalogViewSetting(v)}`).join(" "));
  check("настройка: три допустимых значения сохраняются", (["auto", "list", "grid"] as const).every((v) => parseCatalogViewSetting(v) === v));
  const guestJunk = [undefined, null, "", "auto", "Grid", "tiles", "grid ", "list;"];
  check("выбор гостя: мусор и «auto» → нет выбора; list/grid принимаются", guestJunk.every((v) => parseGuestCatalogView(v as string | null | undefined) === null) && parseGuestCatalogView("grid") === "grid" && parseGuestCatalogView("list") === "list");
  check("isCatalogView отвергает «auto»", !isCatalogView("auto") && isCatalogView("list") && isCatalogView("grid"));

  const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const guestHook = stripComments(read("components/rooms-catalog/useGuestCatalogView.ts"));
  check("выбор гостя — sessionStorage вкладки, не localStorage; чтение и запись в try/catch", /sessionStorage/.test(guestHook) && !/localStorage/.test(guestHook) && (guestHook.match(/try \{/g) ?? []).length >= 2);
  const catalogSrc = read("components/rooms-catalog/RoomsCatalog.tsx");
  check("вид каталога считается без фильтров: из `defaultView` страницы и выбора гостя, `visibleRooms` в нём нет", /effectiveCatalogView\(guestView\.view, defaultView\)/.test(catalogSrc));
  const pageSrc = read("app/(site)/rooms/page.tsx");
  check("страница считает начальный вид по тому же списку, который отдаёт каталогу (`getActiveRooms`, до фильтров и дат)", /const rooms = getActiveRooms\(\)/.test(pageSrc) && /resolveCatalogDefaultView\(getRoomsCatalogViewSetting\(\), rooms\.length\)/.test(pageSrc) && /<CatalogProvider rooms=\{rooms\}/.test(pageSrc));
  check("карточки в исходнике одни: один `.map` по выдаче и один `<RoomCatalogCard`, второй раскладки нет", (catalogSrc.match(/visibleRooms\.map\(/g) ?? []).length === 1 && (catalogSrc.match(/<RoomCatalogCard/g) ?? []).length === 1);
  const toolbarSrc = read("components/rooms-catalog/RoomsToolbar.tsx");
  const panelSrc = read("components/rooms-catalog/CatalogFiltersPanel.tsx");
  check("переключатель вида — в тулбаре рядом с сортировкой, в панели фильтров его нет", /<RoomsViewSwitch/.test(toolbarSrc) && !/RoomsViewSwitch|catalog-view|CatalogView/.test(panelSrc));
  const switchSrc = read("components/rooms-catalog/RoomsViewSwitch.tsx");
  check("переключатель: кнопки type=button (не отправляют форму), aria-pressed, доступные названия, скрыт CSS-ом ниже lg", (switchSrc.match(/type="button"/g) ?? []).length === 1 && /aria-pressed=\{selected\}/.test(switchSrc) && /aria-label=\{label\}/.test(switchSrc) && /hidden[^"]*lg:inline-flex/.test(switchSrc));

  // ═══ 2. База ══════════════════════════════════════════════════════════════════════════════
  console.log("\nБаза (временная)");
  const ADMIN = { email: "catalog-view@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.catalog-view.invalid",
    SMTP_USER: "catalog-view",
    SMTP_PASS: "catalog-view",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  let proxy: { close: () => void } | undefined;
  try {
    const { db } = await import("@/lib/db");
    const setting = await import("@/lib/db/roomsCatalogView");
    const rooms = await import("@/lib/db/rooms");
    const { getActiveRooms } = await import("@/lib/rooms");

    const one = <T,>(sql: string, ...args: unknown[]) => db.prepare(sql).get(...args) as T | undefined;
    const rawSetting = () => one<{ value: string }>("SELECT value FROM site_settings WHERE key = 'rooms.catalog_view'")?.value ?? null;
    const setRaw = (value: string) => db.prepare("INSERT INTO site_settings (key, value) VALUES ('rooms.catalog_view', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(value);
    const fingerprint = (tables: string[]) => JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()));
    const catalogTables = ["room_categories", "room_overrides", "room_category_media", "room_category_amenities"];
    const active = () => getActiveRooms().map((r) => r.id);
    const shown = () => resolveCatalogDefaultView(setting.getRoomsCatalogViewSetting(), getActiveRooms().length);

    check("строки нет → «Автоматически»", rawSetting() === null && setting.getRoomsCatalogViewSetting() === "auto");
    const seeded = active();
    check(`новая база: ${seeded.length} категории в продаже → список (меньше порога)`, seeded.length < AUTO_GRID_MIN_ROOMS && shown() === "list", String(seeded.length));

    const catalogBefore = fingerprint(catalogTables);
    db.prepare("INSERT INTO site_settings (key, value) VALUES ('services.expanded_intro', ?) ON CONFLICT (key) DO NOTHING").run(JSON.stringify({ label: null, heading: "Другая настройка" }));
    const otherRows = () => JSON.stringify(db.prepare("SELECT key, value, updated_at FROM site_settings WHERE key <> 'rooms.catalog_view' ORDER BY key").all());
    const otherBefore = otherRows();
    for (const value of ["list", "grid", "auto", "grid"] as const) {
      setting.setRoomsCatalogViewSetting(value);
      if (setting.getRoomsCatalogViewSetting() !== value || rawSetting() !== JSON.stringify(value)) check(`запись и чтение «${value}»`, false, String(rawSetting()));
    }
    check("запись и чтение list / grid / auto; значение хранится JSON-строкой", setting.getRoomsCatalogViewSetting() === "grid" && rawSetting() === '"grid"');
    check("повторные записи не плодят строки: ключ вида каталога один", (one<{ n: number }>("SELECT COUNT(*) n FROM site_settings WHERE key = 'rooms.catalog_view'")?.n ?? 0) === 1);
    check("запись не трогает другие настройки, категории, фото, удобства и продажу", otherRows() === otherBefore && fingerprint(catalogTables) === catalogBefore);

    const broken: [string, string][] = [
      ["не JSON", "{не json"],
      ["пустая строка", ""],
      ["неизвестное значение", JSON.stringify("tiles")],
      ["другой регистр", JSON.stringify("GRID")],
      ["число", "3"],
      ["null", "null"],
      ["объект", JSON.stringify({ view: "grid" })],
      ["массив", JSON.stringify(["grid"])],
    ];
    const brokenResults = broken.map(([label, raw]) => {
      setRaw(raw);
      try {
        return { label, value: setting.getRoomsCatalogViewSetting(), thrown: false };
      } catch {
        return { label, value: "исключение", thrown: true };
      }
    });
    check("повреждённая настройка (не JSON, пусто, неизвестное, число, null, объект, массив) → «Автоматически», без исключения", brokenResults.every((r) => !r.thrown && r.value === "auto"), JSON.stringify(brokenResults.filter((r) => r.value !== "auto")));
    db.prepare("DELETE FROM site_settings WHERE key = 'rooms.catalog_view'").run();
    check("удаление строки возвращает «Автоматически»", setting.getRoomsCatalogViewSetting() === "auto");

    // ── «Автоматически» считает только опубликованные и в продаже ──
    const READY = { pricePerNight: 9500, capacity: 4, unitsCount: 5 };
    const mkPublished = (name: string): string => {
      const { id } = rooms.createRoomCategoryDraft(name);
      if (!rooms.updateRoomCategory(id, { ...READY }).ok) throw new Error(`заполнение ${name}`);
      if (!rooms.publishRoomCategory(id).ok) throw new Error(`публикация ${name}`);
      return id;
    };
    const draftId = rooms.createRoomCategoryDraft("Черновик вида каталога").id;
    check("черновик в счёт не идёт", active().length === seeded.length && !active().includes(draftId));
    const pool: string[] = [];
    while (seeded.length + pool.length < 6) pool.push(mkPublished(`Вид каталога — ${pool.length + 1}`));
    const everyone = [...seeded, ...pool];
    /** Ровно первые n категорий в продаже, остальные опубликованы, но сняты с продажи */
    const setActive = (n: number) => {
      for (const [i, id] of everyone.entries()) rooms.setRoomCategoriesSale([id], i < n);
    };
    setActive(3);
    check("ровно 3 опубликованные в продаже (3 снятых и черновик рядом) → список", active().length === 3 && shown() === "list", String(active().length));
    setActive(4);
    check("ровно 4 → сетка", active().length === 4 && shown() === "grid", String(active().length));
    rooms.setRoomCategoriesSale([everyone[3]!], false);
    check("снятая с продажи уходит из счёта: 4 → 3 → список", active().length === 3 && shown() === "list" && !active().includes(everyone[3]!));
    rooms.setRoomCategoriesSale([everyone[3]!], true);
    check("возврат в продажу: 3 → 4 → сетка", active().length === 4 && shown() === "grid");
    setting.setRoomsCatalogViewSetting("list");
    check("явный «Список» остаётся списком при 4 категориях", shown() === "list");
    setting.setRoomsCatalogViewSetting("grid");
    setActive(1);
    check("явная «Сетка» остаётся сеткой при одной категории", active().length === 1 && shown() === "grid");
    setActive(4);
    setting.setRoomsCatalogViewSetting("auto");

    // ═══ 3–5. HTTP ═══════════════════════════════════════════════════════════════════════════
    if (SKIP_HTTP) {
      console.log("\nHTTP и браузер: пропущено (--skip-http)");
    } else {
      console.log("\nHTTP: ручка и страница");
      const port = await freePort();
      const distDir = path.join("tmp", "catalog-view-check", "next");
      const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir };
      delete serverEnv.NODE_OPTIONS;
      const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
      let serverLog = "";
      server = spawn(bin, ["dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
      server.stdout?.on("data", (chunk) => (serverLog += chunk));
      server.stderr?.on("data", (chunk) => (serverLog += chunk));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      const API = "/api/admin/rooms/catalog-view";
      db.prepare("DELETE FROM site_settings WHERE key = 'rooms.catalog_view'").run();
      const categoriesBefore = fingerprint(catalogTables);

      const anon = await request(port, "POST", API, { view: "grid" }, { anon: true });
      check("без входа — 401, ничего не записано", anon.status === 401 && rawSetting() === null, String(anon.status));

      const login = await request(port, "POST", "/api/admin/auth/login", ADMIN);
      check("вход владельца", login.status === 200 && cookie !== "", String(login.status));

      const foreign = await request(port, "POST", API, { view: "grid" }, { origin: "https://evil.example" });
      const noOrigin = await request(port, "POST", API, { view: "grid" }, { origin: null });
      check("действующая сессия, чужой Origin — 403, без записи", foreign.status === 403 && rawSetting() === null, `${foreign.status} ${rawSetting()}`);
      check("действующая сессия, без Origin — 403, без записи", noOrigin.status === 403 && rawSetting() === null, `${noOrigin.status} ${rawSetting()}`);

      const bad = [
        await request(port, "POST", API, undefined, { raw: "{не json" }),
        await request(port, "POST", API, undefined, { raw: "" }),
        await request(port, "POST", API, { view: "tiles" }),
        await request(port, "POST", API, { view: "GRID" }),
        await request(port, "POST", API, { view: "grid", лишнее: 1 }),
        await request(port, "POST", API, { view: 3 }),
        await request(port, "POST", API, {}),
      ].map((r) => r.status);
      check("битое и пустое тело, неизвестное значение, другой регистр, лишний ключ, не строка, нет ключа — 400, без записи", bad.every((c) => c === 400) && rawSetting() === null, bad.join());

      const okGrid = await request(port, "POST", API, { view: "grid" });
      check("разрешённый запрос: 200, ответ с сохранённым значением, запись в базе", okGrid.status === 200 && okGrid.json.ok === true && okGrid.json.view === "grid" && rawSetting() === '"grid"', `${okGrid.status} ${rawSetting()}`);
      const okAuto = await request(port, "POST", API, { view: "auto" });
      const okList = await request(port, "POST", API, { view: "list" });
      check("«Автоматически» и «Список» тоже сохраняются", okAuto.status === 200 && okAuto.json.view === "auto" && okList.status === 200 && okList.json.view === "list" && rawSetting() === '"list"');
      check("ручка не меняет категории, продажу и публикацию", fingerprint(catalogTables) === categoriesBefore && active().length === 4);

      // Страница
      const viewOf = (html: string) => html.match(/data-rooms-list="true" data-view="(list|grid)"/)?.[1] ?? null;
      const page = async () => (await request(port, "GET", "/rooms", undefined, { anon: true })).body;
      const owner = async (view: string) => void (await request(port, "POST", API, { view }));
      await owner("auto");
      let html = await page();
      check("`/rooms` при «Автоматически» и 4 категориях → data-view=grid", viewOf(html) === "grid", String(viewOf(html)));
      setActive(3);
      html = await page();
      check("3 категории → data-view=list", viewOf(html) === "list", String(viewOf(html)));
      setActive(4);
      await owner("list");
      html = await page();
      check("настройка «Список» при 4 категориях → list", viewOf(html) === "list");
      await owner("grid");
      html = await page();
      check("настройка «Сетка» → grid", viewOf(html) === "grid");
      await owner("auto");
      html = await page();

      const scriptStart = html.indexOf("<script>try{var v=window.sessionStorage");
      const listStart = html.indexOf("data-rooms-list");
      const listHtml = html.slice(listStart, scriptStart);
      const cards = (listHtml.match(/<article/g) ?? []).length;
      check(`карточек в разметке ровно по числу категорий (${active().length}), без дубля для второй раскладки`, cards === active().length && scriptStart > listStart, `${cards}`);
      const perRoom = new Map<string, number>();
      for (const m of listHtml.matchAll(/href="(\/rooms\/[^"?]+)/g)) perRoom.set(m[1]!, (perRoom.get(m[1]!) ?? 0) + 1);
      check("каждая категория — одна карточка: ссылки на все четыре категории есть, подписи статей (aria-labelledby) не повторяются", perRoom.size === active().length && new Set(listHtml.match(/<article[^>]*aria-labelledby="[^"]+"/g)).size === active().length, JSON.stringify([...perRoom]));
      const toolbar = html.slice(html.indexOf("Все номера"), listStart);
      const groupAt = toolbar.indexOf('aria-label="Вид каталога"');
      check("переключатель: группа «Вид каталога», две кнопки «Список» и «Сетка» с aria-pressed, после сортировки", groupAt > 0 && /aria-label="Список"/.test(toolbar) && /aria-label="Сетка"/.test(toolbar) && /aria-pressed/.test(toolbar.slice(groupAt)) && toolbar.indexOf("Сортировка") < groupAt);
      const groupHtml = toolbar.slice(groupAt, groupAt + toolbar.slice(groupAt).indexOf("</div>"));
      const groupButtons = groupHtml.match(/<button[^>]*>/g) ?? [];
      check("переключатель — не submit: обе кнопки type=button", groupButtons.length === 2 && groupButtons.every((b) => /type="button"/.test(b)), String(groupButtons.length));

      // Скрипт RoomsViewBootstrap
      const scripts = [...html.matchAll(/<script>(try\{var v=window\.sessionStorage[\s\S]*?)<\/script>/g)];
      check("скрипт выбора вида выведен ровно один раз, обычным текстом", scripts.length === 1, String(scripts.length));
      const code = scripts[0]?.[1] ?? "";
      check("в тексте скрипта нет HTML-экранирования (&quot; &#x27; &amp; &lt; &gt;)", code.length > 0 && !/&(quot|#x27|amp|lt|gt);/.test(code), code.slice(0, 200));
      const bootstrapSrc = read("components/rooms-catalog/RoomsViewBootstrap.tsx");
      check("RoomsViewBootstrap: серверный компонент (нет `use client`), скрипт — обычные дочерние элементы `<script>{CODE}</script>`", !/use client/.test(bootstrapSrc) && /<script>\{CODE\}<\/script>/.test(bootstrapSrc));
      check("скрипт стоит после списка и до подвала, не внутри карточек", html.indexOf(code) > listStart && html.indexOf(code) < html.indexOf("</footer>"));

      // Код скрипта в песочнице на подставном окружении
      const runBootstrap = (storage: () => string | null | "throw", hasList: boolean) => {
        const el = {
          attrs: {} as Record<string, string>,
          setAttribute(k: string, v: string) {
            this.attrs[k] = v;
          },
        };
        const sandbox = {
          window: {
            sessionStorage: {
              getItem(key: string) {
                if (key !== CATALOG_VIEW_STORAGE_KEY) throw new Error(`чужой ключ ${key}`);
                const v = storage();
                if (v === "throw") throw new Error("SecurityError");
                return v;
              },
            },
          },
          document: { querySelector: (sel: string) => (sel === "[data-rooms-list]" && hasList ? el : null) },
        };
        let error: unknown = null;
        try {
          vm.runInNewContext(code, sandbox, { timeout: 1000 });
        } catch (e) {
          error = e;
        }
        return { error: error ? String(error) : null, attr: el.attrs["data-view"] ?? null };
      };
      const stGrid = runBootstrap(() => "grid", true);
      const stList = runBootstrap(() => "list", true);
      const stJunk = [null, "", "auto", "tiles", "GRID"].map((v) => runBootstrap(() => v, true));
      const stThrow = runBootstrap(() => "throw", true);
      const noList = runBootstrap(() => "grid", false);
      check("скрипт: сохранённые grid / list ставят data-view на список", stGrid.error === null && stGrid.attr === "grid" && stList.error === null && stList.attr === "list", JSON.stringify([stGrid, stList]));
      check("скрипт: нет выбора, «auto» и мусор ничего не меняют", stJunk.every((r) => r.error === null && r.attr === null), JSON.stringify(stJunk));
      check("скрипт: сбой sessionStorage и отсутствие списка — без исключения, без изменений", stThrow.error === null && stThrow.attr === null && noList.error === null && noList.attr === null, JSON.stringify([stThrow, noList]));

      // Админка: блок настройки
      await owner("auto");
      const adminPage = await request(port, "GET", "/admin/rooms");
      const at = text(adminPage.body);
      const radios = adminPage.body.match(/<input[^>]*name="rooms-catalog-view"[^>]*>/g) ?? [];
      const checkedRadios = radios.filter((r) => /checked/.test(r));
      check("«Номера» → «Категории»: блок «Вид каталога по умолчанию», три варианта, отмечен сохранённый («Автоматически»)", adminPage.status === 200 && at.includes("Вид каталога по умолчанию") && ["Автоматически", "Список", "Сетка"].every((l) => at.includes(l)) && radios.length === 3 && checkedRadios.length === 1 && /value="auto"/.test(checkedRadios[0] ?? ""), `${adminPage.status} ${radios.length}/${checkedRadios.length}`);
      const anonAdmin = await request(port, "GET", "/admin/rooms", undefined, { anon: true });
      check("без входа страница настройки недоступна (перенаправление на вход)", anonAdmin.status >= 300 && anonAdmin.status < 400, String(anonAdmin.status));

      // ═══ 5. Браузер ══════════════════════════════════════════════════════════════════════
      if (SKIP_BROWSER) {
        console.log("\nБраузер: пропущено (--skip-browser)");
      } else {
        const chrome = findChrome();
        if (!chrome) {
          console.log("\nБраузер: Chrome не найден — шаг ПРОПУЩЕН, браузерные пункты не проверены");
        } else {
          console.log("\nБраузер (свой headless Chrome, через прокладку)");
          let current: Injection = scenario.plain();
          const px = await startProxy(port, () => current);
          proxy = px;
          const runs: { label: string; run: BrowserRun }[] = [];
          const run = async (inj: Injection, width: number, framed = false, urlPath = "/rooms") => {
            current = inj;
            const r = await runBrowser(chrome, px.port, width, 900, framed, urlPath);
            if (urlPath === "/rooms") runs.push({ label: `${width}${framed ? " (iframe)" : ""}`, run: r });
            return r;
          };
          const noProblems = (r: BrowserRun) => r.consoleProblems.length === 0;
          const widthOk = (r: BrowserRun, w: number) => r.result?.after.innerWidth === w;
          const had = (r: BrowserRun) => r.result !== null;

          // A. 4 категории, «Автоматически» → сетка; гость ничего не выбирал
          setActive(4);
          await owner("auto");
          const a = await run(scenario.plain(), 1280);
          check("1280, авто, 4 категории: страница отработала, ширина окна 1280", had(a) && widthOk(a, 1280), a.stderrTail.slice(-300));
          if (a.result) {
            const s = a.result.after;
            check("сетка: две равные колонки, карточки одни (4 в DOM), переключатель виден, «Сетка» нажата", s.view === "grid" && s.display === "grid" && s.columns === 2 && s.articles === 4 && s.switchDisplay !== "none" && JSON.stringify(s.pressed) === '["false","true"]' && JSON.stringify(s.buttonLabels) === '["Список","Сетка"]', JSON.stringify(s));
            const rowsAligned = s.cardTops[0] === s.cardTops[1] && s.cardHeights[0] === s.cardHeights[1] && s.cardTops[2] === s.cardTops[3] && s.cardHeights[2] === s.cardHeights[3];
            check("соседние карточки в ряду согласованы по высоте", rowsAligned, JSON.stringify([s.cardTops, s.cardHeights]));
            const within = (xs: number[], tol = 1) => Math.max(...xs) - Math.min(...xs) <= tol;
            check("фото не растягивается при выравнивании высот: у всех карточек сетки одна высота фото", within(s.photoHeights) && s.photoHeights.every((h) => h > 100), JSON.stringify(s.photoHeights));
            check("под фото нет пустой полосы: текстовая часть начинается сразу под фото у всех карточек", s.photoGaps.every((g) => g >= 0 && g <= 1), JSON.stringify(s.photoGaps));
            check("цена и действия прижаты к низу: расстояние от них до низа карточки одинаково у всех", s.actionGaps.every((g) => g >= 0) && within(s.actionGaps), JSON.stringify(s.actionGaps));
            check("колонки равны и карточки не выходят за свою колонку; горизонтальной прокрутки нет", s.cardWidth * 2 + 24 <= s.listWidth + 1 && s.overflowing === 0 && s.scrollW <= s.innerWidth, JSON.stringify(s));
          }
          check("консоль без ошибок и предупреждений гидратации", noProblems(a), a.consoleProblems.join(" | "));

          // B. Выбор гостя расходится с серверной разметкой: владелец «Список», гость «Сетка»
          await owner("list");
          const b = await run(scenario.stored("grid"), 1280);
          check("1280, владелец «Список», гость выбрал «Сетка»: гость приоритетнее, до и после гидратации", had(b) && b.result!.after.view === "grid" && b.result!.after.columns === 2 && JSON.stringify(b.result!.after.pressed) === '["false","true"]', JSON.stringify(b.result?.after));
          check("расхождение серверной разметки и выбора гостя не даёт предупреждений гидратации", noProblems(b), b.consoleProblems.join(" | "));
          const b2 = await run(scenario.plain(), 1280);
          check("без выбора гостя — вид владельца «Список»: одна колонка, 4 карточки друг под другом", had(b2) && b2.result!.after.view === "list" && b2.result!.after.display === "flex" && b2.result!.after.articles === 4 && JSON.stringify(b2.result!.after.pressed) === '["true","false"]' && b2.result!.after.cardTops[1]! > b2.result!.after.cardTops[0]!, JSON.stringify(b2.result?.after));

          // C. Гость выбрал «Список» при сетке владельца
          await owner("grid");
          const c = await run(scenario.stored("list"), 1280);
          check("1280, владелец «Сетка», гость выбрал «Список»: список", had(c) && c.result!.after.view === "list" && c.result!.after.display === "flex" && JSON.stringify(c.result!.after.pressed) === '["true","false"]', JSON.stringify(c.result?.after));
          check("консоль чистая", noProblems(c), c.consoleProblems.join(" | "));

          // D. Ширины: предпочтение не стирается, ниже lg одна колонка и переключатель скрыт
          await owner("auto");
          const w1024 = await run(scenario.stored("grid"), 1024);
          const w1023 = await run(scenario.stored("grid"), 1023);
          const w800 = await run(scenario.stored("grid"), 800);
          const w390 = await run(scenario.stored("grid"), 390, true);
          const w320 = await run(scenario.stored("grid"), 320, true);
          check("1024 (граница lg): две колонки, переключатель виден, карточки не вылезают", had(w1024) && widthOk(w1024, 1024) && w1024.result!.after.columns === 2 && w1024.result!.after.switchDisplay !== "none" && w1024.result!.after.overflowing === 0 && w1024.result!.after.scrollW <= 1024, JSON.stringify(w1024.result?.after));
          check("1023: одна колонка, переключатель скрыт, выбор гостя сохранён (data-view=grid, хранилище не стёрто)", had(w1023) && widthOk(w1023, 1023) && w1023.result!.after.display === "flex" && w1023.result!.after.columns === 0 && w1023.result!.after.switchDisplay === "none" && w1023.result!.after.view === "grid" && w1023.result!.after.stored === "grid", JSON.stringify(w1023.result?.after));
          for (const [label, r, w] of [["800", w800, 800], ["390", w390, 390], ["320", w320, 320]] as const) {
            const s = r.result?.after;
            check(`${label}: одна колонка на всю ширину, переключатель скрыт, нет горизонтальной прокрутки, выбор сохранён`, !!s && widthOk(r, w) && s.display === "flex" && s.switchDisplay === "none" && s.view === "grid" && s.stored === "grid" && s.cardWidth >= s.listWidth - 1 && s.overflowing === 0 && s.scrollW <= w, JSON.stringify(s));
          }
          check("консоль чистая на 1024 / 1023 / 390 / 320", [w1024, w1023, w800, w390, w320].every(noProblems), [w1024, w1023, w390, w320].flatMap((r) => r.consoleProblems).join(" | "));

          // E. Клики: только вид, без перезагрузки, адреса, сортировки и подборки
          await owner("list");
          const e = await run(scenario.clicks(), 1280);
          const er = e.result as (BrowserRun["result"] & { afterGrid2?: Snap }) | null;
          if (!er || !er.before || !er.afterGrid || !er.afterList || !er.afterGrid2) {
            check("клики по переключателю: сценарий отработал", false, e.stderrTail.slice(-400));
          } else {
            check("начало: владелец «Список», подборка из вкладки прочитана", er.before.view === "list" && er.before.shortlist === "standard", JSON.stringify(er.before));
            check("«Сетка» → grid, «Список» → list, «Сетка» → grid: вид и нажатая кнопка меняются", er.afterGrid.view === "grid" && JSON.stringify(er.afterGrid.pressed) === '["false","true"]' && er.afterList.view === "list" && JSON.stringify(er.afterList.pressed) === '["true","false"]' && er.afterGrid2.view === "grid" && er.after.stored === "grid", JSON.stringify([er.afterGrid.view, er.afterList.view, er.afterGrid2.view, er.after.stored]));
            const all = [er.before, er.afterGrid, er.afterList, er.afterGrid2];
            check("страница не перезагружается (метка окна жива), адрес прежний", all.every((s) => s.marker === "m1" && s.href === er.before!.href), JSON.stringify(all.map((s) => [s.marker, s.href])));
            check("подборка, сортировка и число карточек не меняются", all.every((s) => s.shortlist === "standard" && JSON.stringify(s.sort) === JSON.stringify(er.before!.sort) && s.articles === er.before!.articles), JSON.stringify(all.map((s) => [s.shortlist, s.sort, s.articles])));
          }
          check("консоль чистая после кликов", noProblems(e), e.consoleProblems.join(" | "));

          // F. Хранилище недоступно: каталог работает с настройкой владельца, переключение — в памяти
          await owner("auto");
          const f = await run(scenario.blocked(), 1280);
          const fr = f.result as (BrowserRun["result"] & { blockFailed?: boolean }) | null;
          if (!fr || !fr.before || !fr.afterList || !fr.afterGrid) {
            check("sessionStorage недоступен: сценарий отработал", false, f.stderrTail.slice(-400));
          } else if (fr.blockFailed) {
            console.log("  – браузер не дал подменить sessionStorage: пункт о недоступном хранилище НЕ проверен в браузере");
          } else {
            check("sessionStorage недоступен: каталог открывается с видом владельца (сетка при 4 категориях)", fr.before.view === "grid" && fr.before.articles === 4 && fr.before.stored === "ERR", JSON.stringify(fr.before));
            check("…переключатель работает в памяти страницы", fr.afterList.view === "list" && fr.afterGrid.view === "grid");
            const probe = await run(scenario.blockedProbe(), 1280, false, "/about");
            const own = f.consoleProblems.filter((l) => !/denied/.test(l));
            const probeDenied = probe.consoleProblems.some((l) => /denied/.test(l));
            check("…без ошибок консоли, кроме отказа «denied» (см. следующий пункт)", own.length === 0, own.join(" | "));
            check("…отказ «denied» воспроизводится и на странице без каталога (/about) — значит, это не код вида каталога", !probeDenied || f.consoleProblems.some((l) => /denied/.test(l)), `/about: ${probeDenied ? "тоже есть" : "нет"}; /rooms: ${f.consoleProblems.some((l) => /denied/.test(l)) ? "есть" : "нет"}`);
            console.log(`  ℹ отказ «denied» при заблокированном хранилище: /rooms — ${f.consoleProblems.some((l) => /denied/.test(l)) ? "есть" : "нет"}, /about (без каталога) — ${probeDenied ? "есть" : "нет"}`);
          }

          // G. Единственная категория в сетке
          await owner("grid");
          setActive(1);
          const g = await run(scenario.plain(), 1280);
          if (g.result) {
            const s = g.result.after;
            check("одна категория при выбранной сетке: одна колонка сетки занята, карточка не растянута на весь контейнер", s.view === "grid" && s.articles === 1 && s.columns === 2 && s.cardWidth < s.listWidth * 0.6 && s.cardWidth > s.listWidth * 0.4, JSON.stringify(s));
          } else check("одна категория в сетке: сценарий отработал", false, g.stderrTail.slice(-300));
          check("консоль чистая", noProblems(g), g.consoleProblems.join(" | "));

          check("во всех браузерных сценариях страница гидратирована (иначе остальные пункты ничего не доказывают)", runs.every((x) => x.run.result?.after.hydrated === true), runs.filter((x) => x.run.result?.after.hydrated !== true).map((x) => x.label).join() + " | сервер: " + (serverLog.split("\n").filter((l) => /cross-origin|allowedDevOrigins|Blocked|blocked/i.test(l)).slice(0, 3).join(" ") || "нет сообщений о блокировке") + " | chrome: " + (runs[0]?.run.stderrTail ?? "").split("\n").filter((l) => /CONSOLE|ERR_|net::|ERROR/i.test(l)).slice(0, 14).map((l) => l.replace(/^\[[^\]]*\]/, "").slice(0, 230)).join(" ¶ "));

          // Снимки для глаз и случай длинных текстов — только по просьбе
          const shotsDir = process.env.CATALOG_VIEW_SHOTS;
          if (shotsDir) {
            fs.mkdirSync(shotsDir, { recursive: true });
            const snapAt = async (name: string, inj: Injection, width: number, height: number, framed = false) => {
              current = inj;
              await runShot(chrome, px.port, width, height, path.join(shotsDir, `${name}.png`), framed);
            };
            await owner("auto");
            setActive(4);
            await snapAt("grid-1440", scenario.plain(), 1440, 2300);
            await snapAt("grid-1280", scenario.plain(), 1280, 2300);
            await snapAt("grid-1024", scenario.plain(), 1024, 2600);
            await snapAt("pref-grid-at-900", scenario.stored("grid"), 900, 1800);
            await snapAt("pref-grid-at-390", scenario.stored("grid"), 390, 1800, true);
            await snapAt("pref-grid-at-320", scenario.stored("grid"), 320, 1800, true);
            await snapAt("list-1280", scenario.stored("list"), 1280, 2300);
            // Длинные тексты: название с длинным словом, длинное описание
            rooms.updateRoomCategory(everyone[0]!, {
              name: "Семейный двухкомнатный люкс повышенной комфортности с панорамным видом на Каспийское море и старый город",
              description: "Просторный номер для семьи с детьми и для долгого отдыха: две раздельные комнаты, большая гостиная с диваном, рабочая зона, собственная кухонная зона, гардеробная, две ванные комнаты с душем и ванной, тихая сторона, высокие потолки и панорамные окна, из которых открывается вид на море, порт и исторический центр города, а также Сверхдлинноеслововбезпробеловчтобыпроверитьперенос.",
            });
            await snapAt("long-grid-1280", scenario.stored("grid"), 1280, 2600);
            await snapAt("long-grid-1024", scenario.stored("grid"), 1024, 3000);
            await snapAt("long-pref-grid-at-390", scenario.stored("grid"), 390, 2200, true);
            await snapAt("long-list-1280", scenario.stored("list"), 1280, 2600);
            console.log(`  ℹ снимки сохранены в ${shotsDir}`);
          }

          // H. Фильтры не меняют вид (по числу категорий считается весь каталог)
          setActive(4);
          check("вид «Автоматически» считается по каталогу целиком: при 4 категориях сетка, фильтры страницу не пересчитывают (их нет на сервере)", (() => {
            setting.setRoomsCatalogViewSetting("auto");
            return shown() === "grid";
          })());
          await owner("auto");
        }
      }
      // «denied» — отказ заблокированного хранилища из контрольного прогона: воспроизводится и на /about, к каталогу не относится
      const serverProblems = serverLog.split("\n").filter((l) => !/unhandledRejection: Error: denied/.test(l) && !/at get \(http:\/\/localhost:\d+\/(rooms|about)/.test(l));
      check("в журнале сервера нет необработанных ошибок и предупреждений гидратации (кроме отказа заблокированного хранилища, см. выше)", !serverProblems.some((l) => /unhandled|TypeError|ReferenceError|UnhandledPromiseRejection|Hydration|hydrat/i.test(l)), serverProblems.filter((l) => /unhandled|Error|hydrat/i.test(l)).slice(0, 5).join(" | "));
    }
  } finally {
    proxy?.close();
    if (server?.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    await sleep(500);
    check("рабочая база не изменена", JSON.stringify(watched.map(stamp)) === JSON.stringify(before), JSON.stringify(watched.map(stamp)));
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) {
      fs.writeFileSync("tsconfig.json", tsconfigBefore);
      console.log("  (tsconfig.json был дописан Next и возвращён)");
    }
    if (failures.length === 0) fs.rmSync(workDir, { recursive: true, force: true });
    else console.log(`\nВременная папка оставлена: ${workDir}`);
  }

  console.log(failures.length === 0 ? "\nВсё сходится." : `\nПровалов: ${failures.length}\n${failures.map((f) => ` - ${f}`).join("\n")}`);
  if (failures.length > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
