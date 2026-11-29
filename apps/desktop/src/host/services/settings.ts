import { ipc } from "./ipc";
import type { AppConfig } from "../../lib/types";
const defaults: AppConfig = { theme: "system", density: "comfortable", sidebar: "expanded", vaultPath: "", scanOnOpen: true };
export class SettingsService {
  async read(): Promise<AppConfig> { const config = await ipc.invoke<Partial<AppConfig> & { lastVaultPath?: string }>("config_read"); return { ...defaults, ...config, vaultPath: config.vaultPath ?? config.lastVaultPath ?? "" }; }
  write(config: Partial<AppConfig>) { return ipc.invoke<AppConfig>("config_write", { config: { ...config } }); }
}
export const settingsService = new SettingsService();
