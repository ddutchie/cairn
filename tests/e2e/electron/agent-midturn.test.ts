/**
 * Cairn — messages sent while a reply is running (boots the REAL Electron app and types in it).
 *
 * Deterministic: the "model" is a scripted local server (mock-model.ts).
 *
 * Run:  npm run compile && npx playwright test -c playwright.electron.config.ts agent-midturn
 */
import { test, expect, type ElectronApplication, type Page } from "@playwright/test";
import fs from "fs";
import path from "path";
import { bootApp, configureLlm, openShell, say, seedProject, storeCall } from "./helpers";
import { startMockModel, type MockModel } from "./mock-model";

test.describe("messages sent mid-turn in the real Electron app", () => {
  test.setTimeout(180_000);
  let mock: MockModel;
  let app: ElectronApplication;
  let page: Page;
  let workspace: string;
  let projectId: string;

  test.beforeAll(async () => {
    mock = await startMockModel();
    mock.delayMs = 3_000; // time to type while a reply is running
    const booted = await bootApp(mock.baseUrl, "mock");
    app = booted.app; page = booted.page; workspace = booted.workspace;
    await configureLlm(page, mock.baseUrl, "mock");
    projectId = (await seedProject(page, workspace)).projectId;
    await openShell(page, projectId);
    await configureLlm(page, mock.baseUrl, "mock");
  });

  test.afterAll(async () => {
    await app?.close().catch(() => undefined);
    await mock?.close().catch(() => undefined);
    fs.rmSync(path.dirname(workspace), { recursive: true, force: true });
  });

  test("chat: the running reply takes the message, and it is sent once", async () => {
    await storeCall(page, "setView", "chat");
    mock.plan = { name: "search_notes", args: { query: "fixture" } };
    const box = page.getByPlaceholder("Ask about your project…");
    await say(box, "What is in this project?");
    await say(box, "Keep it short");
    await expect(page.getByText("1 message queued, read at the next step")).toBeVisible();
    await expect(page.getByText("1 message queued")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText(/^Tool said/)).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(mock.delayMs + 1_000); // long enough for a second send to show up
    const sent = mock.requests.filter((r) => r.hasTools).at(-1)!.messages.filter((m) => m.role === "user" && JSON.stringify(m.content).includes("Keep it short"));
    expect(sent).toHaveLength(1);
    await expect(page.getByText("Keep it short")).toHaveCount(1);
  });

  test("coding: the running turn takes the message, and Wait keeps one back", async () => {
    const sessionId = `qa-midturn-${Date.now()}`;
    mock.requests.length = 0;
    mock.plan = { name: "glob", args: { pattern: "*" } };
    await page.evaluate(async (a) => {
      const el = window.electron as NonNullable<typeof window.electron>;
      await el.session.createSession({ id: a.sessionId, projectId: a.projectId, taskTitle: "Mid-turn", cwd: a.cwd, mode: "execute", spawnedAt: new Date().toISOString() });
    }, { sessionId, projectId, cwd: workspace });
    await storeCall(page, "addTerminalSession", {
      sessionId, taskId: sessionId, taskTitle: "Mid-turn", agentId: "cairn-agent", agentName: "Cairn Agent", projectId, cwd: workspace,
      status: "running", exitCode: null, spawnedAt: new Date().toISOString(), sessionType: "coding", messages: [], mode: "execute",
    });
    await storeCall(page, "setActiveCodingSession", sessionId, projectId);
    await storeCall(page, "setActiveAgentTab", null);
    await storeCall(page, "showRail", "agent");
    const box = page.getByPlaceholder(/Ask the coding/i);
    for (const text of ["List the files", "Skip hidden ones", "Now say goodbye"]) await say(box, text);
    await page.getByText("2 messages queued, read at the next step").click();
    await page.getByRole("button", { name: "Wait" }).last().click();
    await expect(page.getByText("2 messages queued, 1 read at the next step")).toBeVisible();
    // The held message is only sent once the first turn has ended.
    const asked = () => mock.requests.filter((r) => r.hasTools).map((r) => r.messages.filter((m) => m.role === "user").length);
    await expect.poll(asked, { timeout: 40_000 }).toEqual([1, 2, 2, 3, 3]);
    for (const text of ["Skip hidden ones", "Now say goodbye"]) await expect(page.getByText(text, { exact: true })).toHaveCount(1);
  });
});
