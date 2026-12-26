import {
  INCOMPLETE_RUN, MAX_FAILURE_LINES, parsedLine, pushBounded, sourceFrame,
  type SourceFrame, type TestFailure, type TestOutputParser,
} from "./testRun";

const RUNNING = /^running \d+ tests?$/;
const TEST_LINE = /^test (.+) \.\.\. (ok|FAILED|ignored)\b/;
const TEST_MODE = / - (?:should panic|compile fail|compile)$/;
const RESULT = /^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored;/;
const SECTION = /^---- (.+) (?:stdout|stderr) ----$/;
const PANIC = /^thread '(.*?)'(?: \(\d+\))? panicked at (.+)$/;
const PANIC_LOCATION = /^(.+):(\d+):\d+:$/;
const SHOULD_PANIC_NOTE = /^note: test did not panic as expected(?: at (.+):(\d+):\d+)?$/;
const COMPILER_ARROW = /^\s*--> (.+):(\d+):\d+$/;

interface Panic {
  frame: SourceFrame | null;
  message: string[];
}

interface Section {
  name: string;
  panic: Panic | null;
  frames: SourceFrame[];
  lead: string[];
}

interface Block {
  passed: number;
  failed: number;
  ignored: number;
  failedNames: string[];
  sections: Set<string>;
}

/** Reads the end of a panic printed by Rust before 1.73: `message', src/file.rs:LINE:COL`. */
function quotedPanicEnd(text: string): Panic | null {
  const location = /:(\d+):\d+$/.exec(text);
  const quote = location ? text.lastIndexOf("', ", location.index - 4) : -1;
  if (!location || quote < 0 || quote + 3 >= location.index) return null;
  return { message: [text.slice(0, quote)], frame: sourceFrame(text.slice(quote + 3, location.index), location[1]) };
}

/** A doc test is named `src/file.rs - item (line N)`, where N is the line its code block starts on. */
function doctestFrame(name: string): SourceFrame | null {
  const dash = name.indexOf(" - ");
  const line = dash > 0 ? /\(line (\d+)\)/.exec(name.slice(dash)) : null;
  return line ? sourceFrame(name.slice(0, dash), line[1]) : null;
}

/**
 * Parses libtest text output, as printed by `cargo test`.
 *
 * A failed test is described under `---- name stdout ----` with the panic location
 * (`thread 'name' panicked at src/file.rs:LINE:COL:` and the message on the next lines, or the
 * older `panicked at 'message', src/file.rs:LINE:COL`). With `--nocapture` the panic is printed
 * outside any section, so it is matched to a failed test by its thread name. Totals come from
 * every `test result:` line. libtest counts columns in display cells (a tab is four, a wide
 * character two), which cannot be mapped without the source, so only the line is kept.
 */
