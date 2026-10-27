"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FieldProblem } from "@/components/ui/FieldProblem";
import { useFieldValidation } from "@/lib/useFieldValidation";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const validation = useFieldValidation();
  // Оба поля обязательны; верность пары проверяет сервер, его отказ — общее сообщение ниже
  const problems = { email: email.trim() ? undefined : "Укажите логин", password: password ? undefined : "Укажите пароль" };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validation.submit(problems, ["email", "password"], (key) => key)) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      // 400 — пустые поля, 401 — неверные данные. Остальное (500 при незаданном SESSION_SECRET
      // и т.п.) — не вина администратора, «неверный пароль» тут ввёл бы в заблуждение.
      if (res.status === 400 || res.status === 401) {
        setError("Неверный email или пароль.");
        return;
      }
      if (!res.ok) {
        setError("Не удалось войти: ошибка на сервере. Сообщите разработчику.");
        return;
      }

      router.push("/admin");
      router.refresh();
    } catch {
      setError("Нет связи с сервером. Проверьте подключение и попробуйте ещё раз.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-sm font-medium">
          Логин
        </label>
        {/* Поле входа — обычный текст, не type="email": логин админки не обязан быть
            адресом почты. С type="email" браузер отказывался отправлять форму с
            коротким логином вроде «admin», и учётная запись была недостижима. */}
        <input
          id="email"
          type="text"
          required
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={() => validation.touch("email")}
          aria-invalid={validation.invalid("email", problems.email)}
          aria-describedby="email-problem"
          className="rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent"
        />
        <FieldProblem id="email-problem" text={validation.checked("email") ? problems.email : undefined} />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-sm font-medium">
          Пароль
        </label>
        <input
          id="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onBlur={() => validation.touch("password")}
          aria-invalid={validation.invalid("password", problems.password)}
          aria-describedby="password-problem"
          className="rounded-xl border border-black/10 bg-background px-3 py-2.5 text-sm outline-none focus:border-accent"
        />
        <FieldProblem id="password-problem" text={validation.checked("password") ? problems.password : undefined} />
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="mt-2 rounded-xl bg-accent text-white px-5 py-2.5 font-medium hover:brightness-110 transition disabled:opacity-60"
      >
        {submitting ? "Входим…" : "Войти"}
      </button>
    </form>
  );
}
