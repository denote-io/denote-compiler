import { MAX_TOOL_DIAGNOSTICS, type PluginToolDiagnostic } from "@denote/plugin-sdk";
import { describe, expect, it } from "vitest";
import { documentResolver } from "../src/documents";
import { MAX_NOTICE_LENGTH, ProblemList, reportTestRun } from "../src/testReport";
import type { TestFailure, TestRun } from "../src/testRun";
import { buildRequest, parseRun } from "./support";

const resolve = documentResolver(buildRequest({ documents: ["src/ledger.ts", "src/ledger.test.ts"] }));

function run(overrides: Partial<TestRun> = {}): TestRun {
  return { runner: "tap", passed: 0, failed: 0, skipped: 0, errors: 0, details: [], failures: [], ...overrides };
}

function report(failures: TestFailure[]): { diagnostics: PluginToolDiagnostic[]; notices: string[] } {
  const problems = new ProblemList();
  const notices = reportTestRun(run({ failed: failures.length, failures }), resolve, problems);
  return { diagnostics: problems.diagnostics, notices };
}

function diagnostic(line: number, message = "totals rows"): PluginToolDiagnostic {
  const start = { line, character: 0 };
  return { path: "src/ledger.ts", version: "version of src/ledger.ts", range: { start, end: start }, severity: "error", message };
}

describe("test failure problems", () => {
  it("uses the first frame inside the run and zero-based positions", () => {
    const { diagnostics } = report([{
      name: "totals rows",
      message: ["expected 3 to be 4"],
      frames: [{ path: "node_modules/helper/index.js", line: 1, column: 1 }, { path: "src/ledger.test.ts", line: 9, column: 27 },
        { path: "src/ledger.ts", line: 3 }],
    }]);
    expect(diagnostics).toEqual([{
      path: "src/ledger.test.ts",
      version: "version of src/ledger.test.ts",
      range: { start: { line: 8, character: 26 }, end: { line: 8, character: 26 } },
      severity: "error",
      message: "totals rows: expected 3 to be 4",
      rule: "test:tap",
    }]);
  });

  it("starts a line without a column at its first character", () => {
    const { diagnostics } = report([{ name: "totals rows", message: [], frames: [{ path: "src/ledger.ts", line: 3 }] }]);
    expect(diagnostics[0].range.start).toEqual({ line: 2, character: 0 });
    expect(diagnostics[0].message).toBe("totals rows");
  });

  it("bounds the name, the number of lines, and the whole message", () => {
    const { diagnostics } = report([{
      name: "n".repeat(500),
      message: Array.from({ length: 20 }, (_, index) => `${index}${"m".repeat(300)}`),
      frames: [{ path: "src/ledger.ts", line: 3 }],
    }]);
    const { message } = diagnostics[0];
    expect(message.startsWith(`${"n".repeat(199)}…: 0mmm`)).toBe(true);
    expect(message).toHaveLength(1000);
    expect(message.endsWith("…")).toBe(true);
    const { diagnostics: short } = report([{
      name: "totals rows",
      message: ["one", "", "  ", "two", "three", "four", "five", "six", "seven"],
      frames: [{ path: "src/ledger.ts", line: 3 }],
    }]);
    expect(short[0].message).toBe("totals rows: one\ntwo\nthree\nfour\nfive\nsix");
  });

  it("strips control characters and never splits a surrogate pair", () => {
    const { diagnostics } = report([
      { name: "totals\u0007 rows\t1", message: ["a\u001b[31mb\u0000c", "\r"], frames: [{ path: "src/ledger.ts", line: 3 }] },
      { name: "😀".repeat(150), message: [], frames: [{ path: "src/ledger.ts", line: 4 }] },
      { name: "\u0000", message: [], frames: [{ path: "src/ledger.ts", line: 5 }] },
    ]);
    expect(diagnostics.map((entry) => entry.message)).toEqual([
      "totals rows 1: a[31mbc",
      `${"😀".repeat(99)}…`,
      "Unnamed test",
    ]);
  });
});

describe("test run notices", () => {
  it("leaves out unknown and empty counts", () => {
    const problems = new ProblemList();
    const notices = (overrides: Partial<TestRun>) => reportTestRun(run(overrides), resolve, problems);
    expect(notices({ runner: "cargo", passed: 42, failed: 2, skipped: 1 })).toEqual(["Tests (cargo test): 42 passed, 2 failed, 1 skipped."]);
    expect(notices({ runner: "go", passed: null, failed: 1, skipped: null })).toEqual(["Tests (go test): 1 failed."]);
    expect(notices({ runner: "pytest", passed: 3, errors: 1 })).toEqual(["Tests (pytest): 3 passed, 0 failed, 1 error."]);
    expect(notices({ runner: "jest", passed: 3, errors: 2, details: ["Extra\u0007 detail."] }))
      .toEqual(["Tests (Jest): 3 passed, 0 failed, 2 errors. Extra detail."]);
    expect(notices({ runner: "vitest", details: ["d".repeat(2000)] })[0]).toHaveLength(MAX_NOTICE_LENGTH);
  });

  it("lists each unplaced failure once", () => {
    const { diagnostics, notices } = report([
      { name: "closes ledger", message: ["first"], frames: [] },
      { name: "closes ledger", message: ["second"], frames: [{ path: "src/missing.ts", line: 1 }] },
    ]);
    expect(diagnostics).toEqual([]);
    expect(notices).toEqual([
      "Tests (TAP): 0 passed, 2 failed.",
      "1 failed test is not in Problems because TAP reported no location inside this run's files: closes ledger.",
    ]);
  });

  it("keeps a long list of unplaced failures inside the notice limit", () => {
    const failures = Array.from({ length: 400 }, (_, index) => ({ name: `case ${index + 1} ${"x".repeat(150)}`, message: [], frames: [] }));
    const [, notice] = report(failures).notices;
    expect(notice.length).toBeLessThanOrEqual(MAX_NOTICE_LENGTH);
    expect(notice.startsWith("400 failed tests are not in Problems because TAP reported no location inside this run's files: case 1 x")).toBe(true);
    const listed = notice.split("; ").filter((entry) => entry.includes("case ")).length;
    expect(listed).toBeGreaterThan(1);
    expect(notice.endsWith(`; and ${400 - listed} more.`)).toBe(true);
  });

  it("stays inside the tooling contract for a large failing run", () => {
    const points = Array.from({ length: 1500 }, (_, index) => `not ok ${index + 1} - case ${index + 1} ${"y".repeat(300)}`);
    const result = parseRun({ stdout: `TAP version 13\n1..1500\n${points.join("\n")}\n`, documents: ["src/ledger.ts"] });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toHaveLength(2);
    expect(result.notices[0]).toBe("Tests (TAP): 0 passed, 1500 failed.");
  });
});

describe("problem list", () => {
  it("keeps insertion order, drops duplicates, and counts what does not fit", () => {
    const problems = new ProblemList();
    problems.add(diagnostic(2));
    problems.add(diagnostic(1));
    problems.add(diagnostic(2));
    problems.add({ ...diagnostic(2), rule: "test:tap" });
    expect(problems.diagnostics.map((entry) => [entry.range.start.line, entry.rule])).toEqual([[2, undefined], [1, undefined], [2, "test:tap"]]);
    for (let line = 10; line < 10 + MAX_TOOL_DIAGNOSTICS; line += 1) problems.add(diagnostic(line));
    expect(problems.diagnostics).toHaveLength(MAX_TOOL_DIAGNOSTICS);
    expect(problems.omitted).toBe(3);
  });
});
