#!/usr/bin/env bash
#
# Запуск команды на сервере в каталоге текущего релиза.
#   bash scripts/remote.sh 'npm run db:clear'
#   bash scripts/remote.sh --raw 'systemctl status panorama'
#
# Без --raw команда выполняется с окружением приложения: нужный Node из nvm,
# настройки из shared/panorama.env, рабочий каталог — текущий релиз.

set -euo pipefail
SSH_KEY="${SSH_KEY:-$HOME/.ssh/panorama_deploy}"
HOST="${DEPLOY_HOST:-root@147.45.146.140}"
NODE_BIN="/root/.nvm/versions/node/v22.23.1/bin"

RAW=0
if [ "${1:-}" = "--raw" ]; then RAW=1; shift; fi
CMD="${1:?укажите команду}"

if [ "$RAW" = "1" ]; then
  exec ssh -t -i "$SSH_KEY" "$HOST" "$CMD"
fi

# Настройки читаем по общему пути, а не через симлинк .env внутри релиза: симлинк —
# лишнее звено, и если он потеряется, команды очистки и демо-данных молча пойдут
# не в ту базу. Общий файл — единственный источник.
exec ssh -i "$SSH_KEY" "$HOST" \
  "export PATH=$NODE_BIN:/usr/bin:/bin && cd /var/www/panorama/current && set -a && . /var/www/panorama/shared/panorama.env && set +a && $CMD"
