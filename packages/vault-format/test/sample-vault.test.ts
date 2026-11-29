import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseProject, parseRecord, parseTasks } from "../src/index";

const vault = resolve(process.cwd(), "../../examples/sample-vault");
const projects = resolve(vault, "projects");

describe("bundled sample vault", () => {
  it("parses every project, task file, and record with the shipped format", () => {
    const folders = readdirSync(projects, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    expect(folders).toHaveLength(3);
    for (const folder of folders) {
      const dir = resolve(projects, folder.name);
      const project = parseProject(readFileSync(resolve(dir, "project.md"), "utf8"));
      const tasks = parseTasks(readFileSync(resolve(dir, "tasks.md"), "utf8"));
      expect(project.data.id).toMatch(/^p_[A-Za-z0-9]+$/);
      expect(tasks.data.every((task) => /^t_[A-Za-z0-9]+$/.test(task.id))).toBe(true);
      const recordsDir = resolve(dir, "records");
      const records = existsSync(recordsDir)
        ? readdirSync(recordsDir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        : [];
      for (const record of records) {
        const parsed = parseRecord(readFileSync(resolve(recordsDir, record.name), "utf8"));
        expect(parsed.data.project).toBe(project.data.id);
      }
    }
  });
});
