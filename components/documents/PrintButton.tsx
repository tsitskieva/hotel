"use client";

import { Button } from "@/components/ui/Button";
import { GuestIcon } from "@/components/guests/GuestIcons";

/** «Распечатать» на странице документа: что попадает на бумагу, задаёт app/document-print.css */
export function PrintButton() {
  return (
    <Button type="button" variant="outline" className="w-full" onClick={() => window.print()}>
      <GuestIcon name="print" className="h-5 w-5" />
      Распечатать
    </Button>
  );
}
