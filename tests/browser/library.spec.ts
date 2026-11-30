import { addCatalogFilter } from "./catalog-filter-helpers";
import { test, expect, type Page as PlaywrightPage } from "./fixtures";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { emptyFilter, type Album, type Page } from "../../src/shared/contracts";
import type { Playlist } from "../../src/shared/playlists";

const expectAppShellBounds = async (
  page: PlaywrightPage,
  expected: { x: number; y: number; width: number; height: number },
) => {
  await expect
    .poll(async () => {
      const actual = await page.locator(".app-shell").boundingBox();
      if (!actual) return false;
      return (
        Math.abs(actual.x - expected.x) < 0.5 &&
        Math.abs(actual.y - expected.y) < 0.5 &&
        Math.abs(actual.width - expected.width) < 0.5 &&
        Math.abs(actual.height - expected.height) < 0.5
      );
    })
    .toBe(true);
};

test("Tab cycles only through text entry fields", async ({ page }) => {
  await page.goto("/");

  const focusedTags: string[] = [];
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press("Tab");
    focusedTags.push(
      await page.evaluate(() => document.activeElement?.tagName ?? ""),
    );
  }

  expect(focusedTags).not.toContain("BUTTON");
  expect(focusedTags).not.toContain("SELECT");
  expect(focusedTags).not.toContain("A");
  expect(focusedTags).toContain("INPUT");
});

test("a dialog keeps Tab navigation in its text fields", async ({ page }) => {
  await page.goto("/");
  await page.locator(".add-library").click();

  const folder = page.getByLabel("Путь к папке", { exact: true });
  const name = page.getByLabel("Название библиотеки", { exact: true });
  await expect(folder).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(name).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(folder).toBeFocused();
});

test("settings panels allow native Tab navigation to actions", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Открыть настройки" }).click();
  const settings = page.getByRole("main", { name: "Настройки" });
  const firstColor = settings.getByRole("button", {
    name: "Выбрать цвет #b8bd82",
  });
  await expect(firstColor).toBeVisible();
  await page
    .getByRole("button", { name: "Вернуться в каталог", exact: true })
    .focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".pulse-mode-toggle")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".sidebar-settings")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(firstColor).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    settings.getByRole("button", { name: "Выбрать цвет #9bc8aa" }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Выключить звук", exact: true })
    .focus();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("slider", { name: "Громкость", exact: true }),
  ).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("@full topbar keeps the settings logo centered and its hover geometry stable", async ({
  page,
}) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Открыть настройки" });
  const before = await button.boundingBox();

  await button.hover();
  const after = await button.boundingBox();

  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  expect(after!.width).toBeCloseTo(before!.width, 5);
  expect(after!.height).toBeCloseTo(before!.height, 5);

  const topbar = page.locator(".topbar");
  const brand = page.locator(".topbar-brand");
  const topbarBox = (await topbar.boundingBox())!;
  const brandBox = (await brand.boundingBox())!;

  expect(
    Math.abs(
      brandBox.x + brandBox.width / 2 - (topbarBox.x + topbarBox.width / 2),
    ),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(
      brandBox.y + brandBox.height / 2 - (topbarBox.y + topbarBox.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  await expect(brand).toHaveAttribute("aria-label", "Открыть настройки");
});

test("topbar groups catalog controls and sidebar holds hidden panels", async ({
  page,
}) => {
  await page.goto("/");
  const search = page.locator(".catalog-search");
  const add = page.getByRole("button", {
    name: "Добавить фильтр «Закладки»",
    exact: true,
  });
  await expect(search).toHaveClass(/is-collapsed/);
  await expect(page.locator(".catalog-filter-chip")).toHaveCount(0);
  const searchBox = (await search.boundingBox())!;
  const addBox = (await add.boundingBox())!;
  expect(searchBox.width).toBe(36);
  expect(addBox.width).toBe(36);
  expect(addBox.x - searchBox.x - searchBox.width).toBeCloseTo(7, 1);
  const sectionControls = page.locator(".panel-visibility-controls");
  const firstSectionControl = sectionControls.getByRole("button").first();
  const firstSectionControlBox = (await firstSectionControl.boundingBox())!;
  const sidebarBox = (await page.locator(".catalog-sidebar").boundingBox())!;
  expect(firstSectionControlBox.x).toBeGreaterThan(sidebarBox.x);
  expect(firstSectionControlBox.y).toBeGreaterThanOrEqual(65);
  await expect(page.locator(".topbar .panel-visibility-controls")).toHaveCount(
    0,
  );
  const rightControls = [
    page
      .locator(".topbar")
      .getByRole("button", { name: "Открыть режим обложки", exact: true }),
    page.getByRole("button", {
      name: "Развернуть окно на весь экран",
      exact: true,
    }),
  ];
  const boxes = await Promise.all(
    rightControls.map((node) => node.boundingBox()),
  );
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i]!.x - boxes[i - 1]!.x - boxes[i - 1]!.width).toBeCloseTo(
      7,
      1,
    );
  }
  await addCatalogFilter(page, "Недавние");
  await expect(page.locator(".catalog-filter-editor")).toHaveCount(0);
  await addCatalogFilter(page, "Закладки");
  await addCatalogFilter(page, "Не просмотрено");
  await expect(page.locator(".catalog-filter-chip")).toHaveText([
    "Закладки",
    "Добавлено 1 день назад",
    "Не просмотрено",
  ]);
  expect(await firstSectionControl.boundingBox()).toEqual(
    firstSectionControlBox,
  );
  expect((await rightControls[0].boundingBox())!.x).toBe(boxes[0]!.x);
  await page
    .locator(".genres-panel")
    .getByRole("button", { name: "Закрыть панель «Жанры»" })
    .click();
  await expect(page.locator(".panel-visibility-controls button")).toHaveCount(
    2,
  );
  await page
    .locator(".catalog-sidebar")
    .getByRole("button", { name: "Показать панель «Жанры»" })
    .click();
  await expect(page.locator(".panel-visibility-controls button")).toHaveCount(
    1,
  );
});

test("active catalog filters show their current labels", async ({ page }) => {
  await page.goto("/");
  await addCatalogFilter(page, "Рейтинг");
  const minimum = page.getByLabel("Минимальная оценка");
  const maximum = page.getByLabel("Максимальная оценка");
  await minimum.fill("3");
  await maximum.fill("4");
  await expect(
    page.locator('.catalog-filter-chip[data-filter="rating"]'),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Закрыть изменение рейтинга" })
    .click();
  const rating = page.getByRole("button", { name: "Редактировать рейтинг" });
  await expect(rating).toHaveText("Рейтинг: от 3 до 4");
  await rating.click();
  await minimum.fill("0");
  await maximum.fill("0");
  await page
    .getByRole("button", { name: "Закрыть изменение рейтинга" })
    .click();
  await expect(rating).toHaveText("Без рейтинга");
  await rating.click();
  await minimum.fill("0");
  await maximum.fill("0");
  await page
    .getByRole("button", { name: "Закрыть изменение рейтинга" })
    .click();
  await expect(rating).toHaveText("Без рейтинга");
  await rating.click();
  await maximum.fill("5");
  await page
    .getByRole("button", { name: "Закрыть изменение рейтинга" })
    .click();
  await expect(rating).toHaveText("Рейтинг: от 0 до 5");
  await addCatalogFilter(page, "Не просмотрено");
  await expect(page.locator('[data-filter="unviewed"]')).toHaveText(
    "Не просмотрено",
  );
});

test("fullscreen button changes the application shell", async ({ page }) => {
  await page.goto("/");
  const button = page.getByRole("button", {
    name: "Развернуть окно на весь экран",
  });
  await expect(page.locator(".app-shell")).toHaveCSS("border-radius", "0px");

  await button.click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(true);
  await expect(
    page.getByRole("button", {
      name: "Свернуть окно из полноэкранного режима",
    }),
  ).toBeVisible();
  await expect(page.locator(".app-shell")).toHaveCSS("border-radius", "14px");

  const resizeHandle = page.locator(".fullscreen-window-resize--se");
  const resizeBox = await resizeHandle.boundingBox();
  expect(resizeBox).not.toBeNull();
  await page.mouse.move(
    resizeBox!.x + resizeBox!.width / 2,
    resizeBox!.y + resizeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(resizeBox!.x - 160, resizeBox!.y - 120);
  await page.mouse.up();

  const resized = await page.locator(".app-shell").boundingBox();
  expect(resized).not.toBeNull();
  expect(resized!.width).toBeLessThan(await page.evaluate(() => innerWidth));

  const topbar = page.locator(".topbar");
  const topbarBox = await topbar.boundingBox();
  expect(topbarBox).not.toBeNull();
  await page.mouse.move(topbarBox!.x + 20, topbarBox!.y + 30);
  await page.mouse.down();
  await page.mouse.move(topbarBox!.x + 70, topbarBox!.y + 70);
  await page.mouse.up();
  const moved = await page.locator(".app-shell").boundingBox();
  expect(moved).not.toBeNull();
  expect(moved!.x).toBeGreaterThan(resized!.x + 20);

  await topbar.dblclick({ position: { x: 20, y: 30 } });
  await expect(page.locator(".app-shell")).toHaveCSS("border-radius", "0px");
  await expect(page.locator(".fullscreen-window-resize").first()).toBeHidden();

  await topbar.dblclick({ position: { x: 20, y: 30 } });
  await expect(page.locator(".app-shell")).toHaveCSS("border-radius", "14px");
  await expectAppShellBounds(page, moved!);

  await page
    .getByRole("button", { name: "Свернуть окно из полноэкранного режима" })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);

  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(true);
  await expect(page.locator(".app-shell")).toHaveClass(
    /fullscreen-window--custom/,
  );
  await expectAppShellBounds(page, moved!);

  await topbar.dblclick({ position: { x: 20, y: 30 } });
  await page
    .getByRole("button", { name: "Свернуть окно из полноэкранного режима" })
    .click();
  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expect(page.locator(".app-shell")).toHaveClass(
    /fullscreen-window--maximized/,
  );
  await topbar.dblclick({ position: { x: 20, y: 30 } });
  await expectAppShellBounds(page, moved!);
});

test("desktop fullscreen button controls the native window", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let fullscreen = false;
    const listeners = new Set<(value: boolean) => void>();
    const notify = () => listeners.forEach((listener) => listener(fullscreen));
    Object.assign(window, {
      harborPlayerDesktop: {
        getAppInfo: async () => ({
          version: "0.2.1-beta.7",
          commit: "abcdef0",
          portable: false,
        }),
        getUpdateState: async () => ({ status: "idle" }),
        getUpdatePreferences: async () => ({ automaticChecks: true }),
        setUpdatePreferences: async (patch: object) => ({
          automaticChecks: true,
          ...patch,
        }),
        dismissUpdate: async () => {},
        retryUpdate: async () => {},
        openUpdateLog: async () => {},
        checkForUpdates: async () => {},
        downloadUpdate: async () => {},
        installUpdate: async () => {},
        chooseImageFile: async () => null,
        chooseLibraryDirectory: async () => null,
        reportClientReady: async () => {},
        getWindowFullscreen: async () => fullscreen,
        toggleWindowFullscreen: async () => {
          fullscreen = !fullscreen;
          notify();
          return fullscreen;
        },
        subscribeWindowFullscreen: (listener: (value: boolean) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        subscribeUpdateState: () => () => {},
      },
      setNativeFullscreen: (value: boolean) => {
        fullscreen = value;
        notify();
      },
    });
  });
  await page.goto("/");

  const button = page.getByRole("button", {
    name: "Развернуть окно на весь экран",
  });
  await button.click();
  await expect(
    page.getByRole("button", {
      name: "Свернуть окно из полноэкранного режима",
    }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);
  await expect(page.locator(".fullscreen-window-resize")).toHaveCount(0);

  await page.evaluate(() => {
    (
      window as typeof window & {
        setNativeFullscreen: (value: boolean) => void;
      }
    ).setNativeFullscreen(false);
  });
  await expect(button).toBeVisible();
});

test("fullscreen restores legacy saved window bounds", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem(
      "harbor-player-fullscreen-window-v1",
      JSON.stringify({ x: 74, y: 58, width: 860, height: 640 }),
    );
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(true);
  await expect(page.locator(".app-shell")).toHaveClass(
    /fullscreen-window--custom/,
  );
  await expectAppShellBounds(page, { x: 74, y: 58, width: 860, height: 640 });
});

test("fullscreen resize transitions do not overwrite saved window bounds", async ({
  page,
}) => {
  const savedState = JSON.stringify({
    mode: "custom",
    bounds: { x: 160, y: 0, width: 1440, height: 1000 },
  });
  await page.goto("/");
  await page.evaluate((state) => {
    localStorage.setItem("harbor-player-fullscreen-window-v1", state);
  }, savedState);
  await page.reload();
  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expect(page.locator(".app-shell")).toHaveClass(
    /fullscreen-window--custom/,
  );

  await page.evaluate(() => {
    document.getElementById("root")!.style.height = "700px";
    window.dispatchEvent(new Event("resize"));
  });
  await page.waitForTimeout(50);
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("harbor-player-fullscreen-window-v1"),
      ),
    )
    .toBe(savedState);

  await page
    .getByRole("button", { name: "Свернуть окно из полноэкранного режима" })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);
  await page.reload();
  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expectAppShellBounds(page, {
    x: 160,
    y: 0,
    width: 1440,
    height: 1000,
  });
});

test("@full fullscreen window adapts to its own orientation and reaches screen edges", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(true);

  const initial = await page.locator(".app-shell").boundingBox();
  expect(initial).not.toBeNull();
  expect(initial!.x).toBeGreaterThan(0);
  expect(initial!.y).toBeGreaterThan(0);
  await expect(page.locator(".app-shell")).not.toHaveClass(/layout--portrait/);

  const resizeHandle = page.locator(".fullscreen-window-resize--se");
  const resizeBox = await resizeHandle.boundingBox();
  expect(resizeBox).not.toBeNull();
  await page.mouse.move(
    resizeBox!.x + resizeBox!.width / 2,
    resizeBox!.y + resizeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(resizeBox!.x - 510, resizeBox!.y - 10);
  await page.mouse.up();

  await expect(page.locator(".app-shell")).toHaveClass(/layout--portrait/);
  const portraitTops = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().top),
    );
  expect(portraitTops[0]).toBeCloseTo(portraitTops[1], 1);
  expect(portraitTops[0]).toBeLessThan(portraitTops[3]);

  const topbar = page.locator(".topbar");
  const topbarBox = await topbar.boundingBox();
  expect(topbarBox).not.toBeNull();
  await page.mouse.move(topbarBox!.x + 20, topbarBox!.y + 30);
  await page.mouse.down();
  await page.mouse.move(20, 30);
  await page.mouse.up();

  const atScreenEdge = await page.locator(".app-shell").boundingBox();
  expect(atScreenEdge).not.toBeNull();
  expect(atScreenEdge!.x).toBeCloseTo(0, 1);
  expect(atScreenEdge!.y).toBeCloseTo(0, 1);

  const portraitResizeBox = await resizeHandle.boundingBox();
  expect(portraitResizeBox).not.toBeNull();
  await page.mouse.move(
    portraitResizeBox!.x + portraitResizeBox!.width / 2,
    portraitResizeBox!.y + portraitResizeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(portraitResizeBox!.x + 300, portraitResizeBox!.y - 100);
  await page.mouse.up();

  await expect(page.locator(".app-shell")).not.toHaveClass(/layout--portrait/);
  await expect(page.locator(".workspace")).toHaveClass(/workspace--portrait/);
  const narrowWorkspaceTops = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().top),
    );
  expect(narrowWorkspaceTops[0]).toBeCloseTo(narrowWorkspaceTops[1], 1);
  expect(narrowWorkspaceTops[0]).toBeLessThan(narrowWorkspaceTops[3]);
});

test("@full workspace switches to rows below the fixed visible-panel width threshold", async ({
  page,
}) => {
  const panels = ["libraries", "genres", "artists", "albums", "tracks"];
  const cases = [
    { visibleCount: 5, threshold: 1200 },
    { visibleCount: 4, threshold: 1000 },
    { visibleCount: 3, threshold: 800 },
    { visibleCount: 2, threshold: 600 },
  ];

  for (const { visibleCount, threshold } of cases) {
    await page.setViewportSize({ width: threshold, height: 520 });
    await page.goto("/");
    await page.evaluate(
      ({ visiblePanelIds }) => {
        localStorage.setItem(
          "harbor-player-panel-visibility-v1",
          JSON.stringify(
            Object.fromEntries(
              ["libraries", "genres", "artists", "albums", "tracks"].map(
                (id) => [id, visiblePanelIds.includes(id)],
              ),
            ),
          ),
        );
      },
      { visiblePanelIds: panels.slice(0, visibleCount) },
    );
    await page.reload();

    await expect(page.locator(".app-shell")).not.toHaveClass(
      /layout--portrait/,
    );
    await expect(page.locator(".workspace")).not.toHaveClass(
      /workspace--portrait/,
    );

    await page.setViewportSize({ width: threshold - 1, height: 520 });
    await expect(page.locator(".workspace")).toHaveClass(/workspace--portrait/);
  }
});

