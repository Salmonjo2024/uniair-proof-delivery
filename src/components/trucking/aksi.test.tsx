import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "@/lib/session";
import type { AntreanRow, PengecualianRow, PodDetailFoto } from "@/lib/trucking";

const rpc = vi.fn();
const invoke = vi.fn();
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { is_sample: false }, error: null }) }),
      }),
    }),
  },
}));
vi.mock("sonner", () => ({ toast }));

import { AksiPanel } from "./aksi-panel";
import { PengecualianCap } from "./pengecualian";
import { TolakDialog } from "./tolak-dialog";
import { Verifikasi } from "./verifikasi";
import type { KonteksAksi } from "./panel-detail";

function bungkus(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const pod = (o: Partial<PodDetailFoto> = {}): PodDetailFoto => ({
  id: "p1",
  shipment_id: "s1",
  versi: 1,
  status: "MENUNGGU_VERIFIKASI",
  sumber: "kamera",
  uploaded_at: "2026-12-10T00:00:00Z",
  uploaded_by: null,
  link_id: null,
  nama_penerima: "Siti",
  catatan: null,
  cap_tidak_tersedia: false,
  alasan_tanpa_cap: null,
  lokasi: null,
  files: [],
  ...o,
});

const kecuali = (o: Partial<PengecualianRow> = {}): PengecualianRow => ({
  id: "e1",
  pod_id: "p1",
  status: "diajukan",
  alasan: "Customer tanpa cap",
  bukti_path: null,
  diajukan_oleh: "u-cs",
  diajukan_nama: "CS A",
  diputuskan_oleh: null,
  diputuskan_nama: null,
  diputuskan_at: null,
  catatan_keputusan: null,
  created_at: "2026-12-10T00:00:00Z",
  ...o,
});

beforeEach(() => {
  rpc.mockReset();
  invoke.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
});

const KUNCI = ["resi_cocok", "ttd_nama", "cap", "koli_catatan", "halaman_terbaca"];
const cb = (huruf: string) => screen.getByRole("checkbox", { name: new RegExp(`^\\(${huruf}\\)`) });

describe("Verifikasi: tombol Terima POD", () => {
  it("nonaktif sampai kelima poin tercentang", () => {
    bungkus(<Verifikasi shipmentId="s1" pod={pod()} pengecualian={null} />);
    const terima = screen.getByRole("button", { name: "Terima POD" });
    expect(terima).toBeDisabled();
    for (const h of ["a", "b", "d", "e"]) fireEvent.click(cb(h));
    expect(terima).toBeDisabled(); // (c) belum
    fireEvent.click(cb("c"));
    expect(terima).toBeEnabled();
    fireEvent.click(cb("b"));
    expect(terima).toBeDisabled();
  });

  it("label (a)-(e) sesuai spec", () => {
    bungkus(<Verifikasi shipmentId="s1" pod={pod()} pengecualian={null} />);
    expect(cb("c")).toHaveAccessibleName("(c) Cap perusahaan customer ada dan terbaca");
    expect(cb("d")).toHaveAccessibleName(
      "(d) Jumlah koli sesuai dan catatan kerusakan sudah dibaca",
    );
  });

  it("pengecualian menunggu keputusan tidak membuka kunci poin (c)", () => {
    bungkus(
      <Verifikasi
        shipmentId="s1"
        pod={pod({ cap_tidak_tersedia: true })}
        pengecualian={kecuali({ status: "diajukan" })}
      />,
    );
    for (const h of ["a", "b", "d", "e"]) fireEvent.click(cb(h));
    expect(screen.getByRole("button", { name: "Terima POD" })).toBeDisabled();
    expect(screen.getByText(/baru aktif setelah pengecualian cap/)).toBeInTheDocument();
  });

  it("cap tidak tersedia tanpa pengecualian disetujui: terima tetap nonaktif walau (c) dicentang", () => {
    bungkus(
      <Verifikasi shipmentId="s1" pod={pod({ cap_tidak_tersedia: true })} pengecualian={null} />,
    );
    for (const h of ["a", "b", "c", "d", "e"]) fireEvent.click(cb(h));
    expect(screen.getByRole("button", { name: "Terima POD" })).toBeDisabled();
    expect(screen.getByText(/Sopir melaporkan cap tidak tersedia/)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("pengecualian disetujui menggantikan (c): teks nama supervisor, terima aktif, cap dikirim false", async () => {
    rpc.mockResolvedValue({ data: "rev1", error: null });
    bungkus(
      <Verifikasi
        shipmentId="s1"
        pod={pod({ cap_tidak_tersedia: true })}
        pengecualian={kecuali({ status: "disetujui", diputuskan_nama: "Supervisor Contoh" })}
      />,
    );
    expect(
      screen.getByText(/diganti pengecualian yang disetujui Supervisor Contoh/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /^\(c\)/ })).not.toBeInTheDocument();
    const terima = screen.getByRole("button", { name: "Terima POD" });
    expect(terima).toBeDisabled();
    for (const h of ["a", "b", "d", "e"]) fireEvent.click(cb(h));
    expect(terima).toBeEnabled();
    fireEvent.click(terima);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("POD diterima."));
    expect(rpc).toHaveBeenCalledWith("terima_pod", {
      _pod_id: "p1",
      _checklist: {
        resi_cocok: true,
        ttd_nama: true,
        cap: false,
        koli_catatan: true,
        halaman_terbaca: true,
      },
    });
    expect(Object.keys(rpc.mock.calls[0]![1]._checklist)).toEqual(KUNCI);
  });

  it("galat dari server ditampilkan apa adanya (server tetap penentu)", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { message: "POD ini sudah diverifikasi oleh pengguna lain" },
    });
    bungkus(<Verifikasi shipmentId="s1" pod={pod()} pengecualian={null} />);
    for (const h of ["a", "b", "c", "d", "e"]) fireEvent.click(cb(h));
    fireEvent.click(screen.getByRole("button", { name: "Terima POD" }));
    expect(await screen.findByText("POD ini sudah diverifikasi oleh pengguna lain")).toBeVisible();
    expect(toast.error).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Terima POD" })).toBeEnabled();
  });
});

