import { posix as path } from "node:path";

export const CPP_EXTENSIONS = [".c", ".cc", ".cpp", ".cxx", ".h", ".hh", ".hpp", ".hxx", ".inl", ".ipp", ".ixx", ".cppm"];
export const CPP_ANGLED = "cpp-angle:";
export const CPP_EXTS = new Set(CPP_EXTENSIONS);
export const UNREAL_DEPENDENCY = "unreal-module:";

export function isGeneratedCppHeader(file: string): boolean {
  return file.toLowerCase().endsWith(".generated.h");
}

export function unrealModuleName(file: string): string | null {
  const dir = path.dirname(file);
  const name = path.basename(dir);
  // Unreal's build rules live in a project or plugin's Source tree.
  return /(?:^|\/)Source\//i.test(dir) && path.basename(file).toLowerCase() === `${name.toLowerCase()}.build.cs`
    ? name : null;
}

export function buildCppIndex(files: ReadonlySet<string>, specsByFile: ReadonlyMap<string, string[]>) {
  const moduleDirs = new Set<string>();
  const dependencies = new Map<string, Set<string>>();
  const rules = new Map<string, string | null>();
  for (const file of files) {
    const name = unrealModuleName(file);
    if (!name) continue;
    const dir = path.dirname(file);
    moduleDirs.add(dir);
    dependencies.set(dir, new Set((specsByFile.get(file) ?? [])
      .filter((specifier) => specifier.startsWith(UNREAL_DEPENDENCY))
      .map((specifier) => specifier.slice(UNREAL_DEPENDENCY.length))));
    rules.set(name, rules.has(name) ? null : file);
  }

  const ownerByDir = new Map<string, string | null>();
  function moduleFor(file: string): string | null {
    const dir = path.dirname(file);
    if (ownerByDir.has(dir)) return ownerByDir.get(dir) ?? null;
    const owner = moduleDirs.has(dir) ? dir : dir === "." ? null : moduleFor(dir);
    ownerByDir.set(dir, owner);
    return owner;
  }

  const includes = new Map<string, string[]>();
  for (const file of files) {
    if (!CPP_EXTS.has(path.extname(file).toLowerCase())) continue;
    const owner = moduleFor(file);
    const relative = owner ? file.slice(owner.length + 1) : file;
    const publicDir = owner
      ? relative.match(/^(?:Public|Classes)\/(.+)$/)
      : relative.match(/(?:^|\/)include\/(.+)$/);
    if (!publicDir) continue;
    const names = [publicDir[1]];
    if (owner) names.push(`${path.basename(owner)}/${publicDir[1]}`);
    for (const name of names) {
      const candidates = includes.get(name) ?? [];
      candidates.push(file);
      includes.set(name, candidates);
    }
  }
  return { moduleFor, rules, includes, dependencies };
}
