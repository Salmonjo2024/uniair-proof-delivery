import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";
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
import {
  ALL_ROLES,
  errorMessage,
  hasAnyRole,
  meQuery,
  ROLE_LABEL,
  type AppRole,
} from "@/lib/session";
import { profilesQuery, vendorsQuery } from "@/lib/shipments";

export const Route = createFileRoute("/_app/pengguna")({
  head: () => ({
    meta: [
      { title: "Pengguna — Uniair POD" },
      { name: "description", content: "Kelola pengguna dan peran" },
    ],
  }),
  component: PenggunaPage,
});

const rolesQuery = () =>
  queryOptions({
    queryKey: ["user_roles"],
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("user_id,role");
      if (error) throw error;
      return data;
    },
  });

const selectClass =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function PenggunaPage() {
  const { data: me } = useQuery(meQuery());
  if (!hasAnyRole(me, ["admin"])) {
    return <p className="text-sm text-muted-foreground">Halaman ini khusus admin.</p>;
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Pengguna</h1>
        <p className="text-sm text-muted-foreground">
          Tidak ada pendaftaran mandiri. Pengguna baru masuk lewat undangan email dari admin.
        </p>
      </div>
      <InviteForm />
      <UserTable myId={me!.userId} />
    </div>
  );
}

function InviteForm() {
  const queryClient = useQueryClient();
  const vendors = useQuery(vendorsQuery());
  const [form, setForm] = useState({ email: "", nama: "", role: "cs" as AppRole, vendor_id: "" });
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("admin-invite-user", {
      body: { ...form, vendor_id: form.role === "vendor_koordinator" ? form.vendor_id : null },
    });
    setBusy(false);
    const message = (data as { error?: string } | null)?.error;
    if (error || message) {
      let detail = message;
      if (!detail && error && "context" in error && error.context instanceof Response) {
        detail = ((await error.context.json().catch(() => null)) as { error?: string } | null)
          ?.error;
      }
      toast.error(detail ?? errorMessage(error));
      return;
    }
    toast.success(`Undangan dikirim ke ${form.email}.`);
    setForm({ email: "", nama: "", role: "cs", vendor_id: "" });
    await queryClient.invalidateQueries({ queryKey: ["profiles"] });
    await queryClient.invalidateQueries({ queryKey: ["user_roles"] });
  }

  return (
    <form
      onSubmit={submit}
      className="grid gap-3 rounded-lg border bg-background p-4 sm:grid-cols-[1.5fr_1.5fr_1fr_1fr_auto] sm:items-end"
    >
      <div className="space-y-1.5">
        <Label htmlFor="inv-email">Email</Label>
        <Input
          id="inv-email"
          type="email"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="inv-nama">Nama</Label>
        <Input
          id="inv-nama"
          required
          maxLength={120}
          value={form.nama}
          onChange={(e) => setForm({ ...form, nama: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="inv-role">Peran</Label>
        <select
          id="inv-role"
          className={selectClass}
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as AppRole })}
        >
          {ALL_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="inv-vendor">Vendor</Label>
        <select
          id="inv-vendor"
          className={selectClass}
          disabled={form.role !== "vendor_koordinator"}
          required={form.role === "vendor_koordinator"}
          value={form.vendor_id}
          onChange={(e) => setForm({ ...form, vendor_id: e.target.value })}
        >
          <option value="">—</option>
          {vendors.data?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.nama}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Send />}
        Undang
      </Button>
    </form>
  );
}

function UserTable({ myId }: { myId: string }) {
  const queryClient = useQueryClient();
  const profiles = useQuery(profilesQuery());
  const roles = useQuery(rolesQuery());
  const vendors = useQuery(vendorsQuery());

  async function setRole(userId: string, role: AppRole, grant: boolean) {
    const { error } = await supabase.rpc("set_user_role", {
      _user_id: userId,
      _role: role,
      _grant: grant,
    });
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["user_roles"] });
  }

  async function setVendor(userId: string, vendorId: string) {
    const { error } = await supabase.rpc("set_user_vendor", {
      _user_id: userId,
      _vendor_id: (vendorId || null) as string,
    });
    if (error) {
      toast.error(errorMessage(error));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["profiles"] });
  }

  return (
    <div className="overflow-x-auto rounded-lg border bg-background">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Nama</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Peran</TableHead>
            <TableHead>Vendor</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {profiles.data?.map((p) => {
            const mine = (roles.data ?? []).filter((r) => r.user_id === p.id).map((r) => r.role);
            const addable = ALL_ROLES.filter((r) => !mine.includes(r));
            return (
              <TableRow key={p.id}>
                <TableCell>{p.nama || "—"}</TableCell>
                <TableCell className="text-sm">{p.email}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {mine.map((r) => (
                      <span
                        key={r}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
                      >
                        {ROLE_LABEL[r]}
                        {!(r === "admin" && p.id === myId) && (
                          <button
                            type="button"
                            aria-label={`Cabut peran ${ROLE_LABEL[r]} dari ${p.email}`}
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setRole(p.id, r, false)}
                          >
                            <X className="size-3" />
                          </button>
                        )}
                      </span>
                    ))}
                    {addable.length > 0 && (
                      <select
                        aria-label={`Tambah peran untuk ${p.email}`}
                        className="h-7 rounded-md border bg-transparent px-1 text-xs"
                        value=""
                        onChange={(e) =>
                          e.target.value && setRole(p.id, e.target.value as AppRole, true)
                        }
                      >
                        <option value="">+ peran</option>
                        {addable.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  {mine.includes("vendor_koordinator") ? (
                    <select
                      aria-label={`Vendor untuk ${p.email}`}
                      className="h-8 rounded-md border bg-transparent px-2 text-sm"
                      value={p.vendor_id ?? ""}
                      onChange={(e) => setVendor(p.id, e.target.value)}
                    >
                      <option value="">—</option>
                      {vendors.data?.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.nama}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
