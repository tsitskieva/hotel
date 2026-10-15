import { NextRequest, NextResponse } from "next/server";
import { failure, guardWrite, revisionParam, storageFailure } from "@/lib/documentApi";
import { checkLegalDetails, legalDetailsEditSchema } from "@/lib/legalDetailsFields";
import { clearLegal, saveLegal } from "@/lib/legalDetails";

/**
 * Реквизиты организации из админки: PUT — записать целиком (создать или заменить), DELETE — очистить. Обе
 * записи сверяют версию состояния реквизитов (`version` в теле, `?revision=` у DELETE): их успели изменить
 * или очистить в другой вкладке — 409 `stale`, ничего не пишется. Тело читается и проверяется до обращения к
 * базе (лишний ключ — 400, значение не прошло правила — 400 `invalid_fields` с ошибками по полям). После записи
 * сайт обновляется сам (lib/legalDetails.ts). Очистка метку переноса не снимает: конфиг реквизиты не вернёт.
 */
export async function PUT(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;

  const parsed = legalDetailsEditSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return failure("invalid_input", 400);

  const { version, ...fields } = parsed.data;
  const checked = checkLegalDetails(fields);
  if (!checked.ok) return failure("invalid_fields", 400, { fields: checked.errors });

  try {
    const result = saveLegal(checked.value, version);
    if (!result.ok) return failure("stale", 409);
    return NextResponse.json({ version: result.version });
  } catch (error) {
    return storageFailure(error);
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await guardWrite(request);
  if (denied) return denied;
  const version = revisionParam(request);
  if (version === null) return failure("invalid_input", 400);

  try {
    const result = clearLegal(version);
    if (!result.ok) return failure("stale", 409);
    return NextResponse.json({ version: result.version });
  } catch (error) {
    return storageFailure(error);
  }
}
