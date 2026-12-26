import type { PluginToolDocument, PluginToolParseRequest } from "@denote/plugin-sdk";
import type { SourceFrame } from "./testRun";

export type DocumentResolver = (frame: SourceFrame) => PluginToolDocument | null;

/**
 * Maps a reported path to a captured document with the rules the SDK applies to compiler
 * diagnostics: backslashes become slashes, a leading `./` is dropped, and the path is tried as
 * written (the host already rewrites absolute vault paths to vault-relative ones) and then
 * below the build root. A `file://` prefix from JavaScript stack frames is dropped as well.
 * Only captured documents are ever returned.
 */
export function documentResolver(request: Pick<PluginToolParseRequest, "scope" | "documents">): DocumentResolver {
  const versions = new Map(request.documents.map((document) => [document.path, document.version]));
  const root = request.scope.rootPath;
  const find = (path: string): PluginToolDocument | null => {
    for (const candidate of root ? [path, `${root}/${path}`] : [path]) {
      const version = versions.get(candidate);
      if (version !== undefined) return { path: candidate, version };
    }
    return null;
  };
  return ({ path, directories = [] }) => {
    const reported = path.replace(/\\/g, "/").replace(/^file:\/\//, "").replace(/^\.\//, "");
    for (const directory of directories) {
      const found = find(`${directory}/${reported}`);
      if (found) return found;
    }
    return find(reported);
  };
}
