import { parsePluginManifest, type DenotePlugin } from "@denote/plugin-sdk";
import manifestJson from "../plugin.json";
import { parseBuildOutput } from "./buildOutput";

const plugin: DenotePlugin = {
  manifest: parsePluginManifest(manifestJson),
  activate(context) {
    const tooling = context.capabilities.tooling;
    const sidebar = context.capabilities.sidebar;
    if (!tooling || !sidebar) throw new Error("Build and compiler requires Tooling and Sidebar permissions.");
    const id = `${context.pluginId}.tools`;
    context.subscriptions.add(tooling.register({
      id, title: "Build and compiler", kind: "build", formats: ["unix", "msvc", "cargo-json"],
      parse: parseBuildOutput,
    }));
    context.subscriptions.add(sidebar.register({ id, title: "Build and compiler", content: "" }));
  },
};

export default plugin;
