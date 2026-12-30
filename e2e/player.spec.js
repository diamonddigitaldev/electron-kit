"use strict";

// The dock (kit.ui.mountShell({ dock })) and full screen
// (kit.windows.createMain({ fullScreen: true })) in real Electron, on the
// demo's sample player. The dock is in line with the header and the content
// at each width, on every view, as tall as what's in it. In full screen the
// frame hides its rail, header, bottom bar and menu bar, and brings them back,
// whoever asked: the page, F11, Escape, or the menu's Settings.
//
// The window really goes full screen on Windows only. The tests' Linux display
// has no window manager to do it, so there the change is pushed to the page as
// the main process would, which is also how the frame is measured everywhere.

const path = require("path");
const fs = require("fs");
const { default: AxeBuilder } = require("@axe-core/playwright");
const { test, expect, transitionsDone } = require("./helpers/demo");
const { focused, ringProblem } = require("./helpers/focus");

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_ACCENTS = ["file-converter", "media-player", "dropgate"];

/** Show the sample player in the main window, in place of the demo's page. */
async function openPlayer(demo) {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    // The menu bar takes its room as the window first shows, so its size is set after.
    const win = await demo.app.browserWindow(main);
    await expect.poll(() => win.evaluate((w) => w.isVisible())).toBe(true);
    await expect.poll(async () => {
        await win.evaluate((w) => w.setContentSize(760, 600));
        return main.evaluate(() => [innerWidth, innerHeight]);
    }).toEqual([760, 600]);
    await demo.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === "Show Sample Player").click());
    await main.waitForURL(/player\.html$/);
    await expect(main.locator("body[data-ready=true]")).toBeAttached();
    await main.evaluate(() => document.fonts.ready.then(() => {}));
    return main;
}

/** Tell the page the window is full screen, or isn't, as the main process does. */
const push = (demo, on) => demo.app.evaluate(({ BrowserWindow }, on) => BrowserWindow.getAllWindows()[0].webContents.send("window:full-screen", on), on);

/** Whether the frame is drawn for full screen. */
const isFull = (page) => page.locator(".app-frame").evaluate((frame) => frame.classList.contains("kit-full-screen"));

/** An element's box, its edges to a tenth of a pixel. */
const edges = (locator) => locator.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return Object.fromEntries(Object.entries({ left, right, top, bottom }).map(([name, value]) => [name, Math.round(value * 10) / 10]));
});

async function violations(page) {
    const { violations } = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG_22_AA).analyze();
    return violations.flatMap((v) => v.nodes.map((node) => `${v.id}: ${node.target.join(" ")}: ${node.failureSummary.replace(/\s+/g, " ")}`));
}

test("the dock is under every view, in line with the header and the content, at each width, rail expanded or collapsed", async ({ demo }) => {
    const main = await openPlayer(demo);
    const win = await demo.app.browserWindow(main);
    const dock = main.locator("#dock");
    for (const width of [640, 900, 1400]) {
        await win.evaluate((w, width) => w.setContentSize(width, 640), width);
        await expect.poll(() => main.evaluate(() => innerWidth)).toBe(width);
        for (const toggle of ["Collapse", "Expand"]) {
            await main.getByRole("button", { name: toggle, exact: true }).click();
            for (const [view, content] of [["Player", "#film"], ["Queue", "#list"], ["Settings", ".settings-view"]]) {
                await main.getByRole("button", { name: view, exact: true }).click();
                await transitionsDone(main);
                const where = `${view}, ${width}px, after ${toggle}`;
                const [bar, header, body] = [await edges(dock), await edges(main.locator(".app-header")), await edges(main.locator(content))];
                expect([bar.left, bar.right], `${where}: the header`).toEqual([header.left, header.right]);
                expect(bar.left, `${where}: the content's left`).toBe(body.left);
                // The Queue is longer than the window, so its scrollbar takes some of the right.
                if (view !== "Queue") expect(bar.right, `${where}: the content's right`).toBe(body.right);
                const scroller = await edges(main.locator(".app-content"));
                expect(bar.top, `${where}: under the content`).toBeGreaterThanOrEqual(scroller.bottom - 4);
                expect(bar.bottom, `${where}: inside the window`).toBeLessThan(640);
                expect(await main.evaluate(() => document.documentElement.scrollHeight <= innerHeight), `${where}: the window doesn't scroll`).toBe(true);
            }
        }
    }
});

