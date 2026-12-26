import { describe, expect, it } from "vitest";
import { parseBuildOutput } from "../src/buildOutput";
import { buildRequest, parseRun, problems } from "./support";

const FAILING_RUN = `
running 4 tests
test tests::adds ... ok
test tests::slow_case ... ignored
test tests::totals_match ... FAILED
test tests::must_panic - should panic ... FAILED

failures:

---- tests::totals_match stdout ----

thread 'tests::totals_match' (4021) panicked at src/ledger.rs:42:9:
assertion \`left == right\` failed: totals differ
  left: 3
 right: 4
note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace

---- tests::must_panic stdout ----
note: test did not panic as expected at src/ledger.rs:50:8

failures:
    tests::totals_match
    tests::must_panic

test result: FAILED. 1 passed; 2 failed; 1 ignored; 0 measured; 0 filtered out; finished in 0.00s
`;

const CARGO_STATUS = `
   Compiling ledger v0.1.0 (ledger)
    Finished \`test\` profile [unoptimized + debuginfo] target(s) in 0.31s
     Running unittests src/lib.rs (target/debug/deps/ledger-0000000000000000)
error: test failed, to rerun pass \`--lib\`
`;

const UNUSED_WARNING = JSON.stringify({
  reason: "compiler-message",
  message: {
    message: "unused variable: `spare`",
    code: { code: "unused_variables" },
    level: "warning",
    spans: [{ file_name: "src/ledger.rs", line_start: 7, column_start: 9, is_primary: true }],
  },
});

