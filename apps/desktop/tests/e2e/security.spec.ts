import { expect, test } from "@playwright/test";

test("record preview strips active HTML and confirms external links", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.locator(".prow")).toHaveCount(3);
  await page.locator(".prow").filter({ hasText: "小鼠肝损伤模型" }).click();
  await page.getByRole("button", { name: "新建记录", exact: true }).click();
  await page.getByPlaceholder("记录标题").fill("安全预览测试");
  await page.getByPlaceholder("可选").fill('<img src=x onerror="window.__pwned=1"> [外部文档](https://example.com)');
  await page.getByRole("button", { name: "创建", exact: true }).click();
  await page.getByRole("dialog", { name: "新建" }).waitFor({ state: "detached" });
  await page.getByRole("tab", { name: /记录/ }).click();
  await page.getByText("安全预览测试", { exact: true }).click();
  await expect(page.getByRole("link", { name: "外部文档" })).toBeVisible();
  expect(await page.evaluate(() => (window as Window & { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(page.locator(".markdown-preview script")).toHaveCount(0);
  await expect(page.locator(".markdown-preview [onerror]")).toHaveCount(0);
  let dialogMessage = "";
  page.on("dialog", async (dialog) => {
    dialogMessage = dialog.message();
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "外部文档" }).click();
  await expect.poll(() => dialogMessage).toContain("https://example.com");
  await expect(page).toHaveURL(/#\/records\/note\?sel=/);
});
