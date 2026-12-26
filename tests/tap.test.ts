import { describe, expect, it } from "vitest";
import { parseRun, problems } from "./support";

const NODE_RUN = `TAP version 13
# Subtest: adds rows
ok 1 - adds rows
  ---
  duration_ms: 0.5
  ...
# Subtest: totals rows
not ok 2 - totals rows
  ---
  duration_ms: 1.2
  location: 'test/ledger.test.mjs:8:1'
  failureType: 'testCodeFailure'
  error: |-
    Expected values to be strictly equal:

    3 !== 4

  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: 4
  actual: 3
  operator: 'strictEqual'
  stack: |-
    TestContext.<anonymous> (file://test/ledger.test.mjs:9:10)
    Test.runInAsyncScope (node:async_hooks:214:14)
    Test.run (node:internal/test_runner/test:1047:25)
  ...
# Subtest: later case
ok 3 - later case # SKIP not ready
# Subtest: rows
    # Subtest: rejects an empty row
    not ok 1 - rejects an empty row
      ---
      duration_ms: 0.3
      location: 'test/ledger.test.mjs:15:3'
      failureType: 'testCodeFailure'
      error: 'row 2 is empty'
      code: 'ERR_TEST_FAILURE'
      ...
    1..1
not ok 4 - rows
  ---
  duration_ms: 0.9
  type: 'suite'
  location: 'test/ledger.test.mjs:14:1'
  failureType: 'subtestsFailed'
  error: '1 subtest failed'
  code: 'ERR_TEST_FAILURE'
  ...
1..4
# tests 4
# pass 1
# fail 2
# skipped 1
`;

const CLASSIC_RUN = `TAP version 13
# ledger
ok 1 adds rows
not ok 2 totals rows
  ---
    operator: equal
    expected: 4
    actual:   3
    at: Test.<anonymous> (test/ledger.js:9:5)
    stack: |-
      Error: totals rows
          at Test.assert (node_modules/tape/lib/test.js:300:20)
          at Test.<anonymous> (test/ledger.js:9:5)
  ...
ok 3 later case # SKIP not ready
not ok 4 rounding # TODO not implemented

1..4
# tests 4
# pass  2
# fail  1
`;

describe("TAP output", () => {
  it("places failures from the diagnostic block and counts leaf tests", () => {
    const result = parseRun({ stdout: NODE_RUN, documents: ["test/ledger.test.mjs"] });
    expect(problems(result)).toEqual([
      "test/ledger.test.mjs:9:10 test:tap totals rows: Expected values to be strictly equal:\n3 !== 4\nexpected: 4\nactual: 3",
      "test/ledger.test.mjs:15:3 test:tap rows > rejects an empty row: row 2 is empty",
    ]);
    expect(result.notices).toEqual(["Tests (TAP): 1 passed, 2 failed, 1 skipped."]);
  });

  it("reads call sites, and treats TODO and SKIP as skipped", () => {
    const result = parseRun({ stdout: CLASSIC_RUN, rootPath: "packages/ledger", documents: ["packages/ledger/test/ledger.js"] });
    expect(problems(result)).toEqual([
      "packages/ledger/test/ledger.js:9:5 test:tap totals rows: expected: 4\nactual: 3",
    ]);
    expect(result.notices).toEqual(["Tests (TAP): 1 passed, 1 failed, 2 skipped."]);
  });

  it("reads a location given as file and line keys", () => {
    const result = parseRun({
      stdout: `TAP version 14
1..2
ok 1 - adds rows
not ok 2 - totals rows
  ---
  message: "totals differ"
  severity: fail
  at:
    file: test\\ledger.js
    line: 9
    column: 5
  ...
`,
      documents: ["test/ledger.js"],
    });
    expect(problems(result)).toEqual(["test/ledger.js:9:5 test:tap totals rows: totals differ"]);
    expect(result.notices).toEqual(["Tests (TAP): 1 passed, 1 failed."]);
  });

  it("reports a passing run without a version line", () => {
    const result = parseRun({ stdout: "1..2\nok 1 - adds rows\nok 2 - totals rows\n", documents: ["test/ledger.js"] });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (TAP): 2 passed, 0 failed."]);
  });

  it("lists failures without a location and says when the plan was not met", () => {
    const result = parseRun({
      stdout: "TAP version 13\n1..5\nok 1 - adds rows\nnot ok 2 - totals rows\nnot ok 3 - closes ledger\nBail out! Database unavailable\n",
      documents: ["test/ledger.js"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (TAP): 1 passed, 2 failed. Bailed out: Database unavailable. The plan expected 5 tests, and 3 were reported.",
      "2 failed tests are not in Problems because TAP reported no location inside this run's files: totals rows; closes ledger.",
    ]);
  });

  it("says when the output stops before the plan", () => {
    const result = parseRun({ stdout: "TAP version 13\nok 1 - adds rows\n", documents: ["test/ledger.js"] });
    expect(result.notices).toEqual([
      "Tests (TAP): 1 passed, 0 failed. The run ended before its final summary, so the counts may be incomplete.",
    ]);
  });
});
