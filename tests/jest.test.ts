import { describe, expect, it } from "vitest";
import { parseRun, problems } from "./support";

const FAILED_FILE = `FAIL src/ledger.test.js
  ledger
    ✓ adds rows (2 ms)
    ✕ totals rows (3 ms)
    ○ skipped later case

  ● ledger › totals rows

    expect(received).toBe(expected) // Object.is equality

    Expected: 4
    Received: 3

       7 |   it("totals rows", () => {
       8 |     const rows = [1, 2];
    >  9 |     expect(total(rows)).toBe(4);
         |                         ^
      10 |   });
      11 |

      at Object.toBe (src/ledger.test.js:9:25)

`;

const TOTALS = `PASS src/prices.test.js

Test Suites: 1 failed, 1 passed, 2 total
Tests:       1 failed, 1 skipped, 2 passed, 4 total
Snapshots:   0 total
Time:        0.512 s
Ran all test suites.
`;

describe("Jest output", () => {
  it("places each failed test at its first stack frame inside the run", () => {
    const result = parseRun({ stderr: FAILED_FILE + TOTALS, documents: ["src/ledger.js", "src/ledger.test.js"] });
    expect(problems(result)).toEqual([
      "src/ledger.test.js:9:25 test:jest src/ledger.test.js › ledger › totals rows: " +
        "expect(received).toBe(expected) // Object.is equality\nExpected: 4\nReceived: 3",
    ]);
    expect(result.notices).toEqual(["Tests (Jest): 2 passed, 1 failed, 1 skipped."]);
  });

  it("reports a failure once when Jest repeats it in its closing summary", () => {
    const repeated = `${FAILED_FILE}PASS src/prices.test.js\n\nSummary of all failing tests\n${FAILED_FILE}${TOTALS}`;
    const result = parseRun({ stderr: repeated, documents: ["src/ledger.test.js"] });
    expect(result.diagnostics).toHaveLength(1);
  });

  it("skips frames outside the run and counts a file that could not be loaded as an error", () => {
    const result = parseRun({
      stderr: `FAIL src\\broken.test.js
  ● Test suite failed to run

    Cannot find module './missing' from 'src/broken.test.js'

    > 1 | const { missing } = require("./missing");
        |                     ^
      2 |

      at Resolver._throwModNotFoundError (node_modules/jest-resolve/build/resolver.js:427:11)
      at Object.require (src\\broken.test.js:1:21)

Test Suites: 1 failed, 1 total
Tests:       0 total
Snapshots:   0 total
`,
      rootPath: "apps/shop",
      documents: ["apps/shop/src/broken.test.js"],
    });
    expect(problems(result)).toEqual([
      "apps/shop/src/broken.test.js:1:21 test:jest src\\broken.test.js › Test suite failed to run: " +
        "Cannot find module './missing' from 'src/broken.test.js'",
    ]);
    expect(result.notices).toEqual(["Tests (Jest): 0 passed, 0 failed, 1 error."]);
  });

  it("reports a passing run", () => {
    const result = parseRun({
      stderr: "PASS src/prices.test.js\n\nTest Suites: 1 passed, 1 total\nTests:       3 passed, 3 total\n",
      documents: ["src/prices.test.js"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (Jest): 3 passed, 0 failed."]);
  });

  it("lists a failure without a frame inside the run, also when the totals are missing", () => {
    const result = parseRun({ stderr: FAILED_FILE, documents: ["src/ledger.js"] });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (Jest): 1 failed. The run ended before its final summary, so the counts may be incomplete.",
      "1 failed test is not in Problems because Jest reported no location inside this run's files: " +
        "src/ledger.test.js › ledger › totals rows.",
    ]);
  });
});
