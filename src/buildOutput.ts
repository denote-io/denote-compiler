import {
  parseToolDiagnostics, type PluginToolParseRequest, type PluginToolParseResult,
} from "@denote/plugin-sdk";
import { parseCargoTest } from "./cargoTest";
import { documentResolver } from "./documents";
import { parseGoTest } from "./goTest";
import { parseJest } from "./jest";
import { parsePytest } from "./pytest";
import { parseTap } from "./tap";
import { ProblemList, reportTestRun } from "./testReport";
import { outputLines, type TestOutputParser, type TestRun } from "./testRun";
import { parseVitest } from "./vitest";

const TEST_OUTPUT_PARSERS: readonly TestOutputParser[] = [
  parseCargoTest, parseGoTest, parsePytest, parseVitest, parseJest, parseTap,
];

function testRuns(request: PluginToolParseRequest): TestRun[] {
  const streams = [outputLines(request.stdout), outputLines(request.stderr)];
  return TEST_OUTPUT_PARSERS.flatMap((parse) => parse(streams) ?? []);
}

/** Keeps Cargo JSON messages and drops lines that only look like them. */
function jsonLines(text: string): string {
  return outputLines(text).filter((line) => {
    if (!line.startsWith("{")) return true;
    try {
      JSON.parse(line);
      return true;
    } catch {
      return false;
    }
  }).join("\n");
}

/**
 * Parses the output of one build run.
 *
 * Compiler diagnostics always come from the SDK parser for the chosen format. When the output
 * also carries the signature of a test runner, each failed test becomes a problem at its
 * reported source location and the run gets a summary notice. Without a signature the SDK
 * result is returned unchanged.
 */
export function parseBuildOutput(request: PluginToolParseRequest): PluginToolParseResult {
  let runs: TestRun[] | null = null;
  let compiler: PluginToolParseResult;
  try {
    compiler = parseToolDiagnostics(request);
  } catch (error) {
    // The Cargo JSON parser rejects any line that starts with `{` and is not JSON. Tests print
    // such lines (a pretty-printed map, for example), so in a test run they are set aside.
    if (request.format !== "cargo-json" || !(error instanceof SyntaxError)) throw error;
    runs = testRuns(request);
    if (!runs.length) throw error;
    compiler = parseToolDiagnostics({
      ...request, stdout: jsonLines(request.stdout), stderr: jsonLines(request.stderr),
    });
  }
  runs ??= testRuns(request);
  if (!runs.length) return compiler;

  const problems = new ProblemList();
  const resolve = documentResolver(request);
  // At most two notices per runner, plus the SDK's own and one for the limit: below the cap of 20.
  const notices = runs.flatMap((run) => reportTestRun(run, resolve, problems));
  for (const diagnostic of compiler.diagnostics) problems.add(diagnostic);
  notices.push(...compiler.notices);
  if (problems.omitted) {
    notices.push(`${problems.omitted} more problems are not listed because a run shows at most 1,000.`);
  }
  return { runId: request.runId, diagnostics: problems.diagnostics, notices };
}
