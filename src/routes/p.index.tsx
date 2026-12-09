import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { MessageSquareText } from "lucide-react";
import { Kartu, SopirShell } from "@/components/sopir/shell";
import { TERAKHIR_KEY } from "@/lib/sopir/store";

// Titik awal aplikasi sopir yang dipasang di layar utama (start_url manifest): buka tautan terakhir.
export const Route = createFileRoute("/p/")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Uniair POD — Sopir" }, { name: "robots", content: "noindex, nofollow" }],
    links: [{ rel: "manifest", href: "/sopir.webmanifest" }],
  }),
  component: SopirAwal,
});

function SopirAwal() {
  const navigate = useNavigate();
  const [kosong, setKosong] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem(TERAKHIR_KEY);
    if (token) void navigate({ to: "/p/$token", params: { token }, replace: true });
    else setKosong(true);
  }, [navigate]);

  return (
    <SopirShell online>
      {kosong && (
        <Kartu className="space-y-2 text-center">
          <MessageSquareText aria-hidden className="mx-auto size-10 text-muted-foreground" />
          <h1 className="text-lg font-semibold text-navy">Buka tautan dari WhatsApp</h1>
          <p className="text-sm text-muted-foreground">
            Setiap resi punya tautan unggah sendiri yang dikirim Uniair ke WhatsApp Anda.
          </p>
        </Kartu>
      )}
    </SopirShell>
  );
}
