"use client";

import { createContext, useContext } from "react";
import type { DraftResult, EditableService, EditorTab, ExpandedSection, ExpandedSubtab, ServiceDraft } from "@/lib/serviceEditorDraft";
import type { ServiceCategoryKey } from "@/lib/serviceCategories";
import type { FieldValidation } from "@/lib/useFieldValidation";

/** Категория для выбора: название на сайте и показ, в порядке сайта */
export interface CategoryOption {
  key: ServiceCategoryKey;
  name: string;
  enabled: boolean;
}

/** Общий черновик и состояние экрана, которые нужны панелям вкладок */
export interface EditorApi {
  service: EditableService;
  values: ServiceDraft;
  set: <K extends keyof ServiceDraft>(key: K, value: ServiceDraft[K]) => void;
  update: (apply: (draft: ServiceDraft) => ServiceDraft) => void;
  /** Результат проверки черновика для полей: только ошибки полей, из которых уже ушли (или к которым перешли из списка) */
  result: DraftResult;
  /** Когда поле считается проверенным (общее правило lib/useFieldValidation.ts) */
  validation: FieldValidation;
  /** Идёт запрос или обновление страницы: форма заперта */
  locked: boolean;
  /** Идёт загрузка фото в любом месте формы: сохранять и сбрасывать рано */
  uploading: boolean;
  /** Колбэк «идёт загрузка» для места `key`; одна и та же функция на один ключ (эффекты фото не дёргаются) */
  busyFor: (key: string) => (busy: boolean) => void;
  categories: CategoryOption[];
  /** Перейти на другую вкладку редактора (ссылка «Категория из вкладки „На сайте“») */
  goToField: (target: { tab: EditorTab; anchor?: string }) => void;
  counts: { key: number; expanded: number };
  subtab: ExpandedSubtab;
  setSubtab: (subtab: ExpandedSubtab) => void;
  openSections: ReadonlySet<ExpandedSection>;
  toggleSection: (section: ExpandedSection) => void;
  /** Блок «Подробности» обычной услуги раскрыт принудительно (чтобы показать в нём проблему) */
  detailsRevealed: boolean;
}

const EditorContext = createContext<EditorApi | null>(null);

export const EditorProvider = EditorContext.Provider;

export function useEditor(): EditorApi {
  const api = useContext(EditorContext);
  if (!api) throw new Error("useEditor вне редактора услуги");
  return api;
}
