import {
  INCOMPLETE_RUN, MAX_FAILURE_LINES, MAX_FRAMES, parsedLine, parseLocation, pushBounded,
  type SourceFrame, type TestFailure, type TestOutputParser,
} from "./testRun";

const RUN = /^\s*RUN {2}v\d+\./;
const HEADER = /^ ?FAIL {2}(\S.*)$/;
const SEPARATOR = /^⎯{3,}/;
const FAILED_SECTION = /^⎯+ Failed (?:Tests|Suites) \d+ ⎯+$/;
const FRAME = /^\s*❯ (.+)$/;
const SUMMARY = /^\s*(Test Files|Tests|Errors) {2}(.+)$/;
const MAX_FRAME_PREFIX_WORDS = 4;

/** A file that could not be loaded is headed `path [ path ]`. */
function suitePath(header: string): string | null {
  const open = header.endsWith(" ]") ? header.lastIndexOf(" [ ") : -1;
  return open > 0 ? header.slice(0, open) : null;
}

/**
 * Reads ` ❯ path:LINE:COL` or ` ❯ functionName path:LINE:COL`. The name is not delimited, so
 * the text is offered whole first and then with leading words removed.
 */
function frameCandidates(text: string): SourceFrame[] {
  const frames: SourceFrame[] = [];
  let rest = text;
  for (let words = 0; rest && words <= MAX_FRAME_PREFIX_WORDS; words += 1) {
    const frame = parseLocation(rest);
    if (frame) frames.push(frame);
    const space = rest.indexOf(" ");
    rest = space < 0 ? "" : rest.slice(space + 1);
  }
  return frames;
}

/**
 * Parses Vitest's default reporter.
 *
 * Failures are detailed on standard error: ` FAIL  path > suite > test`, the error text, then
 * stack frames (` ❯ path:LINE:COL`), innermost first. A file that could not be loaded is
 * reported the same way as ` FAIL  path [ path ]` and counted as an error. Totals come from the
 * `Tests  N failed | M passed (T)` line on standard output.
 */
export const parseVitest: TestOutputParser = (streams) => {
  const failures: TestFailure[] = [];
  const suites = new Set<string>();
  let totals: Map<string, number> | null = null;
  let unhandled = 0;
  let detected = false;

  for (const stream of streams) {
    let failure: TestFailure | null = null;
    for (const raw of stream) {
      const line = parsedLine(raw);
      const header = HEADER.exec(line);
      if (header) {
        const suite = suitePath(header[1]);
        if (suite) suites.add(suite);
        failure = { name: suite ?? header[1], message: [], frames: [] };
        failures.push(failure);
        continue;
      }
      if (SEPARATOR.test(line)) {
        detected ||= FAILED_SECTION.test(line);
        failure = null;
        continue;
      }
      const summary = SUMMARY.exec(line);
      if (summary) {
        const counts = new Map<string, number>();
        for (const part of summary[2].replace(/ \(\d+\)$/, "").split(" | ")) {
          const match = /^(\d+) ([a-z]+)$/.exec(part);
          if (match) counts.set(match[2], Number(match[1]));
        }
        if (summary[1] === "Tests") totals = counts;
        else if (summary[1] === "Errors") unhandled += counts.get("error") ?? counts.get("errors") ?? 0;
        detected ||= summary[1] === "Test Files";
        failure = null;
        continue;
      }
      detected ||= RUN.test(line);
      if (!failure) continue;
      const frame = FRAME.exec(line);
      if (frame) {
        for (const candidate of frameCandidates(frame[1])) pushBounded(failure.frames, candidate, MAX_FRAMES);
      } else if (line && !failure.frames.length) {
        pushBounded(failure.message, line, MAX_FAILURE_LINES);
      }
    }
  }
  if (!detected) return null;

  const known: Map<string, number> | null = totals;
  const count = (...words: string[]) => words.reduce((sum, word) => sum + (known?.get(word) ?? 0), 0);
  return {
    runner: "vitest",
    passed: known ? count("passed") : null,
    failed: known ? count("failed") : new Set(failures.map((failure) => failure.name)).size - suites.size,
    skipped: known ? count("skipped", "todo") : null,
    errors: suites.size + unhandled,
    details: known ? [] : [INCOMPLETE_RUN],
    failures,
  };
};
