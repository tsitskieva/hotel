"use client";

import { useEffect, useId, useRef, useState } from "react";
import { motion } from "motion/react";
import { siteConfig } from "@/config/site.config";
import { SupportIcon } from "@/components/rooms-catalog/CatalogIcons";
import { fadeUpVariants } from "@/components/landing/motionVariants";
import type { ContactChannel, HelpBlock } from "@/types";

const outlineButtonClass =
  "rounded-xl border border-accent/40 text-accent px-6 py-3 text-base font-medium hover:bg-card transition " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

interface ResolvedChannel {
  key: string;
  label: string;
  value: string;
  href: string;
  external: boolean;
}

const digits = (value: string) => value.replace(/[^+\d]/g, "");

/** Значения каналов берутся из siteConfig.contact; канал без значения пропускается. */
function resolveChannel(channel: ContactChannel, index: number): ResolvedChannel | null {
  const { contact } = siteConfig;
  switch (channel.type) {
    case "phone":
      return contact.phone
        ? { key: "phone", label: "Телефон", value: contact.phone, href: `tel:${digits(contact.phone)}`, external: false }
        : null;
    case "telegram": {
      if (!contact.telegram) return null;
      const href = contact.telegram.startsWith("http")
        ? contact.telegram
        : `https://t.me/${contact.telegram.replace(/^@/, "")}`;
      return { key: "telegram", label: "Telegram", value: contact.telegram, href, external: true };
    }
    case "email":
      return contact.email
        ? { key: "email", label: "Email", value: contact.email, href: `mailto:${contact.email}`, external: false }
        : null;
    case "whatsapp":
      return contact.whatsapp
        ? {
            key: "whatsapp",
            label: "WhatsApp",
            value: contact.whatsapp,
            href: `https://wa.me/${digits(contact.whatsapp).replace("+", "")}`,
            external: true,
          }
        : null;
    case "link":
      return {
        key: `link-${index}`,
        label: channel.label,
        value: "",
        href: channel.href,
        external: /^https?:\/\//.test(channel.href),
      };
  }
}

function ContactsDisclosure({ label, channels }: { label: string; channels: ResolvedChannel[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0 self-stretch md:self-auto">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={`${outlineButtonClass} inline-flex items-center gap-2 ${open ? "bg-card" : ""}`}
      >
        {label}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {/* На mobile панель раскрывается в потоке под кнопкой — ничего не перекрывает;
          с md — карточкой под кнопкой, выровненной по её правому краю. */}
      <div
        id={panelId}
        hidden={!open}
        className="mt-3 md:mt-2 md:absolute md:right-0 md:top-full md:w-72 z-20
          rounded-2xl bg-card shadow-lg ring-1 ring-black/5 p-2"
      >
        <ul>
          {channels.map((channel) => (
            <li key={channel.key}>
              <a
                href={channel.href}
                {...(channel.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                className="flex flex-col rounded-xl px-4 py-3 min-h-11 hover:bg-accent-soft/45 transition
                  focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
              >
                <span className="text-xs uppercase tracking-wide opacity-70">{channel.label}</span>
                {channel.value && <span className="text-base font-medium break-all">{channel.value}</span>}
                {channel.external && <span className="sr-only"> (откроется в новой вкладке)</span>}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * Горизонтальный блок «не нашли нужное — свяжитесь с отелем». Один компонент на весь сайт;
 * поведение кнопки задают данные (HelpBlock.action): "call" — сразу tel:, как в каталоге номеров;
 * "contacts" — раскрывает список каналов, набор которых выбирает отель.
 */
export function ContactCta({ block }: { block: HelpBlock }) {
  const { heading, description, buttonLabel, action } = block;

  const channels =
    action.type === "contacts"
      ? action.channels.map(resolveChannel).filter((c): c is ResolvedChannel => c !== null)
      : [];
  const phone = siteConfig.contact.phone;

  let control: React.ReactNode = null;
  if (action.type === "call" && phone) {
    control = (
      <a href={`tel:${digits(phone)}`} className={`shrink-0 self-start md:self-auto ${outlineButtonClass}`}>
        {buttonLabel}
      </a>
    );
  } else if (channels.length > 0) {
    control = <ContactsDisclosure label={buttonLabel} channels={channels} />;
  }

  return (
    <motion.aside
      variants={fadeUpVariants}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.4 }}
      className="relative rounded-2xl bg-accent-soft/45 px-5 py-6 md:px-8 md:py-7
        flex flex-col md:flex-row md:items-center gap-5 md:gap-8"
    >
      <span className="shrink-0 w-12 h-12 rounded-full bg-card text-accent flex items-center justify-center">
        <SupportIcon className="w-6 h-6" />
      </span>

      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-semibold">{heading}</h2>
        {description && <p className="mt-1.5 text-sm opacity-75 max-w-[620px]">{description}</p>}
      </div>

      {control}
    </motion.aside>
  );
}
