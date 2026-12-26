# Build and compiler

## Purpose

Run an installed build tool, compiler, or test runner, stream its output, and
navigate errors, warnings, and failed tests. This package uses the SDK's shared
process and diagnostic contracts and does not import Linter.

## Enablement and permissions

Disabled by default. Tooling permits approved local commands and version-bound
diagnostics. Project context supplies the active project identity; Sidebar adds
the build view. Enabling starts nothing and installs no compiler, build system,
test runner, language server, shell, or debugger.

Native tools and project build scripts have ordinary operating-system access.
Approve only trusted executables, arguments, and projects. Native builds are
unavailable in encrypted vaults even while unlocked; no plaintext mirror or
encryption material is provided.

## Usage

Open Build and compiler. Select a language profile or **All languages** and
choose the active project or vault scope. Choose the installed executable,
enter a JSON argument array, select its output parser, and **Save and approve**.
Use **Build** to start a new identified run.

Cargo supports `["check", "--message-format=json"]` with Cargo JSON.
GCC/Clang-style `file:line:column: severity: message` output uses Unix;
Microsoft compiler `file(line,column): severity code: message` uses MSVC.
Arguments are passed directly without implicit shell expansion. `%FILE%`
selects the current file relative to the approved working directory.

When edits are unsaved, **Save all and build** uses the ordinary save/conflict
barrier. **Run on saved files** explicitly ignores editor drafts without
overwriting them. Diagnostics from saved files are not placed on an unsaved
document. A save conflict prevents the build.

Output streams stdout and stderr separately. Each result names its build run,
project, source file, and captured source version. Failed exits remain failures.
Filter Problems by severity or text, and select a current result to navigate.
**Cancel** terminates the entire child process group, including descendants.

### Test results

To see test results, configure the test command as the build command and run
it with **Build**. Examples of executable and arguments:

| Runner | Executable | Arguments |
| --- | --- | --- |
| cargo test | `cargo` | `["test"]` |
| go test | `go` | `["test", "./..."]` |
| pytest | `pytest` | `[]` |
| Vitest | `npx` | `["vitest", "run"]` |
| Jest | `npx` | `["jest"]` |
| TAP 13 or 14 | `node` | `["--test", "--test-reporter=tap"]` |

Test reports are recognised with every output parser, so keep the parser that
fits the compiler output of the same command: Cargo JSON for
`["test", "--message-format=json"]`, Unix otherwise. Compiler diagnostics and
test failures of one run are both listed, test failures first.

Recognised reports are libtest text from `cargo test` (also with
`--nocapture`), `go test` plain, with `-v`, or with `-json`, pytest with its
default, `--tb=short`, or `--tb=native` tracebacks, the default reporters of
Vitest and Jest, and TAP from any producer.

Each failed test is one error in Problems, at the place the runner reported:
the panic line, the failing log line, or the innermost traceback entry or stack
frame in a file of the run. The message starts with the test name, followed by
the first lines of the failure. The rule is `test:cargo`, `test:go`,
`test:pytest`, `test:vitest`, `test:jest`, or `test:tap`, so typing `test:` in
the Problems filter shows only failed tests.

Every run adds a summary note such as
`Tests (cargo test): 42 passed, 2 failed, 1 skipped.` A failure that the runner
did not place in a file of the run, such as a Rust test that returns an error
or a failure inside a dependency, is still counted and is named in a second
note.

## Settings

Configurations are host-owned local metadata per vault, project, and language.
Automatic runs inherit the approved vault profile only for unconfigured projects;
a saved project profile, including a disabled one, overrides it.
Manual runs are the default; on-save builds require explicit approval. Builds
never consume a pretend unsaved snapshot or silently save a draft. Choose column
units to match compiler output and a timeout from 1 to 600 seconds. Vitest,
Jest, and Node.js TAP report columns in UTF-16 units; the other runners report
lines only.

Source and output limits match the shared Linter contract: 5,000 source files,
4 MiB per file, 64 MiB total, 8 MiB output, 64 KiB per line, and 1,000 diagnostics.
Failed tests count toward the 1,000 diagnostics, and a note says how many
problems did not fit. A test message keeps up to 200 characters of the test
name and six lines of the failure, 1,000 characters in all. The second note
names as many unplaced failures as fit and counts the rest.
There is no tool downloader or fallback command.

Test results have no settings of their own. `cargo test` columns are not used,
because libtest counts display cells. `go test` lists passed and skipped tests
only with `-v` or `-json`, so the summary of a plain run has failures and
package totals. A parent test that fails only through its subtests is not
counted on its own.

## Disable behavior

Disabling cancels all builds, clears derived diagnostics and output, including
test results, unregisters the view, and removes downloaded plugin code. Source,
generated build outputs, and existing project files are not removed. The plugin
stores nothing itself. **Delete saved data** also removes the saved command
approval.

## Troubleshooting

Check the executable, JSON arguments, working directory, output parser, and
column units. Updated executable bytes require approval again. Missing tools,
invalid output, nonzero exits, timeouts, and limits remain visible. If files
change during a run, stale diagnostics are discarded; run again after saving.

No test summary means the output had no recognised report. Use the runner's
default reporter, or TAP for Node.js (`--test-reporter=tap`), and a command that
exits: `vitest run` instead of watch mode. A run that is cancelled or times out
has no results.

A failed test that is named in a note but missing from Problems had no location
in a file of the run. pytest with `--tb=no` or `--tb=line` and Rust tests that
return an error print none. A summary that says the run ended before its final
summary means the runner stopped early or its output passed the output limit;
the counts then cover only what was printed.
