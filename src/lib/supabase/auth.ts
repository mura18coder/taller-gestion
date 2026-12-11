import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

type AuthResult =
  | {
      supabase: Awaited<ReturnType<typeof createClient>>;
      user: User;
      unauthorizedResponse: null;
    }
  | {
      supabase: null;
      user: null;
      unauthorizedResponse: NextResponse;
    };

/**
 * Valida la sesión del usuario en Route Handlers internos antes de ejecutar consultas RLS.
 */
export async function requireApiAuth(): Promise<AuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      supabase: null,
      user: null,
      unauthorizedResponse: NextResponse.json(
        { error: "No autenticado. Inicia sesión para continuar." },
        { status: 401 }
      ),
    };
  }

  return { supabase, user, unauthorizedResponse: null };
}
