import { describe, expect, it } from "vitest";
import { formatWib, hasAnyRole, safeNext } from "./session";

describe("safeNext", () => {
  it("keeps internal paths", () => {
    expect(safeNext("/resi?q=1")).toBe("/resi?q=1");
  });

  it("rejects external and protocol-relative targets", () => {
    expect(safeNext("https://evil.example")).toBe("/resi");
    expect(safeNext("//evil.example")).toBe("/resi");
    expect(safeNext(undefined)).toBe("/resi");
  });
});

describe("hasAnyRole", () => {
  it("matches any wanted role", () => {
    expect(hasAnyRole({ roles: ["cs"] }, ["admin", "cs"])).toBe(true);
    expect(hasAnyRole({ roles: ["cs"] }, ["admin"])).toBe(false);
    expect(hasAnyRole(null, ["admin"])).toBe(false);
  });
});

describe("formatWib", () => {
  it("formats in Asia/Jakarta time", () => {
    expect(formatWib("2026-12-09T03:00:00Z")).toMatch(/10[.:]00 WIB$/);
    expect(formatWib(null)).toBe("");
  });
});
