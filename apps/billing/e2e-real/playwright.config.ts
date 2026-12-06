import { defineConfig, devices } from '@playwright/test'
import { fileURLToPath } from 'node:url'

/**
 * Playwright Test config for the *real* application (https://sysyah.local).
 *
 * This is deliberately separate from apps/billing/e2e (which drives an offline SPA on
 * localhost:5174 with a fake session). Here we authenticate against the live better-auth
 * backend and assert on real data.
 *
 * Constraints baked in:
 *  - workers: 1 — the app is a single local org with shared fiscal state; parallel
 *    writers would interleave. Read-only specs may be parallelised later per module.
 *  - timeouts are generous because POST /api/auth/sign-in/email takes ~20s (F-002).
 *  - trace/video/screenshot on failure, because a "it broke" report without a trace is
 *    not evidence.
 */
const ORIGIN = process.env.UI_QA_ORIGIN || 'https://sysyah.local'
// Absolute, so storageState is not resolved against the shell's cwd.
const STATE_PATH = fileURLToPath(new URL('../../../.cache/pw-test-artifacts/state.json', import.meta.url))
process.env.UI_QA_STATE_PATH = STATE_PATH

export default defineConfig({
  testDir: './specs',
  outputDir: '../../../.cache/pw-test-artifacts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [
    ['list'],
    ['json', { outputFile: '../../../.cache/pw-test-artifacts/results.json' }],
    // Outside outputDir: the HTML reporter wipes its own folder, which would delete traces.
    ['html', { outputFolder: '../../../.cache/pw-test-report', open: 'never' }],
  ],
  use: {
    // baseURL is the ORIGIN, not /app: Playwright resolves paths with URL semantics,
    // so goto('/accounts') against a '/app' baseURL would jump to the site root.
    baseURL: ORIGIN,
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 30_000,
    navigationTimeout: 60_000,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: [
        // Chrome's sandbox cannot initialise inside this environment.
        '--no-sandbox',
        // macOS resolves `.local` through mDNS first and waits out its 5 s timeout before
        // /etc/hosts wins, which turns every API call into a 5 s call. Pin the name inside
        // the browser (see docs/qa/audit-findings.md, "Environment note").
        '--host-resolver-rules=MAP sysyah.local 127.0.0.1',
      ],
    },
  },
  // The report sweep visits 34 screens and costs minutes; it is opt-in rather than the default so
  // the everyday suite stays usable. Run it with `pnpm qa:sweep` or `PLAYWRIGHT_SWEEP=1`.
  grepInvert: process.env.PLAYWRIGHT_SWEEP ? undefined : /@sweep/,
  projects: [
    {
      name: 'auth',
      testMatch: /auth\.setup\.ts/,
    },
    {
      name: 'chromium',
      dependencies: ['auth'],
      use: { ...devices['Desktop Chrome'], storageState: STATE_PATH },
    },
  ],
})
