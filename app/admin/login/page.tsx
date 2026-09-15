import { LoginForm } from "@/components/admin/LoginForm";

export default function AdminLoginPage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-6 bg-background">
      <div className="w-full max-w-sm bg-card rounded-2xl shadow-sm p-8">
        <p className="font-heading text-xl font-semibold text-accent mb-1">Панорама</p>
        <h1 className="text-lg font-medium mb-6">Вход в админ-панель</h1>
        <LoginForm />
      </div>
    </main>
  );
}