describe("cargo test output", () => {
  it("places each failed test at its panic line and summarises the run", () => {
    const result = parseRun({ stdout: FAILING_RUN, stderr: CARGO_STATUS, documents: ["src/ledger.rs"] });
    expect(problems(result)).toEqual([
      "src/ledger.rs:42:1 test:cargo tests::totals_match: assertion `left == right` failed: totals differ\nleft: 3\nright: 4",
      "src/ledger.rs:50:1 test:cargo tests::must_panic: test did not panic as expected",
    ]);
    expect(result.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual(["error", "error"]);
    expect(result.notices).toEqual(["Tests (cargo test): 1 passed, 2 failed, 1 skipped."]);
  });

  it("reports a passing run with a summary and no problems", () => {
    const result = parseRun({
      stdout: `
running 2 tests
test tests::adds ... ok
test tests::subtracts ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`,
      documents: ["src/ledger.rs"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (cargo test): 2 passed, 0 failed."]);
  });

  it("adds up every test binary of the run", () => {
    const result = parseRun({
      stdout: `
running 1 test
test tests::adds ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s


running 2 tests
test opens_ledger ... ok
test closes_ledger ... FAILED

failures:

---- closes_ledger stdout ----

thread 'closes_ledger' (4040) panicked at tests/lifecycle.rs:9:5:
ledger stayed open

failures:
    closes_ledger

test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`,
      documents: ["src/ledger.rs", "tests/lifecycle.rs"],
    });
    expect(problems(result)).toEqual(["tests/lifecycle.rs:9:1 test:cargo closes_ledger: ledger stayed open"]);
    expect(result.notices).toEqual(["Tests (cargo test): 2 passed, 1 failed."]);
  });

  it("resolves paths below the build root, with either slash", () => {
    const result = parseRun({
      stdout: FAILING_RUN.replace("src/ledger.rs:42:9", "src\\ledger.rs:42:9"),
      rootPath: "crates/ledger",
      documents: ["crates/ledger/src/ledger.rs"],
    });
    expect(problems(result).map((problem) => problem.split(" ")[0])).toEqual([
      "crates/ledger/src/ledger.rs:42:1",
      "crates/ledger/src/ledger.rs:50:1",
    ]);
  });

  it("reads the panic format of older Rust releases", () => {
    const result = parseRun({
      stdout: `
running 2 tests
test checks::rejects_empty ... FAILED
test checks::compares ... FAILED

failures:

---- checks::rejects_empty stdout ----
thread 'checks::rejects_empty' panicked at 'empty input must fail', src/parse.rs:12:5
note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace

---- checks::compares stdout ----
thread 'checks::compares' panicked at 'assertion failed: \`(left == right)\`
  left: \`1\`,
 right: \`2\`', src/parse.rs:20:5

failures:
    checks::rejects_empty
    checks::compares

test result: FAILED. 0 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`,
      documents: ["src/parse.rs"],
    });
    expect(problems(result)).toEqual([
      "src/parse.rs:12:1 test:cargo checks::rejects_empty: empty input must fail",
      "src/parse.rs:20:1 test:cargo checks::compares: assertion failed: `(left == right)`\nleft: `1`,\nright: `2`",
    ]);
  });

  it("places doc tests at their panic or compiler location, else at the code block", () => {
    const result = parseRun({
      stdout: `
running 3 tests
test src/ledger.rs - total (line 12) ... FAILED
test src/ledger.rs - balance (line 30) - compile fail ... FAILED
test src/ledger.rs - close (line 44) ... FAILED

failures:

---- src/ledger.rs - total (line 12) stdout ----
Test executable failed (exit status: 101).

stderr:

thread 'main' (4030) panicked at src/ledger.rs:14:1:
assertion \`left == right\` failed
  left: 3
 right: 4
note: run with \`RUST_BACKTRACE=1\` environment variable to display a backtrace

---- src/ledger.rs - balance (line 30) stdout ----
error[E0425]: cannot find function \`missing\` in this scope
 --> src/ledger.rs:31:5

Couldn't compile the test.
---- src/ledger.rs - close (line 44) stdout ----
Test executable failed (exit status: 1).

failures:
    src/ledger.rs - total (line 12)
    src/ledger.rs - balance (line 30)
    src/ledger.rs - close (line 44)

test result: FAILED. 0 passed; 3 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.10s
`,
      documents: ["src/ledger.rs"],
    });
    expect(problems(result)).toEqual([
      "src/ledger.rs:14:1 test:cargo src/ledger.rs - total (line 12): assertion `left == right` failed\nleft: 3\nright: 4",
      "src/ledger.rs:31:1 test:cargo src/ledger.rs - balance (line 30): error[E0425]: cannot find function `missing` in this scope\n" +
        "--> src/ledger.rs:31:5\nCouldn't compile the test.",
      "src/ledger.rs:44:1 test:cargo src/ledger.rs - close (line 44): Test executable failed (exit status: 1).",
    ]);
    expect(result.notices).toEqual(["Tests (cargo test): 0 passed, 3 failed."]);
  });

  it("lists failures without a location in this run's files instead of dropping them", () => {
    const result = parseRun({
      stdout: `
running 3 tests
test tests::adds ... ok
test tests::returns_err ... FAILED
test tests::panics_in_dependency ... FAILED

failures:

---- tests::returns_err stdout ----
Error: "ledger is closed"

---- tests::panics_in_dependency stdout ----

thread 'tests::panics_in_dependency' (4022) panicked at /synthetic/registry/helper-1.0.0/src/lib.rs:9:5:
helper failed

failures:
    tests::returns_err
    tests::panics_in_dependency

test result: FAILED. 1 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`,
      documents: ["src/ledger.rs"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (cargo test): 1 passed, 2 failed.",
      "2 failed tests are not in Problems because cargo test reported no location inside this run's files: " +
        "tests::returns_err; tests::panics_in_dependency.",
    ]);
  });

  it("matches uncaptured panics to failed tests by thread name", () => {
    const result = parseRun({
      stdout: `
running 2 tests
test tests::adds ... ok
test tests::totals_match ... FAILED

failures:

failures:
    tests::totals_match

test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`,
      stderr: `
thread 'tests::totals_match' (4021) panicked at src/ledger.rs:42:9:
totals differ
error: test failed, to rerun pass \`--lib\`
`,
      documents: ["src/ledger.rs"],
    });
    expect(problems(result)).toEqual(["src/ledger.rs:42:1 test:cargo tests::totals_match: totals differ"]);
  });

  it("ignores the output of passing tests printed by --show-output", () => {
    const result = parseRun({
      stdout: `
running 1 test
test tests::adds ... ok

successes:

---- tests::adds stdout ----
adding rows

successes:
    tests::adds

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
`,
      documents: ["src/ledger.rs"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (cargo test): 1 passed, 0 failed."]);
  });

  it("counts what it saw when the run stops before its result line", () => {
    const result = parseRun({
      stdout: `
running 3 tests
test tests::adds ... ok
test tests::totals_match ... FAILED
`,
      documents: ["src/ledger.rs"],
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (cargo test): 1 passed, 1 failed. The run ended before its final summary, so the counts may be incomplete.",
      "1 failed test is not in Problems because cargo test reported no location inside this run's files: tests::totals_match.",
    ]);
  });

  it("reports compiler messages and test failures of one Cargo JSON run together", () => {
    const result = parseRun({
      format: "cargo-json",
      stdout: `${UNUSED_WARNING}\n${FAILING_RUN}`,
      stderr: CARGO_STATUS,
      documents: ["src/ledger.rs"],
    });
    expect(problems(result).map((problem) => problem.split(": ")[0])).toEqual([
      "src/ledger.rs:42:1 test:cargo tests::totals_match",
      "src/ledger.rs:50:1 test:cargo tests::must_panic",
      "src/ledger.rs:7:9 unused_variables unused variable",
    ]);
    expect(result.diagnostics[2].severity).toBe("warning");
    expect(result.notices).toEqual(["Tests (cargo test): 1 passed, 2 failed, 1 skipped."]);
  });

  it("sets aside test output that only looks like a Cargo JSON message", () => {
    const printed = FAILING_RUN.replace("---- tests::totals_match stdout ----", "---- tests::totals_match stdout ----\n{\n    \"total\": 3,\n}");
    const result = parseRun({
      format: "cargo-json",
      stdout: `${UNUSED_WARNING}\n${printed}`,
      documents: ["src/ledger.rs"],
    });
    expect(problems(result).map((problem) => problem.split(" ")[0])).toEqual([
      "src/ledger.rs:42:1", "src/ledger.rs:50:1", "src/ledger.rs:7:9",
    ]);
    const compilerOnly = buildRequest({ format: "cargo-json", stdout: "{\n", documents: ["src/ledger.rs"] });
    expect(() => parseBuildOutput(compilerOnly)).toThrow(SyntaxError);
  });
});
