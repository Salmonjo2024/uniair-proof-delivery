import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Download, FileSpreadsheet, FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge, type StatusTone } from "@/components/app/status-badge";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { readShipmentCsv, SHIPMENT_CSV_COLUMNS, toCsv, type ShipmentCsvRow } from "@/lib/csv";
import { errorMessage } from "@/lib/session";
import { importShipments, type ImportResult, type ImportRowResult } from "@/lib/shipments";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 2000;

const AKSI_TONE: Record<ImportRowResult["aksi"], StatusTone> = {
  baru: "info",
  perbarui: "warning",
  gagal: "danger",
};

const AKSI_LABEL: Record<ImportRowResult["aksi"], string> = {
  baru: "Baru",
  perbarui: "Diperbarui",
  gagal: "Gagal",
};

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadTemplate() {
  downloadText(
    "templat-resi.csv",
    toCsv(
      [...SHIPMENT_CSV_COLUMNS],
      [
        [
          "RS-0001",
          "TI-0001",
          "JOB-0001",
          "PT Customer",
          "Jl. Alamat No. 1, Jakarta",
          3,
          "Nama Sopir",
          "081200000000",
          "",
          "cs@perusahaan.co.id",
          "2026-12-10 14:30",
        ],
      ],
    ),
  );
}

export function ImportDialog() {
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ShipmentCsvRow[]>([]);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function clearResults() {
    setFileName("");
    setRows([]);
    setPreview(null);
    setResult(null);
    setError(null);
  }

  function reset() {
    clearResults();
    if (fileRef.current) fileRef.current.value = "";
  }

  async function onFile(file: File | undefined) {
    clearResults();
    if (!file) return;
    setFileName(file.name);
    if (file.size > MAX_BYTES) return setError("Ukuran file maksimal 2 MB.");
    const parsed = readShipmentCsv(await file.text());
    if (!parsed.ok) return setError(parsed.error);
    if (parsed.rows.length > MAX_ROWS) return setError(`Maksimal ${MAX_ROWS} baris per impor.`);
    setRows(parsed.rows);
    setBusy(true);
    try {
      setPreview(await importShipments(parsed.rows, true));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    try {
      const res = await importShipments(rows, false);
      setResult(res);
      await queryClient.invalidateQueries({ queryKey: ["shipments"] });
      toast.success(
        `Impor selesai: ${res.baru} baru, ${res.perbarui} diperbarui, ${res.gagal} gagal.`,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function downloadFailed(report: ImportResult) {
    const byLine = new Map(rows.map((r) => [r._baris, r]));
    const failed = report.baris.filter((b) => b.aksi === "gagal");
    downloadText(
      "baris-gagal.csv",
      toCsv(
        ["baris", ...SHIPMENT_CSV_COLUMNS, "alasan"],
        failed.map((f) => {
          const src = byLine.get(f.baris);
          return [f.baris, ...SHIPMENT_CSV_COLUMNS.map((c) => src?.[c] ?? ""), f.alasan ?? ""];
        }),
      ),
    );
  }

  const report = result ?? preview;
  const valid = preview ? preview.baru + preview.perbarui : 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <FileUp />
          Impor CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Impor resi dari CSV</DialogTitle>
          <DialogDescription>
            No resi yang sudah ada akan diperbarui, tidak digandakan. Kolom sopir, email_cs, dan
            arrival_at yang kosong tidak mengubah data lama.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label
            className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-primary/30 bg-primary/5 px-4 py-6 text-center transition-colors hover:border-primary/60 hover:bg-primary/10 has-[:focus-visible]:border-primary has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/30 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!busy) onFile(e.dataTransfer.files[0]);
            }}
          >
            <FileSpreadsheet aria-hidden className="size-7 text-primary" />
            <span className="text-sm font-medium text-navy">
              {fileName || "Pilih atau seret file CSV ke sini"}
            </span>
            <span className="text-xs text-muted-foreground">
              Maks. 2 MB atau 2.000 baris. Pemisah koma atau titik koma.
            </span>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              aria-label="File CSV"
              className="sr-only"
              onChange={(e) => onFile(e.target.files?.[0])}
              disabled={busy}
            />
          </label>
          <Button type="button" variant="link" className="h-auto px-0" onClick={downloadTemplate}>
            <Download />
            Unduh templat CSV
          </Button>
        </div>

        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Memeriksa data di server…
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        {report && (
          <div className="space-y-3">
            <p className="text-sm">
              <span className="font-medium">{result ? "Hasil impor" : "Pratinjau"}</span> {fileName}
              : {report.baru} baru, {report.perbarui} diperbarui, {report.gagal} gagal.
            </p>
            <div className="max-h-80 overflow-y-auto rounded-lg border bg-white/60">
              <Table>
                <TableHeader className="sticky top-0 bg-white/90 backdrop-blur">
                  <TableRow>
                    <TableHead className="w-16">Baris</TableHead>
                    <TableHead>No resi</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Keterangan</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.baris.map((b) => (
                    <TableRow key={`${b.baris}-${b.no_resi}`}>
                      <TableCell className="tabular-nums">{b.baris}</TableCell>
                      <TableCell className="font-mono text-xs">{b.no_resi || "—"}</TableCell>
                      <TableCell>
                        <StatusBadge tone={AKSI_TONE[b.aksi]}>{AKSI_LABEL[b.aksi]}</StatusBadge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {b.alasan ?? ""}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {report.gagal > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => downloadFailed(report)}
              >
                <Download />
                Unduh laporan baris gagal
              </Button>
            )}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button type="button" onClick={() => setOpen(false)}>
              Selesai
            </Button>
          ) : (
            <Button type="button" onClick={apply} disabled={busy || valid === 0}>
              {busy && <Loader2 className="animate-spin" />}
              Simpan {valid} baris valid
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
