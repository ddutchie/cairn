import { expect, test } from "@playwright/test";
import { buildScreenshotMock, PROJ_A } from "../fixtures/screenshot-fixture";

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ content: buildScreenshotMock({ chatReply: "See [project manifest](cairn://file/%2Ftmp%2Fcairn-demo%2Fpackage.json)." }) });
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
});

test("Codebase navigation leaves the rail alone and either conversation follows the workspace", async ({ page }) => {
  const codebase = page.locator('[data-tutorial="agent-view"]:has-text("Codebase")');
  const control = page.locator("header").getByRole("button", { name: "Conversations", exact: true });
  await codebase.click();
  await expect(control).toHaveAttribute("aria-pressed", "false");
  await control.click();

  const history = page.getByRole("group", { name: "Show conversations" });
  const chats = history.getByText("Chats", { exact: true });
  const agents = history.getByText("Agents", { exact: true });
  const sidebar = page.getByRole("group", { name: "Sidebar shows" });
  const chat = sidebar.getByText("Chat", { exact: true });
  const draft = page.getByPlaceholder("Ask about your project…");
  await expect(chat).toHaveAttribute("aria-pressed", "true");
  await expect(chats).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar.getByRole("button")).toHaveText(["Chat", "Agent"]);
  await draft.fill("keep this draft");
  await page.keyboard.press("Meta+3");
  await expect(draft).toHaveValue("keep this draft");
  await page.keyboard.press("Meta+l");
  await expect(page.getByRole("button", { name: "New session", exact: true })).toBeFocused();
  await expect(sidebar.getByRole("button")).toHaveText(["Chat", "Agent"]);
  await page.keyboard.type("probe");
  await expect(draft).toHaveValue("keep this draft");
  await expect(agents).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Meta+2");
  await expect(chat).toHaveAttribute("aria-pressed", "false");
  await codebase.click();
  await expect(chat).toHaveAttribute("aria-pressed", "false");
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
  await expect(control).toHaveAttribute("aria-pressed", "false");
  await page.setViewportSize({ width: 900, height: 800 });
  await page.keyboard.press("Meta+Shift+b");
  await expect(chat).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Meta+Shift+b");
  await expect(control).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Meta+Shift+b");
  await expect(chat).toBeVisible();
});

test("centered file links preview first and Open in Codebase reveals the same file", async ({ page }) => {
  await page.keyboard.press("Meta+3");
  await page.keyboard.press("Meta+/");
  await page.getByRole("button", { name: "Expand to central view" }).click();
  await page.getByRole("button", { name: "project manifest" }).click();
  await expect(page.getByText("File preview", { exact: true })).toBeVisible();
  await expect(page.getByText(/"name": "cairn"/).first()).toBeVisible();
  await page.getByRole("button", { name: "Open in Codebase" }).click();
  await expect(page.getByText("File preview", { exact: true })).toBeHidden();
  await expect(page.getByText("package.json", { exact: true }).first()).toBeVisible();
  await expect(page.getByPlaceholder("Ask about your project…")).toBeVisible();
});

test("a docked file opens Codebase directly and leaves Chat available", async ({ page }) => {
  await page.keyboard.press("Meta+3");
  await page.keyboard.press("Meta+/");
  await page.getByRole("button", { name: "project manifest" }).click();
  await expect(page.getByText("File preview", { exact: true })).toBeHidden();
  await expect(page.locator('[title="/tmp/cairn-demo/package.json"]').first()).toBeVisible();
  await expect(page.getByPlaceholder("Ask about your project…")).toBeVisible();
});

test("starting an agent on Board keeps its draft through navigation and rail switches", async ({ page }) => {
  await page.keyboard.press("Meta+3");
  await page.keyboard.press("Meta+l");
  await page.getByRole("button", { name: "New session", exact: true }).click();
  const draft = page.getByTestId("agent-session-host").locator("textarea:visible").first();
  await draft.fill("agent draft", { timeout: 5000 });
  const currentView = () => page.evaluate(() => (window as unknown as {
    __cairnStoreRef: { getState: () => { activeView: string } }
  }).__cairnStoreRef.getState().activeView);
  expect(await currentView()).toBe("board");
  await page.keyboard.press("Meta+2");
  await expect.poll(currentView).toBe("notes");
  await page.keyboard.press("Meta+/");
  await expect(page.getByPlaceholder("Ask about your project…")).toBeVisible();
  await page.keyboard.press("Meta+l");
  await expect(draft).toHaveValue("agent draft");
  await expect(draft).toBeFocused();
  expect(await currentView()).toBe("notes");
});

