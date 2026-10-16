import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * Настоящий браузер для проверки админки «Ресторан»: свой headless Chrome (общий браузер MCP не трогается), настоящий клик мышью по
 * кнопке «Загрузить PDF» / «Заменить файл», перехват системного диалога выбора файла (Page.setInterceptFileChooserDialog) — в нём
 * вместо человека файл подставляет проверка. Дальше всё как у человека: событие change, запрос PUT, обновление строки.
 * Системный диалог macOS сам не открывается и не проверяется — это единственный шаг, который остаётся ручным.
 *
 * Chrome нет — проверка честно пропускается (результат `available: false`), а не считается пройденной.
 */

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN ?? "",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const findChrome = (): string | null => CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? null;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

interface CdpEvent {
  method: string;
  params: Record<string, unknown>;
}

export interface UiSession {
  /** Открыть страницу и дождаться загрузки */
  open(url: string): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  /** Настоящий клик мышью по центру элемента; вернуть событие открытия диалога выбора файла, если оно было */
  click(selector: string): Promise<{ backendNodeId: number } | null>;
  /** Ответить на открытый диалог: файлы (пусто — выбор отменён) */
  choose(chooser: { backendNodeId: number }, files: string[]): Promise<void>;
  /** Сколько запросов PUT ушло с последнего вызова click */
  putCount(): number;
  close(): Promise<void>;
}

export async function startUiSession(cookies: { name: string; value: string; url: string }[]): Promise<UiSession> {
  const chromePath = findChrome();
  if (!chromePath) throw new Error("Chrome не найден");
  const debugPort = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "panorama-restaurant-ui-"));
  const chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "--window-size=1300,1000", "about:blank"], {
    stdio: "ignore",
  });

  let targets: { type: string; webSocketDebuggerUrl: string }[] = [];
  for (let attempt = 0; attempt < 60 && targets.length === 0; attempt++) {
    try {
      targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as typeof targets;
    } catch {
      await sleep(300);
    }
  }
  const target = targets.find((entry) => entry.type === "page");
  if (!target) {
    chrome.kill("SIGTERM");
    throw new Error("Chrome не отдал страницу для управления");
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve) => (ws.onopen = () => resolve()));
  let nextId = 0;
  type Reply = { id?: number; method?: string; params?: Record<string, unknown>; result?: { result?: { value?: unknown } } };
  const waiting = new Map<number, (message: Reply) => void>();
  let events: CdpEvent[] = [];
  ws.onmessage = (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id && waiting.has(data.id)) {
      waiting.get(data.id)!(data);
      waiting.delete(data.id);
    } else if (data.method) events.push(data as CdpEvent);
  };
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Reply>((resolve) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async <T,>(expression: string): Promise<T> => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value as T;

  await send("Page.enable");
  await send("Network.enable");
  await send("DOM.enable");
  await send("Page.setInterceptFileChooserDialog", { enabled: true });
  for (const cookie of cookies) await send("Network.setCookie", cookie);

  return {
    async open(url) {
      await send("Page.navigate", { url });
      for (let attempt = 0; attempt < 60; attempt++) {
        if ((await evaluate<string>("document.readyState")) === "complete") break;
        await sleep(500);
      }
      await sleep(1500); // гидратация
    },
    evaluate,
    async click(selector) {
      const box = await evaluate<{ x: number; y: number } | null>(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: "center", behavior: "instant" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`
      );
      if (!box) throw new Error(`Нет элемента ${selector}`);
      await sleep(250);
      const moved = await evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      events = [];
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: moved.x, y: moved.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: moved.x, y: moved.y, button: "left", clickCount: 1 });
      await sleep(800);
      const opened = events.find((entry) => entry.method === "Page.fileChooserOpened");
      return opened ? { backendNodeId: opened.params.backendNodeId as number } : null;
    },
    async choose(chooser, files) {
      await send("DOM.setFileInputFiles", { files, backendNodeId: chooser.backendNodeId });
    },
    putCount: () => events.filter((entry) => entry.method === "Network.requestWillBeSent" && (entry.params.request as { method: string }).method === "PUT").length,
    async close() {
      try {
        ws.close();
      } catch {
        // уже закрыт
      }
      chrome.kill("SIGTERM");
      await sleep(300);
      fs.rmSync(profile, { recursive: true, force: true });
    },
  };
}
