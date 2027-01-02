import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Exercise the real module with an explicit allowlist. Unknown imports, database
// calls and outbound effects fail the test instead of falling through to an SDK.
export function isolatedModule<T>(file: string, dependencies: Record<string, unknown>): T {
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(js, { exports, URLSearchParams, Date, Error, console, process: { env: {} },
    require: (id: string) => {
      if (!Object.hasOwn(dependencies, id)) throw new Error("Unexpected module " + id);
      return dependencies[id];
    },
  }, { filename: file });
  return exports as T;
}
