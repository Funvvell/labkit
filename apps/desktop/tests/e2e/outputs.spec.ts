import { expect, test } from "@playwright/test";

async function createVault(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.locator(".prow")).toHaveCount(3);
}

test("sample result records appear as grouped outputs and open CSV preview", async ({ page }) => {
  await createVault(page);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("tab", { name: /产出/ }).click();
  await expect(page.getByText("ct-values", { exact: true })).toBeVisible();
  await expect(page.getByText("来自记录：第 8 周纤维化统计 · 草稿", { exact: true })).toBeVisible();
  await page.getByText("ct-values", { exact: true }).click();
  await expect(page).toHaveURL(/#\/files\?root=self&path=projects%2Fliver%2Fdata%2Fct-values\.csv/);
  await expect(page.getByRole("columnheader", { name: "sample" })).toBeVisible();
});

test("directory picker keeps manual path fallback in browser mock", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "选择目录", exact: true }).click();
  await expect(page.getByText("浏览器预览请手动输入路径", { exact: true })).toBeVisible();
  await createVault(page);
  await page.goto("/#/files");
  await page.getByRole("button", { name: "数据根", exact: true }).click();
  await page.getByRole("button", { name: "选择目录", exact: true }).click();
  await expect(page.getByText("浏览器预览请手动输入路径", { exact: true })).toBeVisible();
});
