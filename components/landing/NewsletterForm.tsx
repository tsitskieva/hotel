"use client";

import { useState, type FormEvent } from "react";
import { siteConfig } from "@/config/site.config";

/* Демо-заглушка: подписка никуда не отправляется, бэкенда рассылки в проекте
   нет. Реальная интеграция — отдельная задача. */
export function NewsletterForm() {
  const { newsletter } = siteConfig.footer;
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim()) return;
    setSubmitted(true);
    setEmail("");
  }

  if (submitted) {
    return (
      <p className="mt-4 text-sm text-background/70" role="status">
        {newsletter.successMessage}
      </p>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-4 flex items-center gap-2">
      <label className="flex-1 min-w-0">
        <span className="sr-only">{newsletter.placeholder}</span>
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder={newsletter.placeholder}
          className="w-full rounded-lg bg-background/10 border border-background/15 px-3.5 py-2.5
            text-sm text-background placeholder:text-background/45
            focus:outline-none focus:border-accent transition-colors"
        />
      </label>
      <button
        type="submit"
        aria-label={`${newsletter.heading}: отправить e-mail`}
        className="shrink-0 w-10 h-10 rounded-lg bg-accent text-white
          flex items-center justify-center hover:brightness-110 transition
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span aria-hidden className="text-lg leading-none">
          →
        </span>
      </button>
    </form>
  );
}
