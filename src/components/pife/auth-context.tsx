import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
const AuthContext = createContext<{ user: User | null; loading: boolean; recovery: boolean }>({
  user: null,
  loading: true,
  recovery: false,
});
export const useAccount = () => useContext(AuthContext);
export function AccountProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null),
    [loading, setLoading] = useState(true),
    [recovery, setRecovery] = useState(false);
  const query = useQueryClient(),
    router = useRouter();
  useEffect(() => {
    let active = true;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        setUser(session?.user ?? null);
        setRecovery(true);
        setLoading(false);
        return;
      }
      if (event !== "SIGNED_IN" && event !== "SIGNED_OUT" && event !== "USER_UPDATED") return;
      setUser(session?.user ?? null);
      setLoading(false);
      void router.invalidate();
      if (event === "SIGNED_OUT") query.removeQueries({ queryKey: ["account"] });
      else void query.invalidateQueries({ queryKey: ["account"] });
    });
    void supabase.auth.getUser().then(({ data }) => {
      if (active) {
        setUser(data.user);
        setLoading(false);
      }
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [query, router]);
  return (
    <AuthContext.Provider value={{ user, loading, recovery }}>{children}</AuthContext.Provider>
  );
}
