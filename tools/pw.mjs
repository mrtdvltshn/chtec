// Общий запуск браузера для проверок и генерации иконок (временный профиль, без окна).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export async function launch(extraArgs = []) {
  const exe = process.env.CHTEC_BROWSER || '/Applications/Comet.app/Contents/MacOS/Comet';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chtec-pw-'));
  const ctx = await chromium.launchPersistentContext(dir, {
    executablePath: exe, headless: true,
    args: ['--no-first-run', '--no-default-browser-check', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...extraArgs],
    viewport: { width: 1280, height: 800 },
  });
  return { ctx, browser: ctx.browser(), cleanup: async () => { await ctx.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); } };
}
