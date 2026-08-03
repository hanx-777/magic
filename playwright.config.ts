import { defineConfig, devices } from '@playwright/test';
import os from 'os';
import path from 'path';

const e2eDbPath =
  process.env.MAGIC_E2E_DB_PATH ??
  path.join(os.tmpdir(), `openmagic-e2e-${Date.now()}-${process.pid}`, 'magic.db');
const e2eContentDir =
  process.env.MAGIC_E2E_CONTENT_DIR ?? path.join(process.cwd(), 'content', 'knowledge-points');
const browserExecutablePath = process.env.PLAYWRIGHT_BROWSER_EXECUTABLE_PATH;

process.env.MAGIC_DB_PATH = e2eDbPath;
process.env.MAGIC_CONTENT_DIR = e2eContentDir;
process.env.TEACHER_CODE = '';
process.env.CLASS_CODE = '';
process.env.ACCESS_CODE = '';
process.env.SESSION_SECRET = 'e2e-secret';

export default defineConfig({
  testDir: './e2e/tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? 'html' : 'list',
  use: {
    baseURL: 'http://localhost:3002',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(browserExecutablePath ? { launchOptions: { executablePath: browserExecutablePath } } : {}),
      },
    },
  ],
  webServer: {
    command: process.env.CI ? 'pnpm build && pnpm start' : 'pnpm dev',
    url: 'http://localhost:3002',
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: '3002',
      MAGIC_DB_PATH: e2eDbPath,
      MAGIC_CONTENT_DIR: e2eContentDir,
      TEACHER_CODE: '',
      CLASS_CODE: '',
      ACCESS_CODE: '',
      SESSION_SECRET: 'e2e-secret',
    },
  },
});
