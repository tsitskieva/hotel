#!/usr/bin/env bash
#
# Выкладка сайта на VPS одной командой:  npm run deploy
#
# Собирает НА СЕРВЕРЕ, а не локально: сборка Next.js зашивает в
# .next/required-server-files.json абсолютный путь машины, где её делали, а
# better-sqlite3 — нативный модуль под конкретную платформу. Сборка на целевой
# машине снимает обе проблемы разом.
#
# Сборка идёт под жёстким потолком памяти: на сервере 1.9 ГБ, рядом работают
# сайт студии и Telegram-бот, и превышение должно убивать сборку, а не соседей.

set -euo pipefail

SSH_KEY="${SSH_KEY:-$HOME/.ssh/panorama_deploy}"
HOST="${DEPLOY_HOST:-root@147.45.146.140}"
APP="/var/www/panorama"
NODE_BIN="/root/.nvm/versions/node/v22.23.1/bin"
KEEP_RELEASES=3
REL="$(date +%Y-%m-%d-%H%M%S)"
SSH=(ssh -i "$SSH_KEY" -o ConnectTimeout=20 "$HOST")

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

say "Релиз $REL"

# node_modules берём из предыдущего релиза жёсткими ссылками: это мгновенно и не
# занимает места. npm ci запустится ниже только если изменился package-lock.json.
"${SSH[@]}" "
  set -e
  mkdir -p '$APP/releases/$REL' '$APP/shared/data'
  if [ -d '$APP/current/node_modules' ]; then
    cp -al '$APP/current/node_modules' '$APP/releases/$REL/node_modules'
  fi
"

say "Копирую исходники"
rsync -az --delete \
  --exclude='node_modules' --exclude='.next' --exclude='.git' \
  --exclude='data' --exclude='.env' --exclude='.env.*' \
  --exclude='/tmp' --exclude='.playwright-mcp' --exclude='.DS_Store' \
  --exclude='*.tsbuildinfo' \
  --exclude='/*.png' --exclude='/*.yml' --exclude='/*.yaml' --exclude='/snapshot-*.md' \
  -e "ssh -i $SSH_KEY" \
  ./ "$HOST:$APP/releases/$REL/"

say "Установка зависимостей и сборка на сервере"
"${SSH[@]}" "bash -s" <<REMOTE
set -euo pipefail
export PATH="$NODE_BIN:/usr/bin:/bin"
cd "$APP/releases/$REL"

# Настройки живут вне релиза, поэтому выкладка их не затирает.
# Базу симлинком сюда НЕ заводим: Turbopack обходит дерево проекта и падает на
# симлинке, ведущем за пределы корня ("Symlink ... points out of the filesystem
# root"). Путь к базе и так задан абсолютным DATABASE_PATH в настройках.
ln -sfn "$APP/shared/panorama.env" .env
rm -rf data

# Потолок памяти: превышение убивает сборку, а не сайт студии и не бота.
# Доступность systemd-run проверяется ОДИН раз отдельной пробой. Раньше здесь
# стоял fallback по коду возврата самой команды — и упавшая сборка повторялась
# уже без потолка, то есть защита снималась именно тогда, когда нужна.
if systemd-run --scope --quiet --unit="panorama-probe-\$\$" -p MemoryMax=64M /bin/true 2>/dev/null; then
  CAPPED=1
else
  echo "  ВНИМАНИЕ: systemd-run недоступен, сборка пойдёт без потолка памяти"
  CAPPED=0
fi

run_capped() {
  if [ "\$CAPPED" = "1" ]; then
    systemd-run --scope --quiet --unit="panorama-build-\$\$-\$RANDOM" \
      -p MemoryMax=1200M -p MemorySwapMax=1G -p CPUWeight=20 \
      --setenv=PATH="\$PATH" \
      nice -n 19 ionice -c3 "\$@"
  else
    nice -n 19 ionice -c3 "\$@"
  fi
}

if [ -f node_modules/.package-lock.json ] && cmp -s package-lock.json node_modules/.deploy-lock 2>/dev/null; then
  echo "  package-lock.json не менялся — пропускаю установку"
else
  echo "  npm ci"
  run_capped npm ci --no-audit --no-fund
  cp package-lock.json node_modules/.deploy-lock
fi

echo "  npm run build"
run_capped env NODE_OPTIONS=--max-old-space-size=900 npm run build

# Кэш сборки для next start не нужен и занимает сотни мегабайт.
# Но сам каталог нужен: во время работы туда пишется оптимизированная графика, и он
# указан в ReadWritePaths юнита — systemd не запустит службу, если пути не существует.
rm -rf .next/cache
mkdir -p .next/cache
echo "  размер релиза: \$(du -sh "$APP/releases/$REL" | cut -f1)"
REMOTE

say "Переключаю на новый релиз"
"${SSH[@]}" "
  set -e
  ln -sfn '$APP/releases/$REL' '$APP/current'
  # Первый запуск явным шагом: база и учётка администратора (идемпотентно, итог в журнал
  # выкладки). Сайт и сборка с задачи 19 создают их на пустой базе и сами, без сбоев;
  # подробности — в scripts/ensure-admin.ts и lib/db/firstRun.ts
  export PATH='$NODE_BIN:/usr/bin:/bin'
  cd '$APP/current' && npm run db:ensure-admin 2>&1 | sed 's/^/  /'
  systemctl restart panorama
"

say "Проверяю, что сайт отвечает"
for i in $(seq 1 15); do
  code="$("${SSH[@]}" "curl -s -o /dev/null -w '%{http_code}' --max-time 5 http://127.0.0.1:3100/ || true")"
  [ "$code" = "200" ] && break
  sleep 2
done

if [ "${code:-}" != "200" ]; then
  echo
  echo "ОШИБКА: сайт не ответил 200 (получено: ${code:-нет ответа})."
  echo "Логи:   npm run remote:logs"
  echo "Откат:  npm run rollback"
  exit 1
fi

say "Убираю старые релизы, оставляю $KEEP_RELEASES"
"${SSH[@]}" "
  cd '$APP/releases'
  ls -1dt */ | tail -n +\$(( $KEEP_RELEASES + 1 )) | while read -r old; do
    echo \"  удаляю \$old\"; rm -rf \"\$old\"
  done
  true
"

say "Готово. Релиз $REL, сайт отвечает 200."
