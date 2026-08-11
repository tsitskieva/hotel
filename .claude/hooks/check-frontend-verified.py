#!/usr/bin/env python3
"""
Stop hook: срабатывает, когда Claude пытается завершить ответ.
Если флажок frontend-dirty всё ещё стоит — блокирует завершение
и заставляет Claude сначала провести визуальную проверку через Playwright.
"""
import sys
import os

MARKER_FILE = ".claude/tmp/frontend-dirty"

def main():
    if os.path.exists(MARKER_FILE):
        message = (
            "Ты изменил фронтенд-файлы, но не провёл визуальную проверку "
            "через браузер (Playwright). Перед завершением: запусти субагента "
            "visual-qa (или сам сделай browser_navigate + browser_take_screenshot "
            "по адресу dev-сервера из CLAUDE.md) и сверь результат с палитрой, "
            "шрифтами и радиусами из CLAUDE.md. Только после этого завершай ответ."
        )
        print(message, file=sys.stderr)
        sys.exit(2)  # код 2 = блокировать завершение

    sys.exit(0)

if __name__ == "__main__":
    main()
