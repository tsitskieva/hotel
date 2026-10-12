/**
 * Защита изменяющих запросов админки от запросов с чужих страниц. Cookie сессии — `SameSite=Lax`,
 * а «тот же сайт» для браузера шире «того же адреса» (соседний поддомен на том же домене отправит
 * её), поэтому ручка загрузки дополнительно требует заголовок Origin с адресом этого сайта.
 * Браузер ставит Origin на любой POST сам, подделать его со страницы нельзя; запрос без Origin
 * (не из браузера) отклоняется — сессионный cookie там всё равно не появится.
 *
 * «Этот сайт» — Host запроса, X-Forwarded-Host от прокси (если он переписывает Host) и адрес из
 * PUBLIC_SITE_URL. Что именно приходит от прокси на рабочем сервере, проверить может только
 * человек (условие готовности к продакшену, отчёт C7).
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const allowed = new Set<string>();
  const add = (value: string | null | undefined) => {
    for (const part of (value ?? "").split(",")) {
      const host = part.trim().toLowerCase();
      if (host) allowed.add(host);
    }
  };
  add(request.headers.get("host"));
  add(request.headers.get("x-forwarded-host"));
  const site = process.env.PUBLIC_SITE_URL?.trim();
  if (site) {
    try {
      add(new URL(site).host);
    } catch {
      // Неверный PUBLIC_SITE_URL не должен открывать доступ
    }
  }
  return allowed.has(originHost);
}
