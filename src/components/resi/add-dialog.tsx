import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { errorMessage } from "@/lib/session";
import { profilesQuery, vendorsQuery } from "@/lib/shipments";

const EMPTY = {
  no_resi: "",
  no_ti: "",
  no_job: "",
  customer: "",
  alamat: "",
  jumlah_koli: "",
  nama_sopir: "",
  hp_sopir: "",
  vendor: "",
  email_cs: "",
  arrival_at: "",
};

type Field = keyof typeof EMPTY;

const selectClass =
  "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function AddShipmentDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const vendors = useQuery({ ...vendorsQuery(), enabled: open });
  const profiles = useQuery({ ...profilesQuery(), enabled: open });

  const set =
    (k: Field) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc("create_shipment", { _row: form });
    setBusy(false);
    if (error) return setError(errorMessage(error));
    toast.success(`Resi ${form.no_resi.trim()} ditambahkan.`);
    await queryClient.invalidateQueries({ queryKey: ["shipments"] });
    setForm(EMPTY);
    setOpen(false);
  }

  const text = (
    k: Field,
    label: string,
    opts: { required?: boolean; type?: string; placeholder?: string } = {},
  ) => (
    <div className="space-y-1.5">
      <Label htmlFor={`add-${k}`}>
        {label}
        {opts.required && <span className="text-destructive"> *</span>}
      </Label>
      <Input
        id={`add-${k}`}
        type={opts.type ?? "text"}
        required={opts.required}
        placeholder={opts.placeholder}
        value={form[k]}
        onChange={set(k)}
        list={k === "email_cs" ? "add-cs-emails" : undefined}
      />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plus />
          Tambah resi
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Tambah resi manual</DialogTitle>
          <DialogDescription>
            Data diperiksa ulang di server dengan aturan yang sama seperti impor CSV.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {text("no_resi", "No resi", { required: true })}
            {text("no_ti", "No TI")}
            {text("no_job", "No job")}
          </div>
          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            {text("customer", "Customer", { required: true })}
            {text("jumlah_koli", "Jumlah koli", { required: true, type: "number" })}
          </div>
          {text("alamat", "Alamat", { required: true })}
          <div className="grid gap-4 sm:grid-cols-3">
            {text("nama_sopir", "Nama sopir")}
            {text("hp_sopir", "HP sopir", { placeholder: "0812…" })}
            <div className="space-y-1.5">
              <Label htmlFor="add-vendor">Vendor</Label>
              <select
                id="add-vendor"
                className={selectClass}
                value={form.vendor}
                onChange={set("vendor")}
              >
                <option value="">Sopir Uniair</option>
                {vendors.data
                  ?.filter((v) => v.aktif)
                  .map((v) => (
                    <option key={v.id} value={v.nama}>
                      {v.nama}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {text("email_cs", "Email CS")}
            {text("arrival_at", "Waktu tiba (WIB)", { type: "datetime-local" })}
          </div>
          <datalist id="add-cs-emails">
            {profiles.data?.map((p) => (
              <option key={p.id} value={p.email}>
                {p.nama}
              </option>
            ))}
          </datalist>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              Simpan
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
