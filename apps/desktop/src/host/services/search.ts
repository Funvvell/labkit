import type { Project, RecordItem } from "../../lib/domain";
import { matchesQuery } from "../../lib/utils";
import { indexService } from "./index";
import { projectService } from "./project";
import { recordService } from "./record";

export interface SearchResults { projects: Project[]; records: RecordItem[]; files: Awaited<ReturnType<typeof indexService.searchFiles>>; indexOffline: boolean; }
export class SearchService {
  async search(query: string): Promise<SearchResults> {
    if (!query.trim()) return { projects: [], records: [], files: [], indexOffline: false };
    const [projects, records] = await Promise.all([projectService.list(), recordService.list()]);
    const local = {
      projects: projects.filter((item) => matchesQuery(`${item.title} ${item.owner} ${item.tags.join(" ")}`, query)).slice(0, 6),
      records: records.filter((item) => matchesQuery(`${item.title} ${item.body} ${item.tags.join(" ")}`, query)).slice(0, 6),
    };
    try { return { ...local, files: (await indexService.searchFiles(query)).slice(0, 6), indexOffline: false }; }
    catch { return { ...local, files: [], indexOffline: true }; }
  }
}
export const searchService = new SearchService();
