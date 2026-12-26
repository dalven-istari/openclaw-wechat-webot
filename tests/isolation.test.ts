import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(import.meta.dirname, "..");
const EXCLUDED_DIRS = new Set(["node_modules", ".git", "dist"]);

// Construct forbidden tokens via concatenation so this test never self-matches.
const FORBIDDEN_TOKENS: string[] = [
  ["wechat", "webot", "service"].join("-"),
  ["wechat", "webot", "relay"].join("-"),
  ["wechat", "webot", "admin"].join("-"),
  ["wechat", "webot", "slim", "client"].join("-"),
  ["wechat", "webot", "deployment"].join("-"),
  ["wechat", "webot", "portal"].join("-"),
  ["wechat", "webot", "dashboard"].join("-"),
  ["wechat", "webot", "tests"].join("-"),
  ["inner", "api"].join(""),
  ["admin", "api"].join(""),
  ["matrix", "wechat"].join("."),
  ["wechatwebot", "dev"].join("."),
  ["webot", "localhost"].join("."),
  ["code", "qiming", "cloud"].join("."),
  ["MANAGED", "API", "KEY"].join("_"),
  ["X", "Webot", "Cloud", "Call"].join("-"),
  ["webot", "message", "store"].join("-"),
  ["SQL", "Cipher"].join(""),
  ["", "Users", "mickemin"].join("/"),
];

function collectFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (EXCLUDED_DIRS.has(entry)) {
      continue;
    }
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      collectFiles(fullPath, out);
    } else if (stat.isFile()) {
      out.push(fullPath);
    }
  }
  return out;
}

describe("third-party isolation guard", () => {
  it("contains zero forbidden internal identifiers across the entire repository", () => {
    const files = collectFiles(REPO_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, "utf8").toLowerCase();
      for (const token of FORBIDDEN_TOKENS) {
        if (content.includes(token.toLowerCase())) {
          violations.push(`${relative(REPO_ROOT, file)} matched forbidden token`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
