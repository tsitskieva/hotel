#!/usr/bin/env python3
"""
PostToolUse hook: срабатывает после реального вызова Playwright-скриншота.
Снимает "флажок" frontend-dirty — визуальная проверка по факту произошла.
"""
import sys
import os

MARKER_FILE = ".claude/tmp/frontend-dirty"

def main():
    if os.path.exists(MARKER_FILE):
        os.remove(MARKER_FILE)
    sys.exit(0)

if __name__ == "__main__":
    main()
