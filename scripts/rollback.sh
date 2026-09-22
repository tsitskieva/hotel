#!/usr/bin/env bash
#
# Откат на предыдущий релиз:  npm run rollback
# Переброс симлинка и перезапуск — секунды, без пересборки.
# База заявок не трогается: она лежит вне релизов, в /var/www/panorama/shared/data.

set -euo pipefail
SSH_KEY="${SSH_KEY:-$HOME/.ssh/panorama_deploy}"
HOST="${DEPLOY_HOST:-root@147.45.146.140}"
APP="/var/www/panorama"

ssh -i "$SSH_KEY" "$HOST" "bash -s" <<'REMOTE'
set -euo pipefail
APP=/var/www/panorama
cd "$APP/releases"

CURRENT="$(basename "$(readlink -f "$APP/current")")"
PREV="$(ls -1dt */ | sed 's#/##' | grep -v "^$CURRENT\$" | head -1 || true)"

if [ -z "$PREV" ]; then
  echo "Предыдущего релиза нет — откатывать не на что."
  echo "Что доступно:"; ls -1dt */ | sed 's/^/  /'
  exit 1
fi

echo "Текущий:    $CURRENT"
echo "Откат на:   $PREV"
ln -sfn "$APP/releases/$PREV" "$APP/current"
systemctl restart panorama
sleep 3
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:3100/ || echo нет)"
echo "Сайт отвечает: $CODE"
[ "$CODE" = "200" ] || { echo "ВНИМАНИЕ: сайт не отвечает 200 и после отката."; exit 1; }
REMOTE
