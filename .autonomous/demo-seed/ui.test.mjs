// The board, in a real browser, against the seeded Demo Company.
// Uses the installed Chrome because no Playwright browser is downloaded here.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test, { after, before } from "node:test";
import { down, up } from "./demo.mjs";
import { resolveDemo } from "./lib.mjs";
import { seedDemo } from "./seed.mjs";

const demo = resolveDemo({ checkout: process.env.DEMO_CHECKOUT });
let browser;
let page;
let seeded;
const pageErrors = [];

before(async () => {
  const state = await up(demo, { ui: process.env.DEMO_UI ?? "dev" });
  seeded = await seedDemo(demo);
  const { chromium } = createRequire(path.join(demo.checkout, "package.json"))("@playwright/test");
  browser = await chromium.launch({ channel: "chrome" });
  page = await browser.newPage({ baseURL: `http://127.0.0.1:${state.port}`, viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (error) => pageErrors.push(error.message));
});

after(async () => {
  await browser?.close();
  await down(demo);
});

test("the task list shows the seeded tasks", async () => {
  await page.goto(`/${seeded.prefix}/issues`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.getByText("Fix checkout crash on an empty cart").first().waitFor({ timeout: 90_000 });
  await page.getByText("Ship checkout v2").first().waitFor({ timeout: 10_000 });
});

test("a task page shows its comments", async () => {
  await page.goto(`/${seeded.prefix}/issues/${seeded.issues.commented}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByText("Leaning towards option B.").first().waitFor({ timeout: 60_000 });
  assert.deepEqual(pageErrors, []);
});
