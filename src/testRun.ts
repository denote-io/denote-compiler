export type TestRunner = "cargo" | "go" | "pytest" | "vitest" | "jest" | "tap";

export interface SourceFrame {
  /** Path as the runner printed it. */
  path: string;
  /** One-based line. */
  line: number;
  /** One-based column in UTF-16 units. Omitted when the runner counts columns another way. */
  column?: number;
  /** Directories, relative to the build root, to try before the path itself. */
  directories?: readonly string[];
}

export interface TestFailure {
  name: string;
  /** First lines of the failure message. */
  message: string[];
  /** Candidate locations, most specific first. The first one inside the run's files is used. */
  frames: SourceFrame[];
}

export interface TestRun {
  runner: TestRunner;
  /** Null when the runner does not report the figure, such as `go test` without `-v`. */
  passed: number | null;
  failed: number;
  skipped: number | null;
  /** Failures outside a single test: a suite that did not load, a collection or fixture error. */
  errors: number;
  /** Extra sentences for the summary notice. */
  details: string[];
  failures: TestFailure[];
}

/** Receives standard output and standard error as separate line lists. Returns null without a runner signature. */
export type TestOutputParser = (streams: readonly (readonly string[])[]) => TestRun | null;

export const MAX_FAILURE_LINES = 6;
export const MAX_FRAMES = 32;
export const INCOMPLETE_RUN = "The run ended before its final summary, so the counts may be incomplete.";

const ANSI_SEQUENCE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const MAX_PARSED_LINE_LENGTH = 2048;
const MAX_POSITION = 2_147_483_647;

/** Splits tool output as the compiler parsers do: ANSI sequences and trailing white space removed. */
export function outputLines(text: string): string[] {
  return text.split("\n").map((line) => line.replace(ANSI_SEQUENCE, "").trimEnd());
}

/**
 * The host allows 64 KiB per output line. Runner structure never needs that much, and a short
 * line keeps every pattern match cheap.
 */
export function parsedLine(line: string): string {
  return line.length > MAX_PARSED_LINE_LENGTH ? line.slice(0, MAX_PARSED_LINE_LENGTH) : line;
}

function position(text: string): number | null {
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_POSITION ? value : null;
}

export function sourceFrame(path: string, line: string, column?: string): SourceFrame | null {
  const lineNumber = position(line);
  if (!path || lineNumber === null) return null;
  const columnNumber = column === undefined ? null : position(column);
  return { path, line: lineNumber, ...(columnNumber === null ? {} : { column: columnNumber }) };
}

/** Reads `path:line` or `path:line:column`. The path may start with a Windows drive. */
export function parseLocation(text: string): SourceFrame | null {
  const match = /^(.+?):(\d+)(?::(\d+))?$/.exec(text.trim());
  return match ? sourceFrame(match[1], match[2], match[3]) : null;
}

/** Reads a stack line such as `at run (src/a.ts:3:9)`, `at src/a.ts:3:9`, or `run (src/a.ts:3:9)`. */
export function callSiteFrame(text: string): SourceFrame | null {
  const call = text.trim().replace(/^at /, "");
  const open = call.endsWith(")") ? call.lastIndexOf("(") : -1;
  return parseLocation(open < 0 ? call : call.slice(open + 1, -1));
}

export function pushBounded<T>(list: T[], value: T, maximum: number): void {
  if (list.length < maximum) list.push(value);
}
