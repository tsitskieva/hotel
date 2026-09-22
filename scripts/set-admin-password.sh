#!/usr/bin/env bash
#
# Смена пароля администратора на сервере.
#
#   bash scripts/set-admin-password.sh
#
# Ввод скрыт, спрашивается дважды и сверяется. Пароль не попадает ни в историю
# команд, ни в список процессов на сервере (идёт через stdin), ни на экран.
#
# Меняются ОБА места: хеш в таблице users (по нему происходит вход) и значение
# ADMIN_PASSWORD в файле настроек (из него создаётся учётная запись, если база
# когда-нибудь окажется пустой). Иначе они разъедутся, и после пересоздания базы
# вход работал бы по старому паролю.

set -euo pipefail

SSH_KEY="${SSH_KEY:-$HOME/.ssh/panorama_deploy}"
HOST="${DEPLOY_HOST:-root@147.45.146.140}"

ask_secret() {
  local __var="$1" prompt="$2" value=""
  while true; do
    printf '%s' "$prompt" >&2
    IFS= read -rs value < /dev/tty; echo >&2
    if [ -z "$value" ]; then echo "  пусто — повторите" >&2; continue; fi
    case "$value" in *"'"*) echo "  одинарная кавычка не поддерживается, выберите другой символ" >&2; continue;; esac
    if [ "${#value}" -lt 12 ]; then
      echo "  короче 12 символов: админка открыта в интернете, ограничения на перебор нет." >&2
      printf '  Всё равно использовать? [y/N] ' >&2
      local yn; IFS= read -r yn < /dev/tty
      case "$yn" in [yY]) ;; *) continue;; esac
    fi
    break
  done
  printf -v "$__var" '%s' "$value"
}

echo "Смена пароля администратора на $HOST"
echo "Ввод скрыт. На экран ничего не выводится."
echo

ask_secret PW1 "Новый пароль: "
ask_secret PW2 "Повторите новый пароль: "
if [ "$PW1" != "$PW2" ]; then
  echo "Пароли не совпали. Ничего не изменено, запустите команду заново." >&2
  exit 1
fi
echo "  пароли совпали"
echo

# Скрипт-приёмник кладём отдельно, пароль идёт через stdin: так он не виден в ps
ssh -i "$SSH_KEY" "$HOST" "cat > /var/www/panorama/current/set-admin-password.ts" <<'TS'
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { readFileSync } from "node:fs";

const password = readFileSync(0, "utf8").split("\n")[0];
if (!password) { console.error("ОШИБКА: пустой пароль, ничего не изменено"); process.exit(1); }

const login = process.env.ADMIN_EMAIL?.trim();
if (!login) { console.error("ОШИБКА: ADMIN_EMAIL не задан — непонятно, чей пароль менять"); process.exit(1); }

const changed = db
  .prepare("UPDATE users SET password_hash = ? WHERE email = ?")
  .run(hashPassword(password), login).changes;

if (changed === 0) {
  console.error(`ОШИБКА: учётной записи «${login}» нет — пароль не изменён`);
  process.exit(1);
}
console.log(`Пароль учётной записи «${login}» изменён (длина нового пароля: ${password.length}).`);
TS

printf '%s\n' "$PW1" | ssh -i "$SSH_KEY" "$HOST" "
  export PATH=/root/.nvm/versions/node/v22.23.1/bin:/usr/bin:/bin
  cd /var/www/panorama/current
  set -a; . /var/www/panorama/shared/panorama.env; set +a
  npx tsx set-admin-password.ts
  rc=\$?
  rm -f set-admin-password.ts
  exit \$rc
"

# Тот же пароль — в файл настроек, чтобы хеш и ADMIN_PASSWORD не разъехались
ssh -i "$SSH_KEY" "$HOST" "cat > /tmp/panorama-setpw.py" <<'PY'
import os, re, sys, stat
path = "/var/www/panorama/shared/panorama.env"
pw = sys.stdin.buffer.readline().decode("utf-8").rstrip("\n")
if not pw:
    print("ОШИБКА: пустой пароль, файл настроек не изменён"); sys.exit(1)
lines = open(path, encoding="utf-8").read().splitlines()
out, seen = [], False
for line in lines:
    if re.match(r"^ADMIN_PASSWORD=", line):
        out.append("ADMIN_PASSWORD='" + pw + "'"); seen = True
    else:
        out.append(line)
if not seen:
    out.append("ADMIN_PASSWORD='" + pw + "'")
tmp = path + ".tmp"
open(tmp, "w", encoding="utf-8").write("\n".join(out) + "\n")
os.chmod(tmp, stat.S_IRUSR | stat.S_IWUSR)
os.replace(tmp, path)
print("ADMIN_PASSWORD в файле настроек обновлён (значение не печатается).")
PY

printf '%s\n' "$PW1" | ssh -i "$SSH_KEY" "$HOST" \
  "python3 /tmp/panorama-setpw.py; rc=\$?; rm -f /tmp/panorama-setpw.py; exit \$rc"

unset PW1 PW2
echo
echo "Готово. Новый пароль действует сразу, перезапуск не нужен."
echo "Уже открытые сессии в браузере при этом не закрываются — они живут до истечения куки."
