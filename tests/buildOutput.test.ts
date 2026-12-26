import { MAX_TOOL_DIAGNOSTICS, parseToolDiagnostics } from "@denote/plugin-sdk";
import { describe, expect, it } from "vitest";
import { parseBuildOutput } from "../src/buildOutput";
import { buildRequest, parseRun, problems } from "./support";

const VITEST_FAILURE = `
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/ledger.test.ts > totals rows
AssertionError: expected 3 to be 4
 ❯ src/ledger.test.ts:9:27
`;

function goFailures(count: number): string {
  const lines: string[] = [];
  for (let index = 1; index <= count; index += 1) {
    lines.push(`--- FAIL: TestCase${index} (0.00s)`, `    ledger_test.go:${index}: case ${index} failed`);
  }
  return [...lines, "FAIL", "FAIL\texample.test/ledger\t0.010s", ""].join("\n");
}

describe("build output without a test run", () => {
  it.each([
    ["unix", "src/main.c:4:2: error: expected ';' [-Wsyntax]\nsrc/main.c:9: warning: unused value\nsrc/other.c:1:1: note: outside\n"],
    ["msvc", "1>src\\main.cpp(2,3): error C1000: Example error.\nsrc\\main.cpp(8): warning C4100: Example warning.\n"],
    ["cargo-json", `${JSON.stringify({
      reason: "compiler-message",
      message: {
        message: "mismatched types", code: { code: "E0308" }, level: "error",
        spans: [{ file_name: "src/main.rs", line_start: 3, column_start: 5, is_primary: true }],
      },
    })}\n{"reason":"build-finished","success":false}\n`],
  ] as const)("returns the SDK result unchanged for %s", (format, stderr) => {
    const request = buildRequest({ format, stderr, documents: ["src/main.c", "src/main.cpp", "src/main.rs"] });
    const expected = parseToolDiagnostics(request);
    expect(expected.diagnostics.length).toBeGreaterThan(0);
    expect(parseBuildOutput(request)).toEqual(expected);
  });

  it.each([
    "test result: looks fine to me\n",
    "running the linker\ntest suite skipped ... ok\n",
    "FAIL: could not link\n--- FAIL\nok then\n",
    "= 2 failed assumptions =\nFAILED to open cache\n",
    "FAIL src/main.c\nTests are not configured\n",
    "not ok\nok 1 - but there is no plan or version line\n",
    "Tests  none\nFAIL  to start\n",
  ])("does not mistake ordinary output for a test run: %j", (stdout) => {
    const request = buildRequest({ stdout, documents: ["src/main.c"] });
    expect(parseBuildOutput(request)).toEqual({ runId: request.runId, diagnostics: [], notices: [] });
  });

  it("rejects an invalid request as before", () => {
    const request = { ...buildRequest(), runId: "" };
    expect(() => parseBuildOutput(request)).toThrow("Invalid diagnostic input or output limit exceeded.");
  });
});

describe("build output with a test run", () => {
  it("lists test failures first, then compiler diagnostics, in output order", () => {
    const result = parseRun({
      format: "msvc",
      stdout: "src/ledger.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.\n",
      stderr: VITEST_FAILURE,
      documents: ["src/ledger.ts", "src/ledger.test.ts"],
    });
    expect(problems(result)).toEqual([
      "src/ledger.test.ts:9:27 test:vitest src/ledger.test.ts > totals rows: AssertionError: expected 3 to be 4",
      "src/ledger.ts:3:5 TS2322 Type 'string' is not assignable to type 'number'.",
    ]);
    expect(result.notices).toEqual([
      "Tests (Vitest): 1 failed. The run ended before its final summary, so the counts may be incomplete.",
    ]);
  });

  it("keeps the SDK notice about compiler diagnostics outside the run", () => {
    const result = parseRun({
      stdout: "src/other.c:1:1: error: outside the run\n",
      stderr: VITEST_FAILURE,
      documents: ["src/ledger.test.ts"],
    });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.notices).toEqual([
      "Tests (Vitest): 1 failed. The run ended before its final summary, so the counts may be incomplete.",
      "1 diagnostics omitted because their files, positions, or result count are outside this run's snapshot.",
    ]);
  });

  it("reports every runner found in one output", () => {
    const result = parseRun({
      stdout: "TAP version 13\n1..1\nok 1 - adds rows\n",
      stderr: VITEST_FAILURE,
      documents: ["src/ledger.test.ts"],
    });
    expect(result.notices).toEqual([
      "Tests (Vitest): 1 failed. The run ended before its final summary, so the counts may be incomplete.",
      "Tests (TAP): 1 passed, 0 failed.",
    ]);
  });

  it("removes repeated problems", () => {
    const result = parseRun({ stdout: VITEST_FAILURE, stderr: VITEST_FAILURE, documents: ["src/ledger.test.ts"] });
    expect(result.diagnostics).toHaveLength(1);
  });

  it("caps the merged list and says how many problems were left out", () => {
    const compiler = Array.from({ length: 30 }, (_, index) => `ledger.go:${index + 1}:1: warning: unused value`).join("\n");
    const result = parseRun({
      stdout: goFailures(MAX_TOOL_DIAGNOSTICS - 10),
      stderr: compiler,
      documents: ["ledger.go", "ledger_test.go"],
    });
    expect(result.diagnostics).toHaveLength(MAX_TOOL_DIAGNOSTICS);
    expect(result.diagnostics[0].rule).toBe("test:go");
    expect(result.diagnostics.filter((diagnostic) => diagnostic.severity === "warning")).toHaveLength(10);
    expect(result.notices).toEqual([
      "Tests (go test): 990 failed. Packages: 0 passed, 1 failed.",
      "20 more problems are not listed because a run shows at most 1,000.",
    ]);
  });

  it("never reports more test failures than the limit", () => {
    const result = parseRun({ stdout: goFailures(MAX_TOOL_DIAGNOSTICS + 5), documents: ["ledger_test.go"] });
    expect(result.diagnostics).toHaveLength(MAX_TOOL_DIAGNOSTICS);
    expect(result.notices).toEqual([
      "Tests (go test): 1005 failed. Packages: 0 passed, 1 failed.",
      "5 more problems are not listed because a run shows at most 1,000.",
    ]);
  });

  it("stays fast and valid on very long lines", () => {
    const long = (unit: string) => unit.repeat(Math.ceil(60_000 / unit.length));
    const lines = [
      "running 1 test", `test ${long("a ... ")}`, `thread '${long("' (1")}`, `thread 'x' panicked at '${long("', ")}`,
      long("', "), `---- ${long("x - ")} stdout ----`, "TAP version 13", `not ok 1 - ${long(" # ")}`, `    ${long("a.go:")}`,
      `--- FAIL: ${long("x")} (0.00s)`, `=== ${long("= ")}`, `___ ${long("_ ___ ")}`, `FAILED ${long(" - ")}`,
      ` FAIL  ${long(" [ ")} ]`, ` ❯ ${long("a:1:1 ")}`, `FAIL ${long("(1 ms) ")}`, `  ● ${long("› ")}`, long("1:"), long(" "),
      `${long(" ")}|`, long("\t/a.go:1 +0x1 "),
    ];
    const output = Array.from({ length: 4 }, () => lines.join("\n")).join("\n");
    const started = performance.now();
    const result = parseRun({ stdout: output, stderr: lines.join("\n"), documents: ["a.go"] });
    expect(performance.now() - started).toBeLessThan(5000);
    expect(result.notices.length).toBeGreaterThan(0);
  });
});
