import { describe, expect, it } from "vitest";
import { parseRun, problems } from "./support";

const PLAIN_RUN = `--- FAIL: TestTotal (0.00s)
    ledger_test.go:12: Total() = 3, want 4
        with a second line
--- FAIL: TestRows (0.00s)
    --- FAIL: TestRows/empty_row (0.00s)
        ledger_test.go:27: row 2 is empty
FAIL
FAIL\texample.test/shop/ledger\t0.004s
ok  \texample.test/shop/prices\t0.003s
?   \texample.test/shop/docs\t[no test files]
FAIL
`;

const VERBOSE_RUN = `=== RUN   TestTotal
    ledger_test.go:12: Total() = 3, want 4
--- FAIL: TestTotal (0.00s)
=== RUN   TestRows
=== RUN   TestRows/first_row
=== RUN   TestRows/empty_row
    ledger_test.go:27: row 2 is empty
--- FAIL: TestRows (0.00s)
    --- PASS: TestRows/first_row (0.00s)
    --- FAIL: TestRows/empty_row (0.00s)
=== RUN   TestLater
    ledger_test.go:40: not ready
--- SKIP: TestLater (0.00s)
=== RUN   TestOpens
--- PASS: TestOpens (0.00s)
FAIL
FAIL\texample.test/shop/ledger\t0.004s
`;

function jsonEvents(packageName: string, output: string): string {
  return output.split("\n").filter(Boolean).map((line) =>
    JSON.stringify({ Time: "2026-01-01T00:00:00Z", Action: "output", Package: packageName, Output: `${line}\n` })).join("\n");
}

describe("go test output", () => {
  it("places failed tests in the package directory named by the package line", () => {
    const result = parseRun({ stdout: PLAIN_RUN, documents: ["ledger/ledger_test.go", "prices/prices_test.go"] });
    expect(problems(result)).toEqual([
      "ledger/ledger_test.go:12:1 test:go TestTotal: Total() = 3, want 4\nwith a second line",
      "ledger/ledger_test.go:27:1 test:go TestRows/empty_row: row 2 is empty",
    ]);
    expect(result.notices).toEqual(["Tests (go test): 2 failed. Packages: 1 passed, 1 failed."]);
  });

  it("counts passed and skipped tests of a verbose run, without their parents", () => {
    const result = parseRun({ stdout: VERBOSE_RUN, documents: ["ledger/ledger_test.go"] });
    expect(problems(result)).toEqual([
      "ledger/ledger_test.go:12:1 test:go TestTotal: Total() = 3, want 4",
      "ledger/ledger_test.go:27:1 test:go TestRows/empty_row: row 2 is empty",
    ]);
    expect(result.notices).toEqual(["Tests (go test): 2 passed, 2 failed, 1 skipped. Packages: 0 passed, 1 failed."]);
  });

  it("reads the same run from go test -json events", () => {
    const stdout = [
      JSON.stringify({ Time: "2026-01-01T00:00:00Z", Action: "start", Package: "example.test/shop/ledger" }),
      jsonEvents("example.test/shop/ledger", VERBOSE_RUN),
      JSON.stringify({ Time: "2026-01-01T00:00:00Z", Action: "fail", Package: "example.test/shop/ledger", Elapsed: 0.004 }),
    ].join("\n");
    const result = parseRun({ stdout, documents: ["ledger/ledger_test.go"] });
    expect(problems(result)).toEqual([
      "ledger/ledger_test.go:12:1 test:go TestTotal: Total() = 3, want 4",
      "ledger/ledger_test.go:27:1 test:go TestRows/empty_row: row 2 is empty",
    ]);
    expect(result.notices).toEqual(["Tests (go test): 2 passed, 2 failed, 1 skipped. Packages: 0 passed, 1 failed."]);
  });

  it("resolves a package that is the build root itself", () => {
    const result = parseRun({
      stdout: "--- FAIL: TestTotal (0.00s)\n    ledger_test.go:12: Total() = 3, want 4\nFAIL\nexit status 1\nFAIL\texample.test/ledger\t0.004s\n",
      rootPath: "services/ledger",
      documents: ["services/ledger/ledger_test.go"],
    });
    expect(problems(result)).toEqual(["services/ledger/ledger_test.go:12:1 test:go TestTotal: Total() = 3, want 4"]);
  });

  it("places a panicking test at the first frame of its trace inside the run", () => {
    const result = parseRun({
      stdout: `--- FAIL: TestClose (0.00s)
panic: assignment to entry in nil map [recovered, repanicked]

goroutine 5 [running]:
testing.tRunner.func1.2({0x1000, 0x2000})
\t/synthetic/go/src/testing/testing.go:1974 +0x1a0
panic({0x1000?, 0x2000?})
\t/synthetic/go/src/runtime/panic.go:860 +0x12c
example.test/shop/ledger.Close(...)
\tledger/ledger.go:31 +0x34
example.test/shop/ledger.TestClose(0x3000?)
\tledger/ledger_test.go:52 +0x20
testing.tRunner(0x3000, 0x4000)
\t/synthetic/go/src/testing/testing.go:2036 +0xc4

goroutine 1 [chan receive]:
testing.(*T).Run(0x5000, {0x6000?, 0x7000?}, 0x8000)
\tledger/unrelated.go:1 +0x3ac
FAIL\texample.test/shop/ledger\t0.330s
FAIL
`,
      documents: ["ledger/ledger.go", "ledger/ledger_test.go", "ledger/unrelated.go"],
    });
    expect(problems(result)).toEqual([
      "ledger/ledger.go:31:1 test:go TestClose: panic: assignment to entry in nil map [recovered, repanicked]",
    ]);
  });

  it("keeps a failure whose file is not part of the run, and reports packages that did not build", () => {
    const result = parseRun({
      stdout: `${PLAIN_RUN}FAIL\texample.test/shop/broken [build failed]\n`,
      stderr: "# example.test/shop/broken [example.test/shop/broken.test]\nbroken/broken_test.go:6:2: undefined: missing\n",
      documents: ["prices/prices_test.go"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (go test): 2 failed. Packages: 1 passed, 1 failed, 1 not built.",
      "2 failed tests are not in Problems because go test reported no location inside this run's files: " +
        "TestTotal; TestRows/empty_row.",
    ]);
  });

  it("reports a passing run", () => {
    const result = parseRun({
      stdout: "ok  \texample.test/shop/ledger\t0.004s\nok  \texample.test/shop/prices\t(cached)\n",
      documents: ["ledger/ledger_test.go"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (go test): 0 failed. Packages: 2 passed, 0 failed."]);
  });

  it("uses what was printed when the run stops before the package line", () => {
    const result = parseRun({
      stdout: "=== RUN   TestTotal\n    ledger_test.go:12: Total() = 3, want 4\n--- FAIL: TestTotal (0.00s)\n=== RUN   TestRows\n",
      documents: ["ledger_test.go"],
    });
    expect(problems(result)).toEqual(["ledger_test.go:12:1 test:go TestTotal: Total() = 3, want 4"]);
    expect(result.notices).toEqual(["Tests (go test): 0 passed, 1 failed."]);
  });
});
