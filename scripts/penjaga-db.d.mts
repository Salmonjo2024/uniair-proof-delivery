export declare const IZIN_ENV: "UJI_DB_BERSAMA";
export declare const IZIN_NILAI: "izinkan";
export declare function pastikanDbUji(
  service: { from: (t: string) => unknown },
  env?: Record<string, string | undefined>,
): Promise<{ dilewati: boolean; resiBukanContoh: number }>;
