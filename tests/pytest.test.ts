import { describe, expect, it } from "vitest";
import { parseRun, problems } from "./support";

const SESSION_START = `============================= test session starts ==============================
platform linux -- Python 3.14.0, pytest-9.0.0, pluggy-1.6.0
rootdir: [vault]
collected 5 items

tests/test_ledger.py .F.s                                                [ 80%]
tests/test_prices.py F                                                   [100%]
`;

const FAILURES = `
=================================== FAILURES ===================================
__________________________________ test_total __________________________________

    def test_total():
>       assert total([1, 2]) == 4
E       assert 3 == 4
E        +  where 3 = total([1, 2])

tests/test_ledger.py:8: AssertionError
_____________________________ TestPrices.test_round ____________________________

self = <tests.test_prices.TestPrices object at 0x000000000000>

    def test_round(self):
>       assert round_price(1.005) == 1.01

tests/test_prices.py:12:
_ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _

value = 1.005

    def round_price(value):
>       raise ValueError("cannot round")
E       ValueError: cannot round

shop/prices.py:4: ValueError
----------------------------- Captured stdout call -----------------------------
rounding 1.005
shop/ledger.py:1: NotALocation
`;

const SHORT_SUMMARY = `=========================== short test summary info ============================
FAILED tests/test_ledger.py::test_total - assert 3 == 4
FAILED tests/test_prices.py::TestPrices::test_round - ValueError: cannot round
`;

const TOTALS = "==================== 2 failed, 2 passed, 1 skipped in 0.05s ====================\n";

const DOCUMENTS = ["shop/ledger.py", "shop/prices.py", "tests/test_ledger.py", "tests/test_prices.py"];

describe("pytest output", () => {
  it("places each failure at the innermost traceback entry inside the run", () => {
    const result = parseRun({ stdout: SESSION_START + FAILURES + SHORT_SUMMARY + TOTALS, documents: DOCUMENTS });
    expect(problems(result)).toEqual([
      "tests/test_ledger.py:8:1 test:pytest tests/test_ledger.py::test_total: assert 3 == 4\n+  where 3 = total([1, 2])",
      "shop/prices.py:4:1 test:pytest tests/test_prices.py::TestPrices::test_round: ValueError: cannot round",
    ]);
    expect(result.notices).toEqual(["Tests (pytest): 2 passed, 2 failed, 1 skipped."]);
  });

  it("falls back to the test file when the source file is not part of the run", () => {
    const result = parseRun({
      stdout: SESSION_START + FAILURES + SHORT_SUMMARY + TOTALS,
      rootPath: "services/shop",
      documents: ["services/shop/tests/test_ledger.py", "services/shop/tests/test_prices.py"],
    });
    expect(problems(result).map((problem) => problem.split(" ")[0])).toEqual([
      "services/shop/tests/test_ledger.py:8:1",
      "services/shop/tests/test_prices.py:12:1",
    ]);
  });

  it("reports a passing run", () => {
    const result = parseRun({
      stdout: `${SESSION_START}\n============================== 5 passed in 0.03s ===============================\n`,
      documents: DOCUMENTS,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual(["Tests (pytest): 5 passed, 0 failed."]);
  });

  it("reads short and native tracebacks, with Windows separators", () => {
    const result = parseRun({
      stdout: `${SESSION_START}
=================================== FAILURES ===================================
__________________________________ test_total __________________________________
tests\\test_ledger.py:8: in test_total
    assert total([1, 2]) == 4
E   assert 3 == 4
__________________________________ test_round __________________________________
Traceback (most recent call last):
  File "tests\\test_prices.py", line 12, in test_round
    assert round_price(1.005) == 1.01
  File "shop\\prices.py", line 4, in round_price
    raise ValueError("cannot round")
ValueError: cannot round
=========================== short test summary info ============================
FAILED tests/test_ledger.py::test_total - assert 3 == 4
FAILED tests/test_prices.py::test_round - ValueError: cannot round
========================= 2 failed, 3 passed in 0.05s ==========================
`,
      documents: DOCUMENTS,
    });
    expect(problems(result)).toEqual([
      "tests/test_ledger.py:8:1 test:pytest tests/test_ledger.py::test_total: assert 3 == 4",
      "shop/prices.py:4:1 test:pytest tests/test_prices.py::test_round: ValueError: cannot round",
    ]);
  });

  it("counts collection errors and places them at the failing import", () => {
    const result = parseRun({
      stdout: `============================= test session starts ==============================
collected 0 items / 1 error

==================================== ERRORS ====================================
____________________ ERROR collecting tests/test_broken.py _____________________
ImportError while importing test module 'tests/test_broken.py'.
Hint: make sure your test modules/packages have valid Python names.
Traceback:
/synthetic/python/importlib/__init__.py:88: in import_module
    return _bootstrap._gcd_import(name[level:], package, level)
tests/test_broken.py:1: in <module>
    import missing_module
E   ModuleNotFoundError: No module named 'missing_module'
=========================== short test summary info ============================
ERROR tests/test_broken.py
!!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!
=============================== 1 error in 0.04s ===============================
`,
      documents: ["tests/test_broken.py"],
    });
    expect(problems(result)).toEqual([
      "tests/test_broken.py:1:1 test:pytest ERROR collecting tests/test_broken.py: ModuleNotFoundError: No module named 'missing_module'",
    ]);
    expect(result.notices).toEqual(["Tests (pytest): 0 passed, 0 failed, 1 error."]);
  });

  it("lists failures that have no traceback, as with --tb=no and -q", () => {
    const result = parseRun({
      stdout: `.F.s                                                                     [100%]
${SHORT_SUMMARY}2 failed, 2 passed, 1 skipped in 0.05s
`,
      documents: DOCUMENTS,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.notices).toEqual([
      "Tests (pytest): 2 passed, 2 failed, 1 skipped.",
      "2 failed tests are not in Problems because pytest reported no location inside this run's files: " +
        "tests/test_ledger.py::test_total; tests/test_prices.py::TestPrices::test_round.",
    ]);
  });

  it("counts the failures it saw when the run stops before its last line", () => {
    const result = parseRun({ stdout: SESSION_START + FAILURES, documents: DOCUMENTS });
    expect(problems(result).map((problem) => problem.split(" ")[0])).toEqual(["tests/test_ledger.py:8:1", "shop/prices.py:4:1"]);
    expect(result.notices).toEqual([
      "Tests (pytest): 2 failed. The run ended before its final summary, so the counts may be incomplete.",
    ]);
  });
});
