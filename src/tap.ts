import {
  callSiteFrame, INCOMPLETE_RUN, MAX_FAILURE_LINES, MAX_FRAMES, parsedLine, parseLocation, pushBounded, sourceFrame,
  type SourceFrame, type TestFailure, type TestOutputParser,
} from "./testRun";

const VERSION = /^TAP version 1[34]$/;
const POINT = /^(\s*)(not ok|ok)\b(.*)$/;
const DIRECTIVE = /#\s*(todo|skip)\b/i;
const PLAN = /^(\s*)1\.\.(\d+)(?:\s|$)/;
const SUBTEST = /^(\s*)# Subtest: (.+)$/;
const BAIL_OUT = /^Bail out!\s*(.*)$/;
const YAML_KEY = /^([A-Za-z_][\w-]*):(?: (.*))?$/;
const MAX_YAML_LINES = 64;

interface YamlEntry {
  value: string;
  lines: string[];
}

function scalar(text: string): string {
  const value = text.trim();
  if (/^[|>][+-]?\d*$/.test(value)) return "";
  if (value.length > 1 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Not a JSON-compatible string. Keep the text between the quotes.
    }
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Reads the keys of a YAML diagnostic block. This covers what TAP producers emit: scalars,
 * block scalars, and one level of nested keys. Deeper lines stay attached to their key.
 */
function yamlEntries(lines: readonly string[]): Map<string, YamlEntry> {
  const entries = new Map<string, YamlEntry>();
  const indent = lines.length ? lines[0].length - lines[0].trimStart().length : 0;
  let entry: YamlEntry | null = null;
  for (const line of lines) {
    const key = line.length - line.trimStart().length <= indent ? YAML_KEY.exec(line.trim()) : null;
    if (key) {
      entry = { value: scalar(key[2] ?? ""), lines: [] };
      entries.set(key[1], entry);
    } else if (entry && line.trim()) {
      pushBounded(entry.lines, line.trim(), MAX_YAML_LINES);
    }
  }
  return entries;
}

function yamlText(entry: YamlEntry | undefined): string[] {
  return entry ? (entry.value ? entry.value.split("\n") : entry.lines) : [];
}

function diagnostic(lines: readonly string[]): Pick<TestFailure, "message" | "frames"> {
  const entries = yamlEntries(lines);
  const message = yamlText(entries.get("message") ?? entries.get("error")).slice(0, MAX_FAILURE_LINES - 2);
  for (const [label, keys] of [["expected", ["expected", "wanted"]], ["actual", ["actual", "found"]]] as const) {
    const value = keys.map((key) => entries.get(key)?.value).find(Boolean);
    if (value) message.push(`${label}: ${value}`);
  }

  const frames: Array<SourceFrame | null> = [];
  const at = entries.get("at");
  if (at?.value) {
    frames.push(callSiteFrame(at.value));
  } else if (at) {
    const nested = yamlEntries(at.lines);
    const field = (...keys: string[]) => keys.map((key) => nested.get(key)?.value).find(Boolean);
    const file = field("file", "fileName");
    const line = field("line", "lineNumber");
    if (file && line) frames.push(sourceFrame(file, line, field("column", "columnNumber")));
  }
  for (const line of yamlText(entries.get("stack")).slice(0, MAX_FRAMES)) frames.push(callSiteFrame(line));
  const file = entries.get("file")?.value;
  const line = entries.get("line")?.value;
  if (file && line) frames.push(sourceFrame(file, line, entries.get("column")?.value || undefined));
  const location = entries.get("location")?.value;
  if (location) frames.push(parseLocation(location));
  return { message, frames: frames.filter((frame): frame is SourceFrame => Boolean(frame)) };
}

/**
 * Parses TAP version 13 and 14.
 *
 * `not ok N - description` is a failure unless it carries a `# TODO` directive, and `# SKIP`
 * marks a skipped test. A YAML block (`---` to `...`) after a test point may locate the failure
 * with `at` (a call site or `file` and `line` keys), a `stack`, `file` and `line`, or `location`.
 * Subtests are indented, and their parent's test point follows them. A parent is counted as a
 * test only when it fails although none of its subtests did.
 */
export const parseTap: TestOutputParser = (streams) => {
  const failures: TestFailure[] = [];
  const counts = { passed: 0, failed: 0, skipped: 0 };
  const details: string[] = [];
  let versioned = false;
  let planned: number | null = null;
  let topLevelPoints = 0;
  let points = 0;

  for (const stream of streams) {
    let levels: Array<{ indent: number; points: number; failed: number }> = [];
    let subtests: Array<{ indent: number; name: string }> = [];
    let target: TestFailure | null = null;
    let pointIndent = 0;
    let yaml: string[] | null = null;
    let afterPoint = false;

    for (const raw of stream) {
      const line = parsedLine(raw);
      if (yaml) {
        const closes = line.trim() === "...";
        const inside = !line.trim() || line.length - line.trimStart().length > pointIndent;
        if (inside && !closes) {
          pushBounded(yaml, line, MAX_YAML_LINES * 4);
          continue;
        }
        // A block that was cut short ends at the first line that is not indented below its test.
        if (target) Object.assign(target, diagnostic(yaml));
        yaml = null;
        if (closes) continue;
      }
      const opensYaml = afterPoint && line.trim() === "---" && line.length - 3 > pointIndent;
      afterPoint = false;
      if (opensYaml) {
        yaml = [];
        continue;
      }
      if (VERSION.test(line)) {
        versioned = true;
        continue;
      }
      const subtest = SUBTEST.exec(line);
      if (subtest) {
        const indent = subtest[1].length;
        subtests = [...subtests.filter((entry) => entry.indent < indent), { indent, name: subtest[2] }];
        continue;
      }
      const plan = PLAN.exec(line);
      if (plan) {
        if (!plan[1]) planned = Number(plan[2]);
        continue;
      }
      const bail = BAIL_OUT.exec(line);
      if (bail) {
        details.push(`Bailed out${bail[1] ? `: ${bail[1]}` : ""}.`);
        continue;
      }
      const point = POINT.exec(line);
      if (!point) continue;
      const indent = point[1].length;
      const text = point[3].replace(/^\s*\d+/, "").replace(/^\s*-\s*/, "").trim();
      const directive = DIRECTIVE.exec(text);
      const kind = directive?.[1].toLowerCase();
      const failing = point[2] === "not ok" && kind !== "todo";
      const children = levels.filter((level) => level.indent > indent);
      const parents = subtests.filter((entry) => entry.indent < indent).map((entry) => entry.name);
      const name = [...parents, directive ? text.slice(0, directive.index).trimEnd() : text].join(" > ");
      const isParent = children.some((level) => level.points > 0);
      const failedChild = children.some((level) => level.failed > 0);

      target = null;
      if (failing && !(isParent && failedChild)) {
        counts.failed += 1;
        target = { name, message: [], frames: [] };
        failures.push(target);
      } else if (!isParent) {
        counts[kind || point[2] === "not ok" ? "skipped" : "passed"] += 1;
      }
      points += 1;
      if (!indent) topLevelPoints += 1;
      const level = levels.find((entry) => entry.indent === indent) ?? { indent, points: 0, failed: 0 };
      level.points += 1;
      level.failed += failing ? 1 : 0;
      levels = [...levels.filter((entry) => entry.indent < indent), level];
      subtests = subtests.filter((entry) => entry.indent < indent);
      pointIndent = indent;
      afterPoint = true;
    }
    if (yaml && target) Object.assign(target, diagnostic(yaml));
  }
  if (!versioned && !(planned !== null && points > 0)) return null;

  if (planned === null) details.push(INCOMPLETE_RUN);
  else if (planned !== topLevelPoints) details.push(`The plan expected ${planned} tests, and ${topLevelPoints} were reported.`);
  return { runner: "tap", ...counts, errors: 0, details, failures };
};