test("Chat and Agent use the same resizable rail across views", async ({ page }) => {
  await page.keyboard.press("Meta+/");
  const rail = page.getByRole("complementary", { name: "Conversations" });
  const divider = rail.getByRole("separator", { name: "Resize conversations" });
  await divider.hover();
  const before = await rail.evaluate((el) => el.clientWidth);
  const box = await divider.boundingBox();
  if (!box) throw new Error("Missing rail divider");
  await page.mouse.down();
  await page.mouse.move(box.x - 48, box.y + 60);
  await page.mouse.up();
  const resized = await rail.evaluate((el) => el.clientWidth);
  expect(resized).toBeGreaterThan(before + 40);
  await page.keyboard.press("Meta+l");
  await page.keyboard.press("Meta+6");
  await expect(rail).toHaveAttribute("data-rail-side", "agent");
  expect(await rail.evaluate((el) => el.clientWidth)).toBe(resized);
});

test("pane headers align and the hairline file divider keeps a wide drag target", async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 960 });
  await page.locator('[data-tutorial="agent-view"]:has-text("Codebase")').click();
  await page.locator("header").getByRole("button", { name: "Conversations", exact: true }).click();
  const divider = page.getByRole("separator", { name: "Resize file tree" });
  await expect(divider).toBeVisible();
  const toggle = page.getByRole("group", { name: "Sidebar shows" });
  for (const side of ["Chat", "Agent"]) {
    await toggle.getByText(side, { exact: true }).click();
    await expect.poll(async () => {
      const edges = await page.locator(".h-pane-header:visible").evaluateAll((rows) =>
        rows.map((row) => row.getBoundingClientRect().bottom));
      const workspace = await page.locator('[data-tutorial="workspace-switcher"]:visible').evaluate((el) => el.getBoundingClientRect().bottom);
      return edges.filter((edge) => Math.abs(edge - workspace) < 1).length;
    }).toBeGreaterThanOrEqual(4);
  }
  const box = (await divider.boundingBox())!;
  expect(box.width).toBe(1);
  await page.mouse.move(box.x + 3, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 80, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await divider.boundingBox())!.x).toBeGreaterThan(box.x + 40);
});

test("secondary views keep navigation and actions on separate aligned rows", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const workspace = page.locator('[data-tutorial="workspace-switcher"]:visible');
  const control = page.locator("header").getByRole("button", { name: "Conversations", exact: true });
  for (const view of ["board", "people", "graph", "insights", "usage", "automations"]) {
    await page.evaluate((view) => {
      const app = window as unknown as { __cairnStoreRef: { getState: () => { setView: (v: string) => void } } };
      app.__cairnStoreRef.getState().setView(view);
    }, view);
    const rows = page.locator(".min-h-pane-header:visible, .h-pane-header:visible:has(+ .min-h-pane-header)");
    const count = view === "automations" ? 1 : 2;
    for (const open of [false, true]) {
      if ((await control.getAttribute("aria-pressed")) !== String(open)) await control.click();
      await expect(rows).toHaveCount(count);
      const box = (await workspace.boundingBox())!;
      await expect.poll(async () => rows.evaluateAll((els, { y, height }) =>
        els.every((el, i) => {
          const rect = el.getBoundingClientRect();
          return Math.abs(rect.y - y - i * height) < 1 && Math.abs(rect.height - height) < 1 && el.scrollWidth <= el.clientWidth;
        }), box)).toBe(true);
    }
    if (view === "people") {
      await page.getByRole("tab", { name: "List" }).press("End");
      await expect(page.getByRole("tab", { name: "Map" })).toBeFocused();
    }
    if (view === "graph") {
      await page.getByRole("button", { name: "Graph display settings" }).click();
      await expect(page.getByRole("slider", { name: "Graph spacing" })).toBeVisible();
      await page.keyboard.press("Escape");
    }
  }
});
