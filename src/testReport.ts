import { MAX_TOOL_DIAGNOSTICS, type PluginToolDiagnostic } from "@denote/plugin-sdk";
import type { DocumentResolver } from "./documents";
import { MAX_FAILURE_LINES, type TestFailure, type TestRun, type TestRunner } from "./testRun";

export const MAX_NOTICE_LENGTH = 1024;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_NAME_LENGTH = 200;
const MAX_LISTED_NAME_LENGTH = 120;

const RUNNER_LABELS: Record<TestRunner, string> = {
  cargo: "cargo test",
  go: "go test",
  pytest: "pytest",
  vitest: "Vitest",
  jest: "Jest",
  tap: "TAP",
};

/** Characters the tooling contract rejects in messages and notices. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

function plain(text: string): string {
  return text.replace(/[\t\n]/g, " ").replace(CONTROL_CHARACTERS, "").trim();
}

function truncate(text: string, maximum: number): string {
  if (text.length <= maximum) return text;
  const cut = text.slice(0, maximum - 1);
  // Never leave half of a surrogate pair behind.
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

/** Diagnostics of one run: de-duplicated, in insertion order, and capped at the contract limit. */
export class ProblemList {
  readonly diagnostics: PluginToolDiagnostic[] = [];
  omitted = 0;
  private readonly seen = new Set<string>();

  add(diagnostic: PluginToolDiagnostic): void {
    const { line, character } = diagnostic.range.start;
    const key = JSON.stringify([
      diagnostic.path, line, character, diagnostic.severity, diagnostic.rule ?? "", diagnostic.message,
    ]);
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.diagnostics.length < MAX_TOOL_DIAGNOSTICS) this.diagnostics.push(diagnostic);
    else this.omitted += 1;
  }
}

function failureMessage(failure: TestFailure): string {
  const name = truncate(plain(failure.name), MAX_NAME_LENGTH) || "Unnamed test";
  const lines = failure.message.map(plain).filter(Boolean).slice(0, MAX_FAILURE_LINES);
  return truncate(lines.length ? `${name}: ${lines.join("\n")}` : name, MAX_MESSAGE_LENGTH);
}

function summary(run: TestRun): string {
  const counts = [
    ...(run.passed === null ? [] : [`${run.passed} passed`]),
    `${run.failed} failed`,
    ...(run.skipped ? [`${run.skipped} skipped`] : []),
    ...(run.errors ? [`${run.errors} ${run.errors === 1 ? "error" : "errors"}`] : []),
  ];
  const sentences = [`Tests (${RUNNER_LABELS[run.runner]}): ${counts.join(", ")}.`, ...run.details.map(plain)];
  return truncate(sentences.join(" "), MAX_NOTICE_LENGTH);
}

function unlocatedNotice(run: TestRun, names: readonly string[]): string {
  const total = names.length;
  let notice = `${total} failed ${total === 1 ? "test is" : "tests are"} not in Problems because ` +
    `${RUNNER_LABELS[run.runner]} reported no location inside this run's files: `;
  let listed = 0;
  for (const name of names) {
    const entry = `${listed ? "; " : ""}${truncate(name, MAX_LISTED_NAME_LENGTH)}`;
    const remainder = `; and ${total - listed - 1} more.`;
    if (notice.length + entry.length + remainder.length > MAX_NOTICE_LENGTH) break;
    notice += entry;
    listed += 1;
  }
  return listed === total ? `${notice}.` : `${notice}${listed ? "; and " : ""}${total - listed} more.`;
}

/**
 * Adds one problem per failed test, at the first reported location inside the run's files, and
 * returns the notices for the run: its summary, then the failures that could not be placed.
 */
export function reportTestRun(run: TestRun, resolve: DocumentResolver, problems: ProblemList): string[] {
  const unlocated = new Set<string>();
  for (const failure of run.failures) {
    let placed = false;
    for (const frame of failure.frames) {
      const document = resolve(frame);
      if (!document) continue;
      const start = { line: frame.line - 1, character: (frame.column ?? 1) - 1 };
      problems.add({
        ...document,
        range: { start, end: start },
        severity: "error",
        message: failureMessage(failure),
        rule: `test:${run.runner}`,
      });
      placed = true;
      break;
    }
    if (!placed) unlocated.add(plain(failure.name) || "Unnamed test");
  }
  return [summary(run), ...(unlocated.size ? [unlocatedNotice(run, [...unlocated])] : [])];
}
