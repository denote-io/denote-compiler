import { record } from "@denote/plugin-sdk";
import {
  MAX_FAILURE_LINES, MAX_FRAMES, outputLines, parsedLine, pushBounded, sourceFrame,
  type SourceFrame, type TestFailure, type TestOutputParser,
} from "./testRun";

const RESULT = /^\s*--- (PASS|FAIL|SKIP): (\S+) \(\d+(?:\.\d+)?s\)$/;
const EVENT = /^=== (RUN|PAUSE|CONT|NAME)\s+(\S+)$/;
const LOG = /^( {4,})((?:[A-Za-z]:)?[^:\s][^:]*\.go):(\d+):(?: (.*))?$/;
const PACKAGE = /^(ok {2}|FAIL|\? {3})\t(\S+)(?:[\t ](.*))?$/;
const PANIC_FRAME = /^\t(.+\.go):(\d+)(?: \+0x[0-9a-f]+)?$/;
const JSON_ACTIONS = new Set(["start", "run", "pause", "cont", "pass", "bench", "fail", "output", "skip"]);
const MAX_PACKAGE_DEPTH = 16;

interface GoTest {
  outcome: "PASS" | "FAIL" | "SKIP" | null;
  message: string[];
  logs: SourceFrame[];
  panic: SourceFrame[];
}

/** Reads one `go test -json` event. Its `Output` is the text `go test -v` would have printed. */
function jsonEvent(line: string): { package: string; output: string } | null {
  if (!line.startsWith('{"') || !line.includes('"Action":"')) return null;
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  if (!record(event) || typeof event.Package !== "string" || !JSON_ACTIONS.has(String(event.Action))) return null;
  return { package: event.Package, output: typeof event.Output === "string" ? event.Output : "" };
}

/**
 * Parses `go test` output, plain, verbose, or `-json`.
 *
 * A failed test prints `--- FAIL: TestName (0.00s)`. Its log lines (`file_test.go:LINE: message`)
 * are indented below it, or below `=== RUN TestName` in verbose mode. Go prints only the file
 * name, so a file is looked up in the package directory: the trailing parts of the import path
 * on the `ok` or `FAIL` package line that follows the tests, longest first. A panic is placed at
 * the first frame of its goroutine trace that belongs to the run. Without `-v` passing tests
 * are not listed, so only failures and package totals are known.
 */
export const parseGoTest: TestOutputParser = (streams) => {
  const failures: TestFailure[] = [];
  const counts = { passed: 0, failed: 0, skipped: 0 };
  const packages = { passed: 0, failed: 0, notBuilt: 0 };
  const jsonOutput = new Map<string, string>();
  let detected = false;
  let verbose = false;

  const parseStream = (stream: readonly string[]) => {
    let tests = new Map<string, GoTest>();
    let current: GoTest | null = null;
    let logIndent = -1;
    let panicking: GoTest | null = null;
    let inGoroutine = false;

    const test = (name: string): GoTest => {
      const known = tests.get(name);
      if (known) return known;
      const created: GoTest = { outcome: null, message: [], logs: [], panic: [] };
      tests.set(name, created);
      return created;
    };
    const flush = (importPath: string | null) => {
      const parts = importPath ? importPath.split("/").slice(-MAX_PACKAGE_DEPTH) : [];
      const directories = parts.map((_, index) => parts.slice(index).join("/"));
      const parents = new Set<string>();
      for (const name of tests.keys()) {
        for (let slash = name.indexOf("/"); slash >= 0; slash = name.indexOf("/", slash + 1)) {
          parents.add(name.slice(0, slash));
        }
      }
      for (const [name, { outcome, message, logs, panic }] of tests) {
        const located = logs.length > 0 || panic.length > 0;
        // A parent only groups its subtests, unless it failed with output of its own.
        if (!outcome || (parents.has(name) && !(outcome === "FAIL" && located))) continue;
        if (outcome === "PASS") counts.passed += 1;
        else if (outcome === "SKIP") counts.skipped += 1;
        else {
          counts.failed += 1;
          const frames = logs.map((frame) => (/[\\/]/.test(frame.path) ? frame : { ...frame, directories }));
          failures.push({ name, message, frames: [...panic, ...frames] });
        }
      }
      tests = new Map();
      current = null;
      panicking = null;
      inGoroutine = false;
      logIndent = -1;
    };

    for (const raw of stream) {
      const event = jsonEvent(raw);
      if (event) {
        detected = true;
        jsonOutput.set(event.package, (jsonOutput.get(event.package) ?? "") + event.output);
        continue;
      }
      const line = parsedLine(raw);
      const started = EVENT.exec(line);
      if (started) {
        detected = true;
        verbose = true;
        if (started[1] !== "PAUSE") current = test(started[2]);
        logIndent = -1;
        continue;
      }
      const result = RESULT.exec(line);
      if (result) {
        detected = true;
        verbose ||= result[1] !== "FAIL";
        current = test(result[2]);
        current.outcome = result[1] as GoTest["outcome"];
        logIndent = -1;
        continue;
      }
      const tested = PACKAGE.exec(line);
      if (tested) {
        detected = true;
        if (tested[1] === "FAIL") packages[/\[(?:build|setup) failed\]/.test(tested[3] ?? "") ? "notBuilt" : "failed"] += 1;
        else if (tested[1] === "ok  ") packages.passed += 1;
        flush(tested[2]);
        continue;
      }
      if (line.startsWith("panic: ") && current?.outcome === "FAIL") {
        panicking = current;
        panicking.message.unshift(line);
        continue;
      }
      if (panicking) {
        const frame = inGoroutine ? PANIC_FRAME.exec(line) : null;
        const located = frame ? sourceFrame(frame[1], frame[2]) : null;
        if (located) pushBounded(panicking.panic, located, MAX_FRAMES);
        else if (line.startsWith("goroutine ")) inGoroutine = true;
        else if (line === "" && inGoroutine) panicking = null;
        continue;
      }
      if (!current) continue;
      const log = LOG.exec(line);
      const located = log ? sourceFrame(log[2], log[3]) : null;
      if (log && located) {
        pushBounded(current.logs, located, MAX_FRAMES);
        if (log[4]) pushBounded(current.message, log[4], MAX_FAILURE_LINES);
        logIndent = log[1].length;
      } else if (logIndent >= 0 && line.trim() && line.length - line.trimStart().length > logIndent) {
        pushBounded(current.message, line, MAX_FAILURE_LINES);
      } else {
        logIndent = -1;
      }
    }
    flush(null);
  };

  for (const stream of streams) parseStream(stream);
  for (const output of jsonOutput.values()) parseStream(outputLines(output));
  if (!detected) return null;

  const tested = packages.passed + packages.failed + packages.notBuilt;
  const built = `Packages: ${packages.passed} passed, ${packages.failed} failed`;
  return {
    runner: "go",
    passed: verbose ? counts.passed : null,
    failed: counts.failed,
    skipped: verbose ? counts.skipped : null,
    errors: 0,
    details: tested ? [`${built}${packages.notBuilt ? `, ${packages.notBuilt} not built` : ""}.`] : [],
    failures,
  };
};
