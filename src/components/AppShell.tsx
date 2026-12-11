import React from "react";
import { createClient } from "@/lib/supabase/server";
import { AppHeader } from "@/components/AppHeader";

interface AppShellProps {
  children: React.ReactNode;
}

export async function AppShell({ children }: AppShellProps) {
  let userEmail: string | null = null;

  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  ) {
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      userEmail = user?.email ?? null;
    } catch {
      userEmail = null;
    }
  }

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-50">
      <AppHeader userEmail={userEmail} />
      <main className="mx-auto max-w-6xl space-y-5 px-3 py-4 sm:space-y-6 sm:px-6 sm:py-7 lg:px-8">
        {children}
      </main>
    </div>
  );
}
