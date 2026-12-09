import { cn } from "@/lib/utils";

/**
 * Pita navy dengan ilustrasi garis milik sendiri (tanpa lisensi pihak ketiga): rute
 * pengiriman yang berakhir di dokumen POD bercentang, lalu truk box yang melaju di jalan.
 * Dekoratif (aria-hidden). Gerak (roda, marka jalan, rute) mati di prefers-reduced-motion;
 * kelas animasinya ada di styles.css (hb-*).
 */
export function HeroBand({
  className,
  sceneClassName = "inset-0",
  fade = true,
}: {
  className?: string;
  /** Posisi kotak ilustrasi di dalam pita; ilustrasi menempel ke kanan bawah kotak ini. */
  sceneClassName?: string;
  /**
   * Pudar 40px di tepi bawah. Pita harus berakhir di atas kartu: kaca di atas tepi navy
   * terbelah dua warna dan teks abunya kehilangan kontras.
   */
  fade?: boolean;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "bg-app-vivid pointer-events-none absolute inset-x-0 top-0 overflow-hidden",
        fade && "[mask-image:linear-gradient(to_bottom,black_calc(100%-40px),transparent)]",
        className,
      )}
    >
      <svg
        viewBox="0 0 900 320"
        preserveAspectRatio="xMaxYMax meet"
        className={cn("absolute", sceneClassName)}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <g className="text-white/20" strokeWidth={2}>
          {/* Jalan dan marka yang bergerak */}
          <path d="M0 286 H900" />
          <path className="hb-road" d="M0 304 H900" strokeDasharray="26 18" strokeWidth={3} />

          {/* Rute: titik asal, jalur putus-putus, dan dokumen POD bercentang di ujung */}
          <circle cx="56" cy="236" r="7" />
          <circle cx="56" cy="236" r="2.5" fill="currentColor" />
          <path
            className="hb-route"
            d="M70 230 C 150 150, 230 270, 310 190 S 400 120, 430 150"
            strokeDasharray="2 12"
            strokeWidth={3}
          />
          <g transform="translate(410 70)">
            <path
              d="M0 6 Q0 0 6 0 H34 L50 16 V70 Q50 76 44 76 H6 Q0 76 0 70 Z"
              fill="currentColor"
              fillOpacity={0.3}
            />
            <path d="M34 0 V16 H50" />
            <path d="M10 30 H38 M10 42 H32 M10 54 H26" />
          </g>
          <g className="text-sky-300/45" transform="translate(452 132)">
            <circle r="15" fill="var(--navy)" />
            <circle r="15" />
            <path d="M-6 0 L-1.5 4.5 L6.5 -4" strokeWidth={2.5} />
          </g>

          {/* Truk box, menghadap kanan */}
          <g className="hb-truck">
            <rect
              x="500"
              y="132"
              width="250"
              height="128"
              rx="8"
              fill="currentColor"
              fillOpacity={0.25}
            />
            <path d="M520 160 H730 M520 232 H730" strokeOpacity={0.6} />
            <path
              d="M752 260 V164 Q752 152 764 152 H812 Q826 152 833 164 L858 210 Q862 217 862 226 V260 Z"
              fill="currentColor"
              fillOpacity={0.25}
            />
            <path d="M800 166 H818 L838 206 H800 Z" />
            <path d="M774 214 H788" />
            <path d="M494 262 H868" strokeWidth={3} />
            <path d="M862 246 H872" />
          </g>
          {[556, 700, 820].map((cx) => (
            <g key={cx} transform={`translate(${cx} 264)`}>
              <circle r="22" fill="var(--navy)" />
              <circle r="22" />
              <g className="hb-wheel">
                <circle r="8" />
                <path d="M0 -8 V-20 M0 8 V20 M-8 0 H-20 M8 0 H20" strokeOpacity={0.7} />
              </g>
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}
