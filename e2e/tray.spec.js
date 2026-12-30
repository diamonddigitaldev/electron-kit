"use strict";

// The system tray, in real Electron: the demo's window closed with sample
// work going hides, and its icon shows; its Open, a click and a second launch
// bring the window back; the demo quits as the work ends, or from the icon's
// Quit, and leaves no process behind.
//
// The icon and the notification are watched where the kit makes them, in the
// main process. The notification isn't shown for real, so a run leaves
// nothing in the machine's notification centre, and every machine counts as
// showing them: CI's Linux has no libnotify, where the kit shows none.

const { test, expect } = require("./helpers/demo");

/**
 * Watch the demo's tray icons and notifications, from before it makes any.
 * Its window has been shown first: the demo shows it once it's ready, which
 * can be after its page is, and would bring back one already closed.
 */
async function watch(demo) {
    await expect.poll(() => demo.app.evaluate(() => globalThis.demoShown === true)).toBe(true);
    await demo.app.evaluate(watchTray);
}

/** In the main process: keep what the tray and notifications are given. */
function watchTray({ Tray, Notification }) {
    globalThis.seen = { tooltip: null, menu: null, tray: null, destroyed: 0, notices: [] };
    const { seen } = globalThis;
    const { setToolTip, setContextMenu, destroy } = Tray.prototype;
    Tray.prototype.setToolTip = function (tooltip) {
        seen.tooltip = tooltip;
        return setToolTip.call(this, tooltip);
    };
    Tray.prototype.setContextMenu = function (menu) {
        Object.assign(seen, { tray: this, menu });
        return setContextMenu.call(this, menu);
    };
    Tray.prototype.destroy = function () {
        seen.destroyed += 1;
        return destroy.call(this);
    };
    Notification.isSupported = () => true;
    Notification.prototype.show = function () {
        seen.notices.push({ title: this.title, body: this.body });
    };
}

const startWork = (demo) => demo.app.evaluate(() => globalThis.demoWork.start());
const finishWork = (demo) => demo.app.evaluate(() => globalThis.demoWork.finish());

/** Close the main window, as its close button does. */
const closeWindow = (demo) => demo.app.evaluate(() => globalThis.demoKit.windows.main().close());

/** Click an item of the icon's menu. */
const clickItem = (demo, label) => demo.app.evaluate((_electron, label) => {
    // The app may quit as it's clicked, before the answer is back.
    const item = globalThis.seen.menu.items.find((item) => item.label === label);
    setTimeout(() => item.click(), 50);
}, label);

const facts = (demo) => demo.app.evaluate(() => {
    const { seen, demoKit } = globalThis;
    return {
        visible: demoKit.windows.main()?.isVisible() ?? null,
        showing: demoKit.tray.showing,
        tooltip: seen.tooltip,
        labels: seen.menu?.items.map((item) => item.label) ?? null,
        destroyed: seen.destroyed,
        notices: seen.notices,
    };
});

/** The demo's exit code, once it has quit by itself. */
function exitOf(demo) {
    const child = demo.app.process();
    return new Promise((resolve) => {
        if (child.exitCode !== null) resolve(child.exitCode);
        else child.once("exit", resolve);
    });
}

test("closed with work going, the window hides to the tray with its page kept, and Open, a click and a second launch bring it back", async ({ demo }) => {
    const page = await demo.mainWindow();
    await watch(demo);
    await page.evaluate(() => {
        window.stillHere = true;
    });
    await startWork(demo);
    await closeWindow(demo);
    await expect.poll(() => facts(demo)).toMatchObject({
        visible: false,
        showing: true,
        tooltip: "electron-kit Demo: 1 Running",
        labels: ["Open electron-kit Demo", "1 Running", "", "Quit"],
    });
    const title = process.platform === "linux" ? "Still Running in the Background" : "Still Running in the Tray";
    expect((await facts(demo)).notices, "one notification").toEqual([{ title, body: expect.stringMatching(/^1 sample goes on/) }]);

    const ways = [
        () => clickItem(demo, "Open electron-kit Demo"),
        () => demo.app.evaluate(() => void globalThis.seen.tray.emit("click")),
        async () => expect(await demo.launchSecond([])).toBe(0),
    ];
    for (const [i, way] of ways.entries()) {
        await way();
        await expect.poll(() => facts(demo)).toMatchObject({ visible: true, showing: false, destroyed: i + 1 });
        expect(await page.evaluate(() => window.stillHere)).toBe(true);
        await closeWindow(demo);
        await expect.poll(() => facts(demo)).toMatchObject({ visible: false, showing: true });
    }
    expect((await facts(demo)).notices, "no second notification").toHaveLength(1);
});

test("in the tray, the icon follows the work, and the demo quits as the last of it ends", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    await startWork(demo);
    await startWork(demo);
    await closeWindow(demo);
    await expect.poll(() => facts(demo)).toMatchObject({ showing: true, tooltip: "electron-kit Demo: 2 Running" });
    await finishWork(demo);
    await expect.poll(() => facts(demo)).toMatchObject({ showing: true, tooltip: "electron-kit Demo: 1 Running" });
    const exit = exitOf(demo);
    await finishWork(demo).catch(() => {});
    expect(await exit).toBe(0);
});

