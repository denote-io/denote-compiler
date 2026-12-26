import { describe, expect, it } from "vitest";
import { documentResolver } from "../src/documents";
import { buildRequest } from "./support";

function resolved(rootPath: string, documents: string[], path: string, directories?: string[]): string | null {
  const resolve = documentResolver(buildRequest({ rootPath, documents }));
  return resolve({ path, line: 1, ...(directories ? { directories } : {}) })?.path ?? null;
}

describe("document resolution", () => {
  it("accepts a vault-relative path, as left by the host for absolute paths inside the vault", () => {
    expect(resolved("apps/shop", ["apps/shop/src/ledger.ts"], "apps/shop/src/ledger.ts")).toBe("apps/shop/src/ledger.ts");
  });

  it("resolves a path relative to the build root", () => {
    expect(resolved("apps/shop", ["apps/shop/src/ledger.ts"], "src/ledger.ts")).toBe("apps/shop/src/ledger.ts");
    expect(resolved("", ["src/ledger.ts"], "src/ledger.ts")).toBe("src/ledger.ts");
  });

  it("normalises backslashes, a leading ./, and a file URL prefix", () => {
    expect(resolved("apps/shop", ["apps/shop/src/ledger.ts"], ".\\src\\ledger.ts")).toBe("apps/shop/src/ledger.ts");
    expect(resolved("", ["test/ledger.test.mjs"], "file://test/ledger.test.mjs")).toBe("test/ledger.test.mjs");
  });

  it("tries the given directories first, in order", () => {
    const documents = ["apps/shop/ledger/ledger_test.go", "apps/shop/ledger_test.go"];
    const directories = ["example.test/shop/ledger", "shop/ledger", "ledger"];
    expect(resolved("apps/shop", documents, "ledger_test.go", directories)).toBe("apps/shop/ledger/ledger_test.go");
    expect(resolved("apps/shop", documents, "ledger_test.go")).toBe("apps/shop/ledger_test.go");
  });

  it("returns the version of the captured document", () => {
    const resolve = documentResolver(buildRequest({ documents: ["src/ledger.ts"] }));
    expect(resolve({ path: "src/ledger.ts", line: 3 })).toEqual({ path: "src/ledger.ts", version: "version of src/ledger.ts" });
  });

  it("never returns a file outside the captured documents", () => {
    const documents = ["apps/shop/src/ledger.ts"];
    for (const path of ["/synthetic/elsewhere/ledger.ts", "../shop/src/ledger.ts", "C:\\synthetic\\ledger.ts", "src/missing.ts", ""]) {
      expect(resolved("apps/shop", documents, path)).toBeNull();
    }
  });
});
