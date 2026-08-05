import type { Page } from "@playwright/test";

export async function loginAsTeacher(page: Page): Promise<void> {
  const credentials = {
    username: "e2e-teacher",
    password: "e2e-teacher-password",
    remember: false,
  };
  let response = await page.request.post("/api/auth/login", {
    data: credentials,
  });
  if (!response.ok()) {
    response = await page.request.post("/api/auth/register", {
      data: {
        ...credentials,
        passwordConfirmation: credentials.password,
        role: "teacher",
      },
    });
  }
  if (!response.ok()) {
    throw new Error(
      `E2E teacher login failed: ${response.status()} ${await response.text()}`,
    );
  }
}
