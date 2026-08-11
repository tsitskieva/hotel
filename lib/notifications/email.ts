import nodemailer from "nodemailer";

export async function sendBookingEmail(subject: string, text: string): Promise<boolean> {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, ADMIN_EMAIL_TO } = process.env;

  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !ADMIN_EMAIL_TO) {
    console.warn(
      "[notifications] SMTP не настроен — пропускаю отправку email (см. .env.example)"
    );
    return false;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT ?? 587),
      secure: Number(SMTP_PORT) === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });

    await transporter.sendMail({
      from: SMTP_FROM ?? SMTP_USER,
      to: ADMIN_EMAIL_TO,
      subject,
      text,
    });
    return true;
  } catch (err) {
    console.error("[notifications] Не удалось отправить email:", err);
    return false;
  }
}