test("@full catalog panels have equal widths by default", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("harbor-player-panel-weights-v1");
    localStorage.removeItem("mml-panel-weights-v1");
  });
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.goto("/");

  const widths = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(widths).toHaveLength(5);
  expect(widths.every((width) => Math.abs(width - widths[0]!) < 1)).toBe(true);
});

test("double-clicking a panel divider restores and saves default widths", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.removeItem("harbor-player-panel-weights-v1");
    localStorage.removeItem("mml-panel-weights-v1");
  });
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.goto("/");

  const divider = page.getByRole("separator", {
    name: "Ширина: Библиотеки — Жанры",
  });
  const box = await divider.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 80, box!.y + box!.height / 2);
  await page.mouse.up();

  await divider.dblclick();
  const widths = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(widths.every((width) => Math.abs(width - widths[0]!) < 1)).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() =>
        localStorage.getItem("harbor-player-panel-weights-v1"),
      ),
    )
    .toBe("[1,1,1,1,1,1]");

  await page.reload();
  const restoredWidths = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(
    restoredWidths.every((width) => Math.abs(width - restoredWidths[0]!) < 1),
  ).toBe(true);
});

test("@full portrait workspace uses two independently resizable rows", async ({
  page,
}) => {
  await page.goto("/");
  await page.setViewportSize({ width: 1000, height: 1200 });
  await expect(page.locator(".app-shell")).toHaveClass(/layout--portrait/);

  const portraitLayout = await page
    .locator(".workspace")
    .evaluate((workspace) => {
      const rect = (selector: string) => {
        const element = workspace.querySelector<HTMLElement>(selector)!;
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
        };
      };
      return {
        library: rect(".libraries-panel"),
        genres: rect(".genres-panel"),
        artists: rect(".artists-panel"),
        albums: rect(".albums-panel"),
        tracks: rect(".tracks-panel"),
        scrollsHorizontally: workspace.scrollWidth > workspace.clientWidth,
      };
    });
  expect(portraitLayout.library.top).toBeCloseTo(portraitLayout.genres.top, 1);
  expect(portraitLayout.library.top).toBeCloseTo(portraitLayout.artists.top, 1);
  expect(portraitLayout.albums.top).toBeCloseTo(portraitLayout.tracks.top, 1);
  expect(portraitLayout.library.top).toBeLessThan(portraitLayout.albums.top);
  expect(portraitLayout.library.height).toBeCloseTo(
    portraitLayout.albums.height,
    1,
  );
  expect(portraitLayout.scrollsHorizontally).toBe(false);
  await expect(page.getByRole("separator")).toHaveCount(4);

  async function resizeSeparator(label: string, deltaX: number) {
    const separator = page.getByRole("separator", { name: label });
    const box = await separator.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width / 2 + deltaX,
      box!.y + box!.height / 2,
    );
    await page.mouse.up();
  }

  async function resizeRows(deltaY: number) {
    const separator = page.getByRole("separator", { name: "Высота строк" });
    const box = await separator.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box!.x + box!.width / 2,
      box!.y + box!.height / 2 + deltaY,
    );
    await page.mouse.up();
  }

  const beforeFacetResize = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  await resizeSeparator("Ширина: Библиотеки — Жанры", 24);
  const afterFacetResize = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(afterFacetResize[0]).not.toBeCloseTo(beforeFacetResize[0], 1);
  expect(afterFacetResize[3]).toBeCloseTo(beforeFacetResize[3], 1);
  expect(afterFacetResize[4]).toBeCloseTo(beforeFacetResize[4], 1);

  const beforeArtistResize = afterFacetResize;
  await resizeSeparator("Ширина: Жанры — Исполнители", -24);
  const afterArtistResize = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(afterArtistResize[2]).not.toBeCloseTo(beforeArtistResize[2], 1);
  expect(afterArtistResize[3]).toBeCloseTo(beforeArtistResize[3], 1);
  expect(afterArtistResize[4]).toBeCloseTo(beforeArtistResize[4], 1);

  const beforeCatalogResize = afterArtistResize;
  await resizeSeparator("Ширина: Альбомы — Треки", 24);
  const afterCatalogResize = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(afterCatalogResize[0]).toBeCloseTo(beforeCatalogResize[0], 1);
  expect(afterCatalogResize[1]).toBeCloseTo(beforeCatalogResize[1], 1);
  expect(afterCatalogResize[2]).toBeCloseTo(beforeCatalogResize[2], 1);
  expect(afterCatalogResize[3]).not.toBeCloseTo(beforeCatalogResize[3], 1);

  const beforeRowResize = await page
    .locator(".workspace-row")
    .evaluateAll((rows) =>
      rows.map((row) => row.getBoundingClientRect().height),
    );
  await resizeRows(120);
  const afterRowResize = await page
    .locator(".workspace-row")
    .evaluateAll((rows) =>
      rows.map((row) => row.getBoundingClientRect().height),
    );
  expect(afterRowResize[0]).toBeGreaterThan(beforeRowResize[0]);
  expect(afterRowResize[1]).toBeLessThan(beforeRowResize[1]);

  await page.setViewportSize({ width: 1200, height: 1000 });
  await expect(page.locator(".workspace")).not.toHaveClass(
    /workspace--portrait/,
  );
  const landscapeTops = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().top),
    );
  expect(landscapeTops.every((top) => top === landscapeTops[0])).toBe(true);
});

test("panel visibility controls reshape and persist the catalog", async ({
  page,
}) => {
  await page.goto("/");
  const workspace = page.locator(".workspace");
  const genresVisibilityButton = page
    .locator(".genres-panel")
    .getByRole("button", { name: "Закрыть панель «Жанры»" });

  await expect(genresVisibilityButton).not.toHaveClass(/is-hidden/);

  await genresVisibilityButton.click();
  await expect(page.locator(".genres-panel")).toBeHidden();
  const hiddenGenresVisibilityButton = page.getByRole("button", {
    name: "Показать панель «Жанры»",
  });
  await expect(hiddenGenresVisibilityButton).toHaveClass(/is-hidden/);
  await hiddenGenresVisibilityButton.hover();
  await expect(hiddenGenresVisibilityButton).toHaveCSS(
    "background-image",
    "none",
  );
  await page.mouse.move(500, 500);
  await expect(
    page.getByRole("button", { name: "Показать панель «Жанры»" }),
  ).toHaveCSS("opacity", "1");
  await expect(
    page.getByRole("separator", {
      name: "Ширина: Библиотеки — Исполнители",
    }),
  ).toBeVisible();

  const libraryBefore = await page
    .locator(".libraries-panel")
    .evaluate((panel) => panel.getBoundingClientRect().width);
  const nonAdjacentSeparator = page.getByRole("separator", {
    name: "Ширина: Библиотеки — Исполнители",
  });
  const separatorBox = await nonAdjacentSeparator.boundingBox();
  expect(separatorBox).not.toBeNull();
  await page.mouse.move(
    separatorBox!.x + separatorBox!.width / 2,
    separatorBox!.y + separatorBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(separatorBox!.x + 40, separatorBox!.y);
  await page.mouse.up();
  const libraryAfter = await page
    .locator(".libraries-panel")
    .evaluate((panel) => panel.getBoundingClientRect().width);
  expect(libraryAfter).toBeGreaterThan(libraryBefore);

  for (const [label, selector] of [
    ["Библиотеки", ".libraries-panel"],
    ["Исполнители", ".artists-panel"],
    ["Альбомы", ".albums-panel"],
    ["Треки", ".tracks-panel"],
  ] as const) {
    await page
      .locator(selector)
      .getByRole("button", { name: `Закрыть панель «${label}»` })
      .click();
  }
  await expect(workspace.locator(".panel:visible")).toHaveCount(0);
  await expect(workspace.getByRole("separator")).toHaveCount(0);
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(page.locator(".player")).toBeVisible();

  await page.getByRole("button", { name: "Показать панель «Альбомы»" }).click();
  await page.reload();
  await expect(page.locator(".panel:visible")).toHaveCount(1);
  await expect(page.locator(".albums-panel")).toBeVisible();
  await expect(
    page
      .locator(".albums-panel")
      .getByRole("button", { name: "Закрыть панель «Альбомы»" }),
  ).toBeVisible();

  await page.setViewportSize({ width: 1000, height: 1200 });
  await expect(
    page.getByRole("separator", { name: "Высота строк" }),
  ).toHaveCount(0);
  const catalogWorkspace = page.locator(".workspace-catalog");
  await expect
    .poll(() =>
      catalogWorkspace.evaluate((row) => row.getBoundingClientRect().height),
    )
    .toBeGreaterThan(0);
  const albumOnlyHeight = await catalogWorkspace.evaluate(
    (row) => row.getBoundingClientRect().height,
  );
  expect(albumOnlyHeight).toBeCloseTo(
    await workspace.evaluate(
      (element) => element.getBoundingClientRect().height,
    ),
    1,
  );

  await page
    .getByRole("button", { name: "Показать панель «Библиотеки»" })
    .click();
  await expect(
    page.getByRole("separator", { name: "Высота строк" }),
  ).toBeVisible();
  await expect(workspace).not.toHaveAttribute("data-panel-transition");
  const twoRowHeights = await page
    .locator(".workspace-row")
    .evaluateAll((rows) =>
      rows.map((row) => row.getBoundingClientRect().height),
    );
  expect(twoRowHeights).toHaveLength(2);
  expect(twoRowHeights[0]).toBeGreaterThan(0);
  expect(twoRowHeights[1]).toBeGreaterThan(0);

  await page
    .locator(".albums-panel")
    .getByRole("button", { name: "Закрыть панель «Альбомы»" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("separator", { name: "Высота строк" }),
  ).toHaveCount(0);
  const libraryOnlyHeight = await page
    .locator(".workspace-facets")
    .evaluate((row) => row.getBoundingClientRect().height);
  expect(libraryOnlyHeight).toBeCloseTo(
    await workspace.evaluate(
      (element) => element.getBoundingClientRect().height,
    ),
    1,
  );
});

test("panel headers close their own panels", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/");

  await page
    .locator(".catalog-sidebar")
    .getByRole("button", { name: "Показать панель «Плейлист»" })
    .click();

  const panels = [
    ["Плейлист", ".playlist-panel"],
    ["Библиотеки", ".libraries-panel"],
    ["Жанры", ".genres-panel"],
    ["Исполнители", ".artists-panel"],
    ["Альбомы", ".albums-panel"],
    ["Треки", ".tracks-panel"],
  ] as const;

  await expect(page.locator(".workspace")).not.toHaveAttribute(
    "data-panel-transition",
  );
  for (const [label, selector] of panels) {
    const panel = page.locator(".workspace").locator(selector);
    const heading = panel.locator(".panel-heading");
    const closeButton = heading.getByRole("button", {
      name: `Закрыть панель «${label}»`,
    });

    await expect(closeButton).toBeVisible();
    await expect(heading.locator("button").first()).toHaveAttribute(
      "aria-label",
      `Закрыть панель «${label}»`,
    );
    await closeButton.click();
    await expect(page.locator(".workspace")).not.toHaveAttribute(
      "data-panel-transition",
    );
    await expect(panel).toBeHidden();
    await expect(
      page
        .locator(".catalog-sidebar")
        .getByRole("button", { name: `Показать панель «${label}»` }),
    ).toBeVisible();
  }
});

test("playlist panel and its visibility button are first", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/");

  const controls = page.locator(".panel-visibility-controls button");
  await expect(controls.first()).toHaveAccessibleName(
    "Показать панель «Плейлист»",
  );
  await controls.first().click();
  await expect(page.locator(".workspace")).not.toHaveAttribute(
    "data-panel-transition",
  );

  const positions = await page.locator(".panel:visible").evaluateAll((panels) =>
    panels.map((panel) => ({
      id: panel.getAttribute("data-panel-id"),
      x: panel.getBoundingClientRect().x,
    })),
  );
  const playlist = positions.find(({ id }) => id === "playlists");
  expect(playlist).toBeDefined();
  expect(playlist!.x).toBe(Math.min(...positions.map(({ x }) => x)));
});

test("@full portrait workspace places the playlist before albums without reordering sidebar controls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 1200 });
  await page.goto("/");

  const controls = page.locator(".panel-visibility-controls button");
  await expect(controls.first()).toHaveAccessibleName(
    "Показать панель «Плейлист»",
  );
  await controls.first().click();
  await expect(page.locator(".workspace")).not.toHaveAttribute(
    "data-panel-transition",
  );

  const layout = await page.locator(".workspace").evaluate((workspace) => {
    const rect = (selector: string) => {
      const box = workspace
        .querySelector<HTMLElement>(selector)!
        .getBoundingClientRect();
      return { left: box.left, top: box.top };
    };
    return {
      playlist: rect(".playlist-panel"),
      albums: rect(".albums-panel"),
      libraries: rect(".libraries-panel"),
    };
  });

  expect(layout.playlist.top).toBeCloseTo(layout.albums.top, 1);
  expect(layout.playlist.left).toBeLessThan(layout.albums.left);
  expect(layout.playlist.top).toBeGreaterThan(layout.libraries.top);
  await expect(page.locator(".panel-visibility-controls")).toHaveCount(0);
});

test("a single visible panel fills the workspace width", async ({ page }) => {
  const panels = [
    ["Библиотеки", ".libraries-panel"],
    ["Жанры", ".genres-panel"],
    ["Исполнители", ".artists-panel"],
    ["Альбомы", ".albums-panel"],
    ["Треки", ".tracks-panel"],
  ] as const;

  for (const [viewport, label] of [
    [{ width: 1200, height: 800 }, "landscape"],
    [{ width: 1000, height: 1200 }, "portrait"],
  ] as const) {
    await page.setViewportSize(viewport);

    for (const [visibleLabel, selector] of panels) {
      await page.goto("/");
      await page.evaluate((visible) => {
        localStorage.setItem(
          "harbor-player-panel-visibility-v1",
          JSON.stringify({
            libraries: visible === "Библиотеки",
            genres: visible === "Жанры",
            artists: visible === "Исполнители",
            albums: visible === "Альбомы",
            tracks: visible === "Треки",
          }),
        );
      }, visibleLabel);
      await page.reload();

      const dimensions = await page
        .locator(".workspace")
        .evaluate((workspace, panelSelector) => {
          const panel = workspace.querySelector<HTMLElement>(panelSelector)!;
          return {
            workspaceWidth: workspace.getBoundingClientRect().width,
            panelWidth: panel.getBoundingClientRect().width,
          };
        }, selector);
      expect(dimensions.panelWidth, `${label}: ${visibleLabel}`).toBeCloseTo(
        dimensions.workspaceWidth,
        1,
      );
    }
  }
});

