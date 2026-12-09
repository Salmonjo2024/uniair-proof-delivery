import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

// Tujuan tautan undangan admin: pengguna baru membuat kata sandinya di sini.
export const Route = createFileRoute("/atur-sandi")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Atur kata sandi — Uniair POD" },
      { name: "description", content: "Atur kata sandi akun Uniair POD" },
    ],
  }),
  component: AturSandiPage,
});

const MIN_LENGTH = 10;

function AturSandiPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // getSession menunggu supabase-js membaca token dari URL undangan.
    supabase.auth.getSession().then(({ data }) => setHasSession(!!data.session));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < MIN_LENGTH) return setError(`Kata sandi minimal ${MIN_LENGTH} karakter.`);
    if (password !== confirm) return setError("Konfirmasi kata sandi tidak sama.");
    setLoading(true);
    setError(null);
    const { error } = await supabase.auth.updateUser({ password });
    setLoading(false);
    if (error) return setError(error.message);
    await queryClient.invalidateQueries({ queryKey: ["me"] });
    navigate({ to: "/resi" });
  }

  return (
    <div className="flex min-h-screen flex-col bg-muted/40">
      <header className="bg-navy px-6 py-4 text-navy-foreground">
        <span className="text-lg font-semibold">Uniair POD</span>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        {hasSession === null ? (
          <Loader2 className="animate-spin text-muted-foreground" aria-label="Memuat" />
        ) : !hasSession ? (
          <div className="max-w-sm rounded-lg border bg-background p-6 text-center shadow-sm">
            <h1 className="text-lg font-semibold">Tautan tidak valid</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Tautan undangan sudah dipakai atau kedaluwarsa. Minta admin mengirim undangan baru.
            </p>
          </div>
        ) : (
          <form
            onSubmit={submit}
            className="w-full max-w-sm space-y-5 rounded-lg border bg-background p-6 shadow-sm"
          >
            <div>
              <h1 className="text-xl font-semibold">Buat kata sandi</h1>
              <p className="mt-1 text-sm text-muted-foreground">Minimal {MIN_LENGTH} karakter.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Kata sandi baru</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm">Ulangi kata sandi</Label>
              <Input
                id="confirm"
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading && <Loader2 className="animate-spin" />}
              Simpan kata sandi
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
