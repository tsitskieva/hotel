import os from "node:os";
import sharp from "sharp";
import { SHARP_THREADS } from "@/lib/media/limits";

/**
 * Единственная точка настройки sharp. Библиотека одна на процесс (Next берёт тот же модуль для
 * оптимизатора картинок), поэтому потоки задаются здесь из той же константы, что и
 * experimental.imgOptConcurrency в next.config.ts, и не меняются в другом месте. Кэш libvips —
 * по умолчанию (решение плана C7: менять только после замера).
 */
sharp.concurrency(Math.min(SHARP_THREADS, os.availableParallelism()));

export { sharp };
