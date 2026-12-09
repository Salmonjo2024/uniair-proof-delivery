import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Send, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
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

function PenggunaPage() {
  const { data: me } = useQuery(meQuery());
  if (!hasAnyRole(me, ["admin"])) {
    return <p className="text-sm text-muted-foreground">Halaman ini khusus admin.</p>;
  }
  return (
    <div className="space-y-5">
      <PageHeader
        title="Pengguna"
        description="Tidak ada pendaftaran mandiri. Pengguna baru masuk lewat undangan email dari admin."
      />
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
      className="glass grid gap-3 rounded-xl p-4 md:grid-cols-2 lg:grid-cols-[1.5fr_1.5fr_1fr_1fr_auto] lg:items-end"
    >
      <h2 className="flex items-center gap-2 text-sm font-semibold text-navy md:col-span-2 lg:col-span-5">
        <UserPlus aria-hidden className="size-4" />
        Undang pengguna
      </h2>
      <div className="space-y-1.5">
        <Label htmlFor="inv-email">Email</Label>
        <Input
          id="inv-email"
          type="email"
          autoComplete="off"
          spellCheck={false}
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
        <NativeSelect
          id="inv-role"
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as AppRole })}
        >
          {ALL_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="inv-vendor">Vendor</Label>
        <NativeSelect
          id="inv-vendor"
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
        </NativeSelect>
      </div>
      <Button type="submit" disabled={busy} className="md:col-span-2 lg:col-span-1">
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

  const users = (profiles.data ?? []).map((p) => ({
    p,
    mine: (roles.data ?? []).filter((r) => r.user_id === p.id).map((r) => r.role),
  }));
  const editors = (p: (typeof users)[number]["p"], mine: AppRole[]) => ({
    roles: (
      <RoleEditor
        email={p.email}
        mine={mine}
        lockAdmin={p.id === myId}
        onChange={(r, grant) => setRole(p.id, r, grant)}
      />
    ),
    vendor: mine.includes("vendor_koordinator") ? (
      <NativeSelect
        size="sm"
        aria-label={`Vendor untuk ${p.email}`}
        value={p.vendor_id ?? ""}
        onChange={(e) => setVendor(p.id, e.target.value)}
      >
        <option value="">—</option>
        {vendors.data?.map((v) => (
          <option key={v.id} value={v.id}>
            {v.nama}
          </option>
        ))}
      </NativeSelect>
    ) : null,
  });

  return (
    <>
      <ul className="glass divide-y divide-border/70 overflow-hidden rounded-xl md:hidden">
        {users.map(({ p, mine }) => {
          const e = editors(p, mine);
          return (
            <li key={p.id} className="space-y-2.5 px-4 py-3.5">
              <div className="min-w-0">
                <div className="truncate font-medium">{p.nama || "—"}</div>
                <div className="truncate text-sm text-muted-foreground">{p.email}</div>
              </div>
              {e.roles}
              {e.vendor && <div className="max-w-xs">{e.vendor}</div>}
            </li>
          );
        })}
      </ul>
      <div className="glass hidden overflow-hidden rounded-xl md:block">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Nama</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Peran</TableHead>
                <TableHead>Vendor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map(({ p, mine }) => {
                const e = editors(p, mine);
                return (
                  <TableRow key={p.id} className="hover:bg-white/60">
                    <TableCell className="whitespace-nowrap font-medium">{p.nama || "—"}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      {p.email}
                    </TableCell>
                    <TableCell>{e.roles}</TableCell>
                    <TableCell>
                      {e.vendor ?? <span className="text-muted-foreground">—</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </div>
    </>
  );
}

/** Chip peran dengan tombol cabut, plus pilihan untuk menambah peran yang belum dimiliki. */
function RoleEditor({
  email,
  mine,
  lockAdmin,
  onChange,
}: {
  email: string;
  mine: AppRole[];
  /** Admin tidak boleh mencabut peran admin dari dirinya sendiri. */
  lockAdmin: boolean;
  onChange: (role: AppRole, grant: boolean) => void;
}) {
  const addable = ALL_ROLES.filter((r) => !mine.includes(r));
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {mine.map((r) => (
        <span
          key={r}
          className="inline-flex h-7 items-center gap-0.5 rounded-full border border-info/25 bg-info/10 pl-2.5 pr-1 text-xs font-medium text-info"
        >
          {ROLE_LABEL[r]}
          {!(r === "admin" && lockAdmin) && (
            <button
              type="button"
              aria-label={`Cabut peran ${ROLE_LABEL[r]} dari ${email}`}
              title="Cabut peran"
              className="grid size-6 place-items-center rounded-full text-info/70 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onChange(r, false)}
            >
              <X className="size-3.5" />
            </button>
          )}
        </span>
      ))}
      {addable.length > 0 && (
        <NativeSelect
          size="sm"
          aria-label={`Tambah peran untuk ${email}`}
          className="h-7 rounded-full border-dashed"
          value=""
          onChange={(e) => e.target.value && onChange(e.target.value as AppRole, true)}
        >
          <option value="">+ peran</option>
          {addable.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}
