import { expect, test } from "@playwright/test";

async function createVault(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.getByRole("heading", { name: "课题", exact: true })).toBeVisible();
  await expect(page.locator(".prow")).toHaveCount(3);
}

test("board moves a project and roadmap lays out spans and milestones", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await createVault(page);

  await page.getByRole("button", { name: "看板" }).click();
  await expect(page.locator(".board-col")).toHaveCount(4);
  await expect(page.locator(".board-card")).toHaveCount(3);
  const card = page.locator(".board-card").filter({ hasText: "小鼠肝损伤模型" });
  await card.getByRole("combobox", { name: /移动/ }).selectOption("done");
  await expect(page.locator(".board-col").nth(3).locator(".board-card").filter({ hasText: "小鼠肝损伤模型" })).toBeVisible();

  await page.getByRole("button", { name: "路线图" }).click();
  await expect(page.locator(".roadmap-row")).toHaveCount(3);
  await expect(page.locator(".roadmap-bar").first()).toBeVisible();
  await expect(page.locator(".roadmap-ms").first()).toBeVisible();
  await expect(page.locator(".roadmap-today")).toBeVisible();
  expect(errors).toEqual([]);
});

test("close-out writes a retrospective and marks the project done", async ({ page }) => {
  await createVault(page);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("button", { name: "结题" }).click();
  const dialog = page.getByRole("dialog", { name: "结题复盘" });
  await expect(dialog).toBeVisible();
  await page.getByLabel("结论").fill("模型建立成功，纤维化评分可复现。");
  await page.getByLabel("未完成与遗留").fill("补做 12 周取样。");
  await page.getByRole("button", { name: "确认结题" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".detail-title-row")).toContainText("已完成");
  await expect(page.locator(".retro-card")).toContainText("模型建立成功，纤维化评分可复现。");
  await expect(page.locator(".retro-card")).toContainText("补做 12 周取样。");
});
