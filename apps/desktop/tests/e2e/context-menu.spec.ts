import { expect, test } from "@playwright/test";

async function createVault(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.locator(".prow")).toHaveCount(3);
}

test("project context menu opens edit and supports keyboard close", async ({ page }) => {
  await createVault(page);
  const row = page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" });
  await row.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(row).toBeFocused();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "编辑课题" }).click();
  await expect(page).toHaveURL(/#\/project\/p_liver\?tab=edit/);
});

test("record context menu binds the right-clicked row and opens edit deep link", async ({ page }) => {
  await createVault(page);
  await page.goto("/#/records/note");
  const rows = page.locator(".listrow");
  await expect(rows).toHaveCount(3);
  await rows.nth(1).click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.getByRole("menuitem", { name: "编辑记录", exact: true }).click();
  await expect(page).toHaveURL(/#\/records\/note\?sel=.*&edit=1/);
  await expect(page.locator(".cm-content")).toBeVisible();
});

test("dirty editor navigation from a context menu is blocked", async ({ page }) => {
  await createVault(page);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("tab", { name: "编辑", exact: true }).click();
  const editor = page.locator(".cm-content");
  await expect(editor).toBeVisible();
  const source = await editor.innerText();
  await editor.fill(`${source}\n<!-- dirty-context-navigation -->\n`);
  await page.locator(".detail-title-row").click({ button: "right" });
  await page.getByRole("menuitem", { name: "打开课题", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "离开前保存修改？" })).toBeVisible();
  await expect(page).toHaveURL(/#\/project\/p_liver\?tab=edit/);
  await expect(editor).toContainText("dirty-context-navigation");
  await page.getByRole("button", { name: "继续编辑" }).click();
  await expect(page.getByRole("dialog", { name: "离开前保存修改？" })).toHaveCount(0);
});

test("duplicate record IDs fail loading instead of selecting a decoy", async ({ page }) => {
  await createVault(page);
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!) as { files: Record<string, string> };
    const source = Object.entries(state.files).find(([path]) => /\/projects\/liver\/records\/.*-note\.md$/.test(path))?.[1] ?? "";
    state.files["/projects/cohort/records/decoy.md"] = source.replace(/^project: p_liver$/m, "project: p_cohort").replace(/^title: .+$/m, 'title: "DECOY"');
    localStorage.setItem("labkit.mock.vault.v1", JSON.stringify(state));
  });
  await page.goto("/#/records/note");
  await expect(page.getByText(/记录 ID 重复.*r_liver/)).toBeVisible();
  await expect(page.getByText("DECOY", { exact: true })).toHaveCount(0);
});

test("duplicate task IDs stay bound to their project when selected and toggled", async ({ page }) => {
  await createVault(page);
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!) as { files: Record<string, string> };
    const path = "/projects/cohort/tasks.md";
    state.files[path] = state.files[path].replace(/^- \[ \] .*\^t_cohort$/m, "- [ ] DECOY TASK ^t_liver");
    localStorage.setItem("labkit.mock.vault.v1", JSON.stringify(state));
  });
  await page.goto("/#/records/tasks");
  const decoy = page.locator(".listrow").filter({ hasText: "DECOY TASK" });
  await decoy.click();
  await expect(page).toHaveURL(/sel=t_liver&project=p_cohort/);
  await expect(page.locator(".rec-detail").getByRole("heading", { name: "DECOY TASK" })).toBeVisible();
  await decoy.click({ button: "right" });
  await page.getByRole("menuitem", { name: "标记为完成" }).click();
  await expect(page.getByText("已完成，点击重新打开")).toBeVisible();
  const tasks = await page.evaluate(() => {
    const files = JSON.parse(localStorage.getItem("labkit.mock.vault.v1")!).files as Record<string, string>;
    return { liver: files["/projects/liver/tasks.md"], cohort: files["/projects/cohort/tasks.md"] };
  });
  expect(tasks.cohort).toContain("- [x] DECOY TASK");
  expect(tasks.liver).toContain("- [ ] 核对小鼠肝损伤");
});

test("task and file menus expose real actions without browser reveal", async ({ page }) => {
  await createVault(page);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("tab", { name: /任务/ }).click();
  const task = page.locator(".checkrow").first();
  await task.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.getByRole("menuitem", { name: /完成|重新打开/ }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.goto("/#/files?root=self&path=projects/liver/data");
  const file = page.locator(".tree-row").filter({ hasText: "ct-values.csv" });
  await file.click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /在文件管理器中显示/ })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "复制相对路径" })).toBeVisible();
});