test("Quit from the tray quits with work going", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    await startWork(demo);
    await closeWindow(demo);
    await expect.poll(() => facts(demo)).toMatchObject({ showing: true });
    const exit = exitOf(demo);
    await clickItem(demo, "Quit").catch(() => {});
    expect(await exit).toBe(0);
});

test("a quit the app holds back leaves the tray working; the next one quits", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    await startWork(demo);
    await demo.app.evaluate(({ app }) => {
        app.once("before-quit", (event) => event.preventDefault());
        app.quit();
        // At once, before anything the kit left for later has run.
        globalThis.demoKit.windows.main().close();
    });
    await expect.poll(() => facts(demo)).toMatchObject({ visible: false, showing: true });
    const exit = exitOf(demo);
    await clickItem(demo, "Quit").catch(() => {});
    expect(await exit).toBe(0);
});

test("a quit that another window refuses leaves the tray working, and the demo quits as its work ends", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    await startWork(demo);
    await demo.app.evaluate(({ app, BrowserWindow }) => {
        const other = new BrowserWindow({ show: false });
        other.once("close", (event) => event.preventDefault());
        app.quit();
    });
    // The quit closed the main window before it was refused, so the work goes on in the tray without one.
    await expect.poll(() => facts(demo)).toMatchObject({ visible: null, showing: true });
    expect(await demo.launchSecond([])).toBe(0);
    await expect.poll(() => facts(demo)).toMatchObject({ visible: true, showing: false });
    await closeWindow(demo);
    await expect.poll(() => facts(demo)).toMatchObject({ showing: true });
    const exit = exitOf(demo);
    await finishWork(demo).catch(() => {});
    expect(await exit).toBe(0);
});

for (const [name, { stay, slow }] of Object.entries({
    "stay, after the main window has closed: the work goes on in the tray": { stay: true, slow: false },
    "stay, before the main window's own page has let it close: the work goes on in the tray": { stay: true, slow: true },
    "leave: the demo quits, with no icon": { stay: false, slow: false },
})) {
    test(`a quit that another window's page asks about, answered ${name}`, async ({ demo }) => {
        const main = await demo.mainWindow();
        await watch(demo);
        await startWork(demo);
        if (slow) {
            await main.evaluate(() => addEventListener("beforeunload", () => {
                for (const until = performance.now() + 1500; performance.now() < until;);
            }));
        }
        const page = await demo.openWindowAt("about:blank");
        await page.evaluate(() => addEventListener("beforeunload", (event) => event.preventDefault()));
        // Chromium asks only about a page someone has used.
        await page.mouse.click(5, 5);
        const other = await demo.app.browserWindow(page);
        await other.evaluate((win, stay) => {
            win.webContents.once("will-prevent-unload", (event) => {
                globalThis.mainWasOpen = globalThis.demoKit.windows.main() !== null;
                if (!stay) event.preventDefault();
            });
        }, stay);
        const exit = exitOf(demo);
        await demo.app.evaluate(({ app }) => void setTimeout(() => app.quit(), 50));
        if (!stay) {
            expect(await exit).toBe(0);
            return;
        }
        await expect.poll(() => facts(demo)).toMatchObject({ visible: null, showing: true, tooltip: "electron-kit Demo: 1 Running" });
        expect(await demo.app.evaluate(() => globalThis.mainWasOpen)).toBe(slow);
        await clickItem(demo, "Open electron-kit Demo");
        await expect.poll(() => facts(demo)).toMatchObject({ visible: true, showing: false });
        // Its page would refuse the test's own quit too.
        await other.evaluate((win) => win.destroy());
    });
}

test("another window that's minimised stays open as the work ends", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    await startWork(demo);
    const page = await demo.openWindowAt("about:blank");
    const other = await demo.app.browserWindow(page);
    await other.evaluate((win) => {
        win.show();
        win.minimize();
    });
    await closeWindow(demo);
    await expect.poll(() => facts(demo)).toMatchObject({ visible: false, showing: true });
    await finishWork(demo);
    await expect.poll(() => facts(demo)).toMatchObject({ visible: null, showing: false });
    expect(await other.evaluate((win) => win.isDestroyed())).toBe(false);
});

test("in the tray with no window, a second launch opens it", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    await demo.app.evaluate(() => {
        // Its window goes without closing, and the demo is in the tray without one.
        globalThis.demoWork.start();
        globalThis.demoKit.windows.main().close();
        globalThis.demoKit.windows.main().destroy();
    });
    await expect.poll(() => facts(demo)).toMatchObject({ visible: null, showing: true });
    expect(await demo.launchSecond([])).toBe(0);
    await expect.poll(() => facts(demo)).toMatchObject({ visible: true, showing: false });
});

test("with nothing going, closing the window quits, with no icon", async ({ demo }) => {
    await demo.mainWindow();
    await watch(demo);
    expect((await facts(demo)).showing).toBe(false);
    const exit = exitOf(demo);
    await closeWindow(demo).catch(() => {});
    expect(await exit).toBe(0);
});
