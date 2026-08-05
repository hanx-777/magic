import { test, expect } from "@playwright/test";
import { loginAsTeacher } from "../helpers/auth";

const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 1024, height: 768 },
  { name: "mobile", width: 390, height: 844 },
] as const;

test.describe("lecture and execution-flow layout", () => {
  test.describe.configure({ mode: "serial" });

  for (const viewport of viewports) {
    test(`${viewport.name} keeps lecture content unobstructed`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await loginAsTeacher(page);
      await page.goto("/learn/binary-search");

      await expect(page.getByText("模块 1/4 · 流程拆解")).toBeVisible();
      const flow = page.getByTestId("kp-flow-module");
      for (let step = 0; step < 7; step += 1) {
        await flow.getByRole("button", { name: /下一步/ }).click();
      }
      await expect(flow.locator('[data-edge-id="e8"]')).toBeVisible();
      await expect(flow.locator('[data-edge-id="e9"]')).toBeVisible();
      await expect(flow.locator('[data-edge-id="e8"]')).toHaveAttribute(
        "d",
        / C /,
      );
      await expect(flow.locator('[data-edge-id="e9"]')).toHaveAttribute(
        "d",
        / C /,
      );

      await page.getByRole("button", { name: "展开全部模块" }).click();
      await page.getByRole("button", { name: "讲解", exact: true }).click();

      const slide = page.getByTestId("lecture-slide");
      await expect(slide).toBeVisible();
      await expect(slide.getByTestId("lecture-caption")).toHaveCount(0);

      const dimensions = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      }));
      expect(dimensions.documentWidth).toBeLessThanOrEqual(
        dimensions.viewportWidth,
      );
    });

    test(`${viewport.name} keeps same-level flow edges outside nodes`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await loginAsTeacher(page);
      await page.goto("/learn/two-stack-queue");

      const flow = page.getByTestId("kp-flow-module");
      await expect(page.getByText("模块 1/4 · 流程拆解")).toBeVisible();
      for (let step = 0; step < 5; step += 1) {
        await flow.getByRole("button", { name: /下一步/ }).click();
      }
      await expect(flow.locator('[data-edge-id="e5"]')).toBeVisible();
      await expect(flow.locator('[data-edge-kind="same-level"]')).toHaveCount(
        1,
      );
      await expect(flow.locator('[data-edge-id="e5"]')).toHaveAttribute(
        "d",
        / C /,
      );

      const dimensions = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      }));
      expect(dimensions.documentWidth).toBeLessThanOrEqual(
        dimensions.viewportWidth,
      );
    });
  }
});
