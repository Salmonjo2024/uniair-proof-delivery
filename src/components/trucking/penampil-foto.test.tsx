import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PenampilFoto } from "./penampil-foto";
import type { PodFile } from "@/lib/trucking";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

const file = (signed_url: string | null): PodFile => ({
  id: "f1",
  halaman: 1,
  sumber: "kamera",
  peringatan: [],
  ukuran: 1000,
  signed_url,
});

describe("PenampilFoto", () => {
  it("tautan kedaluwarsa menampilkan galat; tautan baru dari muat ulang memulihkan foto", () => {
    const muatUlang = vi.fn();
    const { rerender } = render(
      <PenampilFoto files={[file("https://x/lama?token=1")]} onMuatUlang={muatUlang} />,
    );
    fireEvent.error(screen.getByRole("img", { name: /Foto POD halaman 1/ }));
    expect(screen.getByText(/Foto tidak dapat dimuat/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Muat ulang foto" }));
    expect(muatUlang).toHaveBeenCalledTimes(1);

    // Refetch menghasilkan signed URL baru untuk file yang sama.
    rerender(<PenampilFoto files={[file("https://x/baru?token=2")]} onMuatUlang={muatUlang} />);
    const img = screen.getByRole("img", { name: /Foto POD halaman 1/ });
    expect(img).toHaveAttribute("src", "https://x/baru?token=2");
    expect(screen.queryByText(/Foto tidak dapat dimuat/)).not.toBeInTheDocument();
  });

  it("tautan yang sama tetap dianggap gagal", () => {
    const { rerender } = render(<PenampilFoto files={[file("https://x/a")]} />);
    fireEvent.error(screen.getByRole("img", { name: /Foto POD halaman 1/ }));
    rerender(<PenampilFoto files={[file("https://x/a")]} />);
    expect(screen.getByText(/Foto tidak dapat dimuat/)).toBeInTheDocument();
  });
});
