import { describe, expect, it } from "vitest";
import { parseRun, problems } from "./support";

const REPORT = `
 RUN  v5.1.0 [vault]

 ❯ src/ledger.test.ts (5 tests | 2 failed | 1 skipped) 6ms
     ✓ adds rows 1ms
     × totals rows 3ms
     × throws in source 1ms
     ↓ later case
 ✓ src/prices.test.ts (1 test) 1ms

 Test Files  1 failed | 1 passed (2)
      Tests  2 failed | 2 passed | 1 skipped (5)
   Start at  10:00:00
   Duration  210ms (transform 40ms, setup 0ms, import 52ms, tests 7ms, environment 0ms)

`;

const FAILED_TESTS = `
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/ledger.test.ts > ledger > totals rows
AssertionError: expected 3 to be 4 // Object.is equality

- Expected
+ Received

- 4
+ 3

 ❯ src/ledger.test.ts:9:27
      7|   it("totals rows", () => {
      8|     const rows = [1, 2];
      9|     expect(total(rows)).toBe(4);
       |                           ^
     10|   });
     11|

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯

 FAIL  src/ledger.test.ts > ledger > throws in source
Error: ledger is closed
 ❯ assertOpen src/ledger.ts:3:9
      1| export function assertOpen(open: boolean) {
      2|   if (!open) {
      3|     throw new Error("ledger is closed");
       |           ^
      4|   }
      5| }
 ❯ src/ledger.test.ts:14:5

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯

`;

const FAILED_SUITE = `
⎯⎯⎯⎯⎯⎯ Failed Suites 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/broken.test.ts [ src/broken.test.ts ]
Error: Cannot find module './missing' imported from src/broken.test.ts
 ❯ src/broken.test.ts:2:1
      1| import { expect, it } from "vitest";
      2| import { missing } from "./missing";
       | ^

⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/3]⎯
`;

describe("Vitest output", () => {
  it("places each failed test at the first stack frame inside the run", () => {
    const result = parseRun({
      stdout: REPORT,
      stderr: FAILED_TESTS,
      documents: ["src/ledger.ts", "src/ledger.test.ts"],
    });
    expect(problems(result)).toEqual([
      "src/ledger.test.ts:9:27 test:vitest src/ledger.test.ts > ledger > totals rows: " +
        "AssertionError: expected 3 to be 4 // Object.is equality\n- Expected\n+ Received\n- 4\n+ 3",
      "src/ledger.ts:3:9 test:vitest src/ledger.test.ts > ledger > throws in source: Error: ledger is closed",
    ]);
    expect(result.notices).toEqual(["Tests (Vitest): 2 passed, 2 failed, 1 skipped."]);
  });

  it("falls back to the next frame when the first is outside the run", () => {
    const result = parseRun({
      stdout: REPORT,
      stderr: FAILED_TESTS,
      rootPath: "apps/shop",
      documents: ["apps/shop/src/ledger.test.ts"],
    });
    expect(problems(result).map((problem) => problem.split(" ")[0])).toEqual([
      "apps/shop/src/ledger.test.ts:9:27",
      "apps/shop/src/ledger.test.ts:14:5",
    ]);
  });

  it("counts a test file that could not be loaded as an error", () => {
    const result = parseRun({
      stdout: REPORT.replace("Test Files  1 failed", "Test Files  2 failed"),
      stderr: FAILED_SUITE + FAILED_TESTS,
      documents: ["src/broken.test.ts", "src/ledger.ts", "src/ledger.test.ts"],
    });
    expect(problems(result)[0]).toBe(
      "src/broken.test.ts:2:1 test:vitest src/broken.test.ts: Error: Cannot find module './missing' imported from src/broken.test.ts",
    );
    expect(result.diagnostics).toHaveLength(3);
    expect(result.notices).toEqual(["Tests (Vitest): 2 passed, 2 failed, 1 skipped, 1 error."]);
  });

  it("reports a passing run", () => {
    const result = parseRun({
      stdout: `
 RUN  v5.1.0 [vault]

 ✓ src/prices.test.ts (3 tests) 2ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
`,
      documents: ["src/prices.test.ts"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (Vitest): 3 passed, 0 failed."]);
  });

  it("lists a failure whose frames are all outside the run", () => {
    const result = parseRun({ stdout: REPORT, stderr: FAILED_TESTS, documents: ["src/prices.test.ts"] });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (Vitest): 2 passed, 2 failed, 1 skipped.",
      "2 failed tests are not in Problems because Vitest reported no location inside this run's files: " +
        "src/ledger.test.ts > ledger > totals rows; src/ledger.test.ts > ledger > throws in source.",
    ]);
  });

  it("counts the failures it saw when the totals are missing", () => {
    const result = parseRun({ stderr: FAILED_TESTS, documents: ["src/ledger.ts", "src/ledger.test.ts"] });
    expect(result.diagnostics).toHaveLength(2);
    expect(result.notices).toEqual([
      "Tests (Vitest): 2 failed. The run ended before its final summary, so the counts may be incomplete.",
    ]);
  });
});
