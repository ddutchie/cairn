/**
 * Cairn — waiting out a busy provider and a lost network (boots the REAL Electron app).
 *
 * The "model" is a scripted local server (mock-model.ts); the network is "lost" by making name
 * lookup fail in the main process, which is what a request sees when a machine goes offline.
 *
 * Run:  npm run compile && npx playwright test -c playwright.electron.config.ts agent-retry
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import fs from "fs";
import path from "path";
import { bootApp, configureLlm, openShell, say, seedProject, storeCall } from "./helpers";
import { startMockModel, type MockModel } from "./mock-model";

/** Make lookups of `localhost` fail, or work again. */
async function setOffline(app: ElectronApplication, offline: boolean): Promise<void> {
  await app.evaluate((_electron, off) => {
    const dns = process.getBuiltinModule("node:dns") as unknown as { lookup: (...a: unknown[]) => void; __real?: (...a: unknown[]) => void };
    dns.__real ??= dns.lookup;
    dns.lookup = off
      ? (host, ...rest) => { (rest.at(-1) as (e: Error) => void)(Object.assign(new Error(`getaddrinfo ENOTFOUND ${String(host)}`), { code: "ENOTFOUND" })); }
      : dns.__real;
  }, offline);
}

test.describe("retries in the real Electron app", () => {
  test.setTimeout(120_000);
  let mock: MockModel;
  let app: ElectronApplication;
  let page: Page;
  let workspace: string;

  test.beforeAll(async () => {
    mock = await startMockModel();
    mock.plan = { text: "Here is the answer" };
    // By name, so there is a lookup to fail.
    const baseUrl = mock.baseUrl.replace("127.0.0.1", "localhost");
    const booted = await bootApp(baseUrl, "mock");
    app = booted.app; page = booted.page; workspace = booted.workspace;
    const { projectId } = await seedProject(page, workspace);
    await openShell(page, projectId);
    await configureLlm(page, baseUrl, "mock");
    await storeCall(page, "setView", "chat");
  });

  test.afterAll(async () => {
    await app?.close().catch(() => undefined);
    await mock?.close().catch(() => undefined);
    fs.rmSync(path.dirname(workspace), { recursive: true, force: true });
  });

  test("waits as long as a busy provider asks, and says so", async () => {
    mock.busy = { times: 1, retryAfter: 4 };
    const started = Date.now();
    await say(page.getByPlaceholder("Ask about your project…"), "First question");
    await expect(page.getByText("The model is busy. Trying again in 4s.")).toBeVisible();
    await expect(page.getByText("Here is the answer")).toBeVisible({ timeout: 15_000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_000);
    await expect(page.getByText("Trying again")).toBeHidden();
  });

  test("waits while offline and carries on when the network is back", async () => {
    await setOffline(app, true);
    mock.dropConnections();
    await say(page.getByPlaceholder("Ask about your project…"), "Second question");
    await expect(page.getByText(/^Can't reach the model\. Trying again in [78]s\.$/)).toBeVisible({ timeout: 20_000 });
    await setOffline(app, false);
    await expect(page.getByText("Here is the answer")).toHaveCount(2, { timeout: 20_000 });
  });
});
