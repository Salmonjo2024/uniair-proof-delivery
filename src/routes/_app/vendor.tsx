import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/page-header";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage, hasAnyRole, meQuery } from "@/lib/session";
import { vendorsQuery } from "@/lib/shipments";

export const Route = createFileRoute("/_app/vendor")({
  head: () => ({
    meta: [
      { title: "Vendor — Uniair POD" },
      { name: "description", content: "Kelola vendor trucking" },
    ],
  }),
  component: VendorPage,
});

function VendorPage() {
  const { data: me } = useQuery(meQuery());
  const vendors = useQuery(vendorsQuery());
  const queryClient = useQueryClient();
  const [nama, setNama] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = hasAnyRole(me, ["admin"]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { error } = await supabase.rpc("create_vendor", { _nama: nama });
    setBusy(false);
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    toast.success(`Vendor ${nama.trim()} ditambahkan.`);
    setNama("");
    await queryClient.invalidateQueries({ queryKey: ["vendors"] });
  }

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader
        title="Vendor"
        description="Nama vendor dipakai untuk mencocokkan kolom vendor saat impor CSV."
      />
      {isAdmin && (
        <form onSubmit={add} className="glass flex items-end gap-2 rounded-xl p-4">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="vendor-nama">Nama vendor baru</Label>
            <Input
              id="vendor-nama"
              required
              maxLength={120}
              value={nama}
              onChange={(e) => setNama(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />}
            Tambah
          </Button>
        </form>
      )}
      <div className="glass overflow-hidden rounded-xl">
        <Table>
          <TableHeader className="bg-white/50">
            <TableRow className="hover:bg-transparent">
              <TableHead>Nama</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {vendors.data?.map((v) => (
              <TableRow key={v.id} className="hover:bg-white/60">
                <TableCell className="font-medium">{v.nama}</TableCell>
                <TableCell>
                  <StatusBadge tone={v.aktif ? "success" : "neutral"}>
                    {v.aktif ? "Aktif" : "Nonaktif"}
                  </StatusBadge>
                </TableCell>
              </TableRow>
            ))}
            {vendors.data?.length === 0 && (
              <TableRow>
                <TableCell colSpan={2} className="py-10 text-center text-muted-foreground">
                  Belum ada vendor.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