test("player prioritizes the current track while adapting progress", async ({
  page,
}, info) => {
  await page.goto("/");
  const browser = info.project.name;
  const source = path.resolve(
    ".test-data/browser",
    browser,
    "player",
    "Downloads",
  );
  await page.locator(".add-library").click();
  await page.getByLabel("Путь к папке", { exact: true }).fill(source);
  await page.getByLabel("Название библиотеки").fill(`Player ${browser}`);
  await page.getByRole("button", { name: "Подключить", exact: true }).click();
  await page
    .getByRole("button", { name: new RegExp(`^Player ${browser} 7$`) })
    .click();
  await expect(page.getByTestId("track-row")).toHaveCount(7);
  await page.getByTestId("track-row").first().dblclick();
  await expect
    .poll(() =>
      page
        .locator("audio")
        .evaluate((audio: HTMLAudioElement) => audio.readyState),
    )
    .toBeGreaterThanOrEqual(2);

  const layouts: Array<{
    width: number;
    seekRangeWidth: number;
    nowPlayingWidth: number;
  }> = [];
  for (const [width, expected] of [
    [1800, { modes: true, volume: true, volumeColumn: true, times: true }],
    [1400, { modes: true, volume: true, volumeColumn: true, times: true }],
    [1100, { modes: false, volume: true, volumeColumn: true, times: true }],
    [900, { modes: false, volume: false, volumeColumn: false, times: true }],
    [740, { modes: false, volume: false, volumeColumn: false, times: false }],
    [700, { modes: false, volume: false, volumeColumn: false, times: false }],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await page.locator(".player").evaluate((player) => {
      const shuffle = player.querySelector<HTMLElement>(
        '[aria-label="Перемешать"]',
      )!;
      const repeat = player.querySelector<HTMLElement>(
        '[aria-label^="Повтор:"]',
      )!;
      const mute = player.querySelector<HTMLElement>(
        '[aria-label="Выключить звук"], [aria-label="Включить звук"]',
      )!;
      const volumeRange = player.querySelector<HTMLElement>(".volume-range")!;
      const volume = player.querySelector<HTMLElement>(".volume")!;
      const nowPlaying = player.querySelector<HTMLElement>(".now-playing")!;
      const nowCopy = player.querySelector<HTMLElement>(".now-copy")!;
      const trackLink = player.querySelector<HTMLElement>(".now-track-link")!;
      const artistLink = player.querySelector<HTMLElement>(".now-artist-link")!;
      const seekRange = player.querySelector<HTMLElement>(".seek-range")!;
      const seek = player.querySelector<HTMLElement>(".seek")!;
      const time = player.querySelector<HTMLElement>(".seek-time")!;
      const transport = player.querySelector<HTMLElement>(".transport")!;
      const displayed = (element: Element | null) =>
        Boolean(element) && getComputedStyle(element).display !== "none";
      const playerRect = player.getBoundingClientRect();
      const transportRect = transport.getBoundingClientRect();
      return {
        playerHeight: player.getBoundingClientRect().height,
        playerCenter: playerRect.left + playerRect.width / 2,
        transportCenter: transportRect.left + transportRect.width / 2,
        transportWidth: transportRect.width,
        seekRangeWidth: seekRange.getBoundingClientRect().width,
        seekRightGap: playerRect.right - seek.getBoundingClientRect().right,
        transportRightGap: playerRect.right - transportRect.right,
        modesVisible: displayed(shuffle) && displayed(repeat),
        volumeVisible: displayed(mute) && displayed(volumeRange),
        volumeColumnVisible: displayed(volume),
        timesVisible: displayed(time),
        nowPlayingWidth: nowPlaying.getBoundingClientRect().width,
        nowCopyWidth: nowCopy.getBoundingClientRect().width,
        trackVisible: displayed(trackLink),
        artistVisible: displayed(artistLink),
      };
    });

    expect(layout.playerHeight, `${width}px player height`).toBe(72);
    if (expected.volumeColumn) {
      expect(
        Math.abs(layout.transportCenter - layout.playerCenter),
        `${width}px transport center`,
      ).toBeLessThanOrEqual(1);
    } else {
      expect(
        layout.transportRightGap,
        `${width}px transport uses the right edge`,
      ).toBeLessThanOrEqual(26);
      expect(
        layout.seekRightGap - layout.transportRightGap,
        `${width}px seek uses the transport edge`,
      ).toBeLessThanOrEqual(20);
      expect(
        layout.transportWidth,
        `${width}px transport takes more space`,
      ).toBeGreaterThan(layout.nowPlayingWidth);
    }
    expect(layout.modesVisible, `${width}px repeat/shuffle`).toBe(
      expected.modes,
    );
    expect(layout.volumeVisible, `${width}px volume`).toBe(expected.volume);
    expect(layout.volumeColumnVisible, `${width}px volume column`).toBe(
      expected.volumeColumn,
    );
    if (!expected.volumeColumn) {
      expect(
        layout.seekRangeWidth,
        `${width}px progress preserves its minimum width`,
      ).toBeGreaterThanOrEqual(48);
    }
    expect(layout.timesVisible, `${width}px times`).toBe(expected.times);
    expect(
      layout.nowPlayingWidth,
      `${width}px current track block`,
    ).toBeGreaterThan(0);
    expect(
      layout.nowCopyWidth,
      `${width}px current track text`,
    ).toBeGreaterThan(0);
    expect(layout.trackVisible, `${width}px track title`).toBe(true);
    expect(layout.artistVisible, `${width}px artist`).toBe(true);
    layouts.push({
      width,
      seekRangeWidth: layout.seekRangeWidth,
      nowPlayingWidth: layout.nowPlayingWidth,
    });
  }
  expect(layouts[0].seekRangeWidth, "1800px progress").toBeGreaterThan(
    layouts[1].seekRangeWidth,
  );
  expect(layouts[1].seekRangeWidth, "1400px progress").toBeGreaterThan(
    layouts[2].seekRangeWidth,
  );
  expect(layouts[4].seekRangeWidth, "740px progress").toBeGreaterThan(
    layouts[5].seekRangeWidth,
  );
});

test("library root can be added to any playlist", async ({ page }, info) => {
  const browser = info.project.name;
  const libraryName = `Root menu ${browser}`;
  const playlistName = `Root playlist ${browser} run ${info.repeatEachIndex + 1}`;
  const source = path.resolve(
    ".test-data/browser",
    browser,
    "root-menu",
    "Downloads",
  );
  await page.goto("/");
  await page.locator(".add-library").click();
  await page.getByLabel("Путь к папке", { exact: true }).fill(source);
  await page.getByLabel("Название библиотеки").fill(libraryName);
  await page.getByRole("button", { name: "Подключить", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();

  const playlistDialog = page.waitForEvent("dialog");
  await Promise.all([
    playlistDialog.then((dialog) => dialog.accept(playlistName)),
    page.getByRole("button", { name: "Создать плейлист" }).click(),
  ]);
  const playlistTile = page
    .getByRole("button", { name: playlistName })
    .locator("..");
  await expect(playlistTile).toBeVisible();
  await playlistTile.locator(".list-tile-main").click();
  await expect(playlistTile).toHaveClass(/selected/);
  await expect(playlistTile.locator(".list-tile-main")).toHaveCSS(
    "background-color",
    "rgba(139, 174, 153, 0.106)",
  );
  const playlistMarker = playlistTile.locator(".list-tile-related-marker");
  await expect(playlistMarker).toBeVisible();
  await expect(playlistMarker).toHaveCSS(
    "background-color",
    "rgb(185, 212, 183)",
  );

  const libraryButton = page
    .locator(".libraries-panel")
    .getByRole("button", { name: new RegExp(`^${libraryName}`) });
  await libraryButton.click({ button: "right" });
  const menu = page
    .getByRole("menu", { name: "Контекстное меню", exact: true })
    .first();
  const addToPlaylist = menu.getByRole("menuitem", {
    name: "Добавить в плейлист",
  });
  const createNew = menu.getByRole("menuitem", {
    name: "Создать новый",
    exact: true,
  });
  const playlistItem = menu.getByRole("menuitem", { name: playlistName });
  await expect(addToPlaylist).toBeVisible();
  await addToPlaylist.hover();
  await expect(playlistItem).toBeVisible();
  await expect(createNew).not.toBeFocused();
  const triggerBox = (await addToPlaylist.boundingBox())!;
  const submenu = menu.getByRole("menu");
  const submenuBox = (await submenu.boundingBox())!;
  const sibling = menu.getByRole("menuitem", { name: "Открыть в проводнике" });
  const siblingBox = (await sibling.boundingBox())!;
  const siblingY = siblingBox.y + siblingBox.height / 2;
  const triggerRight = triggerBox.x + triggerBox.width;
  expect(submenuBox.x).toBeGreaterThan(triggerRight);

  // Take the diagonal through the next root item, then cross the gap slowly
  // enough to hit it instead of jumping straight into a submenu item.
  await page.mouse.move(triggerRight - 5, siblingY, { steps: 3 });
  await page.mouse.move((triggerRight + submenuBox.x) / 2, siblingY);
  await expect(menu.locator(".context-menu-submenu:hover")).toHaveCount(1);
  await page.mouse.move(submenuBox.x + 12, siblingY);
  await expect(addToPlaylist).toHaveAttribute("aria-expanded", "true");
  await expect(addToPlaylist).toHaveCSS(
    "background-color",
    "rgba(255, 255, 255, 0.05)",
  );

  // A deliberate move to another row closes the branch without dismissing the
  // whole menu. Keyboard entry and exit must then work without pointer motion.
  await page.mouse.move(siblingBox.x + 20, siblingY);
  await expect(submenu).toHaveCount(0);
  await expect(addToPlaylist).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(addToPlaylist).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(sibling).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(addToPlaylist).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(createNew).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(submenu.getByRole("menuitem").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(addToPlaylist).toBeFocused();
  await expect(submenu).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(createNew).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(addToPlaylist).toBeFocused();
  await expect(submenu).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await libraryButton.click({ button: "right" });
  await addToPlaylist.hover();
  // A parent render must not reinitialize the open submenu just because the
  // caller supplies a new onClose callback. Change real player state while the
  // pointer stays over the menu, without dispatching a click outside it.
  const volume = page.getByRole("slider", { name: "Громкость", exact: true });
  const previousVolume = await volume.inputValue();
  const nextVolume = previousVolume === "0.3" ? "0.4" : "0.3";
  const openItem = await playlistItem.elementHandle();
  expect(openItem).not.toBeNull();
  await volume.fill(nextVolume);
  await expect(volume).toHaveValue(nextVolume);
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("harbor-player-volume")),
    )
    .toBe(nextVolume);
  expect(
    await openItem!.evaluate(async (item) => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return item.isConnected;
    }),
  ).toBe(true);
  await expect(playlistItem).toBeVisible();
  await playlistItem.click();
  await expect(page.getByText("Добавлено в плейлист")).toBeVisible();
  await volume.fill(previousVolume);

  await test.step("a long submenu at the bottom right opens left and scrolls", async () => {
    const extraPlaylists: Playlist[] = Array.from({ length: 40 }, (_, i) => ({
      id: `submenu-overflow-${i}`,
      name: `Submenu overflow ${i + 1}`,
      createdAt: "",
      updatedAt: "",
      entryCount: 0,
      trackCount: 0,
      unavailableCount: 0,
    }));
    await page.route("**/api/playlists", (route) =>
      route.fulfill({ json: extraPlaylists }),
    );
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: `${extraPlaylists[0].name} 0`,
        exact: true,
      }),
    ).toBeVisible();

    const viewport = page.viewportSize()!;
    await libraryButton.evaluate((button, { width, height }) => {
      button.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: width - 1,
          clientY: height - 1,
          button: 2,
        }),
      );
    }, viewport);
    await addToPlaylist.hover();
    const leftTriggerBox = (await addToPlaylist.boundingBox())!;
    const leftSubmenuBox = (await submenu.boundingBox())!;
    const submenuRight = leftSubmenuBox.x + leftSubmenuBox.width;
    expect(submenuRight).toBeLessThan(leftTriggerBox.x);
    expect(leftSubmenuBox.y + leftSubmenuBox.height).toBeLessThanOrEqual(
      viewport.height - 8,
    );
    const triggerY = leftTriggerBox.y + leftTriggerBox.height / 2;
    await page.mouse.move((leftTriggerBox.x + submenuRight) / 2, triggerY);
    await expect(menu.locator(".context-menu-submenu:hover")).toHaveCount(1);
    await page.mouse.move(submenuRight - 24, triggerY);
    await expect(addToPlaylist).toHaveAttribute("aria-expanded", "true");

    const lastItem = submenu.getByRole("menuitem", {
      name: extraPlaylists.at(-1)!.name,
      exact: true,
    });
    await expect(lastItem).not.toBeInViewport();
    await page.mouse.wheel(0, 2000);
    await expect(lastItem).toBeInViewport();
    await page.mouse.click(1, 1);
    await expect(menu).toHaveCount(0);
  });

  const libraryTile = page
    .locator(".libraries-panel .library-container")
    .filter({
      has: page.getByRole("button", { name: new RegExp(libraryName) }),
    })
    .locator(":scope > .list-tile .list-tile-main");
  await libraryTile.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Удалить" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Отключить", exact: true })
    .click();
  await expect(libraryTile).toHaveCount(0);
});

