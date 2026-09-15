import { AdminNav } from "@/components/admin/AdminNav";

export default function ProtectedAdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen md:flex">
      <AdminNav />
      <main className="flex-1 px-6 md:px-12 py-10 md:py-16 max-w-6xl mx-auto w-full">
        {children}
      </main>
    </div>
  );
}