export const parseCargoTest: TestOutputParser = (streams) => {
  const failures: TestFailure[] = [];
  const loosePanics = new Map<string, Panic>();
  const unsectioned: string[] = [];
  const totals = { passed: 0, failed: 0, ignored: 0 };
  let sawResult = false;
  let sawRunning = false;
  let sawTestLine = false;
  let incomplete = false;

  const finishSection = (section: Section | null, block: Block | null) => {
    if (!section) return;
    const frames = [section.panic?.frame, ...section.frames, doctestFrame(section.name)];
    failures.push({
      name: section.name,
      message: section.panic?.message.length ? section.panic.message : section.lead,
      frames: frames.filter((frame): frame is SourceFrame => Boolean(frame)),
    });
    block?.sections.add(section.name);
  };
  const finishBlock = (block: Block | null, complete: boolean) => {
    if (!block) return;
    unsectioned.push(...block.failedNames.filter((name) => !block.sections.has(name)));
    if (complete) return;
    totals.passed += block.passed;
    totals.failed += block.failed;
    totals.ignored += block.ignored;
    incomplete = true;
  };

  for (const stream of streams) {
    let block: Block | null = null;
    let section: Section | null = null;
    let open: { panic: Panic; quoted: boolean } | null = null;
    let successes = false;

    for (const raw of stream) {
      const line = parsedLine(raw);
      const result = RESULT.exec(line);
      if (result || RUNNING.test(line)) {
        finishSection(section, block);
        finishBlock(block, Boolean(result));
        section = null;
        open = null;
        block = null;
        successes = false;
        if (result) {
          totals.passed += Number(result[1]);
          totals.failed += Number(result[2]);
          totals.ignored += Number(result[3]);
          sawResult = true;
        } else {
          sawRunning = true;
          block = { passed: 0, failed: 0, ignored: 0, failedNames: [], sections: new Set() };
        }
        continue;
      }
      const header = SECTION.exec(line);
      if (header || line === "failures:" || line === "successes:") {
        finishSection(section, block);
        open = null;
        // `--show-output` also prints the output of passing tests, under `successes:`.
        if (!header) successes = line === "successes:";
        section = header && !successes ? { name: header[1], panic: null, frames: [], lead: [] } : null;
        continue;
      }
      const test = block ? TEST_LINE.exec(line) : null;
      if (block && test) {
        sawTestLine = true;
        open = null;
        if (test[2] === "ok") block.passed += 1;
        else if (test[2] === "ignored") block.ignored += 1;
        else {
          block.failed += 1;
          block.failedNames.push(test[1].replace(TEST_MODE, ""));
        }
        continue;
      }
      const thread = line.startsWith("thread '") ? PANIC.exec(line) : null;
      if (thread) {
        const started: Panic = { frame: null, message: [] };
        const located = PANIC_LOCATION.exec(thread[2]);
        open = null;
        if (located) {
          started.frame = sourceFrame(located[1], located[2]);
          open = { panic: started, quoted: false };
        } else if (thread[2].startsWith("'")) {
          const end = quotedPanicEnd(thread[2].slice(1));
          if (end) Object.assign(started, end);
          else {
            started.message.push(thread[2].slice(1));
            open = { panic: started, quoted: true };
          }
        }
        if (section) section.panic ??= started;
        else if (!loosePanics.has(thread[1])) loosePanics.set(thread[1], started);
        continue;
      }
      if (open?.quoted) {
        const end = quotedPanicEnd(line);
        pushBounded(open.panic.message, end ? end.message[0] : line, MAX_FAILURE_LINES);
        if (end) {
          open.panic.frame = end.frame;
          open = null;
        }
      } else if (open) {
        // Outside a section the stream mixes tests, so a result or Cargo status line ends the message.
        const ended = line === "" || line.startsWith("note: ") || line.startsWith("stack backtrace:") ||
          (!section && /^[Ee]rror: /.test(line));
        if (ended) open = null;
        else pushBounded(open.panic.message, line, MAX_FAILURE_LINES);
      }
      if (!section) continue;
      const note = SHOULD_PANIC_NOTE.exec(line);
      const arrow = note ? null : COMPILER_ARROW.exec(line);
      const located = note?.[1] ? sourceFrame(note[1], note[2]) : arrow ? sourceFrame(arrow[1], arrow[2]) : null;
      if (located) pushBounded(section.frames, located, 2);
      if (note) section.lead.unshift("test did not panic as expected");
      else if (line && !section.panic) pushBounded(section.lead, line, MAX_FAILURE_LINES);
    }
    finishSection(section, block);
    finishBlock(block, false);
  }

  if (!sawResult && !(sawRunning && sawTestLine)) return null;
  for (const name of unsectioned) {
    const panic = loosePanics.get(name);
    failures.push({ name, message: panic?.message ?? [], frames: panic?.frame ? [panic.frame] : [] });
  }
  return {
    runner: "cargo",
    passed: totals.passed,
    failed: totals.failed,
    skipped: totals.ignored,
    errors: 0,
    details: incomplete ? [INCOMPLETE_RUN] : [],
    failures,
  };
};