describe("useAksi: muat ulang setelah aksi", () => {
  it("gagal pun memuat ulang antrean, detail, dan tugas (badge nav)", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "Galat uji" } });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["tugas", "terbuka"], { rows: [], nama: {} });
    qc.setQueryData(["antrean-pod"], []);
    qc.setQueryData(["pod-detail", "s1"], null);
    render(
      <QueryClientProvider client={qc}>
        <Verifikasi shipmentId="s1" pod={pod()} pengecualian={null} />
      </QueryClientProvider>,
    );
    for (const h of ["a", "b", "c", "d", "e"]) fireEvent.click(cb(h));
    fireEvent.click(screen.getByRole("button", { name: "Terima POD" }));
    expect(await screen.findByText("Galat uji")).toBeVisible();
    await waitFor(() => expect(qc.getQueryState(["tugas", "terbuka"])?.isInvalidated).toBe(true));
    expect(qc.getQueryState(["antrean-pod"])?.isInvalidated).toBe(true);
    expect(qc.getQueryState(["pod-detail", "s1"])?.isInvalidated).toBe(true);
  });

  it("berhasil: tugas ikut dimuat ulang (terima POD menutup tugas otomatis)", async () => {
    rpc.mockResolvedValue({ data: "rev1", error: null });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(["tugas", "terbuka"], { rows: [], nama: {} });
    render(
      <QueryClientProvider client={qc}>
        <Verifikasi shipmentId="s1" pod={pod()} pengecualian={null} />
      </QueryClientProvider>,
    );
    for (const h of ["a", "b", "c", "d", "e"]) fireEvent.click(cb(h));
    fireEvent.click(screen.getByRole("button", { name: "Terima POD" }));
    await waitFor(() => expect(qc.getQueryState(["tugas", "terbuka"])?.isInvalidated).toBe(true));
  });
});

