import { expect, test } from "@playwright/test";

async function createVault(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.getByRole("heading", { name: "课题", exact: true })).toBeVisible();
  await expect(page.locator(".prow")).toHaveCount(3);
}

test("core loop: command → project → record → autosave → task", async ({ page }) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("request", (request) => { if (!request.url().startsWith("http://127.0.0.1:5173") && !request.url().startsWith("data:")) external.push(request.url()); });
  await createVault(page);
  await page.keyboard.press("Control+k");
  await page.getByRole("textbox", { name: "搜索命令" }).fill("小鼠");
  await expect(page.locator(".p-row")).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/project\/p_liver/);
  await page.getByRole("button", { name: "新建记录", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "新建" });
  await expect(dialog.getByRole("tab", { name: "记录" })).toHaveAttribute("aria-selected", "true");
  await dialog.locator("input").first().fill("E2E 观察记录");
  await dialog.getByRole("button", { name: "创建", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("tab", { name: /^记录/ }).click();
  await expect(page.getByText("E2E 观察记录", { exact: true })).toBeVisible();
  await page.getByText("E2E 观察记录", { exact: true }).click();
  await page.getByRole("button", { name: "编辑记录" }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  const source = await page.evaluate(() => {
    const files = JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!).files as Record<string, string>;
    return Object.entries(files).find(([path, text]) => path.includes("/records/") && text.includes("E2E 观察记录"))?.[1] ?? "";
  });
  await page.locator(".cm-content").fill(`${source}\n<!-- e2e-saved -->\n`);
  await expect(page.locator(".save-state")).toContainText("已保存", { timeout: 5000 });
  const files = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!).files) as string[]);
  expect(files.some((text) => text.includes("<!-- e2e-saved -->"))).toBe(true);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+2");
  await expect(page).toHaveURL(/#\/records\/tasks/);
  await page.getByRole("button", { name: /标记为已完成/ }).click();
  await expect(page.getByText(/已完成，点击重新打开/)).toBeVisible();
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

test("conflict offers three real actions and keep-mine performs a second CAS", async ({ page }) => {
  await createVault(page);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("tab", { name: "编辑", exact: true }).click();
  await expect(page.locator(".cm-content")).toBeVisible();
  const source = await page.evaluate(() => JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!).files["/projects/liver/project.md"] as string);
  await page.locator(".cm-content").fill(`${source}\n<!-- mine -->\n`);
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!);
    state.files["/projects/liver/project.md"] += "\n<!-- external -->\n";
    localStorage.setItem("labkit.mock.vault.v1", JSON.stringify(state));
  });
  await expect(page.getByText("文件已在外部修改")).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole("button", { name: "载入磁盘版本" })).toBeVisible();
  await expect(page.getByRole("button", { name: "另存副本" })).toBeVisible();
  await page.getByRole("button", { name: "保留我的（二次校验）" }).click();
  await expect(page.locator(".save-state")).toContainText("已用最新磁盘版本校验后保存", { timeout: 5000 });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!).files["/projects/liver/project.md"] as string);
  expect(saved).toContain("<!-- mine -->");
  expect(saved).not.toContain("<!-- external -->");
  expect(saved).toContain("customNested:");
});

test("unsaved leave is blocked until an explicit choice", async ({ page }) => {
  await createVault(page);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("tab", { name: "编辑", exact: true }).click();
  const source = await page.locator(".cm-content").innerText();
  await page.locator(".cm-content").fill(`${source}\n<!-- unsaved -->\n`);
  await page.getByRole("link", { name: "课题总览", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "离开前保存修改？" })).toBeVisible();
  await page.getByRole("button", { name: "继续编辑" }).click();
  await expect(page).toHaveURL(/#\/project\/p_liver/);
});
