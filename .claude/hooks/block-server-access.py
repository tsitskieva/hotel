#!/usr/bin/env python3
"""
PreToolUse-хук для Bash: не даёт Claude Code запускать команды, которые подключаются к серверу
студии или что-то на нём выполняют. На этом сервере живут и другие проекты студии (сайт студии,
X-Change, Telegram-бот), поэтому выкладку, откат, очистку и генерацию данных запускает только человек.

Это вторая линия. Первая — правила deny в .claude/settings.json; хук ловит то, что они по
шаблону строки пропускают: команду внутри `bash -c "..."`, `env ssh`, полный путь `/usr/bin/ssh`,
запуск скрипта после `cd scripts`. Оба списка правь вместе.

Хук читает JSON со стороны Claude Code (tool_input.command) и ничего не выполняет.
Код возврата 2 — команда блокируется, причина уходит Claude в stderr.
"""
import json
import re
import sys

# Начало команды: начало строки, разделитель (; & | ( ` перевод строки, $( ), открывающая кавычка
# (команда внутри bash -c "...") и обёртки, после которых идёт настоящая команда.
START = (
    r"(?:^|[;&|(`\n{]|\$\(|[\"'])\s*(?:\w+=\S*\s+)*"
    r"(?:(?:sudo|exec|env|nohup|time|command|builtin|xargs|nice|stdbuf|timeout(?:\s+\S+)?)"
    r"(?:\s+-\S+|\s+\w+=\S*)*\s+)*"
)
END = r"(?=[\s;&|)`\"'<>]|$)"
INTERPRETER = r"(?:(?:ba|z|da|k)?sh|source|\.)\s+(?:-\S+\s+)*"
SERVER_SCRIPTS = r"(?:deploy|rollback|remote|set-secrets|set-admin-password)\.sh"

RULES = [
    (
        "ssh, scp, sftp, rsync и родственные — подключение к серверу или копирование на него",
        re.compile(START + r"(?:\S*/)?(?:ssh|scp|sftp|rsync|ssh-copy-id|sshfs|autossh|mosh)" + END),
    ),
    (
        "адрес боевого сервера или боевого сайта в команде",
        re.compile(r"147\.45\.146\.140|hotel\.northscript\.ru", re.IGNORECASE),
    ),
    (
        "npm run deploy / rollback / remote:* — выкладка, откат и удалённые операции",
        re.compile(
            r"\b(?:npm|pnpm|yarn|bun)\b[^;&|\n]*?\b(?:deploy|rollback|remote(?::[\w-]+)?)(?![\w:-])"
        ),
    ),
    (
        "серверный скрипт из scripts/ (deploy, rollback, remote, set-secrets, set-admin-password)",
        re.compile(
            START + r"(?:" + INTERPRETER + r")?\S*" + SERVER_SCRIPTS + END
        ),
    ),
    (
        "запуск любого shell-скрипта из scripts/: в этой папке они все работают с сервером",
        re.compile(START + r"(?:" + INTERPRETER + r")?\S*scripts/[\w.-]+\.sh" + END),
    ),
]


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0
    if payload.get("tool_name") != "Bash":
        return 0
    command = (payload.get("tool_input") or {}).get("command") or ""

    for reason, pattern in RULES:
        if pattern.search(command):
            print(
                "ЗАБЛОКИРОВАНО хуком .claude/hooks/block-server-access.py: " + reason + ".\n"
                "Команды к серверу запускает только человек. Не ищи обход и не оборачивай "
                "команду в скрипт — остановись и скажи человеку, что нужно сделать на сервере.",
                file=sys.stderr,
            )
            return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
