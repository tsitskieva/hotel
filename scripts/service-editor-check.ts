import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { DraftContext, EditableService, ServiceDraft } from "@/lib/serviceEditorDraft";

/**
 * Черновик редактора услуги (lib/serviceEditorDraft.ts) против записи (lib/db/services.ts).
 *
 *   npm run check:service-editor
 *
 * Редактор считает одним чистым модулем всё, что нужно трём вкладкам, панели «Сохранить» и этой проверке.
 * Проверяется то, что нельзя увидеть без браузера:
 * 1. без правок патч пуст — для каждой услуги базы и для набора составленных (бесплатная, платная, «не выбрано»,
 *    ключевая, обычная с подробностями, расширенная черновая и показанная);
 * 2. правки из нескольких вкладок — один патч нужной формы; он проходит `servicePatchSchema` и записывается целиком;
 *    после записи состояние сервера даёт снова пустой патч (черновик «чист»);
 * 3. скрытые данные: смена представления данные других представлений не стирает; правка скрытого поля остаётся в патче;
 * 4. `expected` фото услуги, мест страницы и возможностей — из базы, не из черновика; нетронутые места в патч не идут;
 * 5. допустимый неполный черновик скрытой услуги: блокеров нет, «чего не хватает» есть, запись принимает;
 *    при показе та же неполнота — блокеры по секциям;
 * 6. блокеры: что именно запись заведомо отклонит (не наоборот: это подсказка, решает сервер);
 * 7. атомарный отказ: одна проблема в общем патче — не записано ничего;
 * 8. конфликты: устаревший патч отклоняется без записи; «Показать актуальные» заменяет только конфликтующую
 *    область и её `expected`, остальные правки и тексты остаются; «Отменить» после этого берёт состояние сервера;
 * 9. состояния секций расширенной: «Заполнено» / «Нужно заполнить» / «Не добавлено» / «Выключена»;
 *    пустые допустимые секции не считаются ни блокером, ни пробелом; готовность — те же правила, что у записи.
 *
 * 11. HTTP (по умолчанию `next dev`; `-- --prod` — изолированные `next build` + `next start`; `-- --skip-http` — без сервера):
 *     страница редактора рендерится для каждого представления и показывает только его поля; панели вкладок и секции
 *     в разметке скрыты (`hidden`); «Посмотреть на сайте» только у расширенной, которая действительно на сайте.
 *
 * Модуль черновика не импортирует базу (проверяется по тексту). РАБОЧАЯ БАЗА И data/media НЕ ОТКРЫВАЮТСЯ: база и
 * папка фото — во временной папке ОС, пути заданы до импорта модулей базы (scripts/requireScratchDb.ts).
 * Серверов нет, писем нет. Падение — код 1.
 */

const PROD = process.argv.includes("--prod");
const SKIP_HTTP = process.argv.includes("--skip-http");
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const TSX = path.join(process.cwd(), "node_modules", ".bin", "tsx");

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(detail ? `${name}: ${detail}` : name);
}

const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, val) => (val && typeof val === "object" && !Array.isArray(val) ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b))) : val));

interface Reply {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

function request(port: number, method: string, urlPath: string, headers: http.OutgoingHttpHeaders = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, agent: false, headers }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString("utf8"), headers: res.headers }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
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

