#!/usr/bin/env bash
#
# Ввод секретов сайта «Панорама» на сервере.
#
#   bash scripts/set-secrets.sh
#
# Значения вводятся скрыто, не попадают ни в историю команд, ни в список процессов
# на сервере (передаются через stdin, а не аргументом), ни в вывод на экран.
# Пароль админки спрашивается дважды: учётная запись создаётся из него один раз,
# и опечатку потом правкой файла не исправить — только пересозданием записи в базе.

set -euo pipefail

SSH_KEY="${SSH_KEY:-$HOME/.ssh/panorama_deploy}"
HOST="${DEPLOY_HOST:-root@147.45.146.140}"
ENVFILE="/var/www/panorama/shared/panorama.env"

ask_secret() {           # ask_secret ПЕРЕМЕННАЯ "подсказка"
  local __var="$1" prompt="$2" value=""
  while true; do
    printf '%s' "$prompt" >&2
    IFS= read -rs value < /dev/tty; echo >&2
    if [ -z "$value" ]; then echo "  пусто — повторите" >&2; continue; fi
    # Одинарная кавычка сломала бы разбор файла настроек и systemd, и ошибка
    # проявилась бы не здесь, а молчаливым отказом почты или входа
    case "$value" in *"'"*) echo "  одинарная кавычка не поддерживается, выберите другой символ" >&2; continue;; esac
    break
  done
  printf -v "$__var" '%s' "$value"
}

echo "Секреты для $HOST"
echo "Ввод скрыт. Ничего не выводится на экран и не сохраняется локально."
echo

ask_secret ADMIN_PW  "Пароль админки: "
ask_secret ADMIN_PW2 "Повторите пароль админки: "
if [ "$ADMIN_PW" != "$ADMIN_PW2" ]; then
  echo "Пароли не совпали. Ничего не записано, запустите команду заново." >&2
  exit 1
fi
echo "  пароли совпали"
echo

ask_secret SMTP_PW "Пароль приложения Яндекса для почты: "
echo

# Скрипт-приёмник кладём на сервер отдельно, секреты идём через stdin:
# так они не видны в списке процессов сервера
ssh -i "$SSH_KEY" "$HOST" "cat > /tmp/panorama-setsecrets.py" <<'PY'
import os, re, sys, stat

path = "/var/www/panorama/shared/panorama.env"
admin_pw = sys.stdin.buffer.readline().decode("utf-8").rstrip("\n")
smtp_pw  = sys.stdin.buffer.readline().decode("utf-8").rstrip("\n")

if not admin_pw or not smtp_pw:
    print("ОШИБКА: пустое значение, файл не изменён"); sys.exit(1)

def quoted(v):
    # Одинарные кавычки: и bash, и systemd EnvironmentFile понимают их одинаково
    # и ничего внутри не раскрывают. Символ ' отсеян на стороне ввода.
    return "'" + v + "'"

with open(path, encoding="utf-8") as f:
    lines = f.read().splitlines()

wanted = {"ADMIN_PASSWORD": quoted(admin_pw), "SMTP_PASS": quoted(smtp_pw)}
seen = set()
out = []
for line in lines:
    m = re.match(r"^([A-Z_][A-Z0-9_]*)=", line)
    if m and m.group(1) in wanted:
        out.append(f"{m.group(1)}={wanted[m.group(1)]}")
        seen.add(m.group(1))
    else:
        out.append(line)
for k, v in wanted.items():
    if k not in seen:
        out.append(f"{k}={v}")

tmp = path + ".tmp"
with open(tmp, "w", encoding="utf-8") as f:
    f.write("\n".join(out) + "\n")
os.chmod(tmp, stat.S_IRUSR | stat.S_IWUSR)   # 600 до того, как файл станет видимым
os.replace(tmp, path)

print("записано: ADMIN_PASSWORD, SMTP_PASS (значения не печатаются)")
print("длина пароля админки:", len(admin_pw), "символов")
print("длина пароля почты:  ", len(smtp_pw), "символов")
PY

printf '%s\n%s\n' "$ADMIN_PW" "$SMTP_PW" \
  | ssh -i "$SSH_KEY" "$HOST" "python3 /tmp/panorama-setsecrets.py; rc=\$?; rm -f /tmp/panorama-setsecrets.py; exit \$rc"

unset ADMIN_PW ADMIN_PW2 SMTP_PW
echo
echo "Готово. Дальше: перезапуск службы и проверка входа — этим займётся Claude."