test("the dock is as tall as what's in it, the view takes the rest, and hidden it takes no room", async ({ demo }) => {
    const main = await openPlayer(demo);
    const film = main.locator("#film");
    const dock = main.locator("#dock");
    const [filmBefore, dockBefore] = [await edges(film), await edges(dock)];
    await main.locator(".player-row").evaluate((row) => (row.style.paddingBottom = "40px"));
    const [filmAfter, dockAfter] = [await edges(film), await edges(dock)];
    expect(dockAfter.bottom).toBe(dockBefore.bottom);
    expect(dockBefore.top - dockAfter.top).toBeCloseTo(40, 0);
    expect(filmBefore.bottom - filmAfter.bottom).toBeCloseTo(40, 0);

    await main.getByRole("button", { name: "Hide Controls" }).click();
    await expect(dock).toBeHidden();
    // The app gives its dock display: grid, which hidden still beats.
    expect((await edges(film)).bottom).toBe(dockBefore.bottom);
    await main.getByRole("button", { name: "Show Controls" }).click();
    expect(await edges(dock)).toEqual(dockAfter);
});

test("in full screen the view fills the window, the dock floats over it in the dark theme, and both come back as they were", async ({ demo }) => {
    const main = await openPlayer(demo);
    const [rail, header, film, dock] = [main.locator("#nav-rail"), main.locator(".app-header"), main.locator("#film"), main.locator("#dock")];
    await demo.useTheme(main, "light");
    const before = [await edges(rail), await edges(header), await edges(film), await edges(dock)];
    // The focus is in the header, which full screen hides.
    await main.getByRole("button", { name: "Hide Controls" }).focus();

    await push(demo, true);
    await expect.poll(() => isFull(main)).toBe(true);
    await expect(rail).toBeHidden();
    await expect(header).toBeHidden();
    const size = await main.evaluate(() => ({ right: innerWidth, bottom: innerHeight }));
    expect(await edges(film)).toEqual({ left: 0, top: 0, ...size });
    const floating = await edges(dock);
    expect([floating.left, floating.right, floating.bottom]).toEqual([20, size.right - 20, size.bottom - 20]);
    await expect(dock).toHaveAttribute("data-bs-theme", "dark");
    expect(await main.evaluate(() => [window.demoShell.fullScreen, window.fullScreenChanges])).toEqual([true, [true]]);
    await expect(main.getByRole("button", { name: "Leave full screen" })).toBeVisible();

    // Said twice, it's one change.
    await push(demo, true);
    await push(demo, false);
    await expect.poll(() => isFull(main)).toBe(false);
    expect([await edges(rail), await edges(header), await edges(film), await edges(dock)]).toEqual(before);
    expect(await dock.getAttribute("data-bs-theme")).toBe(null);
    expect(await main.evaluate(() => [window.demoShell.fullScreen, window.fullScreenChanges])).toEqual([false, [true, false]]);
    await expect(main.getByRole("button", { name: "Hide Controls" })).toBeFocused();
});

test("in full screen the dock stays under a view that isn't edge to edge, so the end of a long one isn't behind it", async ({ demo }) => {
    const main = await openPlayer(demo);
    const [frame, dock] = [main.locator(".app-frame"), main.locator("#dock")];
    await demo.useTheme(main, "light");
    await push(demo, true);
    await expect(frame).toHaveClass(/kit-edge-to-edge/);
    for (const [view, last] of [["list", "#list li:last-child"], ["settings", ".settings-view"]]) {
        await main.evaluate((view) => window.demoShell.showView(view), view);
        await expect(frame).not.toHaveClass(/kit-edge-to-edge/);
        await expect(main.locator(".app-header")).toBeHidden();
        expect(await dock.getAttribute("data-bs-theme"), view).toBe(null);
        await main.locator(".app-content").evaluate((content) => (content.scrollTop = content.scrollHeight));
        const [bar, end] = [await edges(dock), await edges(main.locator(last))];
        expect(end.bottom, view).toBeLessThanOrEqual(bar.top);
        expect(bar.left, view).toBe(end.left);
    }
    await main.evaluate(() => window.demoShell.showView("player"));
    await expect(frame).toHaveClass(/kit-edge-to-edge/);
    await expect(dock).toHaveAttribute("data-bs-theme", "dark");
});

