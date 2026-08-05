import { expect, test } from "@playwright/test";

test("student registration enters learn and cannot access teacher data", async ({
  page,
}) => {
  const username = `student-${Date.now()}`;
  await page.goto("/enter");
  await page.getByRole("button", { name: "注册", exact: true }).first().click();
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("显示名称").fill("注册学生");
  await page.getByLabel("密码", { exact: true }).fill("student-password");
  await page.getByLabel("确认密码").fill("student-password");
  await page.getByRole("button", { name: "注册并进入" }).click();

  await expect(page).toHaveURL(/\/learn$/);
  const rosterResponse = await page.request.get("/api/roster");
  expect(rosterResponse.status()).toBe(403);
});
