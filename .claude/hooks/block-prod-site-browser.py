#!/usr/bin/env python3
"""
PreToolUse-хук: не даёт браузерным и веб-инструментам Claude Code (MCP, WebFetch) обращаться
к боевому сайту hotel.northscript.ru и к адресу боевого сервера. Локальный адрес не затрагивается.

Дополняет block-server-access.py, который то же самое делает для Bash. Правила deny в
settings.json не умеют фильтровать аргументы MCP-инструментов (только имя инструмента целиком),
поэтому проверка сделана хуком: он ищет адрес во всём вводе инструмента — в адресе перехода,
в тексте скрипта, который выполняется на странице, в теле запроса.

Ограничение: хук ищет строку. Адрес, собранный из кусков внутри скрипта, он не увидит; от такого
защищает --blocked-origins у самого Playwright MCP (см. инструкцию).

Код возврата 2 — вызов блокируется, причина уходит Claude в stderr.
"""
import json
import re
import sys

BLOCKED = re.compile(r"hotel\.northscript\.ru|147\.45\.146\.140", re.IGNORECASE)


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return 0

    tool_input = payload.get("tool_input") or {}
    haystack = json.dumps(tool_input, ensure_ascii=False)
    if BLOCKED.search(haystack):
        print(
            "ЗАБЛОКИРОВАНО хуком .claude/hooks/block-prod-site-browser.py: боевой сайт "
            "hotel.northscript.ru и его сервер не открываются ни браузером, ни веб-инструментами.\n"
            "Проверки — только на локальном сайте (http://localhost:3000). Не ищи обход: "
            "если нужно что-то увидеть на боевом сайте, скажи человеку.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
