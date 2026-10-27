import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import {
  createPlace,
  deletePlace,
  readCatalogVersion,
  reorderPlaces,
  setPlacesPublished,
  updatePlace,
  type CreatePlaceResult,
  type DeletePlaceResult,
  type LeisurePlacePatch,
  type ReorderResult,
  type SetPublishedResult,
  type UpdatePlaceResult,
} from "@/lib/db/leisurePlaces";
import type { LeisureCategoryKey, LeisureKind } from "@/types/leisure";

/**
 * Серверная запись каталога «Чем заняться»: те же операции, что в lib/db/leisurePlaces.ts, на соединении сайта. Зовут только
 * ручки /api/admin/leisure/**; гостю каталог отдаёт lib/leisure.ts.
 */

export const catalogVersion = (): string => readCatalogVersion(db);

const newId = () => `leisure_${randomBytes(5).toString("hex")}`;

export function createLeisurePlace(input: { title: string; kind: LeisureKind; primaryCategory: LeisureCategoryKey }, expectedCatalogVersion: string): CreatePlaceResult {
  return createPlace(db, input, expectedCatalogVersion, newId);
}

export function saveLeisurePlace(id: string, patch: LeisurePlacePatch, expectedRevision: number): UpdatePlaceResult {
  return updatePlace(db, id, patch, expectedRevision);
}

export function removeLeisurePlace(id: string, expectedRevision: number): DeletePlaceResult {
  return deletePlace(db, id, expectedRevision);
}

export function saveLeisureOrder(ids: string[], expectedCatalogVersion: string): ReorderResult {
  return reorderPlaces(db, ids, expectedCatalogVersion);
}

export function saveLeisurePublished(entries: { id: string; expectedRevision: number }[], published: boolean): SetPublishedResult {
  return setPlacesPublished(db, entries, published);
}
