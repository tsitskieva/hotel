export async function sendTelegramMessage(text: string): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.warn(
      "[notifications] Telegram не настроен — пропускаю отправку (задайте TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID в .env)"
    );
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error("[notifications] Ошибка Telegram API:", await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error("[notifications] Не удалось отправить сообщение в Telegram:", err);
    return false;
  } finally {
    clearTimeout(timeout);
  }
}
