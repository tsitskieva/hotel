"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { NoteEditor } from "@/components/admin/NoteEditor";

export function GuestNotes({ guestId, notes: initialNotes }: { guestId: number; notes: string }) {
  const router = useRouter();
  const [notes, setNotes] = useState(initialNotes);

  async function save(draft: string): Promise<string | null> {
    const res = await fetch(`/api/admin/guests/${guestId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: draft }),
    });
    if (res.status === 401) {
      router.push("/admin/login");
      return null;
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { guest: { notes: string } };
    setNotes(data.guest.notes);
    return data.guest.notes;
  }

  return (
    <NoteEditor
      id="guest-notes"
      label="Заметка о госте"
      hint="Видна только персоналу отеля — пригодится при следующих бронях этого гостя"
      placeholder="Например: предпочитает номер на высоком этаже, аллергия на перо"
      value={notes}
      onSave={save}
    />
  );
}
