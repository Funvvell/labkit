import type { Project } from "./domain";

/** Direct children of a project/stage, oldest first. */
export function stageChildren(projects: Project[], parentId: string): Project[] {
  return projects
    .filter((project) => project.parent === parentId)
    .sort((a, b) => (a.created || "").localeCompare(b.created || "") || a.title.localeCompare(b.title));
}

/** Ancestors from the outermost project down to the current project's parent. */
export function projectTrail(projects: Project[], project: Project): Project[] {
  const byId = new Map(projects.map((item) => [item.id, item]));
  const trail: Project[] = [];
  const seen = new Set<string>([project.id]);
  let cursor = project.parent ? byId.get(project.parent) : undefined;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    trail.unshift(cursor);
    cursor = cursor.parent ? byId.get(cursor.parent) : undefined;
  }
  return trail;
}

/** Flattened stage descendants for counts and keyboard navigation. */
export function stageDescendants(projects: Project[], parentId: string): Project[] {
  const result: Project[] = [];
  const walk = (id: string) => {
    for (const child of stageChildren(projects, id)) {
      result.push(child);
      walk(child.id);
    }
  };
  walk(parentId);
  return result;
}
