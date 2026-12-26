import {
  INCOMPLETE_RUN, MAX_FAILURE_LINES, MAX_FRAMES, parsedLine, pushBounded, sourceFrame,
  type SourceFrame, type TestFailure, type TestOutputParser,
} from "./testRun";

const SECTION = /^=+ (.+?) =+$/;
const BLOCK = /^_{3,} (.+?) _{3,}$/;
const CAPTURED = /^-{3,} Captured .+ -{3,}$/;
const LOCATION = /^((?:[A-Za-z]:)?[^:\s>][^:]*):(\d+):(?: (?:in .+|[A-Za-z_][\w.]*))?$/;
const PYTHON_FRAME = /^\s*File "(.+)", line (\d+)(?:, in .+)?$/;
const SUMMARY_ENTRY = /^(FAILED|ERROR) (.+?)(?: - (.*))?$/;
const TOTALS_TAIL = / in \d+(?:\.\d+)?(?:s| seconds)(?: \(\d+:\d+:\d+\))?(?: =+)?$/;
const TOTAL_WORDS = new Set([
  "passed", "failed", "skipped", "deselected", "xfailed", "xpassed", "warning", "warnings", "error", "errors", "rerun",
]);

interface Block {
  failed: boolean;
  name: string;
  frames: SourceFrame[];
  message: string[];
  captured: boolean;
}

/** Reads the last line of a session, such as `== 1 failed, 2 passed in 0.03s ==` (bare with `-q`). */
function totals(line: string): Map<string, number> | null {
  const tail = TOTALS_TAIL.exec(line);
  if (!tail) return null;
  const head = line.slice(0, tail.index).replace(/^=+ /, "");
  const counts = new Map<string, number>();
  if (head === "no tests ran") return counts;
  for (const part of head.split(", ")) {
    const match = /^(\d+) ([a-z]+)$/.exec(part);
    if (!match || !TOTAL_WORDS.has(match[2])) return null;
    counts.set(match[2], Number(match[1]));
  }
  return counts;
}

/**
 * Parses pytest terminal output.
 *
 * Each failure has a block under `FAILURES` or `ERRORS` that starts with `____ name ____`. A
 * traceback entry ends with `path.py:LINE: ExceptionName` (`path.py:LINE: in function` with
 * `--tb=short`, `File "path.py", line LINE` with `--tb=native`), outermost first, and the
 * message is on the `E` lines. The short summary (`FAILED path::test - message`) supplies the
 * full test ID, and covers failures that have no block, as with `--tb=no`.
 */
export const parsePytest: TestOutputParser = (streams) => {
  const blocks: Block[] = [];
  const entries: Array<{ failed: boolean; id: string; message: string }> = [];
  let counts: Map<string, number> | null = null;
  let detected = false;

  for (const stream of streams) {
    let mode: "blocks" | "summary" | null = null;
    let failedSection = false;
    let block: Block | null = null;
    for (const raw of stream) {
      const line = parsedLine(raw);
      const section = SECTION.exec(line);
      const final = section || line.includes(" in ") ? totals(line) : null;
      if (final) {
        counts = final;
        detected = true;
        mode = null;
        continue;
      }
      if (section) {
        const title = section[1];
        detected ||= title === "test session starts";
        failedSection = title === "FAILURES";
        mode = failedSection || title === "ERRORS" ? "blocks" : title.startsWith("short test summary") ? "summary" : null;
        block = null;
        continue;
      }
      if (mode === "summary") {
        const entry = SUMMARY_ENTRY.exec(line);
        if (entry) entries.push({ failed: entry[1] === "FAILED", id: entry[2], message: entry[3] ?? "" });
        continue;
      }
      if (mode !== "blocks") continue;
      const header = BLOCK.exec(line);
      if (header) {
        block = { failed: failedSection, name: header[1], frames: [], message: [], captured: false };
        blocks.push(block);
        continue;
      }
      if (!block || block.captured) continue;
      if (CAPTURED.test(line)) {
        block.captured = true;
      } else if (line === "E" || line.startsWith("E ")) {
        pushBounded(block.message, line.slice(1), MAX_FAILURE_LINES);
      } else {
        const location = LOCATION.exec(line) ?? PYTHON_FRAME.exec(line);
        const frame = location ? sourceFrame(location[1], location[2]) : null;
        if (frame) pushBounded(block.frames, frame, MAX_FRAMES);
      }
    }
  }
  if (!detected) return null;

  const failures: TestFailure[] = [];
  const failedBlocks = blocks.filter((block) => block.failed);
  const errorBlocks = blocks.filter((block) => !block.failed);
  let failedIndex = 0;
  let errorIndex = 0;
  const unblocked: TestFailure[] = [];
  let extraFailed = 0;
  let extraErrors = 0;
  // pytest lists failures in the same order in both places, so the nth summary entry of a kind
  // belongs to the nth block of that kind.
  for (const entry of entries) {
    const block = entry.failed ? failedBlocks[failedIndex++] : errorBlocks[errorIndex++];
    if (!block) {
      unblocked.push({ name: entry.id, message: [entry.message], frames: [] });
      if (entry.failed) extraFailed += 1;
      else extraErrors += 1;
      continue;
    }
    if (entry.failed && entry.id.split("::").slice(1).join(".") === block.name) block.name = entry.id;
    if (!block.message.length && entry.message) block.message.push(entry.message);
  }
  for (const block of blocks) {
    failures.push({ name: block.name, message: block.message, frames: [...block.frames].reverse() });
  }
  failures.push(...unblocked);

  const known: Map<string, number> | null = counts;
  const count = (...words: string[]) => words.reduce((sum, word) => sum + (known?.get(word) ?? 0), 0);
  return {
    runner: "pytest",
    passed: known ? count("passed", "xpassed") : null,
    failed: known ? count("failed") : failedBlocks.length + extraFailed,
    skipped: known ? count("skipped", "xfailed") : null,
    errors: known ? count("error", "errors") : errorBlocks.length + extraErrors,
    details: known ? [] : [INCOMPLETE_RUN],
    failures,
  };
};