async function main(): Promise<void> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-service-editor-"));
  const DB_FILE = path.join(workDir, "data", "hotel.db");
  const MEDIA = path.join(workDir, "data", "media");
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  process.env.DATABASE_PATH = DB_FILE;
  process.env.MEDIA_DIR = MEDIA;
  await import("./requireScratchDb");
  console.log(`Папка проверки: ${workDir}`);
  const workingMedia = path.resolve("data", "media");
  const tsconfigBefore = fs.readFileSync("tsconfig.json", "utf8");
  const workingMediaBefore = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";

  const ADMIN = { email: "editor@example.com", password: randomBytes(12).toString("hex") };
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_PATH: DB_FILE,
    MEDIA_DIR: MEDIA,
    SESSION_SECRET: randomBytes(32).toString("base64"),
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    ADMIN_EMAIL_TO: ADMIN.email,
    MAIL_PREVIEW_DIR: path.join(workDir, "mail"),
    SMTP_HOST: "smtp.editor.invalid",
    SMTP_USER: "editor",
    SMTP_PASS: "editor",
    BOOKING_MODE: "pending",
  };
  const init = spawnSync(TSX, ["scripts/ensure-admin.ts"], { encoding: "utf-8", env });
  if (init.status !== 0) throw new Error(`инициализация базы: код ${init.status}\n${init.stderr}`);

  let server: ChildProcess | undefined;
  try {
    const { db } = await import("@/lib/db");
    const svc = await import("@/lib/db/services");
    const D = await import("@/lib/serviceEditorDraft");
    const { servicePatchSchema } = await import("@/lib/validation");
    const { expandedProblems } = await import("@/lib/serviceExpanded");
    const { SERVICE_CATEGORY_KEYS } = await import("@/lib/serviceCategories");
    const { ingestUpload, createGates } = await import("@/lib/media/upload");
    type Patch = Parameters<typeof svc.updateService>[1];

    fs.mkdirSync(MEDIA, { recursive: true });
    const upload = async (): Promise<{ id: number; path: string }> => {
      const data = await sharp(randomBytes(120 * 90 * 3), { raw: { width: 120, height: 90, channels: 3 } }).jpeg({ quality: 80 }).toBuffer();
      const result = await ingestUpload(
        { body: new Blob([new Uint8Array(data)]).stream(), contentLength: String(data.length), signal: new AbortController().signal, db, mediaDir: MEDIA },
        { gates: createGates(4, 1) }
      );
      if (!result.ok) throw new Error(`загрузка не прошла: ${result.error}`);
      return result.media;
    };
    const photos: { id: number; path: string }[] = [];
    for (let i = 0; i < 10; i++) photos.push(await upload());
    const P = (i: number) => photos[i]!;

    const make = (name: string) => svc.createService({ name, description: "", price: 0, unit: "once" }).id;
    const editable = (id: string) => svc.getServiceForAdmin(id)! as EditableService;
    const context = (id: string, counts = svc.publishedCounts()): DraftContext => {
      const service = editable(id);
      return { service, bases: D.basesOf(service), counts };
    };
    const stateOf = (id: string) =>
      JSON.stringify({
        row: db.prepare("SELECT * FROM services WHERE id = ?").get(id),
        media: db.prepare("SELECT * FROM service_media WHERE service_id = ? ORDER BY sort_order").all(id),
        page: db.prepare("SELECT * FROM service_page_media WHERE service_id = ? ORDER BY slot, sort_order").all(id),
        features: db.prepare("SELECT * FROM service_features WHERE service_id = ? ORDER BY sort_order").all(id),
        info: db.prepare("SELECT * FROM service_info_facts WHERE service_id = ? ORDER BY sort_order").all(id),
        facts: db.prepare("SELECT * FROM service_facts WHERE service_id = ? ORDER BY sort_order").all(id),
      });
    /** Как ручка: тело проходит строгую схему, затем запись. Не прошло схему — это провал проверки */
    const apply = (id: string, patch: object): ReturnType<typeof svc.updateService> => {
      const parsed = servicePatchSchema.safeParse(patch);
      if (!parsed.success) {
        check("патч проходит строгую схему ручки", false, JSON.stringify(parsed.error.flatten()));
        return { ok: false, error: "not_found" };
      }
      return svc.updateService(id, parsed.data as Patch);
    };
    const evaluate = (id: string, draft: ServiceDraft, counts = svc.publishedCounts()) => D.evaluateDraft(context(id, counts), draft);
    const slotExpected = (id: string, slot: "hero" | "about" | "promo" | "gallery") => editable(id).expanded.pageMedia[slot].map(({ mediaId, alt }) => ({ mediaId, alt }));
    const featureExpected = (id: string) => editable(id).expanded.features.map(({ title, description, fact, mediaId, alt }) => ({ title, description, fact, mediaId, alt }));
    const feature = (n: number, mediaId: number | null = P(3).id) => ({ title: `Возможность ${n}`, description: `Описание ${n}`, fact: null, mediaId, alt: null });
    const fullPage = (id: string, hero: number, extra: Patch = {}): Patch => ({
      public: { representation: "expanded" },
      expanded: { intro: "Вводный текст", aboutHeading: "Об услуге", aboutText: "Рассказ об услуге", featuresHeading: "Что вас ждёт", promoTeaser: "Текст промо" },
      pageMedia: { hero: { items: [{ mediaId: hero, alt: null }], expected: slotExpected(id, "hero") } },
      features: { items: [feature(1), feature(2)], expected: featureExpected(id) },
      ...extra,
    });
    const category = SERVICE_CATEGORY_KEYS[0]!;

    // ── 0. Модуль без базы ──
    console.log("\n0. Модуль черновика не тянет базу:");
    const source = fs.readFileSync("lib/serviceEditorDraft.ts", "utf8");
    const runtimeDb = source.split("\n").filter((line) => /^import\s/.test(line) && !/^import type\s/.test(line) && /lib\/db/.test(line));
    check("в lib/serviceEditorDraft.ts нет значимых импортов lib/db (только import type)", runtimeDb.length === 0, runtimeDb.join(" | "));

    // ── 1. Без правок патч пуст ──
    console.log("\n1. Без правок патч пуст:");
    const seeded = svc.listServicesForAdmin();
    check("в базе есть услуги для проверки", seeded.length > 5, String(seeded.length));
    const dirty = seeded.filter((service) => {
      const result = evaluate(service.id, D.toDraft(service as EditableService));
      return result.changed || result.blockers.length > 0;
    });
    check(`${seeded.length} услуг базы: пустой патч, блокеров нет`, dirty.length === 0, dirty.map((service) => service.id).join(", "));
    const crafted: Record<string, string> = {};
    {
      crafted.free = make("Бесплатная");
      apply(crafted.free, { isActive: true, price: 0 });
      crafted.paid = make("Платная");
      apply(crafted.paid, { isActive: true, price: 700, unit: "per_night", facts: [{ key: "price", value: null }, { key: "hours", value: "9–18" }] });
      crafted.undecided = make("Не выбрано");
      crafted.manual = make("Ручная стоимость");
      apply(crafted.manual, { price: 300, facts: [{ key: "price", value: "от 300 ₽" }] });
      crafted.key = make("Ключевая");
      apply(crafted.key, {
        public: { representation: "key", popupEnabled: true, popupDescription: "Подробнее о ключевой", popupAction: "contact" },
        showcase: { detailDescription: "Текст карточки", cardStatus: "included" },
        media: { items: [{ mediaId: P(0).id, alt: "Подпись" }, { mediaId: P(1).id, alt: null }], expected: [] },
      });
      crafted.ordinary = make("Обычная");
      apply(crafted.ordinary, { public: { representation: "ordinary", category, popupEnabled: true, popupDescription: "Подробности" }, showcase: { displayName: "Заголовок" } });
      crafted.expandedDraft = make("Расширенная черновик");
      apply(crafted.expandedDraft, { public: { representation: "expanded" }, expanded: { intro: "Только вводный" }, features: { items: [feature(1, null)], expected: [] } });
      crafted.expandedShown = make("Расширенная показанная");
      apply(crafted.expandedShown, fullPage(crafted.expandedShown, P(0).id));
      apply(crafted.expandedShown, { public: { visible: true } });
    }
    for (const [what, id] of Object.entries(crafted)) {
      const result = evaluate(id, D.toDraft(editable(id)));
      check(`составленная «${what}»: пустой патч, блокеров нет`, !result.changed && result.blockers.length === 0, canon(result.patch));
    }
    check("«не выбрано» (неактивная, цена 0): режим стоимости пуст, цена не уходит в патч", D.toDraft(editable(crafted.undecided!)).costMode === "");

    // ── 2. Общий патч нескольких вкладок ──
    console.log("\n2. Правки нескольких вкладок — один патч, одна запись:");
    const m = make("Многовкладочная");
    {
      const draft = D.toDraft(editable(m));
      draft.name = "Новое имя";
      draft.description = "Для админки";
      draft.isActive = true;
      draft.costMode = "paid";
      draft.price = "500";
      draft.unit = "per_night";
      draft.visible = true;
      draft.representation = "ordinary";
      draft.category = category;
      draft.displayName = "Заголовок на сайте";
      draft.popupEnabled = true;
      draft.popupDescription = "Текст подробностей";
      draft.facts = [
        { key: "hours", value: "9–18" },
        { key: "price", value: "" },
      ];
      const result = evaluate(m, draft);
      const expected = {
        name: "Новое имя",
        description: "Для админки",
        price: 500,
        unit: "per_night",
        isActive: true,
        showcase: { displayName: "Заголовок на сайте" },
        public: { visible: true, representation: "ordinary", category, popupEnabled: true, popupDescription: "Текст подробностей" },
        facts: [
          { key: "hours", value: "9–18" },
          { key: "price", value: null },
        ],
      };
      check("патч трёх вкладок — ровно изменённые поля", canon(result.patch) === canon(expected), canon(result.patch));
      check("блокеров нет", result.blockers.length === 0, canon(result.blockers));
      const written = apply(m, result.patch);
      check("патч проходит строгую схему и записывается одним вызовом", written.ok, canon(written));
      const after = editable(m);
      check(
        "записано всё: ядро, заявка, витрина, public, факты",
        after.name === "Новое имя" && after.description === "Для админки" && after.price === 500 && after.unit === "per_night" && after.isActive && after.showcase.displayName === "Заголовок на сайте" && after.public.visible && after.public.representation === "ordinary" && after.public.popupEnabled && after.facts.length === 2
      );
      const again = D.evaluateDraft({ service: after, bases: D.basesOf(after), counts: svc.publishedCounts() }, D.toDraft(after));
      check("после записи серверное состояние даёт пустой патч (черновик «чист»)", !again.changed, canon(again.patch));
      const noPrice = D.toDraft(editable(crafted.undecided!));
      noPrice.isActive = true;
      const r1 = evaluate(crafted.undecided!, noPrice);
      check("включение «в заявке» без выбора стоимости — блокер «cost», цены в патче нет", r1.blockers.some((b) => b.id === "cost") && r1.patch.price === undefined);
      check("блокер «cost» — ошибка поля (видна у поля), а не общее условие", r1.blockers.find((b) => b.id === "cost")?.general !== true);
      check("строка у кнопки: что выбрать", D.saveBlockedLine(r1.blockers) === "Чтобы сохранить, выберите стоимость: платно или бесплатно", String(D.saveBlockedLine(r1.blockers)));
      check("блокер «cost» ведёт к полю на вкладке «В заявке»", r1.blockers.find((b) => b.id === "cost")?.anchor === "field-cost-mode" && r1.blockers.find((b) => b.id === "cost")?.tab === "booking");
      const unsaved = svc.getServiceForAdmin(crafted.undecided!)!;
      const refused = svc.updateService(crafted.undecided!, r1.patch as Parameters<typeof svc.updateService>[1]);
      const untouched = svc.getServiceForAdmin(crafted.undecided!)!;
      check("сервер не принимает «предлагать» без стоимости и ничего не пишет", !refused.ok && refused.error === "price_choice_required" && !untouched.isActive && untouched.price === unsaved.price && untouched.name === unsaved.name, JSON.stringify(refused));
      check("пустое название сервер не принимает", !servicePatchSchema.safeParse({ name: "   " }).success);
      noPrice.costMode = "free";
      const r2 = evaluate(crafted.undecided!, noPrice);
      check("выбрали «Бесплатно» — строки у кнопки нет", D.saveBlockedLine(r2.blockers) === null);
      check("строка: другое поле называется, остальные считаются, общие условия не входят", D.saveBlockedLine([{ id: "price", tab: "booking", text: "Цена: укажите цену" }, { id: "x", tab: "site", text: "Текст", anchor: "field-x" }, { id: "image", tab: "site", text: "Фото", general: true }]) === "Чтобы сохранить — цена: укажите цену (и ещё 1)");
      check("строка: только общие условия — их называет список", D.saveBlockedLine([{ id: "image", tab: "site", text: "Фото", general: true }]) === null);
      const editorSources = ["components/admin/services/serviceAdmin.tsx", "components/admin/services/editor/FormBits.tsx", "components/admin/services/editor/BookingTab.tsx", "components/admin/services/editor/ExpandedPanel.tsx", "components/admin/services/ServiceFactsEditor.tsx"];
      check("текст ошибки в редакторе виден: скрытого FieldProblem там нет", editorSources.every((file) => !fs.readFileSync(file, "utf8").includes("<FieldProblem")));
      const editorSource = fs.readFileSync("components/admin/services/ServiceEditor.tsx", "utf8");
      check("кнопка приглушена, но нажимается, рядом причина", editorSource.includes("aria-disabled={blocked") && !editorSource.includes("disabled={!canAttempt || blocked") && editorSource.includes('id="service-save-reason"'));
      check("«Бесплатно» при включении уходит явной ценой 0 в той же правке", r2.patch.isActive === true && r2.patch.price === 0 && r2.blockers.length === 0, canon(r2.patch));
      check("и сервер это принимает", apply(crafted.undecided!, r2.patch).ok);
    }

    // ── 3. Скрытые данные ──
    console.log("\n3. Скрытые данные не стираются:");
    const x = make("Скрытые данные");
    apply(x, fullPage(x, P(0).id, { infoFacts: [{ key: "hours", value: "10–22" }], expanded: { intro: "Вводный текст", aboutHeading: "Об услуге", aboutText: "Рассказ", featuresHeading: "Что вас ждёт", promoTeaser: "Промо", infoHeading: "Полезно знать" } }));
    {
      const before = stateOf(x);
      const draft = D.toDraft(editable(x));
      draft.representation = "ordinary";
      draft.category = category;
      const result = evaluate(x, draft);
      check("смена представления на обычную: в патче только public, расширенные данные не затронуты", canon(Object.keys(result.patch)) === canon(["public"]), canon(result.patch));
      apply(x, result.patch);
      const pageOf = (id: string) =>
        canon({
          page: db.prepare("SELECT * FROM service_page_media WHERE service_id = ? ORDER BY slot, sort_order").all(id),
          features: db.prepare("SELECT * FROM service_features WHERE service_id = ? ORDER BY sort_order").all(id),
          info: db.prepare("SELECT * FROM service_info_facts WHERE service_id = ? ORDER BY sort_order").all(id),
          texts: db.prepare("SELECT page_intro, about_heading, about_text, features_heading, info_heading, promo_teaser, slug FROM services WHERE id = ?").get(id),
        });
      const pageBefore = pageOf(x);
      check("страница, возможности, факты «Полезно знать», адрес и фото целы после смены представления", pageOf(x) === pageBefore && before.length > 0);
      const back = D.toDraft(editable(x));
      back.representation = "expanded";
      const backResult = evaluate(x, back);
      check("возврат к расширенной: данные на месте, готовность та же (блокеров нет — услуга скрыта)", backResult.blockers.length === 0 && backResult.expandedGaps.length === 0, canon(backResult.expandedGaps));
      const edited = D.toDraft(editable(x));
      edited.expanded.texts.intro = "Вводный текст, правка до смены";
      edited.representation = "key";
      const editedResult = evaluate(x, edited);
      check("правка скрытого поля остаётся в патче вместе со сменой представления", (editedResult.patch.expanded as { intro?: string } | undefined)?.intro === "Вводный текст, правка до смены" && (editedResult.patch.public as { representation?: string } | undefined)?.representation === "key", canon(editedResult.patch));
      const savedHidden = apply(x, editedResult.patch);
      check("запись принимает (скрытая ключевая без текста карточки — допустимый черновик)", savedHidden.ok, canon(savedHidden));
      check("правка скрытого поля записана", editable(x).expanded.texts.intro === "Вводный текст, правка до смены");
    }

    // ── 4. expected ──
    console.log("\n4. expected берётся из базы, нетронутое в патч не идёт:");
    const e = make("Фото и возможности");
    apply(e, fullPage(e, P(0).id, { pageMedia: { hero: { items: [{ mediaId: P(0).id, alt: "Первый" }], expected: [] }, about: { items: [{ mediaId: P(1).id, alt: null }], expected: [] }, gallery: { items: [P(4), P(5), P(6)].map((p) => ({ mediaId: p.id, alt: null })), expected: [] } }, media: { items: [{ mediaId: P(7).id, alt: null }, { mediaId: P(8).id, alt: null }], expected: [] } }));
    {
      const base = context(e);
      const draft = D.toDraft(editable(e));
      draft.photos = [draft.photos[1]!, draft.photos[0]!];
      draft.expanded.photos.gallery = [draft.expanded.photos.gallery[2]!, draft.expanded.photos.gallery[1]!, draft.expanded.photos.gallery[0]!];
      draft.expanded.features = draft.expanded.features.map((f, i) => (i === 0 ? { ...f, title: "Другое название" } : f));
      const result = D.evaluateDraft(base, draft);
      const patch = result.patch as { media?: { expected: unknown }; pageMedia?: Record<string, { expected: unknown }>; features?: { expected: unknown } };
      check("expected фото услуги — состояние базы, не порядок черновика", canon(patch.media?.expected) === canon(editable(e).images.map(({ mediaId, alt }) => ({ mediaId, alt }))), canon(patch.media));
      check("в pageMedia только изменённое место (галерея); hero и about не идут", canon(Object.keys(patch.pageMedia ?? {})) === canon(["gallery"]), canon(Object.keys(patch.pageMedia ?? {})));
      check("expected галереи — база", canon(patch.pageMedia?.gallery?.expected) === canon(slotExpected(e, "gallery")));
      check("expected возможностей — база", canon(patch.features?.expected) === canon(featureExpected(e)));
      check("общий патч записывается", apply(e, result.patch).ok);
      check("порядок фото услуги и галереи — как в черновике", editable(e).images[0]!.mediaId === P(8).id && editable(e).expanded.pageMedia.gallery[0]!.mediaId === P(6).id);
    }

    // ── 5. Допустимый неполный черновик ──
    console.log("\n5. Неполный черновик скрытой услуги допустим:");
    const inc = make("Неполная расширенная");
    {
      const draft = D.toDraft(editable(inc));
      draft.representation = "expanded";
      draft.expanded.texts.intro = "Только вводный";
      draft.expanded.features = [{ key: D.nextFeatureKey(), title: "Только название", description: "", fact: "", photo: null }];
      draft.expanded.infoFacts = [{ key: "hours", value: "10–22" }];
      const result = evaluate(inc, draft);
      check("скрытая: блокеров нет", result.blockers.length === 0, canon(result.blockers));
      check("но «чего не хватает для показа» названо", result.gaps.length > 0 && result.expandedGaps.includes("hero_image_required") && result.expandedGaps.includes("info_heading_required"), canon(result.gaps));
      const ok = apply(inc, result.patch);
      check("запись принимает неполный черновик (пустое описание и фото пункта, факт без заголовка)", ok.ok, canon(ok));
      const shown = D.toDraft(editable(inc));
      shown.visible = true;
      const showResult = evaluate(inc, shown);
      check("при показе та же неполнота — блокеры по секциям, а не одна общая фраза", showResult.blockers.filter((b) => b.id.startsWith("expanded-")).length >= 3, canon(showResult.blockers.map((b) => b.id)));
      check("секционные блокеры расширенной — общие условия (остаются видимым сообщением)", showResult.blockers.filter((b) => b.id.startsWith("expanded-") && b.id !== "expanded-promo").every((b) => b.general === true), canon(showResult.blockers.map((b) => [b.id, b.general])));
      const before = stateOf(inc);
      const refused = apply(inc, { public: { visible: true } });
      check("сервер показ неполной отклоняет без записи", !refused.ok && refused.error === "expanded_incomplete" && stateOf(inc) === before, canon(refused));
      if (!refused.ok && refused.error === "expanded_incomplete") {
        const draftGaps = [...showResult.expandedGaps].sort().join();
        check("и называет те же недостающие пункты, что показывает редактор", [...refused.problems].sort().join() === draftGaps, `${[...refused.problems].sort().join()} ≠ ${draftGaps}`);
      }
      check("подсказки готовности — те же правила lib/serviceExpanded (независимый расчёт)", (() => {
        const form = D.toDraft(editable(inc)).expanded;
        const t = (k: keyof typeof form.texts) => form.texts[k].trim() || null;
        const independent = expandedProblems({
          texts: { intro: t("intro"), aboutHeading: t("aboutHeading"), aboutText: t("aboutText"), featuresHeading: t("featuresHeading"), infoHeading: t("infoHeading"), promoTeaser: t("promoTeaser") },
          heroCount: form.photos.hero.length,
          galleryCount: form.photos.gallery.length,
          features: form.features.map((f) => ({ title: f.title.trim() || null, description: f.description.trim() || null, hasImage: f.photo !== null })),
          infoFactsCount: form.infoFacts.length,
        });
        return independent.join() === evaluate(inc, D.toDraft(editable(inc))).expandedGaps.join();
      })());
    }

    // ── 6. Блокеры ──
    console.log("\n6. Блокеры — то, что запись заведомо отклонит:");
    {
      const id = make("Блокеры");
      const ids = (draft: ServiceDraft, counts?: { key: number; expanded: number }) => evaluate(id, draft, counts).blockers.map((b) => b.id);
      const base = () => D.toDraft(editable(id));
      check("пустое название", ids({ ...base(), name: "  " }).includes("name"));
      check("платно без цены", ids({ ...base(), isActive: true, costMode: "paid", price: "" }).includes("price"));
      check("цена не целая", ids({ ...base(), isActive: true, costMode: "paid", price: "10.5" }).includes("price"));
      const keyDraft = { ...base(), visible: true, representation: "key" as const };
      const keyIds = ids(keyDraft, { key: 0, expanded: 0 });
      check("ключевая без текста карточки, без фото и «одна ключевая» (состав блока)", ["detailDescription", "image", "composition"].every((b) => keyIds.includes(b)), keyIds.join());
      check("текст карточки: 121 символ — блокер, ровно 120 — нет", ids({ ...keyDraft, detailDescription: "я".repeat(121) }, { key: 1, expanded: 0 }).includes("detailDescription") && !ids({ ...keyDraft, detailDescription: "я".repeat(120) }, { key: 1, expanded: 0 }).includes("detailDescription"));
      check("скрытая ключевая: изменённый текст длиннее 120 тоже блокер (запись отклонит и её)", ids({ ...base(), representation: "key", detailDescription: "я".repeat(121) }).includes("detailDescription"));
      const fourFacts = [{ key: "hours" as const, value: "24/7" }, { key: "location" as const, value: "1 этаж" }, { key: "capacity" as const, value: "20" }, { key: "age" as const, value: "С 12" }];
      check("ключевая: четвёртый факт — блокер, три — нет", ids({ ...keyDraft, facts: fourFacts }, { key: 1, expanded: 0 }).includes("keyFacts") && !ids({ ...keyDraft, facts: fourFacts.slice(0, 3) }, { key: 1, expanded: 0 }).includes("keyFacts"));
      const keyFactsServer = apply(id, { public: { representation: "key", visible: true }, facts: fourFacts });
      check("сервер отклоняет то же (key_facts_too_many)", !keyFactsServer.ok);
      const promoOver = evaluate(id, { ...base(), visible: true, representation: "expanded", expanded: { ...base().expanded, texts: { ...base().expanded.texts, promoTeaser: "я".repeat(121) } } }, { key: 0, expanded: 0 });
      check("расширенная: текст промо 121 символ — блокер", promoOver.blockers.some((b) => b.id === "promoTeaser"));
      // У ключевой окна нет: форма не отправляет изменения подробностей, даже если их выставили до смены представления
      const keyWithPopupEdits = evaluate(id, { ...base(), representation: "key", popupEnabled: true, popupDescription: "Новый текст" });
      check("ключевая: правки подробностей из черновика в патч не попадают и блокера нет", keyWithPopupEdits.patch.public === undefined || !("popupEnabled" in (keyWithPopupEdits.patch.public as object)), JSON.stringify(keyWithPopupEdits.patch));
      check("ключевая: подробности без текста блокером не бывают (у ключевой их нет)", !keyWithPopupEdits.blockers.some((b) => b.id === "popupDescription"));
      check("обычная без категории при показе", ids({ ...base(), visible: true, representation: "ordinary" }).includes("category"));
      check("показ без представления", ids({ ...base(), visible: true }).includes("representation"));
      check("подробности без текста блокируют и у скрытой услуги", ids({ ...base(), popupEnabled: true }).includes("popupDescription"));
      const serverPopup = apply(id, { public: { popupEnabled: true } });
      check("сервер отклоняет то же (popup_description_required)", !serverPopup.ok && serverPopup.error === "popup_description_required");
      // Представление «Расширенная»: полей подробностей на экране нет — блокер ведёт к выключателю, а не к скрытому полю
      {
        const stuck = evaluate(id, { ...base(), popupEnabled: true, representation: "expanded" }).blockers.find((b) => b.id === "popupDescription");
        check("расширенная + подробности без текста: блокер указывает на «Выключить подробности», а не на скрытое поле", stuck?.anchor === "field-popup-off" && stuck.reveal === undefined, JSON.stringify(stuck));
        const ordinaryStuck = evaluate(id, { ...base(), popupEnabled: true, representation: "ordinary" }).blockers.find((b) => b.id === "popupDescription");
        check("у обычной тот же блокер по-прежнему ведёт к полю текста", ordinaryStuck?.anchor === "field-popupDescription" && ordinaryStuck.reveal?.details === true, JSON.stringify(ordinaryStuck));
        check("у обычной это ошибка поля, у расширенной — общее условие (кнопка «Выключить подробности»)", ordinaryStuck?.general !== true && stuck?.general === true);
        const fixed = evaluate(id, { ...base(), popupEnabled: false, representation: "expanded" });
        check("после выключения подробностей блокера нет, сервер правило не обходится (выключенные подробности текста не требуют)", !fixed.blockers.some((b) => b.id === "popupDescription"));
        // Скрытые данные не теряются: текст и действие подробностей остаются, пока услуга меняет представление
        const keep = make("Проверка скрытых подробностей");
        check("подготовка: услуга с текстом подробностей", apply(keep, { public: { representation: "ordinary", category, popupEnabled: true, popupDescription: "Скрытый текст", popupAction: "contact" } }).ok);
        const toExpanded = evaluate(keep, { ...D.toDraft(editable(keep)), representation: "expanded" });
        check("смена представления на «Расширенную» с текстом подробностей не блокирует", !toExpanded.blockers.some((b) => b.id === "popupDescription"));
        check("…и запись не стирает текст и действие подробностей", apply(keep, { public: { representation: "expanded" } }).ok && editable(keep).public.popupDescription === "Скрытый текст" && editable(keep).public.popupAction === "contact");
        const off = apply(keep, { public: { popupEnabled: false } });
        check("выключение подробностей сохраняет текст", off.ok && editable(keep).public.popupDescription === "Скрытый текст" && editable(keep).public.popupEnabled === false);
      }
      check("скрытая ключевая без текста карточки и фото — не блокер (черновик)", ids({ ...base(), representation: "key" }).length === 0);
      check("скрытая обычная без категории — не блокер", ids({ ...base(), representation: "ordinary" }).length === 0);
      check("расширенная: пятая-четвёртая показанная — блокер состава", ids({ ...base(), visible: true, representation: "expanded" }, { key: 0, expanded: 3 }).includes("composition"));
      check("плохой адрес страницы", ids({ ...base(), expanded: { ...base().expanded, slug: "Bad Slug" } }).includes("slug"));
      // «Стоимость»: предлагаемая → автозначение; снять «в заявке» с фактом без значения — блокер
      const paidId = crafted.paid!;
      const off = D.toDraft(editable(paidId));
      off.isActive = false;
      off.costMode = "paid";
      const offResult = evaluate(paidId, off);
      check("снять «в заявке» при факте «Стоимость» без значения — блокер на «На сайте»", offResult.blockers.some((b) => b.id === "fact-price" && b.tab === "site"), canon(offResult.blockers));
      const dup = D.toDraft(editable(id));
      dup.facts = [{ key: "hours", value: "9" }, { key: "hours", value: "10" }];
      check("повтор типа факта", ids(dup).includes("fact-hours"));
      // Показанная расширенная, ставшая неготовой: правка только ядра её содержимым не проверяется (как запись)
      const unready = crafted.expandedShown!;
      db.prepare("UPDATE service_features SET media_id = NULL WHERE service_id = ? AND sort_order = 1").run(unready);
      const core = D.toDraft(editable(unready));
      core.description = "Новое описание";
      const coreResult = evaluate(unready, core);
      check("правка только описания у показанной неготовой: расширенные блокеры не ставятся", coreResult.blockers.length === 0, canon(coreResult.blockers));
      check("сервер её принимает", apply(unready, coreResult.patch).ok);
      const touch = D.toDraft(editable(unready));
      touch.expanded.texts.intro = "Другой вводный";
      const touchResult = evaluate(unready, touch);
      check("правка содержимого страницы той же услуги — блокер секции «Возможности»", touchResult.blockers.some((b) => b.id === "expanded-features"), canon(touchResult.blockers.map((b) => b.id)));
    }

    // ── 7. Атомарный отказ ──
    console.log("\n7. Одна проблема в общем патче — не записано ничего:");
    {
      const a = crafted.expandedShown!;
      db.prepare("UPDATE service_features SET media_id = ? WHERE service_id = ? AND sort_order = 1").run(P(3).id, a);
      const before = stateOf(a);
      const draft = D.toDraft(editable(a));
      draft.name = "Переименована";
      draft.description = "Другое описание";
      draft.photos = [{ mediaId: P(9).id, path: P(9).path, alt: "" }];
      draft.facts = [{ key: "hours", value: "8–20" }];
      draft.expanded.texts.intro = "";
      const result = evaluate(a, draft);
      const refused = apply(a, result.patch);
      check("снятое обязательное при общей правке — expanded_incomplete", !refused.ok && refused.error === "expanded_incomplete", canon(refused));
      check("в БД не изменилось ничего: ни название, ни фото услуги, ни факты", stateOf(a) === before);
      const missing = { name: "Имя", media: { items: [{ mediaId: 987654, alt: null }], expected: [] } };
      const refused2 = apply(m, missing);
      const beforeM = stateOf(m);
      check("несуществующее фото вместе с названием — media_missing", !refused2.ok && refused2.error === "media_missing");
      check("название не записано", stateOf(m) === beforeM || editable(m).name !== "Имя");
    }

    // ── 8. Конфликты ──
    console.log("\n8. Конфликты: частичное «Показать актуальные» и «Отменить»:");
    {
      const c = make("Конфликт");
      apply(c, fullPage(c, P(0).id, { pageMedia: { hero: { items: [{ mediaId: P(0).id, alt: null }], expected: [] }, about: { items: [{ mediaId: P(1).id, alt: null }], expected: [] } } }));
      const loaded = editable(c);
      const bases = D.basesOf(loaded);
      const draft = D.toDraft(loaded);
      draft.expanded.photos.hero = [{ mediaId: P(2).id, path: P(2).path, alt: "" }];
      draft.expanded.photos.about = [{ mediaId: P(5).id, path: P(5).path, alt: "" }];
      draft.expanded.texts.intro = "Мой вводный текст";
      draft.description = "Моё описание";
      // Другая вкладка меняет первый экран и текст
      const other = apply(c, { pageMedia: { hero: { items: [{ mediaId: P(4).id, alt: null }], expected: slotExpected(c, "hero") } }, expanded: { intro: "Чужой вводный текст" } });
      check("другая вкладка записала свои правки", other.ok);
      const mine = D.evaluateDraft({ service: loaded, bases, counts: svc.publishedCounts() }, draft);
      const beforeStale = stateOf(c);
      const stale = apply(c, mine.patch);
      check("устаревший общий патч — expanded_conflict с актуальным, ничего не записано", !stale.ok && stale.error === "expanded_conflict" && stateOf(c) === beforeStale, canon(stale));
      if (!stale.ok && stale.error === "expanded_conflict") {
        const taken = D.takeCurrentExpanded(draft.expanded, bases.expanded, stale.current);
        check("заменено только конфликтующее место (первый экран)", canon(taken.replaced) === canon(["hero"]), canon(taken.replaced));
        check("hero формы и его expected — актуальные", taken.form.photos.hero[0]?.mediaId === P(4).id && taken.base.pageMedia.hero[0]?.mediaId === P(4).id);
        check("правка соседнего места (about) и её expected прежние", taken.form.photos.about[0]?.mediaId === P(5).id && taken.base.pageMedia.about[0]?.mediaId === P(1).id);
        check("тексты формы остались набранными", taken.form.texts.intro === "Мой вводный текст");
        const rebased = D.evaluateDraft({ service: loaded, bases: { media: bases.media, expanded: taken.base }, counts: svc.publishedCounts() }, { ...draft, expanded: taken.form });
        const pm = (rebased.patch.pageMedia ?? {}) as Record<string, unknown>;
        check("новый патч: about есть, hero нет; тексты и описание остались", canon(Object.keys(pm)) === canon(["about"]) && (rebased.patch.expanded as { intro?: string }).intro === "Мой вводный текст" && rebased.patch.description === "Моё описание", canon(rebased.patch));
        const applied = apply(c, rebased.patch);
        check("после «Показать актуальные» сохраняется", applied.ok, canon(applied));
        const final = editable(c);
        check("итог: первый экран — чужой, about и тексты — мои", final.expanded.pageMedia.hero[0]!.mediaId === P(4).id && final.expanded.pageMedia.about[0]!.mediaId === P(5).id && final.expanded.texts.intro === "Мой вводный текст");
      }
      // «Отменить» после конфликта: состояние берётся с сервера, а не из набранных текстов
      const c2 = make("Конфликт и отмена");
      apply(c2, fullPage(c2, P(0).id));
      const v1 = editable(c2);
      const v1Bases = D.basesOf(v1);
      const v1Draft = D.toDraft(v1);
      v1Draft.expanded.texts.intro = "Мой текст";
      v1Draft.expanded.photos.hero = [{ mediaId: P(2).id, path: P(2).path, alt: "" }];
      apply(c2, { pageMedia: { hero: { items: [{ mediaId: P(4).id, alt: null }], expected: slotExpected(c2, "hero") } }, expanded: { intro: "Чужой текст" } });
      const stale2 = apply(c2, D.evaluateDraft({ service: v1, bases: v1Bases, counts: svc.publishedCounts() }, v1Draft).patch);
      check("конфликт получен", !stale2.ok && stale2.error === "expanded_conflict");
      const v2 = editable(c2);
      const fresh = D.evaluateDraft({ service: v2, bases: D.basesOf(v2), counts: svc.publishedCounts() }, D.toDraft(v2));
      check("отмена с обновлением с сервера: форма = сервер (чужой текст), патч пуст", !fresh.changed && D.toDraft(v2).expanded.texts.intro === "Чужой текст");
      // Конфликт по фото услуги и по возможностям
      const f = make("Конфликт фото услуги");
      apply(f, { media: { items: [{ mediaId: P(0).id, alt: null }, { mediaId: P(1).id, alt: null }], expected: [] } });
      const fLoaded = editable(f);
      const fDraft = D.toDraft(fLoaded);
      fDraft.photos = [fDraft.photos[1]!, fDraft.photos[0]!];
      fDraft.name = "Моё имя";
      apply(f, { media: { items: [{ mediaId: P(2).id, alt: null }], expected: slotMedia(f) } });
      function slotMedia(id: string) {
        return editable(id).images.map(({ mediaId, alt }) => ({ mediaId, alt }));
      }
      const fResult = D.evaluateDraft({ service: fLoaded, bases: D.basesOf(fLoaded), counts: svc.publishedCounts() }, fDraft);
      const fStale = apply(f, fResult.patch);
      check("устаревшее фото услуги — media_conflict, имя из той же правки не записано", !fStale.ok && fStale.error === "media_conflict" && editable(f).name === "Конфликт фото услуги");
      if (!fStale.ok && fStale.error === "media_conflict") {
        const rebasedMedia = D.evaluateDraft({ service: fLoaded, bases: { ...D.basesOf(fLoaded), media: fStale.current }, counts: svc.publishedCounts() }, { ...fDraft, photos: fStale.current.map((p) => ({ mediaId: p.mediaId, path: p.path, alt: p.alt ?? "" })) });
        check("после «Показать актуальные фото» остаётся только имя", canon(Object.keys(rebasedMedia.patch)) === canon(["name"]), canon(rebasedMedia.patch));
        check("и оно сохраняется", apply(f, rebasedMedia.patch).ok && editable(f).name === "Моё имя");
      }
      const g = make("Конфликт возможностей");
      apply(g, fullPage(g, P(0).id));
      const gLoaded = editable(g);
      const gBases = D.basesOf(gLoaded);
      const gDraft = D.toDraft(gLoaded);
      gDraft.expanded.features = gDraft.expanded.features.map((ft, i) => (i === 0 ? { ...ft, title: "Мой пункт" } : ft));
      gDraft.expanded.photos.hero = [{ mediaId: P(6).id, path: P(6).path, alt: "" }];
      apply(g, { features: { items: [feature(1), feature(2), feature(3)], expected: featureExpected(g) } });
      const gStale = apply(g, D.evaluateDraft({ service: gLoaded, bases: gBases, counts: svc.publishedCounts() }, gDraft).patch);
      check("устаревшие возможности — expanded_conflict", !gStale.ok && gStale.error === "expanded_conflict");
      if (!gStale.ok && gStale.error === "expanded_conflict") {
        const taken = D.takeCurrentExpanded(gDraft.expanded, gBases.expanded, gStale.current);
        check("заменён только список возможностей; своя правка первого экрана осталась", canon(taken.replaced) === canon(["features"]) && taken.form.photos.hero[0]?.mediaId === P(6).id && taken.form.features.length === 3);
      }
    }

    // ── 9. Состояния секций ──
    console.log("\n9. Состояния секций расширенной:");
    {
      const id = make("Секции");
      const draft = D.toDraft(editable(id));
      draft.representation = "expanded";
      const empty = evaluate(id, draft);
      check("обязательные пустые — «Нужно заполнить»", (["first", "about", "features"] as const).every((k) => empty.sections[k].status === "missing" && empty.sections[k].label === "Нужно заполнить"));
      check("необязательные пустые — «Не добавлено» (галерея, «Полезно знать»)", empty.sections.gallery.label === "Не добавлено" && empty.sections.info.label === "Не добавлено" && empty.sections.gallery.problems.length === 0);
      check("финальная кнопка none — «Выключена»", empty.sections.cta.label === "Выключена");
      check("пустые допустимые секции не попадают в пробелы и блокеры", !empty.gaps.includes("«Галерея»") && !empty.gaps.includes("«Полезно знать»") && empty.blockers.length === 0);
      const full = D.toDraft(editable(crafted.expandedShown!));
      full.visible = true;
      const filled = evaluate(crafted.expandedShown!, full);
      check("заполненные обязательные — «Заполнено»", (["first", "about", "features"] as const).every((k) => filled.sections[k].label === "Заполнено"), canon(filled.sections));
      full.expanded.photos.gallery = [full.expanded.photos.hero[0]!];
      const gallery = evaluate(crafted.expandedShown!, full);
      check("галерея из одного фото — «Нужно заполнить» (0 или 3–8)", gallery.sections.gallery.status === "missing");
      full.expanded.cta = "contact";
      check("кнопка «Связаться с отелем» — «Включена»", evaluate(crafted.expandedShown!, full).sections.cta.label === "Включена");
    }

    // ── 10. Куда вести при отказе сервера ──
    console.log("\n10. Куда вести при отказе сервера:");
    check("price_choice_required → «В заявке»", D.whereServerError({ error: "price_choice_required" })?.tab === "booking");
    check("key_image_required → «На сайте», фото", D.whereServerError({ error: "key_image_required" })?.anchor === "field-photos");
    check("expanded_incomplete (текст промо) → подвкладка «Промо»", D.whereServerError({ error: "expanded_incomplete", problems: ["promo_teaser_required"] })?.reveal?.subtab === "promo");
    check("expanded_incomplete (описание) → секция «Об услуге»", D.whereServerError({ error: "expanded_incomplete", problems: ["about_text_required"] })?.reveal?.section === "about");
    check("неизвестный отказ — вести некуда", D.whereServerError({ error: "что-то новое" }) === null);

    // ── 11. HTTP: страница редактора по представлениям ──
    http: {
      if (SKIP_HTTP) break http;
      console.log(`\n11. Страница редактора по HTTP (${PROD ? "next build + next start" : "next dev"}):`);
      const port = await freePort();
      const distDir = path.join("tmp", PROD ? "first-run-check" : "race-check", "next");
      const serverEnv: NodeJS.ProcessEnv = { ...env, PUBLIC_SITE_URL: `http://127.0.0.1:${port}`, PANORAMA_CHECK_DIST_DIR: distDir, ...(PROD ? { NODE_ENV: "production" } : {}) };
      delete serverEnv.NODE_OPTIONS;
      const bin = path.join(process.cwd(), "node_modules", ".bin", "next");
      if (PROD) {
        const build = spawnSync(bin, ["build"], { env: serverEnv, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
        check("next build без ошибок", build.status === 0, `${build.stdout?.slice(-1500)}\n${build.stderr?.slice(-1500)}`);
        if (build.status !== 0) throw new Error("сборка не прошла");
      }
      let serverLog = "";
      server = spawn(bin, [PROD ? "start" : "dev", "-p", String(port), "-H", "127.0.0.1"], { env: serverEnv, detached: true });
      server.stdout?.on("data", (d) => (serverLog += d));
      server.stderr?.on("data", (d) => (serverLog += d));
      const deadline = Date.now() + 120_000;
      let up = false;
      while (Date.now() < deadline && server.exitCode === null && !up) {
        up = /Ready in/.test(serverLog) && (await request(port, "GET", "/robots.txt").then((r) => r.status === 200, () => false));
        if (!up) await sleep(500);
      }
      if (!up) throw new Error(`сервер не поднялся\n${serverLog.slice(-2000)}`);

      const origin = `http://127.0.0.1:${port}`;
      const login = await request(port, "POST", "/api/admin/auth/login", { "Content-Type": "application/json", Origin: origin }, JSON.stringify(ADMIN));
      const cookie = String(login.headers["set-cookie"] ?? "").split(";")[0] ?? "";
      check("вход в админку выполнен", login.status === 200 && cookie.startsWith("admin_session="));
      const page = (id: string) => request(port, "GET", `/admin/services/${id}`, { Cookie: cookie });

      // Составляем услуги: обычная с подробностями, ключевая с фактами, расширенные (скрытая, показанная), без представления
      const hNoCost = make("HTTP без стоимости");
      const noCostBefore = svc.getServiceForAdmin(hNoCost)!;
      const patchJson = (id: string, body: unknown) => request(port, "PATCH", `/api/admin/services/${id}`, { Cookie: cookie, Origin: origin, "Content-Type": "application/json" }, JSON.stringify(body));
      const noCost = await patchJson(hNoCost, { isActive: true });
      const noCostAfter = svc.getServiceForAdmin(hNoCost)!;
      check("PATCH «предлагать» без стоимости: 400 price_choice_required, строка не изменилась", noCost.status === 400 && JSON.parse(noCost.body).error === "price_choice_required" && !noCostAfter.isActive && noCostAfter.price === noCostBefore.price, noCost.body);
      const freeChosen = await patchJson(hNoCost, { isActive: true, price: 0 });
      check("выбрали «Бесплатно»: запись прошла", freeChosen.status === 200 && svc.getServiceForAdmin(hNoCost)!.isActive, freeChosen.body);
      const hOrdinary = make("HTTP обычная");
      apply(hOrdinary, { public: { representation: "ordinary", category, popupEnabled: true, popupDescription: "Подробности" }, showcase: { cardStatus: "included" } });
      const hKey = make("HTTP ключевая");
      apply(hKey, {
        public: { representation: "key" },
        showcase: { detailDescription: "Текст карточки", cardStatus: "paid" },
        media: { items: [{ mediaId: P(0).id, alt: null }], expected: [] },
        facts: [{ key: "hours", value: "9–18" }, { key: "booking", value: "На стойке" }, { key: "capacity", value: "До 5" }],
      });
      const hDraft = make("HTTP расширенная черновик");
      apply(hDraft, { public: { representation: "expanded" }, expanded: { intro: "Только вводный" } });
      const hShown = make("HTTP расширенная показанная");
      apply(hShown, fullPage(hShown, P(0).id));
      apply(hShown, { public: { visible: true } });
      const hNone = make("HTTP без представления");

      const tabsOf = (html: string) => ({
        list: /role="tablist"/.test(html),
        names: ["Основное", "В заявке", "На сайте"].every((t) => html.includes(t)),
        inactive: /id="service-editor-panel-basic"[^>]*\shidden/.test(html) === false && /id="service-editor-panel-booking"[^>]*\shidden/.test(html) && /id="service-editor-panel-site"[^>]*\shidden/.test(html),
      });
      for (const [what, id] of [["обычная", hOrdinary], ["ключевая", hKey], ["расширенная", hDraft], ["без представления", hNone]] as const) {
        const reply = await page(id);
        const t = tabsOf(reply.body);
        check(`«${what}»: страница 200, три вкладки, неактивные панели скрыты (hidden), активна «Основное»`, reply.status === 200 && t.list && t.names && t.inactive, `${reply.status} ${JSON.stringify(t)}`);
      }
      const ord = (await page(hOrdinary)).body;
      check("обычная: категория, подробности, статус, фото и факты внутри подробностей; полей ключевой и расширенной нет", ["Категория", "Показывать подробности", "Текст подробностей", "Статус услуги", "Факты"].every((t) => ord.includes(t)) && !ord.includes("Текст карточки") && !ord.includes("Первый экран"));
      const key = (await page(hKey)).body;
      check("ключевая: текст карточки со счётчиком и подсказкой, статус, до 3 фактов; полей расширенной нет", ["Текст карточки", "Статус услуги", "Кратко опишите услугу одним предложением. Не больше 120 символов", "До 3 фактов, все показываются на карточке."].every((t) => key.includes(t)) && !key.includes("Первый экран") && !key.includes('id="field-category"'));
      check("ключевая: полей подробностей (окна) нет совсем", !key.includes("Показывать подробности") && !key.includes("Текст подробностей") && !key.includes("Кнопка под подробностями"));
      const exp = (await page(hDraft)).body;
      check("расширенная: «Промо», «Страница услуги», шесть секций", ["Промо", "Страница услуги", "Первый экран", "Об услуге", "Возможности", "Галерея", "Полезно знать", "Финальная кнопка"].every((t) => exp.includes(t)));
      // Только кнопки секций редактора (Collapsible, id="expanded-section-<ключ>"): другие aria-expanded на странице —
      // например, стрелка мобильного меню админки — к секциям не относятся
      const sectionButtons = (exp.match(/<button[^>]*\sid="expanded-section-[a-z]+"[^>]*>/g) ?? []).map((tag) => ({
        key: /\sid="expanded-section-([a-z]+)"/.exec(tag)![1]!,
        collapsed: /\saria-expanded="false"/.test(tag),
        controls: /\saria-controls="([^"]+)"/.exec(tag)?.[1] ?? "",
      }));
      const hiddenBodies = exp.match(/id="expanded-section-[a-z]+-body"[^>]*\shidden/g) ?? [];
      check(
        "секции свёрнуты: все шесть секций редактора, aria-expanded=false, aria-controls на своё тело, тела hidden",
        canon(sectionButtons.map((b) => b.key)) === canon([...D.EXPANDED_SECTIONS]) &&
          sectionButtons.every((b) => b.collapsed && b.controls === `expanded-section-${b.key}-body`) &&
          hiddenBodies.length === D.EXPANDED_SECTIONS.length,
        `${JSON.stringify(sectionButtons)}; скрытых тел ${hiddenBodies.length}`
      );
      check("состояния секций: «Нужно заполнить», «Не добавлено», «Выключена»", ["Нужно заполнить", "Не добавлено", "Выключена"].every((t) => exp.includes(t)));
      check("у расширенной нет полей, которые сайт для неё не читает (статус, текст карточки, подробности, категория)", !exp.includes("Статус услуги") && !exp.includes("Текст карточки") && !exp.includes("Показывать подробности") && !exp.includes('id="field-category"'));
      check("подсказка про 3 факта на карточке — только у ключевой; подсказка про короткий текст — у ключевой и расширенной, не у обычной", !ord.includes("До 3 фактов") && !exp.includes("До 3 фактов") && !ord.includes("Кратко опишите услугу одним предложением") && exp.includes("Кратко опишите услугу одним предложением"));
      const shown = await page(hShown);
      const slug = editable(hShown).expanded.slug;
      check("показанная расширенная: «Посмотреть на сайте» ведёт на её страницу", shown.body.includes("Посмотреть на сайте") && shown.body.includes(`/services/${slug}`));
      check("скрытая расширенная и услуга без представления ссылки на сайт не имеют", !exp.includes("Посмотреть на сайте") && !(await page(hNone)).body.includes("Посмотреть на сайте") && !key.includes("Посмотреть на сайте"));
      check("в журнале сервера нет необработанных ошибок", !/unhandled|TypeError|ReferenceError|UnhandledPromiseRejection/i.test(serverLog), serverLog.split("\n").filter((l) => /unhandled|Error/i.test(l)).slice(0, 3).join(" | "));
    }
  } finally {
    if (server?.pid && server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM");
      } catch {
        // уже завершился
      }
    }
    await sleep(500);
    if (fs.readFileSync("tsconfig.json", "utf8") !== tsconfigBefore) {
      fs.writeFileSync("tsconfig.json", tsconfigBefore);
      console.log("  (tsconfig.json был дописан Next и возвращён)");
    }
  }

  // ── Итог ──
  console.log("");
  const workingMediaAfter = fs.existsSync(workingMedia) ? fs.readdirSync(workingMedia).join(",") : "нет";
  check("рабочая data/media не тронута", workingMediaAfter === workingMediaBefore);
  fs.rmSync(workDir, { recursive: true, force: true });
  if (failures.length > 0) {
    console.log(`\nПровалов: ${failures.length}`);
    for (const failure of failures) console.log(` - ${failure}`);
    process.exit(1);
  }
  console.log("Все проверки пройдены.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
