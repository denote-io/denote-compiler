# Build and compiler

Stream approved local builds and navigate compiler diagnostics tied to their source and run.

It also reads test reports in the same output (cargo test, go test, pytest,
Vitest, Jest, and TAP) and lists failed tests as problems.

This is an optional [Denote](https://github.com/denote-io/denote) plugin. Its
user guide is [guide.md](guide.md); Denote shows the same guide in
**Settings → Plugins**.

## Install

Enable **Build and compiler** from **Settings → Plugins** in Denote. Denote
downloads the release archive pinned in its built-in catalog, verifies its size
and SHA-256 digest, and only then loads the plugin in an isolated worker.

## Development

Use the Node.js version in `.node-version`.

```bash
npm ci
npm run typecheck
npm test
npm run check     # manifest, guide, and import boundaries
npm run package   # build, verify, and write .plugin-artifacts/denote.compiler-<version>.tgz
```

`npm run dev` rebuilds `.plugin-dev/denote.compiler.tgz` on every change. Load it
in Denote Development from **Settings → Plugins → Load local plugin archive**.
Disable the local plugin before loading rebuilt bytes with the same ID.

The build uses the [Denote plugin SDK](https://github.com/denote-io/denote-plugin-sdk)
and its `denote-plugin` command. It produces a single self-contained worker
bundle and a reproducible archive with fixed file modes, no timestamps, and LF
text. The pinned Vite and Rolldown versions keep archive bytes stable.

## How it works

The host runs the approved command and passes its output to the parser this
plugin registers. `src/index.ts` registers it, and `src/buildOutput.ts` merges
two sources of problems:

- Compiler diagnostics come from the SDK parser for the selected format (Unix,
  MSVC, or Cargo JSON), unchanged.
- Test failures come from the runner parsers, which act only when the output
  carries a runner's signature: `src/cargoTest.ts`, `src/goTest.ts`,
  `src/pytest.ts`, `src/vitest.ts`, `src/jest.ts`, and `src/tap.ts`.

`src/testRun.ts` holds the shared model. `src/documents.ts` maps a reported path
to a captured document with the rules the SDK applies to compiler diagnostics.
`src/testReport.ts` turns a run into problems (rule `test:<runner>`) and
notices. Test failures are listed first, duplicates are dropped, and the list is
capped at 1,000 problems. A failure without a location in the run's files is
counted and named in a notice. All of it is pure and tested with synthetic
output in `tests/`.

## Not yet possible

These parts of test support need host surfaces that plugin API 1 does not have:

- **A test explorer tree.** The sidebar view is plain text and a tooling result
  holds only problems and notices. It needs a tree view surface, or a test
  result type in the tooling contract that carries passed and skipped tests.
- **Re-running a single test.** The host runs only the approved command with its
  saved arguments, and a plugin cannot start a process or change them. It needs
  a way to run an approved command with a test filter argument.
- **Debugging a test.** There is no debugger capability. It needs a debug
  adapter surface that starts a test under a debugger and reports breakpoints
  and stack frames.

## Release

Published versions are immutable. To release a change:

1. Bump `version` in both `plugin.json` and `package.json`.
2. Merge to `main` with CI passing.
3. Run the **Release** workflow. It builds, verifies, and publishes
   `denote.compiler-<version>.tgz` as the `v<version>` release asset.
4. Update the plugin's entry in Denote's catalog to the new release so the
   application offers it.

## History

This plugin was developed in `plugins/compiler` of
[denote-io/denote](https://github.com/denote-io/denote), whose history for
this directory is preserved here. `releases.json` records every version
published from that repository, with its source commit there, original asset
URL, size, and SHA-256 digest.

[v0.1.1](https://github.com/denote-io/denote-compiler/releases/tag/v0.1.1) republishes the identical archive Denote
already offers (`259420e83582ba0b8d4992f0014243cfc34abbb0ba86cd5d88c44138a130401d`, 19142 bytes),
built from source commit `75937a627d157f7698703485a5cb686cab9bb576` in
denote-io/denote. The source of that version is unchanged from that commit.

CI rebuilds the current version and checks it matches the published archive byte for
byte, so a source change cannot ship without a version bump.

## License

[MIT](LICENSE)
