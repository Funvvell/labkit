import { expect, test } from "@playwright/test";

test("computed styles match the corrected desktop baseline", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.locator(".prow")).toHaveCount(3);
  for (const width of [1440, 1321, 1320, 1180, 981, 980]) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => {
      const sidebar = document.querySelector(".sidebar")!;
      const pageEl = document.querySelector(".page")!;
      const search = document.querySelector(".tb-search")!;
      const button = document.querySelector(".page-actions .btn-primary")!;
      const pageStyle = getComputedStyle(pageEl);
      const buttonStyle = getComputedStyle(button);
      return { sidebar: sidebar.getBoundingClientRect().width, padding: pageStyle.paddingLeft, search: search.getBoundingClientRect().width, buttonHeight: button.getBoundingClientRect().height, buttonFont: buttonStyle.fontSize, overflow: document.querySelector(".main")!.scrollWidth - document.querySelector(".main")!.clientWidth };
    });
    expect(metrics.sidebar).toBe(width <= 980 ? 60 : 240);
    expect(metrics.padding).toBe(width <= 1320 ? "28px" : "36px");
    expect(metrics.search).toBe(300);
    expect(metrics.buttonHeight).toBe(30);
    expect(metrics.buttonFont).toBe("12.5px");
    expect(metrics.overflow).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 980, height: 900 });
  await page.goto("/#/records/tasks");
  await expect(page.locator(".ledger-body")).toHaveCSS("display", "block");
  await page.goto("/#/settings/appearance");
  await expect(page.locator(".set-nav")).toHaveCSS("flex-direction", "row");
  await page.goto("/#/specimen");
  const widths = await page.getByTestId("button-group").locator("button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().width));
  expect(new Set(widths).size).toBe(1);
  await page.keyboard.press("Control+k");
  await expect(page.locator(".palette")).toHaveCSS("margin-top", "108px");
  await expect(page.locator(".p-inputrow")).toHaveCSS("height", "44px");
  await expect(page.locator(".scrim")).toHaveCSS("backdrop-filter", "none");
});

test("theme density and sidebar persist through config and reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "创建资料库" }).click();
  await expect(page.locator(".prow")).toHaveCount(3);
  await page.goto("/#/settings/appearance");
  await page.getByRole("button", { name: "深色", exact: true }).click();
  await page.getByRole("button", { name: "紧凑", exact: true }).click();
  await page.getByRole("button", { name: "收起", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(page.locator(".sidebar")).toHaveCSS("width", "60px");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(page.locator(".sidebar")).toHaveCSS("width", "60px");
});
