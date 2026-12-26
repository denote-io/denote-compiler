import { describe, expect, it, vi } from "vitest";
import { type PluginActivationContext, type PluginDisposable, type PluginToolingProvider } from "@denote/plugin-sdk";
import plugin from "../src";

function fakeHost(capabilities?: PluginActivationContext["capabilities"]) {
  const providers: PluginToolingProvider[] = [];
  const subscriptions: PluginDisposable[] = [];
  const dispose = vi.fn();
  const writes = vi.fn(async () => {});
  const context: PluginActivationContext = {
    pluginId: plugin.manifest.id, logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    storage: { get: async () => null, set: writes, delete: writes, clear: writes },
    settings: { getAll: async () => ({}) }, subscriptions: { add: (value) => subscriptions.push(value) },
    capabilities: capabilities ?? {
      tooling: { register: (provider) => { providers.push(provider); return { dispose }; } },
      sidebar: { register: () => ({ dispose }) },
    },
  };
  return { context, providers, subscriptions, dispose, writes };
}

describe("optional compiler package", () => {
  it("registers an independent build parser without starting tools or importing Linter", async () => {
    const { context, providers, subscriptions, dispose, writes } = fakeHost();
    await plugin.activate(context);
    expect(providers[0].kind).toBe("build");
    expect(providers[0].formats).toEqual(["unix", "msvc", "cargo-json"]);
    const result = await providers[0].parse({ runId: "synthetic-build", scope: { projectId: null, rootPath: "" },
      format: "msvc", stdout: "", stderr: "example.cpp(2,3): error C1000: Example error.\n",
      documents: [{ path: "example.cpp", version: "synthetic-version" }] });
    expect(result).toMatchObject({ runId: "synthetic-build", diagnostics: [{ severity: "error", rule: "C1000" }] });
    expect(result.diagnostics[0].fix).toBeUndefined();
    expect(writes).not.toHaveBeenCalled();
    await Promise.all(subscriptions.map((subscription) => subscription.dispose()));
    expect(dispose).toHaveBeenCalledTimes(2);
  });

  it("reports test results through the registered parser", async () => {
    const { context, providers, writes } = fakeHost();
    await plugin.activate(context);
    const result = await providers[0].parse({ runId: "synthetic-tests", scope: { projectId: null, rootPath: "" },
      format: "unix", stderr: "",
      stdout: "TAP version 13\n1..2\nok 1 - adds rows\nnot ok 2 - totals rows\n  ---\n  at: test/ledger.js:9:5\n  ...\n",
      documents: [{ path: "test/ledger.js", version: "synthetic-version" }] });
    expect(result).toEqual({
      runId: "synthetic-tests",
      diagnostics: [{
        path: "test/ledger.js", version: "synthetic-version",
        range: { start: { line: 8, character: 4 }, end: { line: 8, character: 4 } },
        severity: "error", message: "totals rows", rule: "test:tap",
      }],
      notices: ["Tests (TAP): 1 passed, 1 failed."],
    });
    expect(writes).not.toHaveBeenCalled();
  });

  it("refuses to activate without its permissions", async () => {
    const { context } = fakeHost({});
    await expect((async () => plugin.activate(context))()).rejects.toThrow(
      "Build and compiler requires Tooling and Sidebar permissions.",
    );
  });
});
