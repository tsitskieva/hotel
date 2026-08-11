#!/usr/bin/env python3
"""
PostToolUse hook: срабатывает после Edit/Write/MultiEdit.
Ставит "флажок" (frontend-dirty) ТОЛЬКО если правка визуально значима —
чтобы не гонять visual-qa на каждую мелкую текстовую правку.

Логика "визуально значимо":
- .css/.scss — всегда значимо (там нет "нетекстовых" правок)
- Write (полная перезапись файла) — всегда значимо, diff ненадёжен
- В изменённом фрагменте есть className/style/class= или CSS-подобные
  ключевые слова (padding, width, flex, grid, animate и т.п.)
- Меняется набор JSX-тегов (добавился/пропал элемент — структурная правка)
- Резко меняется длина текста (риск переполнения контейнера)

Иначе — считается чисто текстовой правкой, флажок не ставится,
visual-qa для неё не требуется.
"""
import json
import sys
import os
import re

FRONTEND_EXTENSIONS = (
    ".jsx", ".tsx", ".js", ".ts", ".css", ".scss",
    ".html", ".vue", ".svelte"
)
ALWAYS_DIRTY_EXTENSIONS = (".css", ".scss")

# Ключевые слова/паттерны, указывающие на визуальную/структурную правку
VISUAL_PATTERN = re.compile(
    r"className=|class=|style=\{|style=\"|"
    r"padding|margin|width|height|display:|position:|"
    r"flex|grid-|gap:|@media|animate|transition|radius|border|"
    r"color:|background",
    re.IGNORECASE,
)
TAG_PATTERN = re.compile(r"<[A-Za-z][\w.]*[\s/>]")

# Порог изменения длины текста, после которого считаем правку значимой
# (риск переполнения контейнера при заметно более длинном/коротком тексте)
LENGTH_DELTA_THRESHOLD = 40

MARKER_DIR = ".claude/tmp"
MARKER_FILE = os.path.join(MARKER_DIR, "frontend-dirty")


def is_visual_change(old: str, new: str) -> bool:
    if VISUAL_PATTERN.search(old) or VISUAL_PATTERN.search(new):
        return True

    old_tags = set(TAG_PATTERN.findall(old))
    new_tags = set(TAG_PATTERN.findall(new))
    if old_tags != new_tags:
        return True

    if abs(len(new) - len(old)) > LENGTH_DELTA_THRESHOLD:
        return True

    return False


def mark_dirty(file_path: str) -> None:
    os.makedirs(MARKER_DIR, exist_ok=True)
    with open(MARKER_FILE, "w") as f:
        f.write(file_path)


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        sys.exit(0)  # не смогли распарсить — не блокируем работу

    tool_name = payload.get("tool_name", "")
    tool_input = payload.get("tool_input", {})
    file_path = tool_input.get("file_path", "") or tool_input.get("path", "")

    if not file_path.endswith(FRONTEND_EXTENSIONS):
        sys.exit(0)

    # CSS/SCSS — всегда визуально значимо
    if file_path.endswith(ALWAYS_DIRTY_EXTENSIONS):
        mark_dirty(file_path)
        sys.exit(0)

    # Полная перезапись файла — diff ненадёжен, считаем значимым для безопасности
    if tool_name == "Write":
        mark_dirty(file_path)
        sys.exit(0)

    # Собираем пары (старый фрагмент, новый фрагмент) из Edit/MultiEdit
    edits = []
    if tool_name == "Edit":
        edits = [(tool_input.get("old_string", ""), tool_input.get("new_string", ""))]
    elif tool_name == "MultiEdit":
        edits = [
            (e.get("old_string", ""), e.get("new_string", ""))
            for e in tool_input.get("edits", [])
        ]

    if not edits:
        # Неизвестный формат правки — безопаснее считать значимым
        mark_dirty(file_path)
        sys.exit(0)

    if any(is_visual_change(old, new) for old, new in edits):
        mark_dirty(file_path)
    # иначе — чисто текстовая правка, флажок не ставим, visual-qa не требуется

    sys.exit(0)


if __name__ == "__main__":
    main()
