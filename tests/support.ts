import {
  isToolParseResultFor, type PluginToolFormat, type PluginToolParseRequest, type PluginToolParseResult,
} from "@denote/plugin-sdk";
import { expect } from "vitest";
import { parseBuildOutput } from "../src/buildOutput";

export interface RunOptions {
  stdout?: string;
  stderr?: string;
  documents?: readonly string[];
  rootPath?: string;
  format?: PluginToolFormat;
}

export function buildRequest(options: RunOptions = {}): PluginToolParseRequest {
  const { stdout = "", stderr = "", documents = [], rootPath = "", format = "unix" } = options;
  return {
    runId: "synthetic-run",
    scope: { projectId: null, rootPath },
    format,
    stdout,
    stderr,
    documents: documents.map((path) => ({ path, version: `version of ${path}` })),
  };
}

/** Parses a synthetic run and checks the result against the tooling contract. */
export function parseRun(options: RunOptions = {}): PluginToolParseResult {
  const request = buildRequest(options);
  const result = parseBuildOutput(request);
  expect(isToolParseResultFor(request, result)).toBe(true);
  return result;
}

/** One line per problem: `path:line:column rule message`, with one-based positions. */
export function problems(result: PluginToolParseResult): string[] {
  return result.diagnostics.map(({ path, range, rule, message }) =>
    `${path}:${range.start.line + 1}:${range.start.character + 1} ${rule} ${message}`);
}
