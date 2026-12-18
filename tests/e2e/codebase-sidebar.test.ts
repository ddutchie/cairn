import { expect, test } from "@playwright/test";
import { buildScreenshotMock, PROJ_A } from "../fixtures/screenshot-fixture";

test("Codebase keeps history, keyboard focus and compact panes in sync", async ({ page }) => {
  await page.addInitScript({ content: buildScreenshotMock() });
  await page.goto("/");
  const codebase = page.locator('[data-tutorial="agent-view"]:has-text("Codebase")');
  await expect(codebase).toBeVisible();
  await page.evaluate((projectId) => {
    const app = window as unknown as {
      __cairnStoreRef: { getState: () => {
        setActiveProject: (id: string) => void;
        setTutorialActive: (active: boolean) => void;
        markFeatureAsSeen: (id: string) => void;
      } };
      __CAIRN_FEATURES_REGISTRY?: { id: string }[];
    };
    const state = app.__cairnStoreRef.getState();
    state.setTutorialActive(false);
    for (const feature of app.__CAIRN_FEATURES_REGISTRY ?? []) state.markFeatureAsSeen(feature.id);
    state.setActiveProject(projectId);
  }, PROJ_A);
  const dismiss = page.getByRole("button", { name: /^(Skip all|Done)$/i }).first();
  if (await dismiss.isVisible()) await dismiss.click();
  await expect(codebase).toContainText("Codebase");
  await codebase.click();

  const history = page.getByRole("group", { name: "Show conversations" });
  const chats = history.getByText("Chats", { exact: true });
  const agents = history.getByText("Agents", { exact: true });
  const sidebar = page.getByRole("group", { name: "Sidebar shows" });
  const chat = sidebar.getByText("Chat", { exact: true });
  const draft = page.getByPlaceholder("Ask about your project…");
  await expect(agents).toHaveAttribute("aria-pressed", "true");
  await chat.click();
  await expect(chats).toHaveAttribute("aria-pressed", "true");
  await draft.fill("keep this draft");
  await page.keyboard.press("Meta+l");
  await expect(page.getByRole("button", { name: "New session", exact: true })).toBeFocused();
  await page.keyboard.type("probe");
  await expect(draft).toHaveValue("keep this draft");
  await expect(agents).toHaveAttribute("aria-pressed", "true");
  await chats.click();
  await expect(chat).toHaveAttribute("aria-pressed", "true");
  await agents.click();
  await expect(chat).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("Meta+Shift+b");
  await expect(sidebar).toBeHidden();
  await page.keyboard.press("Meta+/");
  await expect(chats).toHaveAttribute("aria-pressed", "true");
  await expect(chat).toHaveAttribute("aria-pressed", "true");
  await expect(draft).toHaveValue("keep this draft");
  await page.keyboard.press("Meta+/");
  await expect(agents).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 900, height: 800 });
  const panes = page.getByRole("group", { name: "Shown pane" });
  await expect(panes.getByText("Conversations")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Meta+Shift+b");
  await expect(panes.getByText("Workbench")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Meta+Shift+b");
  await expect(panes.getByText("Conversations")).toHaveAttribute("aria-pressed", "true");
  await expect(chat).toBeVisible();
});
