import fs from "node:fs/promises";
import path from "node:path";

const dir = process.env.PROMPTS_DIR || path.join(process.cwd(), "prompts");
const cache = new Map<string, string>();

export async function prompt(name: string): Promise<string> {
  if (cache.has(name)) return cache.get(name)!;
  try {
    const text = await fs.readFile(path.join(dir, `${name}.md`), "utf8");
    cache.set(name, text);
    return text;
  } catch {
    return "";
  }
}

export function promptDir(): string {
  return dir;
}
