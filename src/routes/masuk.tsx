import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { safeNext } from "@/lib/session";

export const Route = createFileRoute("/masuk")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>) => ({
    next: typeof search["next"] === "string" ? search["next"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Masuk — Uniair POD" },
      { name: "description", content: "Masuk ke Uniair POD" },
    ],
  }),
  component: MasukPage,
});

function MasukPage() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setLoading(false);
    if (error) {
      setError("Email atau kata sandi salah.");
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    navigate({ href: safeNext(next) });
  }

  return (
    <div className="flex min-h-screen flex-col bg-muted/40">
      <header className="bg-navy px-6 py-4 text-navy-foreground">
        <span className="text-lg font-semibold">Uniair POD</span>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <form
          onSubmit={submit}
          className="w-full max-w-sm space-y-5 rounded-lg border bg-background p-6 shadow-sm"
        >
          <div>
            <h1 className="text-xl font-semibold">Masuk</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Akun dibuat oleh admin. Hubungi admin bila belum punya akun atau lupa kata sandi.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Kata sandi</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={loading}>
            {loading && <Loader2 className="animate-spin" />}
            Masuk
          </Button>
        </form>
      </main>
    </div>
  );
}
