import {
  callSiteFrame, INCOMPLETE_RUN, MAX_FAILURE_LINES, MAX_FRAMES, parsedLine, pushBounded,
  type TestFailure, type TestOutputParser,
} from "./testRun";

const FILE = /^(?:PASS|FAIL) (\S.*?)(?: \([\d.]+ ?m?s\))?$/;
const BULLET = /^ {2}● (.+)$/;
const TOTALS = /^Tests: +(?:(.+), )?\d+ total$/;
const SUITES = /^Test Suites: +.+ total$/;
const CODE_FRAME = /^\s*(?:>\s*)?(?:\d+\s*)?\|/;
const SUITE_FAILURE = "Test suite failed to run";

/**
 * Parses Jest's default reporter.
 *
 * `FAIL path` names the test file. Each failure follows as `  ● suite › test`, the indented
 * message, a code frame, and stack frames (`at function (path:LINE:COL)`), innermost first.
 * `● Test suite failed to run` is counted as an error. Totals come from the
 * `Tests: N failed, M passed, T total` line.
 */
export const parseJest: TestOutputParser = (streams) => {
  const failures: TestFailure[] = [];
  const failedNames = new Set<string>();
  const brokenSuites = new Set<string>();
  let totals: Map<string, number> | null = null;
  let sawSummary = false;
  let sawFile = false;

  for (const stream of streams) {
    let file = "";
    let failure: TestFailure | null = null;
    let messageDone = false;
    for (const raw of stream) {
      const line = parsedLine(raw);
      const bullet = BULLET.exec(line);
      if (bullet) {
        failure = null;
        if (bullet[1] === "Console") continue;
        const name = file ? `${file} › ${bullet[1]}` : bullet[1];
        (bullet[1] === SUITE_FAILURE ? brokenSuites : failedNames).add(name);
        failure = { name, message: [], frames: [] };
        messageDone = false;
        failures.push(failure);
        continue;
      }
      if (line && !line.startsWith("    ")) {
        failure = null;
        const tested = FILE.exec(line);
        const counted = tested ? null : TOTALS.exec(line);
        if (tested) {
          file = tested[1];
          sawFile = true;
        } else if (counted) {
          totals = new Map();
          for (const part of (counted[1] ?? "").split(", ")) {
            const match = /^(\d+) ([a-z]+)$/.exec(part);
            if (match) totals.set(match[2], Number(match[1]));
          }
          sawSummary = true;
        } else if (SUITES.test(line)) {
          sawSummary = true;
        }
        continue;
      }
      if (!failure || !line) continue;
      const text = line.trim();
      if (text.startsWith("at ")) {
        const frame = callSiteFrame(text);
        if (frame) pushBounded(failure.frames, frame, MAX_FRAMES);
        messageDone = true;
      } else if (CODE_FRAME.test(line)) {
        messageDone = true;
      } else if (!messageDone) {
        pushBounded(failure.message, text, MAX_FAILURE_LINES);
      }
    }
  }
  if (!sawSummary && !(sawFile && failures.length)) return null;

  const known: Map<string, number> | null = totals;
  const count = (...words: string[]) => words.reduce((sum, word) => sum + (known?.get(word) ?? 0), 0);
  return {
    runner: "jest",
    passed: known ? count("passed") : null,
    failed: known ? count("failed") : failedNames.size,
    skipped: known ? count("skipped", "todo") : null,
    errors: brokenSuites.size,
    details: known ? [] : [INCOMPLETE_RUN],
    failures,
  };
};