describe("TolakDialog", () => {
  function buka(pengecualianTerbuka = false) {
    bungkus(
      <TolakDialog
        shipmentId="s1"
        podId="p1"
        versi={1}
        pengecualianTerbuka={pengecualianTerbuka}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Tolak" }));
  }

  it("menjelaskan bahwa sopir akan diminta unggah ulang", () => {
    buka();
    expect(screen.getByText(/Sopir akan diminta mengunggah ulang POD/)).toBeInTheDocument();
  });

  it("tanpa alasan: tidak memanggil server", () => {
    buka();
    fireEvent.click(screen.getByRole("button", { name: "Tolak POD" }));
    expect(screen.getByText("Pilih alasan penolakan.")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("alasan lainnya wajib catatan", async () => {
    rpc.mockResolvedValue({ data: "rev", error: null });
    buka();
    fireEvent.change(screen.getByLabelText("Alasan penolakan"), { target: { value: "lainnya" } });
    expect(screen.getByText("(wajib)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tolak POD" }));
    expect(screen.getByText("Alasan lainnya wajib disertai catatan.")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Catatan/), { target: { value: "Foto terpotong" } });
    fireEvent.click(screen.getByRole("button", { name: "Tolak POD" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tolak_pod", {
        _pod_id: "p1",
        _alasan: "lainnya",
        _catatan: "Foto terpotong",
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("POD ditolak. Sopir diminta mengunggah ulang.");
  });

  it("alasan biasa tanpa catatan boleh; pengecualian terbuka diberi tahu", async () => {
    rpc.mockResolvedValue({ data: "rev", error: null });
    buka(true);
    expect(
      screen.getByText(/pengecualian cap yang masih terbuka ikut ditutup/i),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Alasan penolakan"), { target: { value: "buram" } });
    fireEvent.click(screen.getByRole("button", { name: "Tolak POD" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tolak_pod", {
        _pod_id: "p1",
        _alasan: "buram",
        _catatan: "",
      }),
    );
  });
});

describe("PengecualianCap: pengaju tidak bisa memutuskan", () => {
  const props = { shipmentId: "s1", pod: pod() };

  it("supervisor lain melihat Setujui dan Tolak", () => {
    bungkus(
      <PengecualianCap
        {...props}
        pengecualian={kecuali()}
        bolehAjukan
        bolehPutuskan
        userId="u-sup"
      />,
    );
    expect(screen.getByRole("button", { name: "Setujui" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tolak" })).toBeInTheDocument();
  });

  it("pengaju (juga bila ia supervisor) tidak melihat tombol keputusan", () => {
    bungkus(
      <PengecualianCap
        {...props}
        pengecualian={kecuali({ diajukan_oleh: "u-sup" })}
        bolehAjukan
        bolehPutuskan
        userId="u-sup"
      />,
    );
    expect(screen.queryByRole("button", { name: "Setujui" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tolak" })).not.toBeInTheDocument();
    expect(screen.getByText(/Anda yang mengajukan pengecualian ini/)).toBeInTheDocument();
  });

  it("cs hanya melihat status menunggu keputusan", () => {
    bungkus(
      <PengecualianCap
        {...props}
        pengecualian={kecuali()}
        bolehAjukan
        bolehPutuskan={false}
        userId="u-cs"
      />,
    );
    expect(screen.queryByRole("button", { name: "Setujui" })).not.toBeInTheDocument();
    expect(screen.getByText("Menunggu keputusan supervisor_cs.")).toBeInTheDocument();
  });

  it("tolak pengecualian wajib catatan; setuju mengirim keputusan", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    bungkus(
      <PengecualianCap
        {...props}
        pengecualian={kecuali()}
        bolehAjukan
        bolehPutuskan
        userId="u-sup"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Tolak" }));
    fireEvent.click(screen.getByRole("button", { name: "Tolak pengajuan" }));
    expect(screen.getByText("Isi catatan alasan penolakan.")).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    fireEvent.click(screen.getByRole("button", { name: "Setujui" }));
    fireEvent.change(screen.getByLabelText(/Catatan/), {
      target: { value: "Surat pengganti sah" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Setujui" }).at(-1)!);
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("putuskan_pengecualian_cap", {
        _exception_id: "e1",
        _setuju: true,
        _catatan: "Surat pengganti sah",
      }),
    );
  });

  it("disetujui: kartu tidak tampil; ditolak: boleh mengajukan lagi", () => {
    const { unmount } = bungkus(
      <PengecualianCap
        {...props}
        pengecualian={kecuali({ status: "disetujui" })}
        bolehAjukan
        bolehPutuskan
        userId="u-sup"
      />,
    );
    expect(screen.queryByRole("region", { name: "Pengecualian cap" })).not.toBeInTheDocument();
    unmount();
    bungkus(
      <PengecualianCap
        {...props}
        pengecualian={kecuali({ status: "ditolak", catatan_keputusan: "Bukti kurang jelas" })}
        bolehAjukan
        bolehPutuskan={false}
        userId="u-cs"
      />,
    );
    expect(
      screen.getByText(/Pengajuan sebelumnya ditolak: Bukti kurang jelas/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ajukan pengecualian cap" })).toBeInTheDocument();
  });

  it("cs non-pengaju tanpa hak ajukan hanya melihat catatan 'menunggu pengajuan CS'", () => {
    bungkus(
      <PengecualianCap
        {...props}
        pod={pod({ cap_tidak_tersedia: true })}
        pengecualian={null}
        bolehAjukan={false}
        bolehPutuskan
        userId="u-sup"
      />,
    );
    expect(screen.getByText(/Menunggu CS mengajukan pengecualian cap/)).toBeInTheDocument();
  });
});

describe("AksiPanel: aksi yang tampil per peran", () => {
  const me = (o: Partial<Me> & Pick<Me, "roles">): Me => ({
    userId: "u-x",
    email: "x@example.com",
    nama: "X",
    vendorId: null,
    ...o,
  });
  const row = (o: Partial<AntreanRow> = {}) =>
    ({
      id: "s1",
      no_resi: "RS-1",
      cs_id: "u-cs",
      vendor_id: "v1",
      driver_id: "d1",
      sopir_nama: "Budi",
      photo_status: "MENUNGGU_VERIFIKASI",
      original_status: "BELUM_DITERIMA",
      arrival_at: "2026-12-10T00:00:00Z",
      skor_urgensi: 0,
      ...o,
    }) as AntreanRow;
  const ctx = (r: AntreanRow, p: PodDetailFoto | null = pod()): KonteksAksi => ({
    row: r,
    detail: { pods: p ? [p] : [], reviews: [], pengecualian: [], tautan: [] },
    terbaru: p,
    pengecualianTerbaru: null,
    versiDipilih: p,
    bolehLihatFoto: true,
    memuat: false,
  });
  const nama = (n: string) => screen.queryByRole("button", { name: n });

  it("cs pemilik: terima/tolak, ajukan, asli, tautan, ganti sopir; tanpa unggah atas nama", () => {
    bungkus(<AksiPanel ctx={ctx(row())} me={me({ roles: ["cs"], userId: "u-cs" })} />);
    expect(nama("Terima POD")).toBeInTheDocument();
    expect(nama("Tolak")).toBeInTheDocument();
    expect(nama("Ajukan pengecualian cap")).toBeInTheDocument();
    expect(nama("Tandai asli diterima")).toBeInTheDocument();
    expect(nama("Tautan")).toBeInTheDocument();
    expect(nama("Ganti sopir")).toBeInTheDocument();
    expect(nama("Unggah atas nama sopir")).not.toBeInTheDocument();
  });

  it("admin_trucking: tanpa verifikasi; dengan asli, tautan, ganti sopir", () => {
    bungkus(<AksiPanel ctx={ctx(row())} me={me({ roles: ["admin_trucking"] })} />);
    expect(nama("Terima POD")).not.toBeInTheDocument();
    expect(nama("Ajukan pengecualian cap")).not.toBeInTheDocument();
    expect(nama("Tandai asli diterima")).toBeInTheDocument();
    expect(nama("Ganti sopir")).toBeInTheDocument();
  });

  it("admin_trucking pada resi belum diunggah: unggah atas nama sopir tersedia", () => {
    bungkus(
      <AksiPanel
        ctx={ctx(row({ photo_status: "BELUM_DIUNGGAH" }), null)}
        me={me({ roles: ["admin_trucking"] })}
      />,
    );
    expect(nama("Unggah atas nama sopir")).toBeInTheDocument();
  });

  it("vendor_koordinator: hanya ganti sopir", () => {
    bungkus(
      <AksiPanel
        ctx={{ ...ctx(row(), null), bolehLihatFoto: false }}
        me={me({ roles: ["vendor_koordinator"], vendorId: "v1" })}
      />,
    );
    expect(nama("Ganti sopir")).toBeInTheDocument();
    for (const n of [
      "Terima POD",
      "Tolak",
      "Tandai asli diterima",
      "Tautan",
      "Unggah atas nama sopir",
      "Ajukan pengecualian cap",
    ]) {
      expect(nama(n)).not.toBeInTheDocument();
    }
  });

  it("cs lain (bukan pemilik) tidak melihat aksi apa pun", () => {
    const { container } = bungkus(
      <AksiPanel ctx={ctx(row())} me={me({ roles: ["cs"], userId: "u-lain" })} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
