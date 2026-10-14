"use client";

import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { PickerAmenity } from "@/components/admin/rooms/CategoryAmenitiesPicker";
import type { CategoryState } from "@/lib/roomsListView";
import type { EditableCategory, Evaluation, RoomDraft, RoomEditorTab, TextKey } from "@/lib/roomEditorDraft";
import type { ServiceMediaImage } from "@/lib/serviceMedia";

/** Что оболочка редактора отдаёт вкладкам: сохранённая категория, общий черновик и действия */
export interface RoomEditorApi {
  /** Сохранённое состояние (то, что на сервере) — шапка, продажа и ссылка на сайт читают его */
  category: EditableCategory;
  state: CategoryState;
  draft: RoomDraft;
  evaluation: Evaluation;
  /** Запрос или обновление страницы идёт: форма заперта */
  locked: boolean;
  pending: null | "save" | "publish" | "delete";
  uploadBusy: boolean;
  setUploadBusy: (busy: boolean) => void;
  groups: string[];
  amenityCatalog: PickerAmenity[];
  setValue: (key: TextKey, value: string) => void;
  /** Любая правка черновика; сбрасывает прежнее сообщение */
  update: (change: (current: RoomDraft) => RoomDraft) => void;
  staleMedia: ServiceMediaImage[] | null;
  featureOpen: boolean;
  setFeatureOpen: Dispatch<SetStateAction<boolean>>;
  confirm: null | "units" | "delete";
  setConfirm: (value: null | "units" | "delete") => void;
  publish: () => void;
  remove: () => void;
  goTo: (tab: RoomEditorTab, target: string) => void;
}

const Context = createContext<RoomEditorApi | null>(null);

export const RoomEditorProvider = Context.Provider;

export function useRoomEditor(): RoomEditorApi {
  const api = useContext(Context);
  if (!api) throw new Error("useRoomEditor вызван вне RoomEditorProvider");
  return api;
}
