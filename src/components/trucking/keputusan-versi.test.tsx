import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PengecualianRow } from "@/lib/trucking";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } },
}));

import { PengecualianItem } from "./keputusan-versi";

const ex: PengecualianRow = {
  id: "e1",
  pod_id: "p1",
  status: "diajukan",
  alasan: "Customer tanpa cap",
  bukti_path: "s/pengecualian/x.jpg",
  diajukan_oleh: "u1",
  diajukan_nama: "CS A",
  diputuskan_oleh: null,
  diputuskan_nama: null,
  diputuskan_at: null,
  catatan_keputusan: null,
  created_at: "2026-12-10T00:00:00Z",
};

beforeEach(() => {
  invoke.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("PengecualianItem bukti pengganti", () => {
  it("gambar gagal dimuat (tautan kedaluwarsa): tombol meminta tautan baru", async () => {
    invoke
      .mockResolvedValueOnce({ data: { signed_url: "https://x/1" }, error: null })
      .mockResolvedValueOnce({ data: { signed_url: "https://x/2" }, error: null });
    render(<PengecualianItem e={ex} />);
    fireEvent.click(screen.getByRole("button", { name: "Lihat bukti pengganti" }));
    const img = await screen.findByRole("img", { name: "Bukti pengganti cap" });
    expect(img).toHaveAttribute("src", "https://x/1");

    fireEvent.error(img);
    expect(screen.getByText(/kedaluwarsa/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Muat ulang bukti" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Bukti pengganti cap" })).toHaveAttribute(
        "src",
        "https://x/2",
      ),
    );
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenLastCalledWith("pod-staf?aksi=bukti_url", {
      body: { exception_id: "e1" },
    });
  });

  it("tautan dibuang sebelum 300 detik habis", async () => {
    vi.useFakeTimers();
    invoke.mockResolvedValue({ data: { signed_url: "https://x/1" }, error: null });
    render(<PengecualianItem e={ex} />);
    fireEvent.click(screen.getByRole("button", { name: "Lihat bukti pengganti" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("img", { name: "Bukti pengganti cap" })).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(281_000);
    });
    expect(screen.queryByRole("img", { name: "Bukti pengganti cap" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Muat ulang bukti" })).toBeInTheDocument();
  });
});