test("local library: readable UI, playback, tags, move and permanent delete", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const browser = info.project.name;
  const source = path.resolve(
    ".test-data/browser",
    browser,
    "file-operations",
    "Downloads",
  );
  const target = path.resolve(
    ".test-data/browser",
    browser,
    "file-operations",
    "Collection",
  );
  const tree = path.resolve(
    ".test-data/browser",
    browser,
    "file-operations",
    "Tree",
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByLabel("Поиск музыки")).toBeVisible();
  await expect(page.locator(".brand, .page-heading")).toHaveCount(0);
  await expect(page.locator(".topbar")).toHaveCSS("height", "65px");
  await expect(page.locator(".player")).toHaveCSS("height", "72px");
  const rangeStyles = await page.locator(".seek-range").evaluate((shell) => {
    const styles = getComputedStyle(shell);
    const thumb = shell.querySelector<HTMLElement>(
      ".range-slider-thumb--single",
    )!;
    const input = shell.querySelector<HTMLInputElement>("input")!;
    return {
      height: styles.height,
      availableHeight: getComputedStyle(shell.parentElement!).height,
      backgroundImage: styles.backgroundImage,
      backgroundSize: styles.backgroundSize,
      borderRadius: styles.borderRadius,
      cursor: styles.cursor,
      thumbCursor: getComputedStyle(thumb).cursor,
      start: shell.style.getPropertyValue("--range-start"),
      end: shell.style.getPropertyValue("--range-end"),
    };
  });
  expect(rangeStyles.height).toBe(rangeStyles.availableHeight);
  expect(rangeStyles.backgroundImage).toContain("linear-gradient");
  expect(rangeStyles.backgroundSize).toBe("100% 5px");
  expect(rangeStyles.borderRadius).toBe("0px");
  expect(rangeStyles.cursor).toBe("default");
  expect(rangeStyles.thumbCursor).toBe("default");
  expect(rangeStyles.start).toBe("0%");
  expect(rangeStyles.end).toBe("100%");
  const volumeStyles = await page.locator(".volume-range").evaluate((shell) => {
    const styles = getComputedStyle(shell);
    return {
      height: styles.height,
      availableHeight: getComputedStyle(shell.parentElement!).height,
      backgroundImage: styles.backgroundImage,
      backgroundSize: styles.backgroundSize,
      borderRadius: styles.borderRadius,
    };
  });
  expect(volumeStyles.height).toBe(volumeStyles.availableHeight);
  expect(volumeStyles.backgroundImage).toContain("linear-gradient");
  expect(volumeStyles.backgroundSize).toBe("100% 5px");
  expect(volumeStyles.borderRadius).toBe("0px");
  await addCatalogFilter(page, "Рейтинг");
  const ratingStyles = await page
    .locator(".catalog-filter-slider")
    .evaluate((shell) => {
      const styles = getComputedStyle(shell);
      const minimumThumb = shell.querySelector<HTMLElement>(
        ".range-slider-thumb--minimum",
      )!;
      return {
        height: styles.height,
        width: styles.width,
        backgroundImage: styles.backgroundImage,
        backgroundSize: styles.backgroundSize,
        borderRadius: styles.borderRadius,
        cursor: styles.cursor,
        thumbCursor: getComputedStyle(minimumThumb).cursor,
      };
    });
  expect(ratingStyles.height).toBe("18px");
  expect(ratingStyles.width).toBe("220px");
  expect(ratingStyles.backgroundImage).toBe(rangeStyles.backgroundImage);
  expect(ratingStyles.backgroundSize).toBe(rangeStyles.backgroundSize);
  expect(ratingStyles.borderRadius).toBe("999px");
  expect(ratingStyles.cursor).toBe("pointer");
  expect(ratingStyles.thumbCursor).toBe("grab");
  await page.keyboard.press("Escape");
  const playerLayout = await page.locator(".player").evaluate((player) => {
    const panel = player.getBoundingClientRect();
    const transport = player.querySelector<HTMLElement>(".transport")!;
    const buttons = player.querySelector<HTMLElement>(".transport-buttons")!;
    const seek = player.querySelector<HTMLElement>(".seek")!;
    const transportRect = transport.getBoundingClientRect();
    const buttonsRect = buttons.getBoundingClientRect();
    const seekRect = seek.getBoundingClientRect();
    return {
      panelCenter: panel.left + panel.width / 2,
      transportCenter: transportRect.left + transportRect.width / 2,
      buttonsCenterY: buttonsRect.top + buttonsRect.height / 2,
      seekCenterY: seekRect.top + seekRect.height / 2,
    };
  });
  expect(playerLayout.transportCenter).toBeCloseTo(playerLayout.panelCenter, 1);
  expect(playerLayout.buttonsCenterY).toBeCloseTo(playerLayout.seekCenterY, 1);
  await page.locator(".add-library").click();
  const addLibraryDialog = page.getByRole("dialog");
  await expect(addLibraryDialog).toBeVisible();
  await expect(
    addLibraryDialog.getByRole("button", { name: "Обзор…" }),
  ).toBeHidden();
  await page.mouse.click(10, 10);
  await expect(addLibraryDialog).toBeVisible();
  await addLibraryDialog.getByRole("button", { name: "Закрыть" }).click();
  await expect(addLibraryDialog).not.toBeVisible();
  const fonts = await page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll("body *")]
        .filter(
          (e) =>
            [...e.childNodes].some(
              (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
            ) && e.getBoundingClientRect().height > 0,
        )
        .map((e) => getComputedStyle(e).fontSize),
    ),
  ]);
  expect(
    fonts.every((size) => parseFloat(size) >= 14),
    fonts.join(", "),
  ).toBe(true);
  expect(fonts.length).toBeLessThanOrEqual(3);
  expect(
    await page
      .locator(".albums-panel")
      .evaluate((e) => e.getBoundingClientRect().width),
  ).toBeCloseTo(
    await page
      .locator(".artists-panel")
      .evaluate((e) => e.getBoundingClientRect().width),
    0,
  );
  const initialPanelWidths = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  await page.setViewportSize({ width: 1200, height: 1000 });
  const resizedPanelWidths = await page
    .locator(".panel")
    .evaluateAll((panels) =>
      panels.map((panel) => panel.getBoundingClientRect().width),
    );
  expect(
    resizedPanelWidths.every(
      (width, index) => width < initialPanelWidths[index],
    ),
  ).toBe(true);
  expect(
    await page
      .locator(".workspace")
      .evaluate((workspace) => workspace.scrollWidth <= workspace.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: `.test-data/empty-${browser}.png` });
  async function add(name: string, folder: string) {
    await page.locator(".add-library").click();
    await page.getByLabel("Путь к папке", { exact: true }).fill(folder);
    await page.getByLabel("Название библиотеки").fill(name);
    await page.getByRole("button", { name: "Подключить", exact: true }).click();
    await expect(page.getByRole("dialog")).not.toBeVisible();
  }
  await add(`Downloads ${browser}`, source);
  await add(`Collection ${browser}`, target);
  const collection = page
    .getByRole("button", { name: new RegExp(`Collection ${browser}`) })
    .first();
  await collection.click({ button: "right" });
  const libraryMenu = page.getByRole("menu", {
    name: "Контекстное меню",
    exact: true,
  });
  await expect(
    libraryMenu.getByRole("menuitem", { name: "Обновить" }),
  ).toBeVisible();
  await expect(
    libraryMenu.getByRole("menuitem", { name: "Удалить" }),
  ).toBeVisible();
  await expect(
    libraryMenu.getByRole("menuitem", { name: "Переименовать" }),
  ).toBeVisible();
  await libraryMenu.getByRole("menuitem", { name: "Переименовать" }).click();
  const renameLibraryDialog = page.getByRole("dialog");
  await expect(renameLibraryDialog).toBeVisible();
  await renameLibraryDialog
    .getByLabel("Название библиотеки")
    .fill(`Collection renamed ${browser}`);
  await renameLibraryDialog.getByRole("button", { name: "Сохранить" }).click();
  await expect(renameLibraryDialog).not.toBeVisible();
  await expect(
    page
      .getByRole("button", {
        name: new RegExp(`Collection renamed ${browser}`),
      })
      .first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: new RegExp(`Collection renamed ${browser}`) })
    .first()
    .click({ button: "right" });
  const scanResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/libraries/") &&
      response.url().endsWith("/scan"),
  );
  await libraryMenu.getByRole("menuitem", { name: "Обновить" }).click();
  expect((await scanResponse).ok()).toBe(true);
  await page
    .getByRole("button", { name: new RegExp(`Collection renamed ${browser}`) })
    .first()
    .click({ button: "right" });
  await libraryMenu.getByRole("menuitem", { name: "Удалить" }).click();
  const removeLibraryDialog = page.getByRole("dialog");
  await expect(removeLibraryDialog).toContainText(
    "Файлы музыки на диске останутся",
  );
  await removeLibraryDialog.getByRole("button", { name: "Отмена" }).click();
  const downloadsTile = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: `Downloads ${browser}` });
  await downloadsTile.locator(".list-tile-main").click();
  await expect(page.getByTestId("track-row")).toHaveCount(7);
  await page
    .getByRole("button", {
      name: `Развернуть библиотеку «Downloads ${browser}»`,
    })
    .click();
  const albumFolderButton = page
    .locator(".libraries-panel")
    .getByTitle("Album", { exact: true });
  const albumFolder = albumFolderButton.locator("..");
  await expect(albumFolder).toBeVisible();
  await albumFolderButton.click();
  await expect(albumFolder).toHaveClass(/selected/);
  await expect(page.getByTestId("track-row")).toHaveCount(7);
  await expect(page.locator(".libraries-panel .panel-count")).toHaveText(
    /^0\/\d+$/,
  );
  await downloadsTile.locator(".list-tile-main").click();
  await expect(
    page.locator(".track-row .track-number, .track-row .row-play"),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  const collectionTile = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: `Collection renamed ${browser}` });
  await collectionTile
    .locator(".list-tile-main")
    .click({ modifiers: ["Control"] });
  await expect(
    page.locator(".libraries-panel .list-tile.selected"),
  ).toHaveCount(2);
  await collectionTile
    .locator(".list-tile-main")
    .click({ modifiers: ["Control"] });
  await expect(
    page.locator(".libraries-panel .list-tile.selected"),
  ).toHaveCount(1);
  await page
    .locator(".libraries-panel")
    .getByRole("button", { name: "Закрыть панель «Библиотеки»" })
    .click();
  await page
    .getByRole("button", { name: "Показать панель «Библиотеки»" })
    .click();
  await expect(
    page.locator(".libraries-panel .list-tile.selected"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: `Свернуть библиотеку «Downloads ${browser}»`,
    }),
  ).toBeVisible();
  await downloadsTile.locator(".list-tile-main").click();
  await expect(page.locator(".libraries-panel .panel-count")).toHaveText(
    /^1\/\d+$/,
  );

  const genreRow = page
    .locator(".genres-panel .list-tile")
    .filter({ hasText: "Ambient" });
  const genreButton = genreRow.getByRole("button");
  await expect(genreRow.getByRole("checkbox")).toHaveCount(0);

  const artistRow = page
    .locator(".artists-panel .list-tile")
    .filter({ hasText: "Исполнитель альбома" });
  const secondArtistRow = page.locator(
    '.artists-panel .list-tile[data-selection-key="Исполнитель"]',
  );
  await expect(
    page.getByRole("heading", { name: "Исполнители" }),
  ).toBeVisible();
  const artistButton = artistRow.locator(".list-tile-main");
  await expect(artistRow.getByRole("checkbox")).toHaveCount(0);
  const firstTrackRow = page.getByTestId("track-row").first();
  const listTileGeometry = await page.evaluate(() => {
    const selectors = [
      ".libraries-panel .list-tile",
      ".genres-panel .list-tile",
      ".artists-panel .list-tile",
      '[data-testid="track-row"]',
    ];
    return selectors.map((selector) => {
      const rows = [...document.querySelectorAll<HTMLElement>(selector)];
      const first = rows[0]!;
      const second = rows[1];
      const list = first.closest<HTMLElement>(
        ".library-list, .genre-list, .artist-scroll, .track-scroll",
      )!;
      const rowRect = first.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      return {
        height: rowRect.height,
        left: rowRect.left - listRect.left,
        right: listRect.left + list.clientWidth - rowRect.right,
        radius: getComputedStyle(
          first.querySelector<HTMLElement>(".list-tile-main")!,
        ).borderRadius,
        gap:
          selector === '[data-testid="track-row"]' || !second
            ? null
            : second.getBoundingClientRect().top - rowRect.bottom,
      };
    });
  });
  for (const geometry of listTileGeometry) {
    expect(geometry.height).toBe(36);
    expect(Math.abs(geometry.left)).toBeLessThan(0.5);
    expect(Math.abs(geometry.right)).toBeLessThan(0.5);
    expect(geometry.radius).toBe("0px");
    if (geometry.gap !== null) expect(geometry.gap).toBeCloseTo(0, 1);
  }
  await expect(firstTrackRow.locator(".list-tile-main")).toHaveCSS(
    "height",
    "36px",
  );
  await expect(firstTrackRow.locator(".list-tile-suffix")).toHaveCSS(
    "right",
    "20px",
  );
  await expect(
    page.getByRole("button", { name: "Сбросить выбор треков" }),
  ).toHaveCount(0);
  await expect(page.locator(".tracks-panel .panel-count")).toHaveCSS(
    "border-top-width",
    "0px",
  );
  await firstTrackRow.locator(".list-tile-main").click();
  await expect(page.getByRole("heading", { name: "Треки" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Сбросить выбор треков" }),
  ).toBeVisible();
  await expect(page.locator(".tracks-panel .panel-count")).toContainText(
    /^1\/\d+$/,
  );
  await page
    .locator(".tracks-panel")
    .getByRole("button", { name: "Закрыть панель «Треки»" })
    .click();
  await page.getByRole("button", { name: "Показать панель «Треки»" }).click();
  await expect(firstTrackRow).not.toHaveClass(/selected/);
  await artistButton.dispatchEvent("click");
  await expect(artistRow).toHaveClass(/selected/);
  await expect(downloadsTile).toHaveClass(/selected/);
  await artistButton.dispatchEvent("click", { ctrlKey: true });
  await expect(artistRow).not.toHaveClass(/selected/);
  await artistButton.dispatchEvent("click");
  await expect(artistRow).toHaveClass(/selected/);
  // Artist selection retains its upstream library context.
  await expect(downloadsTile).toHaveClass(/selected/);
  await expect(artistRow).toHaveClass(/selected/);

  await expect(downloadsTile).toHaveClass(/related/);
  await expect(
    downloadsTile.locator(".list-tile-related-marker"),
  ).toBeVisible();
  await expect(collectionTile).not.toHaveClass(/related/);
  await expect(collectionTile.locator(".list-tile-related-marker")).toHaveCount(
    0,
  );
  await expect(artistRow).not.toHaveClass(/related/);

  const sourceAlbum = page.getByTitle("Тестовый альбом · Исполнитель альбома", {
    exact: true,
  });
  const firstAlbumId = await sourceAlbum.getAttribute("data-selection-key");
  expect(firstAlbumId).not.toBeNull();
  // Keep identifying this source album when ordinary clicks expose other libraries.
  const firstAlbum = page.locator(
    `.album-card[data-selection-key=${JSON.stringify(firstAlbumId)}]`,
  );
  const firstAlbumButton = firstAlbum.locator(".album-main");
  const chooseAction = async (
    target: ReturnType<typeof page.locator>,
    name: string,
  ) => {
    await target.dispatchEvent("contextmenu", { clientX: 900, clientY: 300 });
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  const rateAlbum = async () => {
    await chooseAction(firstAlbum, "Изменить оценку…");
    await page
      .getByRole("dialog", { name: "Изменить оценку" })
      .getByRole("button", { name: "4 из 5" })
      .click();
  };
  await expect(
    firstAlbum.locator(".rating-control, .bookmark-toggle, .viewed-toggle"),
  ).toHaveCount(0);
  await rateAlbum();
  await expect(
    firstAlbum.getByRole("img", { name: "Оценка 4 из 5" }),
  ).toBeVisible();
  await rateAlbum();
  await expect(firstAlbum.locator(".is-rated")).toHaveCount(0);
  await rateAlbum();
  await chooseAction(firstAlbum, "Отметить просмотренными");
  await expect(
    firstAlbum.getByRole("img", { name: "Просмотрен" }),
  ).toBeVisible();
  await chooseAction(firstAlbum, "Добавить в закладки");
  await expect(
    firstAlbum.getByRole("img", { name: "В закладках" }),
  ).toBeVisible();
  const indicatorBoxes = await firstAlbum
    .locator(".catalog-state-mark")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const b = node.getBoundingClientRect();
        return [b.x, b.y, b.width, b.height];
      }),
    );
  await firstAlbum.hover();
  expect(
    await firstAlbum.locator(".catalog-state-mark").evaluateAll((nodes) =>
      nodes.map((node) => {
        const b = node.getBoundingClientRect();
        return [b.x, b.y, b.width, b.height];
      }),
    ),
  ).toEqual(indicatorBoxes);
  await chooseAction(firstAlbum, "Удалить из закладок");
  await expect(firstAlbum.locator(".is-bookmarked")).toHaveCount(0);
  await chooseAction(firstTrackRow, "Изменить оценку…");
  const edgeRatingBubble = page.getByRole("dialog", {
    name: "Изменить оценку",
  });
  const edgeRatingBubbleBox = await edgeRatingBubble.boundingBox();
  expect(edgeRatingBubbleBox).not.toBeNull();
  expect(
    edgeRatingBubbleBox!.x + edgeRatingBubbleBox!.width,
  ).toBeLessThanOrEqual((await page.evaluate(() => window.innerWidth)) - 8);
  await edgeRatingBubble.getByRole("button", { name: "5 из 5" }).click();
  await expect(
    firstTrackRow.getByRole("img", { name: "Оценка 5 из 5" }),
  ).toBeVisible();
  await chooseAction(firstTrackRow, "Добавить в закладки");
  await expect(
    firstTrackRow.getByRole("img", { name: "В закладках" }),
  ).toBeVisible();
  await chooseAction(firstTrackRow, "Удалить из закладок");
  await expect(firstTrackRow.locator(".is-bookmarked")).toHaveCount(0);
  if (/selected/.test((await firstAlbum.getAttribute("class")) ?? "")) {
    await firstAlbumButton.dispatchEvent("click", { ctrlKey: true });
  }
  const resetAfterContext = page.getByRole("button", {
    name: "Сбросить выбор треков",
  });
  if (await resetAfterContext.count()) await resetAfterContext.click();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole("button", { name: "Редактировать рейтинг" }).click();
  const minimumRating = page.getByLabel("Минимальная оценка");
  const maximumRating = page.getByLabel("Максимальная оценка");
  await expect(minimumRating).toHaveValue("0");
  await expect(maximumRating).toHaveValue("5");
  const minimumThumb = page.locator(".range-slider-thumb--minimum");
  const maximumThumb = page.locator(".range-slider-thumb--maximum");
  const ratingRange = page.locator(".catalog-filter-slider");
  await ratingRange.hover({ position: { x: 77, y: 9 } });
  await expect(ratingRange).toHaveClass(/is-hovered/);
  await expect
    .poll(() =>
      ratingRange.evaluate((slider) => getComputedStyle(slider).filter),
    )
    .not.toBe("none");
  await minimumThumb.hover();
  await expect(minimumThumb).toHaveClass(/is-hovered/);
  await minimumRating.fill("3");
  await maximumRating.fill("4");
  await expect(minimumRating).toHaveValue("3");
  await expect(maximumRating).toHaveValue("4");
  await minimumRating.fill("0");
  await maximumRating.fill("5");
  await page.locator(".catalog-filter-slider").click({
    position: { x: 132, y: 9 },
  });
  await expect(maximumRating).toHaveValue("3");
  await maximumRating.fill("5");
  const sliderBox = await ratingRange.boundingBox();
  const minimumThumbBox = await minimumThumb.boundingBox();
  const maximumThumbBox = await maximumThumb.boundingBox();
  expect(sliderBox).not.toBeNull();
  expect(minimumThumbBox).not.toBeNull();
  expect(maximumThumbBox).not.toBeNull();
  await page.mouse.move(
    minimumThumbBox!.x + minimumThumbBox!.width / 2,
    minimumThumbBox!.y + minimumThumbBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    sliderBox!.x + (sliderBox!.width * 2) / 5,
    sliderBox!.y + sliderBox!.height / 2,
  );
  await page.mouse.up();
  await expect(minimumRating).toHaveValue("2");
  await page.mouse.move(
    maximumThumbBox!.x + maximumThumbBox!.width / 2,
    maximumThumbBox!.y + maximumThumbBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    sliderBox!.x + (sliderBox!.width * 4) / 5,
    sliderBox!.y + sliderBox!.height / 2,
  );
  await page.mouse.up();
  await expect(maximumRating).toHaveValue("4");
  await minimumRating.fill("0");
  await maximumRating.fill("5");
  await page.keyboard.press("Escape");
  await expect(page.locator(".catalog-filter-editor")).toHaveCount(0);
  await addCatalogFilter(page, "Не просмотрено");
  await expect(
    page.locator('[data-filter="unviewed"] .lucide-eye'),
  ).toHaveCount(1);
  await expect(firstAlbum).toHaveCount(0);
  await page
    .getByRole("button", { name: "Удалить фильтр «Не просмотрено»" })
    .click();
  await expect(firstAlbum).toBeVisible();
  await expect(
    page
      .locator(".album-artist-label")
      .filter({ hasText: "Исполнитель альбома" }),
  ).toHaveCount(1);
  await firstAlbumButton.click({ modifiers: ["Control"] });
  await expect(firstAlbum).toHaveClass(/selected/);
  await firstAlbumButton.click({ modifiers: ["Control"] });
  await expect(firstAlbum).not.toHaveClass(/selected/);
  // Repeated Control presses over a decorative cover must not let Edge's
  // native image Magnify swallow subsequent pointer input outside the DOM.
  await page.locator(".add-library").click();
  const afterCoverSelectionDialog = page.getByRole("dialog");
  await expect(afterCoverSelectionDialog).toBeVisible();
  await afterCoverSelectionDialog
    .getByRole("button", { name: "Закрыть", exact: true })
    .click();
  await expect(afterCoverSelectionDialog).not.toBeVisible();
  // Artist links live on the shared artist-group heading, not on each card.
  const albumArtistLink = page.locator(".albums-panel").getByRole("button", {
    name: "Выбрать исполнителя «Исполнитель альбома»",
  });
  await albumArtistLink.dispatchEvent("click");
  await expect(
    page
      .locator(".artists-panel .list-tile.selected")
      .filter({ hasText: "Исполнитель альбома" }),
  ).toHaveCount(1);
  await expect(firstAlbum.getByRole("checkbox")).toHaveCount(0);
  await expect(firstAlbum.locator(".album-cover")).toHaveCSS(
    "border-color",
    /transparent|rgba\(0, 0, 0, 0\)/,
  );
  await expect(firstAlbum.locator(".album-cover")).toHaveCSS(
    "background-clip",
    "padding-box",
  );
  const albumGridGeometry = await page
    .locator(".album-grid-row")
    .evaluate((grid) => {
      const style = getComputedStyle(grid);
      return { gap: style.gap };
    });
  expect(albumGridGeometry.gap).toBe("8px");
  await firstAlbumButton.dispatchEvent("click", { ctrlKey: true });
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(firstAlbum.locator(".album-cover")).toHaveCSS(
    "border-color",
    /rgb\(198, 202, 145\)/,
  );
  const firstTrackAlbumHeader = page
    .locator(".track-album-header")
    .filter({ hasText: "Исполнитель альбома" });
  await expect(firstTrackAlbumHeader.locator(".tiny-cover")).toHaveCSS(
    "width",
    "40px",
  );
  await expect(firstTrackAlbumHeader).toHaveCSS("height", "78px");
  await expect(firstTrackAlbumHeader.locator(":scope > svg")).toHaveCount(0);
  await expect(firstTrackAlbumHeader.locator("small").first()).toHaveText(
    "Исполнитель альбома",
  );
  await expect(firstTrackAlbumHeader.locator("strong")).toHaveText(
    "Тестовый альбом",
  );
  await expect(firstTrackAlbumHeader.locator("small").last()).toContainText(
    /^2024 · Ambient$/,
  );
  await expect(
    firstTrackAlbumHeader.locator(
      ".track-album-actions, .rating-control, .bookmark-toggle, .viewed-toggle",
    ),
  ).toHaveCount(0);
  await expect(
    firstTrackAlbumHeader.locator(".tiny-cover .is-rated"),
  ).toHaveAttribute("aria-label", "Оценка 4 из 5");
  await expect(
    firstTrackAlbumHeader.locator(".tiny-cover .is-viewed"),
  ).toBeVisible();
  await expect(
    firstTrackAlbumHeader.locator(".track-album-duration"),
  ).toHaveText(/^\d+:\d{2}$/);
  const durationRights = await page
    .locator(".tracks-panel")
    .evaluate((panel) => {
      const header = panel
        .querySelector(".track-album-duration")!
        .getBoundingClientRect();
      const track = panel
        .querySelector(".list-tile-suffix")!
        .getBoundingClientRect();
      return Math.abs(header.right - track.right);
    });
  expect(durationRights).toBeLessThan(0.5);
  await firstTrackAlbumHeader.locator(".tiny-cover").dispatchEvent("click");
  await expect(firstTrackAlbumHeader).toHaveClass(/selected/);
  await expect(page.locator('[data-testid="track-row"].selected')).toHaveCount(
    0,
  );
  await firstTrackRow.locator(".list-tile-main").dispatchEvent("click");
  await expect(firstTrackRow).toHaveClass(/selected/);
  await firstTrackAlbumHeader.locator(".tiny-cover").dispatchEvent("click");
  await expect(firstTrackAlbumHeader).toHaveClass(/selected/);
  await expect(page.locator('[data-testid="track-row"].selected')).toHaveCount(
    0,
  );
  await firstTrackAlbumHeader.locator(".tiny-cover").dispatchEvent("click");
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a: HTMLAudioElement) => a.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  const resetTrackSelection = page.getByRole("button", {
    name: "Сбросить выбор треков",
  });
  if (await resetTrackSelection.count()) await resetTrackSelection.click();
  await genreButton.dispatchEvent("click", { ctrlKey: true });
  await expect(genreRow).toHaveClass(/selected/);
  await expect(page.locator(".genres-panel .panel-count")).toContainText(
    /^1\/\d+$/,
  );
  await expect(artistRow).not.toHaveClass(/selected/);
  await expect(firstAlbum).not.toHaveClass(/selected/);
  await artistButton.dispatchEvent("click");
  await expect(artistRow).toHaveClass(/selected/);
  await firstAlbumButton.dispatchEvent("click");
  await expect(firstAlbum).toHaveClass(/selected/);
  await page
    .locator(".genres-panel")
    .getByRole("button", { name: "Сбросить жанры" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", { name: "Сбросить жанры" }),
  ).toHaveCount(0);
  await expect(artistRow).toHaveClass(/selected/);
  await expect(firstAlbum).toHaveClass(/selected/);

  await genreRow.dispatchEvent("contextmenu", { clientX: 300, clientY: 300 });
  await expect(
    page.getByRole("menuitem", { name: "Редактировать теги" }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Редактировать теги" })
    .dispatchEvent("click");
  const tagDialog = page.getByRole("dialog");
  await expect(tagDialog).toContainText("Выбрано треков: 6");
  await tagDialog
    .getByRole("button", { name: "Отмена" })
    .dispatchEvent("click");
  await expect(tagDialog).not.toBeVisible();

  await artistButton.dispatchEvent("click");
  await expect(artistRow).toHaveClass(/selected/);
  await expect(firstAlbum).not.toHaveClass(/selected/);
  await expect(downloadsTile).toHaveClass(/selected/);
  await firstAlbumButton.dispatchEvent("click", { ctrlKey: true });
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(page.locator(".artists-panel .panel-count")).toContainText(
    /^1\/\d+$/,
  );
  await artistButton.dispatchEvent("click", { ctrlKey: true });
  await expect(artistRow).not.toHaveClass(/selected/);
  await artistButton.dispatchEvent("click", { ctrlKey: true });
  await expect(artistRow).toHaveClass(/selected/);
  await page
    .locator(".artists-panel")
    .getByRole("button", { name: "Сбросить исполнителей" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", { name: "Сбросить исполнителей" }),
  ).toHaveCount(0);
  await expect(artistRow).not.toHaveClass(/selected/);
  await expect(firstAlbum).not.toHaveClass(/selected/);

  await artistButton.dispatchEvent("click", { ctrlKey: true });
  await expect(artistRow).toHaveClass(/selected/);
  await expect(secondArtistRow).not.toHaveClass(/selected/);
  await secondArtistRow
    .locator(".list-tile-main")
    .dispatchEvent("click", { ctrlKey: true });
  await expect(page.locator(".artists-panel .list-tile.selected")).toHaveCount(
    2,
  );
  await artistRow.dispatchEvent("contextmenu", { clientX: 300, clientY: 300 });
  await expect(
    page.getByRole("menuitem", { name: "Редактировать теги (2)" }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Редактировать теги (2)" })
    .dispatchEvent("click");
  const multiArtistTagDialog = page.getByRole("dialog");
  // Artist selection clears the previous album restriction: all seven formats.
  await expect(multiArtistTagDialog).toContainText("Выбрано треков: 7");
  await multiArtistTagDialog
    .getByRole("button", { name: "Отмена" })
    .dispatchEvent("click");
  await expect(multiArtistTagDialog).not.toBeVisible();

  const secondAlbumId = await page
    .locator('.album-card[title="Тестовый альбом · Исполнитель"]')
    .evaluateAll(
      (albums, firstAlbumId) =>
        albums
          .map((album) => album.getAttribute("data-selection-key"))
          .find((albumId) => albumId !== firstAlbumId) || null,
      firstAlbumId,
    );
  expect(secondAlbumId).not.toBeNull();
  const secondAlbum = page.locator(
    `.album-card[data-selection-key=${JSON.stringify(secondAlbumId)}]`,
  );
  const secondAlbumButton = secondAlbum.locator(".album-main");
  await firstAlbumButton.dispatchEvent("click");
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(secondAlbum).not.toHaveClass(/selected/);
  await secondAlbumButton.dispatchEvent("click", { ctrlKey: true });
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(secondAlbum).toHaveClass(/selected/);
  await firstAlbumButton.dispatchEvent("click", { ctrlKey: true });
  await expect(firstAlbum).not.toHaveClass(/selected/);
  await expect(secondAlbum).toHaveClass(/selected/);

  await expect(firstAlbum.locator(".album-details")).toHaveCount(1);
  await expect(firstAlbum.locator(".album-details > small")).toHaveCount(1);
  await expect(firstAlbum.locator(".album-details")).toHaveText(/^\d{4}$/);
  await expect(firstAlbum.locator(".album-track-count")).toHaveText(
    /^\d+ трек(?:а|ов)?$/,
  );
  await firstAlbumButton.dispatchEvent("click");
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(page.locator(".albums-panel .panel-count")).toContainText(
    /^1\/\d+$/,
  );
  await firstAlbumButton.dispatchEvent("click");
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a: HTMLAudioElement) => a.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  await secondAlbumButton.dispatchEvent("click", { ctrlKey: true });
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(secondAlbum).toHaveClass(/selected/);
  await firstAlbum.dispatchEvent("contextmenu", { clientX: 300, clientY: 300 });
  await expect(
    page.getByRole("menuitem", { name: "Редактировать теги (2)" }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Редактировать теги (2)" })
    .dispatchEvent("click");
  const groupedAlbumTrackCount =
    Number(
      (await firstAlbum.locator(".album-track-count").textContent())?.match(
        /\d+/,
      )?.[0],
    ) +
    Number(
      (await secondAlbum.locator(".album-track-count").textContent())?.match(
        /\d+/,
      )?.[0],
    );
  const groupedAlbumTagDialog = page.getByRole("dialog");
  await expect(groupedAlbumTagDialog).toContainText(
    `Выбрано треков: ${groupedAlbumTrackCount}`,
  );
  await groupedAlbumTagDialog
    .getByRole("button", { name: "Отмена" })
    .dispatchEvent("click");
  await expect(groupedAlbumTagDialog).not.toBeVisible();
  await firstAlbumButton.dispatchEvent("click");
  await expect(firstAlbum).toHaveClass(/selected/);
  await expect(secondAlbum).not.toHaveClass(/selected/);
  await page
    .locator(".albums-panel")
    .getByRole("button", { name: "Сбросить альбомы" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", { name: "Сбросить альбомы" }),
  ).toHaveCount(0);
  await expect(firstAlbum).not.toHaveClass(/selected/);
  await expect(secondAlbum).not.toHaveClass(/selected/);

  const inheritedTrackCount = Number(
    (await firstAlbum.locator(".album-track-count").textContent())?.match(
      /\d+/,
    )?.[0],
  );
  await chooseAction(firstAlbum, "Добавить в закладки");
  await expect(
    firstAlbum.getByRole("img", { name: "В закладках" }),
  ).toBeVisible();
  await firstAlbum.dispatchEvent("contextmenu", { clientX: 300, clientY: 300 });
  await expect(
    page.getByRole("menuitem", { name: "Удалить из закладок" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  const artistBookmark = artistRow.getByRole("button", {
    name: /Добавить исполнителя .* в закладки/,
  });
  const artistBookmarkAlignment = await artistRow.evaluate((row) => {
    const rowRect = row.getBoundingClientRect();
    const buttonRect = row
      .querySelector<HTMLElement>(".bookmark-toggle")!
      .getBoundingClientRect();
    return {
      centerOffset:
        buttonRect.top +
        buttonRect.height / 2 -
        (rowRect.top + rowRect.height / 2),
      rightInset: rowRect.right - buttonRect.right,
      suffixCenterOffset:
        row
          .querySelector<HTMLElement>(".list-tile-suffix")!
          .getBoundingClientRect().left +
        row
          .querySelector<HTMLElement>(".list-tile-suffix")!
          .getBoundingClientRect().width /
          2 -
        (buttonRect.left + buttonRect.width / 2),
    };
  });
  expect(artistBookmarkAlignment.centerOffset).toBeCloseTo(0, 1);
  expect(artistBookmarkAlignment.rightInset).toBeCloseTo(7, 1);
  expect(artistBookmarkAlignment.suffixCenterOffset).toBeCloseTo(0, 1);
  await artistBookmark.dispatchEvent("click");
  const removeArtistBookmark = artistRow.getByRole("button", {
    name: /Удалить исполнителя .* из закладок/,
  });
  await expect(removeArtistBookmark).toHaveAttribute("aria-pressed", "true");
  await expect(artistRow.locator(".list-tile-suffix")).toHaveCSS(
    "visibility",
    "visible",
  );
  const savedArtistBookmarkGeometry = await artistRow.evaluate((row) => {
    const suffixRect = row
      .querySelector<HTMLElement>(".list-tile-suffix")!
      .getBoundingClientRect();
    const buttonRect = row
      .querySelector<HTMLElement>(".bookmark-toggle")!
      .getBoundingClientRect();
    return { gap: buttonRect.left - suffixRect.right };
  });
  expect(savedArtistBookmarkGeometry.gap).toBeCloseTo(0, 1);
  await removeArtistBookmark.dispatchEvent("click");

  const firstTrack = page.getByTestId("track-row").first();
  const firstTrackKey = await firstTrack.getAttribute("data-selection-key");
  expect(firstTrackKey).not.toBeNull();
  await expect(firstTrack.getByRole("checkbox")).toHaveCount(0);
  await firstTrack.locator(".list-tile-main").dispatchEvent("click");
  await expect(firstTrack).toHaveClass(/selected/);
  await chooseAction(firstTrack, "Добавить в закладки");
  await expect(
    firstTrack.getByRole("img", { name: "В закладках" }),
  ).toBeVisible();
  await expect(firstTrack).toHaveClass(/selected/);
  await page.reload();
  await expect(page.getByLabel("Поиск музыки")).toBeVisible();
  const persistedAlbumResponse = await page.request.get(
    `/api/albums?${new URLSearchParams({
      filter: JSON.stringify({ ...emptyFilter, albumIds: [firstAlbumId!] }),
      offset: "0",
      limit: "1",
    })}`,
  );
  expect(persistedAlbumResponse.ok()).toBe(true);
  const persistedAlbum = (await persistedAlbumResponse.json()) as Page<Album>;
  expect(persistedAlbum.items).toHaveLength(1);
  expect(persistedAlbum.items[0]).toMatchObject({ rating: 4, viewed: true });
  await page.getByLabel("Поиск музыки").fill("Несуществующая композиция");
  await expect(page.getByTestId("track-row")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: "Добавить фильтр «Закладки»",
      exact: true,
    }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Очистить поиск" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", {
      name: "Добавить фильтр «Закладки»",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(page.getByLabel("Поиск музыки")).toHaveValue("");
  expect(await page.getByTestId("track-row").count()).toBeGreaterThan(0);
  await expect(page.locator(".catalog-footer")).toHaveCount(0);

  for (const action of [
    "Редактировать теги",
    "Перенести треки",
    "Удалить треки",
  ])
    await expect(
      page.getByRole("button", { name: action, exact: true }),
    ).toHaveCount(0);

  const trackActions = [
    "Редактировать теги",
    "Перенести треки",
    "Удалить треки",
  ];
  for (const action of trackActions) {
    await page.getByTestId("track-row").first().dispatchEvent("contextmenu");
    await page
      .getByRole("menuitem", { name: action, exact: true })
      .dispatchEvent("click");
    const actionDialog = page.getByRole("dialog");
    await expect(actionDialog).toContainText("Выбрано треков: 1");
    await actionDialog
      .getByRole("button", { name: "Отмена" })
      .dispatchEvent("click");
    await expect(actionDialog).not.toBeVisible();
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (value: string) => {
          (window as typeof window & { copiedText?: string }).copiedText =
            value;
          return Promise.resolve();
        },
      },
    });
  });
  await page.getByTestId("track-row").first().dispatchEvent("contextmenu");
  await page
    .getByRole("menuitem", { name: "Копировать данные" })
    .dispatchEvent("click");
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as typeof window & { copiedText?: string }).copiedText,
      ),
    )
    .toBe("Исполнитель — Первый трек");
  await page.reload();
  await expect(page.getByLabel("Поиск музыки")).toBeVisible();

  await page.route("**/api/bookmarks", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "Тестовая ошибка закладок" }),
    });
  });
  const failedArtistBookmark = artistRow.getByRole("button", {
    name: /Добавить исполнителя .* в закладки/,
  });
  await failedArtistBookmark.dispatchEvent("click");
  await expect(
    artistRow.getByRole("button", {
      name: /Удалить исполнителя .* из закладок/,
    }),
  ).toHaveAttribute("aria-busy", "true");
  await expect(failedArtistBookmark).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("status")).toContainText(
    "Тестовая ошибка закладок",
  );
  await page.unroute("**/api/bookmarks");
  await downloadsTile.locator(".list-tile-main").dispatchEvent("click");
  await expect(page.locator(".album-scroll")).toHaveAttribute(
    "aria-busy",
    "false",
  );

  const explorerRequests: { kind: string; id: string }[] = [];
  await page.route("**/api/explorer", async (route) => {
    explorerRequests.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true } });
  });
  const contextPrevented = page.evaluate(() => {
    return new Promise<boolean>((resolve) => {
      document.addEventListener(
        "contextmenu",
        (event) => {
          queueMicrotask(() => resolve(event.defaultPrevented));
        },
        { once: true },
      );
    });
  });
  // Use a real visible, settled target rather than dispatching a synthetic
  // contextmenu on a retained row while a library change is still loading.
  await firstAlbum.click({ button: "right" });
  expect(await contextPrevented).toBe(true);
  await expect(
    page.getByRole("menu", { name: "Контекстное меню" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Открыть в проводнике" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Редактировать теги" }),
  ).toBeVisible();
  await page.evaluate(() =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  await expect(
    page.getByRole("menu", { name: "Контекстное меню", exact: true }),
  ).not.toBeVisible();
  await firstAlbum.dispatchEvent("contextmenu", { clientX: 300, clientY: 300 });
  await page
    .getByRole("menuitem", { name: "Редактировать теги" })
    .dispatchEvent("click");
  await expect(page.getByRole("dialog")).toContainText("Редактировать теги");
  const albumTrackCount = Number(
    (await firstAlbum.locator(".album-track-count").textContent())?.match(
      /\d+/,
    )?.[0],
  );
  await expect(page.getByRole("dialog")).toContainText(
    `Выбрано треков: ${albumTrackCount}`,
  );
  await expect(
    page.getByRole("dialog").getByText("MusicBrainz", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Найти" })
    .dispatchEvent("click");
  const candidate = page
    .getByRole("dialog")
    .getByRole("listitem")
    .filter({ hasText: "Тестовый альбом MusicBrainz" });
  await expect(candidate).toBeVisible();
  await expect(candidate.locator("img")).toBeVisible();
  const missingCoverCandidate = page
    .getByRole("dialog")
    .getByRole("listitem")
    .filter({ hasText: "Тестовый альбом без обложки" });
  await missingCoverCandidate.scrollIntoViewIfNeeded();
  await expect(missingCoverCandidate.getByText("Нет обложки")).toBeVisible();
  const originalCover = await firstAlbum.locator("img").getAttribute("src");
  await candidate.dispatchEvent("click");
  await expect(page.getByRole("dialog")).toContainText(
    `Сопоставлено: ${albumTrackCount} из ${albumTrackCount}`,
  );
  await expect(
    page.getByRole("dialog").getByLabel("заменить заполненные"),
  ).toHaveCount(0);
  const coverField = page
    .getByRole("dialog")
    .locator(".musicbrainz-field")
    .filter({ hasText: "Обложка" });
  const coverCheckbox = coverField.getByRole("checkbox").first();
  await coverCheckbox.dispatchEvent("click");
  await expect(coverCheckbox).toBeChecked();
  await page.getByRole("button", { name: "Далее" }).dispatchEvent("click");
  await page
    .getByRole("button", { name: /^Применить к/ })
    .dispatchEvent("click");
  await expect
    .poll(() => firstAlbum.locator("img").getAttribute("src"))
    .not.toBe(originalCover);
  const coverAfterMusicBrainz = await firstAlbum
    .locator("img")
    .getAttribute("src");
  const coverTarget = firstAlbum.locator(".album-cover");
  await coverTarget.evaluate((element) => {
    element.dispatchEvent(
      new DragEvent("dragenter", {
        bubbles: true,
        dataTransfer: new DataTransfer(),
      }),
    );
  });
  await expect(coverTarget).toContainText("Отпустите обложку");
  await expect(coverTarget).toHaveClass(/drop-target/);
  await expect(coverTarget).toHaveCSS("filter", "brightness(1.18)");
  await coverTarget.evaluate((element) => {
    element.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
  });
  const dropFile = async (name: string, type: string, base64: string) => {
    await coverTarget.evaluate(
      (element, file) => {
        const bytes = Uint8Array.from(atob(file.base64), (char) =>
          char.charCodeAt(0),
        );
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], file.name, { type: file.type }));
        element.dispatchEvent(
          new DragEvent("drop", {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
          }),
        );
      },
      { name, type, base64 },
    );
  };
  await dropFile("not-cover.gif", "image/gif", "R0lGODlh");
  await expect(page.locator(".toast")).toContainText("JPEG, PNG или WebP");
  await coverTarget.evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.png", {
        type: "image/png",
      }),
    );
    element.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }),
    );
  });
  await expect(page.locator(".toast")).toContainText("JPEG, PNG или WebP");
  const droppedCover = (
    await readFile(path.resolve(".fixtures/cover.png"))
  ).toString("base64");
  await dropFile("dropped-cover.png", "image/png", droppedCover);
  const coverDialog = page.getByRole("dialog");
  await expect(coverDialog).toContainText(
    "Применить обложку «dropped-cover.png»",
  );
  await expect(coverDialog).toBeFocused();
  await coverDialog
    .getByRole("button", { name: "Отмена" })
    .dispatchEvent("click");
  await expect(coverDialog).not.toBeVisible();
  await expect(firstAlbum.locator("img")).toHaveAttribute(
    "src",
    coverAfterMusicBrainz!,
  );
  await dropFile("dropped-cover.png", "image/png", droppedCover);
  await expect(coverDialog).toBeFocused();
  await coverDialog.dispatchEvent("keydown", { key: "Enter" });
  await expect(coverDialog).not.toBeVisible();
  await expect
    .poll(() => firstAlbum.locator("img").getAttribute("src"))
    .not.toBe(coverAfterMusicBrainz);
  await firstAlbum.dispatchEvent("contextmenu", { clientX: 300, clientY: 300 });
  await page
    .getByRole("menuitem", { name: "Открыть в проводнике" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("menu", { name: "Контекстное меню", exact: true }),
  ).not.toBeVisible();

  await page.screenshot({ path: `.test-data/library-${browser}.png` });
  const rows = page.getByTestId("track-row");
  await rows
    .first()
    .dispatchEvent("contextmenu", { clientX: 900, clientY: 400 });
  await expect(
    page.getByRole("menu", { name: "Контекстное меню", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Открыть в проводнике" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("menu", { name: "Контекстное меню", exact: true }),
  ).not.toBeVisible();
  expect(explorerRequests.map((request) => request.kind)).toEqual([
    "album",
    "track",
  ]);
  await downloadsTile.locator(".list-tile-main").click();
  // Exercise every browser decoder exposed by the catalog, seeking, and range
  // responses with actual audio bytes. WAV tag support is verified separately.
  for (const format of ["mp3", "flac", "m4a", "aac", "ogg", "opus"]) {
    const row = page.locator(
      `[data-testid="track-row"][data-format="${format}"]`,
    );
    await row.dblclick();
    await expect
      .poll(
        () =>
          page.locator("audio").evaluate((a: HTMLAudioElement) => a.readyState),
        { message: `${browser}: decode ${format}` },
      )
      .toBeGreaterThanOrEqual(2);
    await page.locator("audio").evaluate((a: HTMLAudioElement) => {
      a.pause();
      a.currentTime = 1;
    });
    await expect
      .poll(() =>
        page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime),
      )
      .toBeGreaterThanOrEqual(0.9);
  }
  const flac = () =>
    page.locator('[data-testid="track-row"][data-format="flac"]');
  await expect(page.locator(".track-number")).toHaveCount(0);
  await expect(page.locator(".track-copy")).toHaveCount(0);
  await expect(page.locator(".track-format")).toHaveCount(0);
  await expect(page.locator(".album-formats")).toHaveCount(0);
  const taggedAlbumHeader = page
    .locator(".track-album-header")
    .filter({ hasText: "Исполнитель альбома" });
  await expect(taggedAlbumHeader).toContainText("Исполнитель альбома");
  await expect(taggedAlbumHeader).not.toContainText("FLAC");
  await page
    .locator(".artists-panel")
    .locator(".list-tile-main")
    .filter({ hasText: "Исполнитель альбома" })
    .click({ modifiers: ["Control"] });
  await expect(rows).toHaveCount(6);
  await flac().locator(".list-tile-main").dispatchEvent("click");
  await expect(flac()).toHaveClass(/selected/);
  await expect(flac().locator(".list-tile-main")).toHaveCSS(
    "box-shadow",
    /inset/,
  );
  const nowPlaying = page.locator(".now-playing");
  await expect(
    nowPlaying.getByRole("button", { name: /Открыть альбом/ }),
  ).toBeVisible();
  const playerRating = page.locator(".player .compact-rating");
  await playerRating.dispatchEvent("click");
  const playerRatingBubble = page.getByRole("dialog", {
    name: "Изменить оценку",
  });
  const [playerRatingBox, playerRatingBubbleBox] = await Promise.all([
    playerRating.boundingBox(),
    playerRatingBubble.boundingBox(),
  ]);
  expect(playerRatingBox).not.toBeNull();
  expect(playerRatingBubbleBox).not.toBeNull();
  expect(playerRatingBubbleBox!.y + playerRatingBubbleBox!.height).toBeLessThan(
    playerRatingBox!.y,
  );
  expect(playerRatingBubbleBox!.y).toBeGreaterThanOrEqual(8);
  await playerRatingBubble.dispatchEvent("keydown", { key: "Escape" });
  await expect(playerRatingBubble).toHaveCount(0);
  expect(
    await nowPlaying
      .locator(".now-copy")
      .evaluate((copy) => [...copy.children].map((child) => child.className)),
  ).toEqual(["now-artists", "now-track-link"]);
  await artistButton.click({ modifiers: ["Control"] });
  await expect(artistRow).not.toHaveClass(/selected/);
  const liveAlbumsPanel = page.locator('[data-panel-id="albums"]');
  const liveArtistsPanel = page.locator('[data-panel-id="artists"]');
  await page
    .locator('[data-panel-id="albums"]')
    .getByRole("button", { name: "Закрыть панель «Альбомы»" })
    .dispatchEvent("click");
  await expect(liveAlbumsPanel).toBeHidden();
  await nowPlaying
    .getByRole("button", { name: /Открыть альбом/ })
    .dispatchEvent("click");
  await expect(liveAlbumsPanel).toBeHidden();
  await expect(liveAlbumsPanel.locator(".album-card.selected")).toHaveCount(0);
  await expect(
    page
      .locator(".artists-panel .list-tile.selected")
      .filter({ hasText: "Исполнитель альбома" }),
  ).toHaveCount(1);
  await expect(rows).toHaveCount(6);
  await expect(page.locator(".panel-transition-snapshot")).toHaveCount(0);
  await page
    .locator('[data-panel-id="artists"]')
    .getByRole("button", { name: "Закрыть панель «Исполнители»" })
    .dispatchEvent("click");
  await expect(liveArtistsPanel).toBeHidden();
  await nowPlaying
    .getByRole("button", { name: "Открыть исполнителя «Исполнитель альбома»" })
    .dispatchEvent("click");
  await expect(liveArtistsPanel).toBeHidden();
  await expect(liveAlbumsPanel).toBeHidden();
  await expect(rows).toHaveCount(6);
  await expect(page.locator(".panel-transition-snapshot")).toHaveCount(0);
  await downloadsTile.locator(".list-tile-main").dispatchEvent("click");
  await page.locator("audio").evaluate((a: HTMLAudioElement) => {
    a.loop = true;
    a.currentTime = 0.8;
    return a.play();
  });
  await flac().locator(".list-tile-main").dispatchEvent("click");
  await flac().dispatchEvent("contextmenu");
  await page
    .getByRole("menuitem", { name: "Редактировать теги" })
    .dispatchEvent("click");
  await expect(page.getByLabel("Название", { exact: true })).toHaveValue(
    "Первый трек",
  );
  await page.getByLabel("Название", { exact: true }).fill("Обновлённый трек");
  await page
    .getByRole("button", { name: "Далее", exact: true })
    .dispatchEvent("click");
  const tagPreview = page.getByRole("dialog", {
    name: "Изменение тегов: предварительный просмотр",
  });
  await expect(tagPreview).toBeVisible();
  await expect(
    tagPreview.getByRole("button", {
      name: "Применить к 1 файлам",
      exact: true,
    }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Применить к 1 файлам", exact: true })
    .dispatchEvent("click");
  await expect(flac()).toContainText("Обновлённый трек");
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a: HTMLAudioElement) => !a.paused),
    )
    .toBe(true);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => {
    a.pause();
    a.loop = false;
  });
  await flac().locator(".list-tile-main").dispatchEvent("click");
  await flac().dispatchEvent("contextmenu");
  await page
    .getByRole("menuitem", { name: "Перенести треки" })
    .dispatchEvent("click");
  await expect(page.getByRole("dialog")).toBeFocused();
  await page
    .getByLabel("Куда перенести")
    .selectOption({ label: `Collection renamed ${browser}` });
  await page
    .getByRole("button", { name: "Далее", exact: true })
    .dispatchEvent("click");
  const movePreview = page.getByRole("dialog", {
    name: "Перенос: предварительный просмотр",
  });
  await expect(movePreview).toBeVisible();
  await expect(
    movePreview.getByRole("button", {
      name: "Применить к 1 файлам",
      exact: true,
    }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Применить к 1 файлам", exact: true })
    .dispatchEvent("click");
  await expect(rows).toHaveCount(6);
  await page
    .getByRole("button", { name: "Сбросить библиотеки" })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", { name: "Сбросить библиотеки" }),
  ).toHaveCount(0);
  await collectionTile.locator(".list-tile-main").dispatchEvent("click");
  await expect(rows).toHaveCount(1);
  await flac().locator(".list-tile-main").dispatchEvent("click");
  await flac().dispatchEvent("contextmenu");
  await page
    .getByRole("menuitem", { name: "Удалить треки" })
    .dispatchEvent("click");
  await expect(page.getByRole("dialog")).toBeFocused();
  await page.getByRole("button", { name: "Далее" }).dispatchEvent("click");
  await page
    .getByRole("button", { name: /^Применить к/ })
    .dispatchEvent("click");
  await expect(rows).toHaveCount(0);
  await page
    .getByRole("button", { name: "Открыть настройки" })
    .dispatchEvent("click");
  await expect(
    page
      .locator(".history-item")
      .filter({ has: page.getByText("Удаление", { exact: true }) })
      .first()
      .getByRole("button", { name: "Восстановить", exact: true }),
  ).toHaveCount(0);
  const settingsWorkspace = page.getByRole("main", { name: "Настройки" });
  await page
    .getByRole("button", { name: "Вернуться в каталог", exact: true })
    .dispatchEvent("click");
  await expect(settingsWorkspace).not.toBeVisible();
  await collectionTile.locator(".list-tile-main").dispatchEvent("contextmenu");
  await libraryMenu
    .getByRole("menuitem", { name: "Удалить" })
    .dispatchEvent("click");
  const finalRemoveLibraryDialog = page.getByRole("dialog", {
    name: "Отключить библиотеку?",
  });
  await expect(finalRemoveLibraryDialog).toBeVisible();
  await finalRemoveLibraryDialog
    .getByRole("button", { name: "Отключить", exact: true })
    .dispatchEvent("click");
  await expect(
    page.getByRole("button", {
      name: new RegExp(`Collection renamed ${browser}`),
    }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("album actions do not interrupt active playback", async ({
  page,
}, info) => {
  const browser = info.project.name;
  const source = path.resolve(
    ".test-data/browser",
    browser,
    "cover-mode",
    "Downloads",
  );
  const libraryName = `Playback state ${browser}`;
  await page.goto("/");

  await page.locator(".add-library").click();
  await page.getByLabel("Путь к папке", { exact: true }).fill(source);
  await page.getByLabel("Название библиотеки").fill(libraryName);
  await page.getByRole("button", { name: "Подключить", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();

  const library = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: libraryName });
  await library.locator(".list-tile-main").click();
  const track = page.getByTestId("track-row").first();
  await expect(track).toBeVisible();
  await track.dblclick();

  const audio = page.locator("audio");
  await expect
    .poll(() =>
      audio.evaluate((element: HTMLAudioElement) => element.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  await audio.evaluate((element: HTMLAudioElement) => {
    element.loop = true;
    element.currentTime = 0.8;
    return element.play();
  });
  const audioSource = await audio.getAttribute("src");
  expect(audioSource).not.toBeNull();
  const expectPlaybackToContinue = async () => {
    await expect
      .poll(() =>
        audio.evaluate(
          (element: HTMLAudioElement) =>
            !element.paused && element.currentTime > 0.8,
        ),
      )
      .toBe(true);
    await expect(audio).toHaveAttribute("src", audioSource!);
  };

  const firstAlbum = page.locator(".albums-panel .album-card").first();
  await expect(firstAlbum).toBeVisible();
  const albumId = await firstAlbum.getAttribute("data-selection-key");
  const album = page.locator(
    `.album-card[data-selection-key=${JSON.stringify(albumId)}]`,
  );
  const chooseAction = async (name: string) => {
    await album.click({ button: "right" });
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await chooseAction("Изменить оценку…");
  await page
    .getByRole("dialog", { name: "Изменить оценку" })
    .getByRole("button", { name: "4 из 5" })
    .click();
  await expectPlaybackToContinue();
  await expect(album.getByRole("img", { name: "Оценка 4 из 5" })).toBeVisible();
  await chooseAction("Отметить просмотренными");
  await expectPlaybackToContinue();
  await expect(album.getByRole("img", { name: "Просмотрен" })).toBeVisible();
  await chooseAction("Добавить в закладки");
  await expectPlaybackToContinue();
  await expect(album.getByRole("img", { name: "В закладках" })).toBeVisible();
  await audio.evaluate((element: HTMLAudioElement) => {
    element.pause();
    element.loop = false;
  });
});

test("cover mode shows the album, artwork and quick playback search", async ({
  page,
}, info) => {
  const browser = info.project.name;
  const source = path.resolve(
    ".test-data/browser",
    browser,
    "cover-mode",
    "Downloads",
  );
  let libraryName = `Cover mode Downloads ${browser}`;
  const librariesLoaded = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/libraries" && response.ok(),
  );
  await page.goto("/");
  const libraryResponse = await librariesLoaded;
  const libraries = (await libraryResponse.json()) as {
    name: string;
    path: string;
  }[];
  const connected = libraries.find(
    (library) => path.resolve(library.path) === source,
  );
  if (connected) libraryName = connected.name;

  let libraryTile = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: libraryName });
  if ((await libraryTile.count()) === 0) {
    await page.locator(".add-library").click();
    await page.getByLabel("Путь к папке", { exact: true }).fill(source);
    await page.getByLabel("Название библиотеки").fill(libraryName);
    await page.getByRole("button", { name: "Подключить", exact: true }).click();
    await expect(page.getByRole("dialog")).not.toBeVisible();
    libraryTile = page
      .locator(".libraries-panel .list-tile")
      .filter({ hasText: libraryName });
  }
  await expect(libraryTile).toBeVisible();
  await libraryTile.locator(".list-tile-main").click();
  await expect
    .poll(() => page.getByTestId("track-row").count(), { timeout: 20_000 })
    .toBe(7);
  const coverModeToggle = page.locator(".cover-mode-toggle");
  await expect(coverModeToggle).toBeEnabled();
  await page.route("**/api/queue/*/album-block?*", async (route) => {
    const response = await route.fetch();
    const block = await response.json();
    await route.fulfill({
      json: {
        ...block,
        totalBlocks: 1,
        blocks: [
          {
            position: block.position,
            albumKey: block.tracks[0].albumKey,
            title: block.tracks[0].albumTitle,
          },
        ],
        previousPosition: null,
        nextPosition: null,
      },
    });
  });
  await coverModeToggle.click();
  const coverMode = page.getByRole("main", { name: "Режим обложки" });
  await expect(coverMode).toBeVisible();
  await expect(coverMode.getByRole("heading", { level: 2 })).toContainText(
    "Первый трек",
  );
  await expect(coverMode.locator(".cover-album-navigation")).toHaveCount(0);
  await expect(coverMode.locator(".cover-album-dot")).toHaveCount(0);
  await expect(coverMode.locator(".cover-tracklist")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  const artwork = coverMode.locator(".cover-mode-artwork");
  const expectArtworkGeometry = async () => {
    await expect(artwork).toHaveCSS("grid-column-start", "2");
    await expect(artwork).toHaveCSS("grid-row-start", "1");
    await expect
      .poll(() =>
        artwork.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const area = element.parentElement!;
          const areaBounds = area.getBoundingClientRect();
          const style = getComputedStyle(area);
          const columns = style.gridTemplateColumns.split(" ").map(parseFloat);
          const gap = parseFloat(style.columnGap);
          const left = areaBounds.left + columns[0] + gap;
          const right = left + columns[1];
          const caption = element
            .closest(".cover-mode-album-panel")!
            .querySelector(".cover-mode-album-caption")!
            .getBoundingClientRect();
          return (
            bounds.width > 200 &&
            Math.abs(bounds.width - bounds.height) < 1 &&
            caption.bottom <= bounds.top + 1 &&
            bounds.left >= left - 1 &&
            bounds.right <= right + 1 &&
            area.scrollWidth <= area.clientWidth
          );
        }),
      )
      .toBe(true);
  };
  const originalViewport = page.viewportSize()!;
  await expectArtworkGeometry();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expectArtworkGeometry();
  await expect
    .poll(async () => (await artwork.boundingBox())!.width)
    .toBeGreaterThanOrEqual(600);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expectArtworkGeometry();
  await page.setViewportSize({ width: 1600, height: 420 });
  await expectArtworkGeometry();
  await page.setViewportSize({ width: 800, height: 1000 });
  await expectArtworkGeometry();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectArtworkGeometry();
  await page.setViewportSize(originalViewport);
  await page.locator(".app-shell").evaluate((element) => {
    element.classList.add("layout--portrait");
  });
  await expectArtworkGeometry();
  await page.locator(".app-shell").evaluate((element) => {
    element.classList.remove("layout--portrait");
  });
  await coverModeToggle.click();
  await expect(coverMode).toBeHidden();
  await page.unroute("**/api/queue/*/album-block?*");
  // Reproduce readiness preceding the player's loadedmetadata handler, without
  // a wall-clock sleep. Releasing this gate must actually start playback.
  await page.evaluate(() => {
    const metadata = new Promise<HTMLAudioElement>((resolve) => {
      document.addEventListener(
        "loadedmetadata",
        (event) => {
          event.stopImmediatePropagation();
          resolve(event.target as HTMLAudioElement);
        },
        { capture: true, once: true },
      );
    });
    (
      window as unknown as { releaseMetadata: () => Promise<void> }
    ).releaseMetadata = async () => {
      const audio = await metadata;
      audio.dispatchEvent(new Event("loadedmetadata"));
    };
  });
  await page.getByTestId("track-row").first().dblclick();
  await expect
    .poll(() =>
      page
        .locator("audio")
        .evaluate((audio: HTMLAudioElement) => audio.readyState),
    )
    .toBeGreaterThanOrEqual(2);
  const currentTrack = page.getByTestId("track-row").first();
  await expect
    .poll(() =>
      page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.paused),
    )
    .toBe(true);
  await page.evaluate(() =>
    (
      window as unknown as { releaseMetadata: () => Promise<void> }
    ).releaseMetadata(),
  );
  // readyState can advance before loadedmetadata's autoplay handler runs.
  // Wait for playback itself before pausing, or a late play() can restart the
  // three-second fixture and advance the queue during navigation assertions.
  await expect
    .poll(() =>
      page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.paused),
    )
    .toBe(false);
  await page.getByRole("button", { name: "Пауза", exact: true }).click();
  await expect
    .poll(() =>
      page.locator("audio").evaluate((audio: HTMLAudioElement) => audio.paused),
    )
    .toBe(true);
  await expect(currentTrack).toHaveClass(/current-queue-item/);
  await expect(
    currentTrack.locator(".list-tile-status-icon svg"),
  ).toBeVisible();
  await currentTrack.locator(".list-tile-main").click();
  await expect(currentTrack).toHaveClass(/selected/);
  await expect
    .poll(() =>
      currentTrack.evaluate((row) => {
        const marker = row.querySelector<HTMLElement>(
          ".list-tile-related-marker",
        );
        const icon = row.querySelector<HTMLElement>(
          ".list-tile-status-icon svg",
        );
        const label = row.querySelector<HTMLElement>(".list-tile-label");
        if (!marker || !icon || !label) return false;
        return (
          getComputedStyle(marker).backgroundColor ===
            getComputedStyle(icon).color &&
          getComputedStyle(icon).color === getComputedStyle(label).color
        );
      }),
    )
    .toBe(true);
  await expect(libraryTile).toHaveClass(/current-queue-item/);
  await expect(libraryTile.locator(".list-tile-status-icon svg")).toBeVisible();
  await expect(
    page.locator(".albums-panel .album-card.current-queue-item"),
  ).toHaveCount(1);
  await expect(
    page.locator(".albums-panel .album-current-queue-icon"),
  ).toBeVisible();
  await expect(
    page.locator(".genres-panel .list-tile.current-queue-item"),
  ).toHaveCount(1);
  await expect(
    page.locator(".artists-panel .artist-row.current-queue-item"),
  ).toHaveCount(1);

  await expect(coverModeToggle).toHaveAttribute("aria-pressed", "false");
  await expect(coverModeToggle).toHaveCSS("width", "60px");
  await expect(coverModeToggle).toHaveCSS("height", "36px");
  await expect(coverModeToggle.locator(".icon-toggle-thumb svg")).toBeVisible();
  await expect(coverModeToggle.locator(".icon-toggle-thumb svg")).toHaveClass(
    /lucide-disc-3/,
  );
  await expect(coverModeToggle.locator(".icon-toggle-thumb svg")).toHaveCSS(
    "width",
    "21px",
  );
  let firstBlockPosition: number | null = null;
  let firstBlock: Record<string, any> | null = null;
  let visualTrack: Record<string, any> | null = null;
  let longQueue = false;
  await page.route("**/api/tracks?*", async (route) => {
    const filter = JSON.parse(
      new URL(route.request().url()).searchParams.get("filter") || "{}",
    );
    if (!filter.albumIds?.includes("visual-second-album")) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: { items: [visualTrack], total: 1, offset: 0, limit: 200 },
    });
  });
  await page.route("**/api/queue/*/album-block?*", async (route) => {
    const requestedPosition = Number(
      new URL(route.request().url()).searchParams.get("position"),
    );
    if (!firstBlock) {
      const response = await route.fetch();
      firstBlock = await response.json();
      firstBlockPosition = requestedPosition;
    }
    const block = firstBlock;
    const visualBlockPosition = firstBlockPosition === 0 ? 1 : 0;
    visualTrack = {
      ...block.tracks[0],
      id: "visual-second-album-track",
      title: "Второй альбом",
      albumTitle: "Второй альбом",
      albumKey: "visual-second-album",
    };
    const blocks = [
      {
        position: firstBlockPosition,
        albumKey: block.tracks[0].albumKey,
        title: block.tracks[0].albumTitle,
      },
      {
        position: visualBlockPosition,
        albumKey: visualTrack.albumKey,
        title: visualTrack.albumTitle,
      },
    ];
    if (longQueue)
      for (let index = 2; index < 1000; index++)
        blocks.push({
          position: index,
          albumKey:
            index % 2 ? "visual-second-album" : block.tracks[0].albumKey,
          title: `Альбом ${index + 1}`,
        });
    await route.fulfill({
      json:
        requestedPosition !== firstBlockPosition
          ? {
              ...block,
              position: requestedPosition,
              previousPosition: firstBlockPosition,
              nextPosition: firstBlockPosition,
              totalBlocks: blocks.length,
              blocks,
              tracks: [visualTrack],
            }
          : {
              ...block,
              position: firstBlockPosition,
              previousPosition: visualBlockPosition,
              nextPosition: visualBlockPosition,
              totalBlocks: blocks.length,
              blocks,
            },
    });
  });
  await coverModeToggle.click();
  await expect(coverModeToggle).toHaveAttribute("aria-pressed", "true");
  await expect(coverModeToggle.locator(".icon-toggle-thumb svg")).toBeVisible();
  await expect(coverModeToggle.locator(".icon-toggle-thumb")).toHaveCSS(
    "transform",
    "matrix(1, 0, 0, 1, 24, 0)",
  );
  await expect(coverMode).toBeVisible();
  await expect(coverMode.locator(".cover-album-navigation")).toHaveCount(2);
  await expectArtworkGeometry();
  await expect(page.locator(".workspace")).toBeHidden();
  await expect(page.locator(".app-shell")).toHaveClass(/app-shell--cover-mode/);
  await expect(page.locator(".app-shell")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await expect(page.locator(".panel-visibility-controls")).toHaveCount(0);
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(page.locator(".player")).toBeVisible();
  await expect(page.locator(".catalog-filter-add")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Открыть настройки" }),
  ).toHaveCount(1);
  await expect(page.locator(".cover-mode-toggle")).toBeVisible();
  await expect(coverMode).toHaveCSS("background-image", "none");
  await expect(coverMode.getByRole("heading", { level: 2 })).toContainText(
    "Первый трек",
  );
  await page
    .getByRole("button", { name: "Развернуть окно на весь экран" })
    .click();
  await expect
    .poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
    .toBe(true);
  await expect(page.locator(".app-shell")).toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
  await expect(coverMode).toHaveCSS("background-image", "none");
  await page
    .getByRole("button", { name: "Свернуть окно из полноэкранного режима" })
    .click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement === null))
    .toBe(true);
  await expect
    .poll(() => coverMode.locator(".cover-track-row").count())
    .toBeGreaterThan(0);
  await expect(coverMode.locator(".cover-track-row.current")).toHaveCount(1);
  await expect(
    coverMode.locator(".cover-track-row.current .cover-track-title"),
  ).toBeVisible();
  await expect(
    coverMode.locator(".cover-track-row.current .cover-track-title"),
  ).toHaveText("Первый трек");
  const audioSource = await page.locator("audio").getAttribute("src");
  const initialArtworkWidth = (await artwork.boundingBox())!.width;
  await expect(coverMode.locator(".cover-album-dot")).toHaveCount(2);
  await coverMode.getByRole("button", { name: "Следующий альбом" }).click();
  await expect(coverMode.getByRole("heading", { level: 1 })).toHaveText(
    "Второй альбом",
  );
  await expect(coverMode.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(coverMode.locator(".cover-mode-artist")).toHaveCount(0);
  await expect(coverMode.locator(".cover-mode-album-state")).toBeVisible();
  await expect(coverMode.locator(".cover-track-title")).toHaveText(
    "Второй альбом",
  );
  await expect(coverMode.locator(".cover-album-dot").nth(1)).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.locator("audio")).toHaveAttribute("src", audioSource!);
  await coverMode.locator(".cover-album-dot").first().focus();
  await page.keyboard.press("Enter");
  await expect(coverMode.getByRole("heading", { level: 2 })).toContainText(
    "Первый трек",
  );
  await expect(coverMode.locator(".cover-album-dot").first()).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(coverMode.locator(".cover-album-dot").first()).toBeFocused();
  await expect(page.locator("audio")).toHaveAttribute("src", audioSource!);
  expect((await artwork.boundingBox())!.width).toBeCloseTo(
    initialArtworkWidth,
    0,
  );
  await page.setViewportSize({ width: 800, height: 600 });
  await coverMode.evaluate((element) => {
    element.scrollTop = 0;
  });
  await coverMode.getByRole("button", { name: "Следующий альбом" }).click();
  await expect(coverMode.getByRole("heading", { level: 1 })).toHaveText(
    "Второй альбом",
  );
  expect(await coverMode.evaluate((element) => element.scrollTop)).toBe(0);
  await coverMode.getByRole("button", { name: "Предыдущий альбом" }).click();
  await page.setViewportSize(originalViewport);
  longQueue = true;
  await coverMode.getByRole("button", { name: "Следующий альбом" }).click();
  await expect(coverMode.locator(".cover-album-dot-strip")).toHaveCSS(
    "width",
    "28000px",
  );
  expect(await coverMode.locator(".cover-album-dot").count()).toBeLessThan(100);
  const selectedDot = coverMode.locator(
    '.cover-album-dot[aria-current="true"]',
  );
  await selectedDot.focus();
  await page.keyboard.press("End");
  await expect(selectedDot).toHaveAttribute("data-block-position", "999");
  await expect(selectedDot).toBeFocused();
  await page.keyboard.press("Home");
  await expect(coverMode.getByRole("heading", { level: 2 })).toContainText(
    "Первый трек",
  );
  await expect(page.locator("audio")).toHaveAttribute("src", audioSource!);
  await page.unroute("**/api/queue/*/album-block?*");
  await page.unroute("**/api/tracks?*");
  await page.screenshot({ path: `.test-data/cover-mode-${browser}.png` });

  await coverMode.locator(".cover-track-row").first().click();
  await expect(coverMode.locator(".cover-track-row").first()).toHaveAttribute(
    "aria-current",
    "true",
  );

  const coverSearch = page.locator(".cover-search");
  const coverSearchInput = coverSearch.getByLabel("Поиск музыки");
  const openSearch = coverSearch.getByRole("button", { name: "Открыть поиск" });
  await expect(openSearch).toBeVisible();
  await openSearch.click();
  await expect(coverSearchInput).toBeFocused();
  await expect(coverSearchInput).toHaveAttribute(
    "placeholder",
    "Треки, артисты, альбомы",
  );
  const [topbarBox, coverSearchBox] = await Promise.all([
    page.locator(".topbar").boundingBox(),
    coverSearch.locator(".search").boundingBox(),
  ]);
  expect(topbarBox).not.toBeNull();
  expect(coverSearchBox).not.toBeNull();
  expect(coverSearchBox!.width).toBe(220);
  expect(
    Math.abs(
      coverSearchBox!.y +
        coverSearchBox!.height / 2 -
        (topbarBox!.y + topbarBox!.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  await expect(
    page.getByRole("dialog", { name: "Результаты поиска" }),
  ).toHaveCount(0);
  await coverSearchInput.fill("проверка");
  await coverSearch.getByRole("button", { name: "Очистить поиск" }).click();
  await expect(coverSearchInput).toHaveValue("");
  await expect(coverSearchInput).toBeFocused();
  await expect(
    page.getByRole("dialog", { name: "Результаты поиска" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(openSearch).toBeFocused();
  await expect(coverMode).toBeVisible();
  await openSearch.click();
  await coverSearchInput.fill("проверка");
  await page.keyboard.press("Escape");
  await expect(openSearch).toBeFocused();
  await expect(coverSearchInput).toHaveValue("");
  await expect(coverMode).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Результаты поиска" }),
  ).toHaveCount(0);
  await openSearch.click();
  await coverSearchInput.fill("Первый трек");
  await expect(
    coverSearch.getByRole("button", { name: "Очистить поиск" }),
  ).toBeVisible();
  const quickSearch = page.getByRole("dialog", { name: "Результаты поиска" });
  const quickSearchBox = await quickSearch.boundingBox();
  expect(quickSearchBox).not.toBeNull();
  expect(quickSearchBox!.y).toBeGreaterThan(
    coverSearchBox!.y + coverSearchBox!.height,
  );
  expect(
    Math.abs(
      quickSearchBox!.x +
        quickSearchBox!.width / 2 -
        (topbarBox!.x + topbarBox!.width / 2),
    ),
  ).toBeLessThanOrEqual(1);
  await expect(
    quickSearch.getByRole("heading", { name: "Треки" }),
  ).toBeVisible();
  const searchRows = quickSearch.locator(".quick-search-result");
  const rowCount = await searchRows.count();
  for (let index = 0; index < Math.min(rowCount, 3); index += 1) {
    await searchRows.nth(index).hover();
    await expect(coverMode).toBeVisible();
    await expect(quickSearch).toBeVisible();
  }
  await quickSearch
    .locator(".quick-search-result")
    .filter({ hasText: "Первый трек" })
    .first()
    .click();
  await expect(quickSearch).not.toBeVisible();
  await expect(coverSearchInput).toHaveValue("");

  await coverMode
    .getByRole("button", { name: "Открыть обложку в оригинальном размере" })
    .click();
  const artworkViewer = page.getByRole("dialog", {
    name: "Просмотр обложки",
  });
  await expect(artworkViewer).toBeVisible();
  await expect(artworkViewer.locator("img")).toHaveClass(/fit/);
  await expect(artworkViewer.locator("img")).toHaveCSS("height", "800px");
  await artworkViewer.locator("img").click();
  await expect(artworkViewer.locator("img")).toHaveClass(/original/);
  await expect
    .poll(() =>
      artworkViewer.locator("img").evaluate((image: HTMLImageElement) => {
        return (
          image.width === image.naturalWidth &&
          image.height === image.naturalHeight
        );
      }),
    )
    .toBe(true);
  await artworkViewer.locator(".artwork-viewer-scroll").click({
    position: { x: 4, y: 4 },
  });
  await expect(artworkViewer).not.toBeVisible();

  await coverMode
    .getByRole("button", { name: "Открыть обложку в оригинальном размере" })
    .click();
  await page.keyboard.press("Escape");
  await expect(artworkViewer).not.toBeVisible();
  await expect(coverMode).toBeVisible();

  await page.setViewportSize({ width: 500, height: 500 });
  await coverMode
    .getByRole("button", { name: "Открыть обложку в оригинальном размере" })
    .click();
  await expect(artworkViewer.locator("img")).toHaveClass(/fit/);
  await expect(artworkViewer.locator("img")).toHaveCSS("height", "400px");
  await artworkViewer.locator("img").click();
  await expect(artworkViewer.locator("img")).toHaveClass(/original/);
  await artworkViewer.locator(".artwork-viewer-scroll").click({
    position: { x: 4, y: 4 },
  });
  await expect(artworkViewer).not.toBeVisible();
  await page.setViewportSize({ width: 1600, height: 1000 });

  await page.locator(".cover-mode-toggle").click();
  await expect(coverMode).not.toBeVisible();
  await expect(page.locator(".workspace")).toBeVisible();
  await expect(page.locator(".panel-visibility-controls")).toBeVisible();
  await expect(libraryTile).toHaveClass(/selected/);

  await page.locator(".cover-mode-toggle").click();
  await page.locator(".cover-mode-toggle").click();
  await expect(coverMode).not.toBeVisible();
});

test("library folders expand independently and support Ctrl selection", async ({
  page,
}, info) => {
  const browser = info.project.name;
  const tree = path.resolve(".test-data/browser", browser, "folders", "Tree");
  const name = `Tree controls ${browser}`;
  const explorerRequests: { kind: string; relativePath?: string }[] = [];
  await page.route("**/api/explorer", async (route) => {
    explorerRequests.push(route.request().postDataJSON());
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  await page.locator(".add-library").click();
  await page.getByLabel("Путь к папке", { exact: true }).fill(tree);
  await page.getByLabel("Название библиотеки").fill(name);
  await page.getByRole("button", { name: "Подключить", exact: true }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const treeTile = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: name });
  await treeTile.locator(".list-tile-main").click();
  await expect(treeTile).toHaveClass(/selected/);
  await treeTile.dispatchEvent("contextmenu", { clientX: 200, clientY: 200 });
  await page.getByRole("menuitem", { name: "Открыть в проводнике" }).click();
  await expect(page.getByTitle("Rock", { exact: true })).toHaveCount(0);
  await treeTile
    .getByRole("button", { name: `Развернуть библиотеку «${name}»` })
    .click();
  const rockTile = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: "Rock" });
  const jazzTile = page
    .locator(".libraries-panel .list-tile")
    .filter({ hasText: "Jazz" });
  await rockTile.dispatchEvent("contextmenu", { clientX: 200, clientY: 250 });
  await page.getByRole("menuitem", { name: "Открыть в проводнике" }).click();
  expect(explorerRequests).toEqual([
    { kind: "library", libraryId: expect.any(String) },
    { kind: "folder", libraryId: expect.any(String), relativePath: "Rock" },
  ]);
  await rockTile
    .getByRole("button", { name: "Развернуть папку «Rock»" })
    .click();
  await jazzTile
    .getByRole("button", { name: "Развернуть папку «Jazz»" })
    .click();
  await expect(page.getByTitle(/Rock\\Live$/)).toBeVisible();
  await expect(
    jazzTile.getByRole("button", { name: "Свернуть папку «Jazz»" }),
  ).toBeVisible();
  await rockTile.getByRole("button", { name: "Свернуть папку «Rock»" }).click();
  await expect(page.getByTitle(/Rock\\Live$/)).toHaveCount(0);
  await rockTile
    .getByRole("button", { name: "Развернуть папку «Rock»" })
    .click();
  await rockTile.locator(".list-tile-main").click();
  await jazzTile.locator(".list-tile-main").click({ modifiers: ["Control"] });
  await expect(page.getByTestId("track-row")).toHaveCount(3);
  const rockAlbumTile = page.getByTitle(/Rock\\Album$/).locator("..");
  await rockAlbumTile
    .locator(".list-tile-main")
    .click({ modifiers: ["Control"] });
  await rockTile.locator(".list-tile-main").click({ modifiers: ["Control"] });
  await rockTile.locator(".list-tile-main").click({ modifiers: ["Control"] });
  await expect(rockAlbumTile).not.toHaveClass(/selected/);
  await expect(page.getByTestId("track-row")).toHaveCount(3);
});

test("panel selection supports Shift ranges and bounded marquee drag", async ({
  page,
}, info) => {
  const browser = info.project.name;
  const source = path.resolve(
    ".test-data/browser",
    browser,
    "selection",
    "Downloads",
  );
  const sources = [
    [`Selection A ${browser}`, source],
    [
      `Selection B ${browser}`,
      path.resolve(".test-data/browser", browser, "selection", "Collection"),
    ],
    [
      `Selection C ${browser}`,
      path.resolve(".test-data/browser", browser, "selection", "Tree"),
    ],
  ] as const;
  const createdNames: string[] = [];
  await page.goto("/");
  await expect(page.getByLabel("Поиск музыки")).toBeVisible();
  for (const [name, folder] of sources) {
    const response = await page.request.get("/api/libraries");
    const connected = (await response.json()) as { path: string }[];
    const normalizedFolder = path
      .resolve(folder)
      .replaceAll("/", "\\")
      .toLowerCase();
    if (
      connected.some(
        (library) =>
          path.resolve(library.path).replaceAll("/", "\\").toLowerCase() ===
          normalizedFolder,
      )
    )
      continue;
    await page.locator(".add-library").click();
    await page.getByLabel("Путь к папке", { exact: true }).fill(folder);
    await page.getByLabel("Название библиотеки").fill(name);
    await page.getByRole("button", { name: "Подключить", exact: true }).click();
    createdNames.push(name);
  }
  const libraryTile = page
    .locator(".libraries-panel .list-tile-main")
    .filter({ hasText: new RegExp(`Downloads|Selection A ${browser}`) })
    .first();
  await libraryTile.click();
  await expect
    .poll(() => page.getByTestId("track-row").count())
    .toBeGreaterThan(1);

  const libraryButtons = page.locator(
    ".libraries-panel .library-list > .library-container > .list-tile .list-tile-main",
  );
  await expect.poll(() => libraryButtons.count()).toBeGreaterThanOrEqual(3);
  await libraryButtons.nth(2).click();
  await libraryButtons.nth(0).click({ modifiers: ["Control"] });
  await libraryButtons.nth(1).click({ modifiers: ["Control", "Shift"] });
  await expect(
    page.locator(
      ".libraries-panel .library-list > .library-container > .list-tile.selected",
    ),
  ).toHaveCount(3);

  await page.locator(".libraries-panel .facet-reset").click();
  const libraryRows = page.locator(
    ".libraries-panel .library-list > .library-container > .list-tile",
  );
  const surface = page.locator(".libraries-panel .library-list");
  const first = await libraryRows.nth(0).boundingBox();
  const second = await libraryRows.nth(1).boundingBox();
  const surfaceBox = await surface.boundingBox();
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(surfaceBox).not.toBeNull();
  await page.mouse.move(first!.x + 40, first!.y + 4);
  await page.mouse.down();
  await page.mouse.move(
    second!.x + second!.width - 4,
    second!.y + second!.height - 4,
    { steps: 4 },
  );
  const marquee = page.getByTestId("selection-marquee");
  await expect(marquee).toBeVisible();
  const marqueeBox = await marquee.boundingBox();
  expect(marqueeBox).not.toBeNull();
  expect(marqueeBox!.x).toBeGreaterThanOrEqual(surfaceBox!.x - 1);
  expect(marqueeBox!.x + marqueeBox!.width).toBeLessThanOrEqual(
    surfaceBox!.x + surfaceBox!.width + 1,
  );
  await page.mouse.up();
  await expect(
    page.locator(
      ".libraries-panel .library-list > .library-container > .list-tile.selected",
    ),
  ).toHaveCount(2);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("");

  await libraryButtons.nth(2).click();
  await page.keyboard.down("Control");
  await page.mouse.move(first!.x + 40, first!.y + 4);
  await page.mouse.down();
  await page.mouse.move(
    second!.x + second!.width - 4,
    second!.y + second!.height - 4,
    { steps: 4 },
  );
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect(
    page.locator(
      ".libraries-panel .library-list > .library-container > .list-tile.selected",
    ),
  ).toHaveCount(3);

  for (const [surfaceSelector, candidateSelector, selectedSelector] of [
    [".genres-panel .genre-list", ".list-tile", ".list-tile.selected"],
    [".artists-panel .artist-scroll", ".list-tile", ".list-tile.selected"],
    [".albums-panel .album-scroll", ".album-card", ".album-card.selected"],
    [
      ".tracks-panel .track-scroll",
      '[data-testid="track-row"]',
      '[data-testid="track-row"].selected',
    ],
  ] as const) {
    // The previous filter reset can leave stale rows mounted while dependent
    // queries refetch. Measure only the new, settled panel data.
    await expect(page.locator(".workspace")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const candidates = page.locator(`${surfaceSelector} ${candidateSelector}`);
    if ((await candidates.count()) < 2) continue;
    const gestureTargets =
      candidateSelector === ".album-card"
        ? candidates.locator(".album-cover")
        : candidates;
    const a = await gestureTargets.nth(0).boundingBox();
    const b = await gestureTargets.nth(1).boundingBox();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    // Divider hit areas extend six pixels into the adjacent panel. Start inside
    // the row rather than grabbing the divider and resizing the artist panel.
    await page.mouse.move(a!.x + 12, a!.y + 3);
    await page.mouse.down();
    await page.mouse.move(b!.x + b!.width - 12, b!.y + b!.height - 3, {
      steps: 4,
    });
    await expect(marquee).toBeVisible();
    await page.mouse.up();
    await expect(
      page.locator(`${surfaceSelector} ${selectedSelector}`),
    ).toHaveCount(2);
    // The full suite can leave enough tracks to fill the viewport. A bottom
    // corner then belongs to a row, not empty space. Find a real empty hit target
    // (including the virtual list's top inset), outside divider hit areas.
    const panelSurface = page.locator(surfaceSelector);
    await panelSurface.evaluate((node) => {
      node.scrollTop = 0;
    });
    const emptyPoint = await panelSurface.evaluate((node) => {
      const box = node.getBoundingClientRect();
      for (let y = box.top + 4; y < box.bottom - 8; y += 8) {
        for (const x of [
          box.left + box.width / 2,
          box.left + 12,
          box.right - 20,
        ]) {
          const target = document.elementFromPoint(x, y);
          if (
            target &&
            node.contains(target) &&
            !target.closest(
              "[data-selection-key], [data-selection-ignore], button, a, input, textarea, select, [role=button]",
            )
          )
            return { x, y };
        }
      }
      return null;
    });
    expect(emptyPoint, `empty space in ${surfaceSelector}`).not.toBeNull();
    await page.mouse.click(emptyPoint!.x, emptyPoint!.y);
    await expect(
      page.locator(`${surfaceSelector} ${selectedSelector}`),
    ).toHaveCount(0);
    const reset = page.locator(`${surfaceSelector.split(" ")[0]} .facet-reset`);
    if (await reset.count()) await reset.click();
    if (surfaceSelector.includes("libraries")) await libraryTile.click();
  }

  for (const name of createdNames) {
    const tile = page
      .locator(".libraries-panel .list-tile")
      .filter({ hasText: name });
    await tile.dispatchEvent("contextmenu", { clientX: 200, clientY: 200 });
    await page.getByRole("menuitem", { name: "Удалить" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Отключить", exact: true })
      .click();
    await expect(tile).toHaveCount(0);
  }
});