test("Escape leaves full screen, unless the app or a prompt has used it; so does a view the menu asks for", async ({ demo }) => {
    const main = await openPlayer(demo);
    // What the page asks the main process for.
    await demo.app.evaluate(({ ipcMain }) => {
        globalThis.asked = [];
        ipcMain.removeHandler("window:set-full-screen");
        ipcMain.handle("window:set-full-screen", (_event, on) => void globalThis.asked.push(on));
    });
    const asked = () => demo.app.evaluate(() => globalThis.asked.splice(0));

    await main.keyboard.press("Escape");
    expect(await asked(), "not in full screen").toEqual([]);
    await push(demo, true);
    await expect.poll(() => isFull(main)).toBe(true);
    await main.keyboard.press("Escape");
    expect(await asked()).toEqual([false]);

    // The app's own use of the key.
    await main.evaluate(() => document.addEventListener("keydown", (event) => event.preventDefault(), { once: true }));
    await main.keyboard.press("Escape");
    expect(await asked(), "the app used it").toEqual([]);

    // A grid of cards is cleared, and full screen stays until the next Escape.
    await main.evaluate(() => {
        const box = document.createElement("div");
        document.getElementById("player-view").append(box);
        window.grid = window.kit.ui.cardGrid(box, { view: "player" });
        window.grid.add(window.kit.ui.card({ name: "clip.mp4", icon: "movie" }));
    });
    await main.keyboard.press("Control+a");
    await expect(main.locator(".kit-card.selected")).toHaveCount(1);
    await main.keyboard.press("Escape");
    await expect(main.locator(".kit-card.selected")).toHaveCount(0);
    expect(await asked(), "the grid used it").toEqual([]);
    await main.keyboard.press("Escape");
    expect(await asked()).toEqual([false]);

    // A prompt is closed, and full screen stays.
    await main.evaluate(() => void window.kit.ui.confirm({ title: "Remove This File?", body: "It stays on disk.", choices: [{ value: "no", label: "Cancel" }, { value: "yes", label: "Remove" }], cancel: "no", defaultChoice: "no" }));
    await expect(main.locator("dialog[open]")).toHaveCount(1);
    await main.keyboard.press("Escape");
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    expect(await asked(), "a prompt used it").toEqual([]);

    await demo.app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("kit-settings").click());
    await expect(main.getByRole("tab", { name: "Update" })).toBeVisible();
    expect(await asked(), "the menu's Settings").toEqual([false]);
});

test("the bottom bar and its panel go in full screen, and the bar comes back", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate(() => window.demoShell.statusBar.show(true));
    const item = main.locator("#kit-statusbar-checks");
    const panel = main.getByRole("dialog", { name: "Check Details" });
    await item.click();
    await expect(panel).toBeVisible();
    await push(demo, true);
    await expect(main.locator(".kit-statusbar")).toBeHidden();
    await expect(panel).toBeHidden();
    // The frame takes the bar's room too.
    expect(await main.evaluate(() => document.querySelector(".app-frame").getBoundingClientRect().height === innerHeight)).toBe(true);
    await main.evaluate(() => window.demoShell.statusBar.item("checks").open());
    await push(demo, false);
    await expect(item).toBeVisible();
    await expect(panel).toBeHidden();
});

