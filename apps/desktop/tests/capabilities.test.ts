import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const capability = JSON.parse(readFileSync(resolve(process.cwd(), "src-tauri/capabilities/default.json"), "utf8")) as {
  windows: string[];
  permissions: string[];
};

describe("desktop window capability", () => {
  it("grants the three custom title bar controls on the main window", () => {
    expect(capability.windows).toContain("main");
    expect(capability.permissions).toEqual(expect.arrayContaining([
      "core:window:allow-close",
      "core:window:allow-minimize",
      "core:window:allow-unminimize",
      "core:window:allow-toggle-maximize"
    ]));
  });

  it("keeps native dialog and long path support in the Windows manifest", () => {
    const manifest = readFileSync(resolve(process.cwd(), "src-tauri/windows-manifest.xml"), "utf8");
    expect(manifest).toContain("Microsoft.Windows.Common-Controls");
    expect(manifest).toContain("longPathAware");
  });
});