test("the window goes full screen from the page and from F11, keeps its size and menu bar for after, and a page loaded again in it starts in it", async ({ demo }) => {
    test.skip(process.platform !== "win32", "the tests' Linux display has no window manager, so nothing there goes full screen");
    const main = await openPlayer(demo);
    const win = await demo.app.browserWindow(main);
    const state = () => win.evaluate((w) => ({ full: w.isFullScreen(), menuBar: w.isMenuBarVisible() }));
    await win.evaluate((w) => w.setBounds({ x: 140, y: 120, width: 820, height: 640 }));
    const FULL = { full: true, menuBar: false };
    const NOT = { full: false, menuBar: true };
    expect(await state()).toEqual(NOT);

    await main.getByRole("button", { name: "Full screen", exact: true }).click();
    await expect.poll(state).toEqual(FULL);
    await expect.poll(() => isFull(main)).toBe(true);
    // The picture has the whole screen.
    const { width, height } = await demo.app.evaluate(({ screen }) => screen.getPrimaryDisplay().size);
    await expect.poll(() => edges(main.locator("#film"))).toEqual({ left: 0, top: 0, right: width, bottom: height });

    await main.reload();
    await expect(main.locator("body[data-ready=true]")).toBeAttached();
    expect(await isFull(main), "loaded again").toBe(true);

    await main.keyboard.press("Escape");
    await expect.poll(state).toEqual(NOT);
    await expect.poll(() => isFull(main)).toBe(false);
    expect(await win.evaluate((w) => w.getBounds())).toEqual({ x: 140, y: 120, width: 820, height: 640 });

    // F11 is the demo's own menu item, Electron's role: nothing asks the kit.
    await demo.pressKeys(main, "F11");
    await expect.poll(state).toEqual(FULL);
    await expect.poll(() => isFull(main)).toBe(true);
    // The menu bar is hidden, and its keys still work.
    await demo.pressKeys(main, ",", ["control"]);
    await expect.poll(state).toEqual(NOT);
    await expect(main.getByRole("tab", { name: "Update" })).toBeVisible();
    // Saved 500 ms after the last change: the window's, not the screen's.
    await expect.poll(() => JSON.parse(fs.readFileSync(path.join(demo.profile, "config.json"), "utf8")).windowBounds).toEqual({ x: 140, y: 120, width: 820, height: 640 });
});

test("axe finds nothing on the player, in the window or in full screen, and every ring in the floating dock shows, in both themes and every accent", async ({ demo }) => {
    const main = await openPlayer(demo);
    const found = [];
    for (const name of [null, ...APP_ACCENTS]) {
        const style = name && await main.addStyleTag({ content: fs.readFileSync(path.join(__dirname, "..", "test", "fixtures", "accents", `${name}.css`), "utf8") });
        for (const theme of ["light", "dark"]) {
            await demo.useTheme(main, theme);
            for (const full of [false, true]) {
                await push(demo, full);
                await expect.poll(() => isFull(main)).toBe(full);
                await main.mouse.move(0, 0);
                await transitionsDone(main);
                const place = `${name ?? "the demo"}'s accent, the ${theme} theme${full ? ", full screen" : ""}`;
                found.push(...(await violations(main)).map((line) => `${place}: ${line}`));
                await main.locator("#seek").focus();
                for (let i = 0; i < 4; i++) {
                    await main.keyboard.press("Tab");
                    const problem = ringProblem(await focused(main));
                    if (problem) found.push(`${place}: ${problem}`);
                }
            }
            await push(demo, false);
            await expect.poll(() => isFull(main)).toBe(false);
        }
        await style?.evaluate((element) => element.remove());
    }
    expect(found).toEqual([]);
});

test("mountShell() refuses a dock that isn't an element, a wrong onFullScreenChange, and setFullScreen() given anything else", async ({ demo }) => {
    const main = await openPlayer(demo);
    /** What a mountShell() call with these options throws, as a page's mistake would. */
    const said = (options) => main.evaluate((options) => {
        try {
            window.kit.ui.mountShell({ title: "Again", ...options });
            return null;
        } catch (err) {
            return err.message;
        }
    }, options);
    expect(await said({ dock: "dock" })).toBe("kit.ui.mountShell(): dock must be an element.");
    expect(await main.evaluate(() => {
        try {
            window.kit.ui.mountShell({ title: "Again", sections: [{ view: "a", label: "A", icon: "add", element: document.createElement("div"), edgeToEdge: "yes" }] });
            return null;
        } catch (err) {
            return err.message;
        }
    })).toBe("kit.ui.mountShell(): sections[0].edgeToEdge must be true or false.");
    expect(await said({ onFullScreenChange: true })).toBe("kit.ui.mountShell(): onFullScreenChange must be a function.");
    expect(await main.evaluate(() => window.demoShell.setFullScreen("yes").catch((err) => err.message))).toBe("kit.ui.mountShell(): setFullScreen() takes true or false.");
});
