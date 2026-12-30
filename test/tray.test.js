"use strict";

// The system tray (main/tray.js), through kit.start() with a stand-in for
// Electron: closing with work going hides the window and shows the icon, with
// a notification the first time; the end of the work quits, unless the app
// stays; quitting never hides; and a quit that's held back leaves it all as it
// was.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { setImmediate: turn } = require("timers/promises");
const { loadMain, preventable, APP_PATH } = require("./helpers/main");
const { trayNotice } = require("../main/tray");

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "electron-kit-tray-"));
const ICON = path.join(DIR, "icon");
for (const ext of [".ico", ".png"]) fs.writeFileSync(`${ICON}${ext}`, "");
test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const MAIN_OPTIONS = { page: path.join(APP_PATH, "src", "index.html"), size: { width: 800, height: 600 } };
const GOING = { count: 2, noun: "upload", line: "1 Uploading · 1 Queued" };

/** Run a test as on another platform, which the tray asks for as it goes. */
function onPlatform(t, platform) {
    const real = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { ...real, value: platform });
    t.after(() => Object.defineProperty(process, "platform", real));
}

/** An app with a tray and its main window open; work is what's going, for the test to change. */
async function app({ window = true, going = GOING, ...tray } = {}) {
    const loaded = loadMain();
    const work = { ...going };
    const kit = loaded.main.start({ name: "Demo App", tray: { icon: ICON, status: () => work, ...tray } });
    await kit.ready;
    const win = window ? kit.windows.createMain(MAIN_OPTIONS) : null;
    win?.show();
    const beforeQuit = () => {
        const event = preventable();
        loaded.electron.app.emit("before-quit", event);
        return event;
    };
    /** Say what's going now, and let the kit act on it. */
    const now = async (status) => {
        Object.assign(work, status);
        kit.tray.update();
        await turn();
    };
    return { ...loaded, kit, win, work, now, beforeQuit };
}

/** Once the kit has judged a quit: it asks a turn after the app has answered. */
const settled = async () => {
    await turn();
    await turn();
};

const labels = (tray) => tray.menu.map((item) => item.label ?? item.type);
const click = (tray, label) => tray.menu.find((item) => item.label === label).click();

test("closing the window with work going hides it, and the icon says what's going, opens it and quits", async () => {
    const { kit, win, trays, calls } = await app();
    assert.equal(kit.tray.showing, false);
    win.closeNow();
    assert.equal(win.isDestroyed(), false);
    assert.equal(win.isVisible(), false);
    assert.equal(kit.tray.showing, true);
    assert.equal(trays.length, 1);
    assert.equal(trays[0].tooltip, "Demo App: 1 Uploading · 1 Queued");
    assert.deepEqual(labels(trays[0]), ["Open Demo App", "1 Uploading · 1 Queued", "separator", "Quit"]);
    assert.equal(trays[0].menu[1].enabled, false);
    click(trays[0], "Quit");
    assert.equal(calls.quit, 1);
});

test("the icon is the .ico on Windows, and the .png at a tray's size elsewhere", async (t) => {
    for (const [platform, image] of [["win32", { file: `${ICON}.ico` }], ["linux", { file: `${ICON}.png`, size: { width: 32, height: 32 } }]]) {
        await t.test(platform, async (t) => {
            onPlatform(t, platform);
            const { win, trays } = await app();
            win.closeNow();
            assert.equal(trays[0].image.file, image.file);
            assert.deepEqual(trays[0].image.size, image.size);
        });
    }
});

test("with nothing going, closing the window closes it, with no icon", async () => {
    const { kit, win, trays, notifications, electron, calls } = await app({ going: { count: 0 } });
    win.closeNow();
    assert.equal(win.isDestroyed(), true);
    assert.equal(kit.tray.showing, false);
    assert.deepEqual([trays.length, notifications.length], [0, 0]);
    if (process.platform === "darwin") return;
    electron.app.emit("window-all-closed");
    assert.equal(calls.quit, 1);
});

test("Open, a click on the icon and the notification each bring the window back, and the icon goes once the click has returned", async () => {
    const { kit, win, trays, notifications } = await app();
    const ways = [() => click(trays.at(-1), "Open Demo App"), () => trays.at(-1).emit("click"), () => notifications[0].emit("click")];
    for (const way of ways) {
        win.closeNow();
        const icon = trays.at(-1);
        win.state.minimized = true;
        win.state.focused = false;
        way();
        assert.equal(win.isVisible() && win.state.focused && !win.state.minimized, true);
        assert.equal(kit.tray.showing, false);
        assert.equal(icon.destroyed, false, "destroying a tray inside its own menu's click takes a Linux app down");
        await turn();
        assert.equal(icon.destroyed, true);
    }
});

test("a window closed while it's being shown keeps its icon when the show event comes late", async () => {
    const { kit, win } = await app();
    win.closeNow();
    win.emit("show");
    assert.equal(win.isVisible(), false);
    assert.equal(kit.tray.showing, true);
    win.show();
    assert.equal(kit.tray.showing, false);
});

test("a second launch brings the window back from the tray, and the icon goes", async () => {
    const { kit, win, electron } = await app();
    win.closeNow();
    electron.app.emit("second-instance", {}, [process.execPath]);
    assert.equal(win.isVisible(), true);
    assert.equal(kit.tray.showing, false);
});

test("a notification says it's still running, the first time in a run only", async () => {
    const { win, notifications } = await app();
    win.closeNow();
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].shown, true);
    assert.deepEqual(notifications[0].options, trayNotice(GOING, "Demo App"));
    win.show();
    win.closeNow();
    assert.equal(notifications.length, 1);
});

test("where the system shows no notifications, none is made, and the window still goes to the tray", async () => {
    const { kit, win, notifications, electron } = await app();
    electron.Notification.supported = false;
    win.closeNow();
    kit.notify({ title: "2 Uploads Finished", body: "Both are done." });
    assert.equal(notifications.length, 0);
    assert.equal(kit.tray.showing, true);
});

test("the notification's words agree with the count, and on Linux name no tray", () => {
    const notice = (count, noun, platform) => trayNotice({ count, noun }, "App", platform);
    assert.deepEqual(notice(1, "upload", "win32"), { title: "Still Running in the Tray", body: "1 upload goes on in the background. Open or quit App from its tray icon." });
    assert.deepEqual(notice(2, ["copy", "copies"], "win32"), { title: "Still Running in the Tray", body: "2 copies go on in the background. Open or quit App from its tray icon." });
    assert.deepEqual(notice(1, "upload", "linux"), { title: "Still Running in the Background", body: "1 upload goes on. Open App again to see it or quit." });
    assert.deepEqual(notice(2, "upload", "linux"), { title: "Still Running in the Background", body: "2 uploads go on. Open App again to see them or quit." });
});

test("kit.notify() shows a notification whose click brings the main window back, with or without a tray", async () => {
    for (const config of [{}, { tray: { icon: ICON, status: () => ({ count: 0 }) } }]) {
        const { main, notifications, created } = loadMain();
        const kit = main.start(config);
        await kit.ready;
        const win = kit.windows.createMain(MAIN_OPTIONS);
        win.state.minimized = true;
        kit.notify({ title: "3 Conversions Finished", body: "2 succeeded, 1 failed." });
        assert.deepEqual(notifications.map(({ options, shown }) => ({ ...options, shown })), [{ title: "3 Conversions Finished", body: "2 succeeded, 1 failed.", shown: true }]);
        notifications[0].emit("click");
        assert.deepEqual([win.isMinimized(), win.isVisible(), win.state.focused], [false, true, true]);
        win.closeNow();
        notifications[0].emit("click");
        assert.equal(created.length, 2, "made again, as it has gone");
        for (const what of [undefined, { title: "x" }, { title: "", body: "y" }, { title: "x", body: 3 }]) assert.throws(() => kit.notify(what), /kit\.notify\(\): (title|body) must be/);
        assert.equal(notifications.length, 1);
    }
});

test("update() redraws the icon, and once nothing is going the app quits, after the code that said so has returned", async () => {
    const { kit, win, trays, now, work, calls } = await app();
    win.closeNow();
    await now({ count: 1, line: "1 Uploading" });
    assert.equal(trays[0].tooltip, "Demo App: 1 Uploading");
    assert.equal(labels(trays[0])[1], "1 Uploading");
    assert.equal(calls.quit, 0);

    work.count = 0;
    kit.tray.update();
    kit.tray.update();
    assert.equal(calls.quit, 0, "the app may have more to do first");
    await turn();
    assert.equal(calls.quit, 1);
});

test("work that starts before the end is judged keeps the app going", async () => {
    const { kit, win, work, calls } = await app();
    win.closeNow();
    work.count = 0;
    kit.tray.update();
    work.count = 1;
    await turn();
    assert.equal(calls.quit, 0);
});

test("opened as its work ends, the app stays open", async () => {
    const { kit, win, work, trays, calls } = await app();
    win.closeNow();
    work.count = 0;
    kit.tray.update();
    click(trays[0], "Open Demo App");
    await turn();
    assert.equal(calls.quit, 0);
    assert.equal(win.isVisible(), true);
});

test("with the window open, work ending quits nothing", async () => {
    const { now, trays, calls } = await app();
    await now({ count: 0 });
    assert.deepEqual([trays.length, calls.quit], [0, 0]);
});

test("while stays() is true the app stays in the tray with nothing going, and quits once it isn't", async () => {
    let stays = true;
    const { win, now, trays, calls } = await app({ stays: () => stays });
    win.closeNow();
    await now({ count: 0 });
    assert.equal(calls.quit, 0);
    assert.equal(trays[0].tooltip, "Demo App: Nothing Running");
    stays = false;
    await now({});
    assert.equal(calls.quit, 1);
});

test("quitting closes the window rather than hiding it, and takes the icon away", async () => {
    const { kit, win, trays, electron, beforeQuit } = await app();
    win.closeNow();
    beforeQuit();
    await turn();
    win.closeNow();
    assert.equal(win.isDestroyed(), true);
    electron.app.emit("will-quit", preventable());
    await turn();
    assert.equal(kit.tray.showing, false);
    assert.equal(trays[0].destroyed, true);
});

test("a quit that's held back, by the app, a window or its page, leaves closing the window as it was", async (t) => {
    const ways = {
        app: ({ electron, beforeQuit }) => {
            electron.app.on("before-quit", (event) => event.preventDefault());
            beforeQuit();
        },
        window: ({ win, beforeQuit }) => {
            win.once("close", (event) => event.preventDefault());
            beforeQuit();
            win.closeNow();
        },
        "another window": ({ electron, beforeQuit }) => {
            const other = new electron.BrowserWindow({ show: false });
            other.once("close", (event) => event.preventDefault());
            beforeQuit();
            other.closeNow();
        },
        page: ({ win, beforeQuit }) => {
            beforeQuit();
            win.webContents.emit("will-prevent-unload", preventable());
        },
    };
    // At once is before anything the kit left for later has run.
    for (const [name, holdBack] of Object.entries(ways)) for (const when of ["later", "at once"]) {
        await t.test(`${name}, closed ${when}`, async () => {
            const running = await app();
            holdBack(running);
            // A page's refusal is an event of its own, so what the kit does straight after it has always run.
            await (when === "later" ? turn() : Promise.resolve());
            running.win.closeNow();
            assert.equal(running.win.isDestroyed(), false, "the work would be lost");
            assert.equal(running.kit.tray.showing, true);
            await running.now({ count: 0 });
            assert.equal(running.calls.quit, 1, "and it still quits as the work ends");
        });
    }
});

test("a window that refuses the quit before the kit hears of it stays where it is", async () => {
    const { kit, electron } = await app({ window: false });
    electron.app.on("browser-window-created", (_event, win) => win.on("close", (event) => event.preventDefault()));
    const win = kit.windows.createMain(MAIN_OPTIONS);
    win.show();
    electron.app.emit("before-quit", preventable());
    win.closeNow();
    assert.equal(win.isVisible(), true);
    assert.equal(kit.tray.showing, false);
});

test("a page the app lets close doesn't hold the quit back, nor while the app decides", async () => {
    const { win, kit, beforeQuit } = await app();
    win.webContents.on("will-prevent-unload", (event) => {
        // As a dialog the app waits on would let it.
        win.closeNow();
        event.preventDefault();
    });
    beforeQuit();
    win.webContents.emit("will-prevent-unload", preventable());
    assert.equal(win.isDestroyed(), true);
    assert.equal(kit.tray.showing, false);

    const second = await app();
    second.win.webContents.on("will-prevent-unload", (event) => event.preventDefault());
    second.beforeQuit();
    second.win.webContents.emit("will-prevent-unload", preventable());
    await turn();
    second.win.closeNow();
    assert.equal(second.win.isDestroyed(), true);
});

test("a page that refuses while another's refusal is being asked about still holds the quit back", async () => {
    const { win, kit, electron, beforeQuit } = await app();
    const other = new electron.BrowserWindow({ show: false });
    other.webContents.on("will-prevent-unload", (event) => {
        win.webContents.emit("will-prevent-unload", preventable());
        event.preventDefault();
    });
    beforeQuit();
    other.webContents.emit("will-prevent-unload", preventable());
    await Promise.resolve();
    win.closeNow();
    assert.equal(win.isDestroyed(), false, "the work would be lost");
    assert.equal(kit.tray.showing, true);
});

test("work goes on in the tray when the quit closed the main window before something stopped it, and a quit that goes ahead shows no icon", async (t) => {
    /** Another window, whose page asks before it goes: meanwhile happens while its dialog is open, then it's answered. */
    const askOther = ({ electron, beforeQuit }, { stay, meanwhile }) => {
        const other = new electron.BrowserWindow({ show: false });
        other.webContents.on("will-prevent-unload", (event) => {
            meanwhile();
            if (!stay) event.preventDefault();
        });
        beforeQuit();
        other.webContents.emit("will-prevent-unload", preventable());
        return other;
    };

    await t.test("stay", async () => {
        const running = await app();
        const { win, kit, trays, notifications, now, calls } = running;
        askOther(running, { stay: true, meanwhile: () => win.closeNow() });
        await settled();
        assert.equal(kit.tray.showing, true, "the work would be out of sight");
        assert.equal(trays[0].tooltip, "Demo App: 1 Uploading · 1 Queued");
        assert.equal(notifications.length, 1);
        await now({ count: 0 });
        assert.equal(calls.quit, 1, "and it still quits as the work ends");
    });

    await t.test("stay, long after the main window has closed", async () => {
        const running = await app();
        const { win, kit, electron, beforeQuit } = running;
        const other = new electron.BrowserWindow({ show: false });
        beforeQuit();
        win.closeNow();
        await settled();
        assert.equal(kit.tray.showing, false, "the quit may still go ahead");
        other.webContents.emit("will-prevent-unload", preventable());
        await settled();
        assert.equal(kit.tray.showing, true);
    });

    await t.test("refused, then asked again at once and let through", async () => {
        const { win, kit, trays, electron, beforeQuit } = await app();
        const other = new electron.BrowserWindow({ show: false });
        beforeQuit();
        win.closeNow();
        other.webContents.emit("will-prevent-unload", preventable());
        await Promise.resolve();
        beforeQuit();
        other.closeNow();
        await settled();
        assert.deepEqual([kit.tray.showing, trays.length], [false, 0]);
    });

    await t.test("closing() is heard before what's going is asked, and its false keeps nothing", async () => {
        const running = await app({ closing: () => {
            running.work.count -= 1;
            return false;
        } });
        askOther(running, { stay: true, meanwhile: () => running.win.closeNow() });
        await settled();
        assert.equal(running.kit.tray.showing, true);
        assert.equal(running.work.count, 1);
        const question = await app({ going: { ...GOING, count: 1 }, closing: () => {
            question.work.count = 0;
        } });
        askOther(question, { stay: true, meanwhile: () => question.win.closeNow() });
        await settled();
        assert.equal(question.kit.tray.showing, false);
    });

    await t.test("closing() that quits again: no icon if that goes ahead, and the tray if it's stopped too", async () => {
        for (const stay of [false, true]) {
            let heard = 0;
            const running = await app({ closing: () => {
                heard++;
                running.beforeQuit();
                if (stay) other.webContents.emit("will-prevent-unload", preventable());
                else {
                    other.closeNow();
                    running.electron.app.emit("will-quit", preventable());
                }
                return false;
            } });
            const other = askOther(running, { stay: true, meanwhile: () => running.win.isDestroyed() || running.win.closeNow() });
            await settled();
            await settled();
            assert.equal(heard, 1);
            assert.equal(running.kit.tray.showing, stay);
            assert.deepEqual([running.trays.length, running.notifications.length], stay ? [1, 1] : [0, 0]);
        }
    });

    await t.test("a second stopped quit, after Open, asks closing() again", async () => {
        let heard = 0;
        const running = await app({ closing: () => {
            heard++;
        } });
        askOther(running, { stay: true, meanwhile: () => running.win.closeNow() });
        await settled();
        click(running.trays[0], "Open Demo App");
        const again = running.created.at(-1);
        await settled();
        assert.equal(running.kit.tray.showing, false);
        askOther(running, { stay: true, meanwhile: () => again.closeNow() });
        await settled();
        assert.equal(heard, 2);
        assert.equal(running.kit.tray.showing, true);
    });

    await t.test("the main window's page asked too and was let go", async () => {
        const { win, kit, electron, beforeQuit } = await app();
        const other = new electron.BrowserWindow({ show: false });
        beforeQuit();
        win.emit("close", preventable());
        win.webContents.emit("will-prevent-unload", Object.assign(preventable(), { defaultPrevented: true }));
        await settled();
        win.removeAllListeners("close");
        win.closeNow();
        other.webContents.emit("will-prevent-unload", preventable());
        await settled();
        assert.equal(kit.tray.showing, true);
    });

    await t.test("a main window that refused the quit itself, and goes later some other way", async () => {
        for (const refuse of [
            (win) => win.webContents.emit("will-prevent-unload", preventable()),
            (win) => win.emit("close", Object.assign(preventable(), { defaultPrevented: true })),
        ]) {
            const { win, kit, beforeQuit } = await app();
            beforeQuit();
            win.emit("close", preventable());
            refuse(win);
            await settled();
            // destroy() asks nothing: only "closed" comes.
            win.removeAllListeners("close");
            win.closeNow();
            await settled();
            assert.equal(kit.tray.showing, false);
        }
    });

    await t.test("another window refuses after the main one has closed", async () => {
        const { electron, win, kit, trays, created, beforeQuit } = await app();
        const other = new electron.BrowserWindow({ show: false });
        other.once("close", (event) => event.preventDefault());
        beforeQuit();
        win.closeNow();
        other.closeNow();
        await settled();
        assert.equal(kit.tray.showing, true);
        click(trays[0], "Open Demo App");
        assert.equal(created.at(-1).isVisible(), true);
        assert.equal(kit.tray.showing, false);
    });

    await t.test("the main window's page lets it go only after the refusal", async () => {
        const { electron, win, kit, beforeQuit } = await app();
        const other = new electron.BrowserWindow({ show: false });
        beforeQuit();
        win.emit("close", preventable());
        other.webContents.emit("will-prevent-unload", preventable());
        await settled();
        assert.equal(kit.tray.showing, false, "the main window is still there");
        // Gone, as close() leaves it once its page has answered.
        win.removeAllListeners("close");
        win.closeNow();
        assert.equal(kit.tray.showing, true, "at once, or the app would quit with its last window");
    });

    await t.test("leave", async () => {
        const running = await app();
        const { win, kit, trays, notifications } = running;
        const hidden = [];
        win.hide = () => hidden.push(win);
        askOther(running, { stay: false, meanwhile: () => win.closeNow() }).closeNow();
        await settled();
        assert.equal(win.isDestroyed(), true);
        assert.equal(kit.tray.showing, false);
        assert.deepEqual([hidden.length, trays.length, notifications.length], [0, 0, 0]);
    });

    await t.test("stay, with nothing going", async () => {
        const running = await app({ going: { count: 0 } });
        askOther(running, { stay: true, meanwhile: () => running.win.closeNow() });
        await settled();
        assert.equal(running.kit.tray.showing, false);
    });

    await t.test("a window closed with nothing going, before a quit that's held back", async () => {
        const running = await app({ going: { count: 0 } });
        running.win.closeNow();
        Object.assign(running.work, GOING);
        askOther(running, { stay: true, meanwhile: () => {} });
        await settled();
        assert.equal(running.kit.tray.showing, false);
    });
});

test("an app that holds will-quit back shows no icon, and opening it again opens its window", async () => {
    const { win, kit, electron, created, beforeQuit } = await app();
    electron.app.on("will-quit", (event) => event.preventDefault());
    beforeQuit();
    win.closeNow();
    electron.app.emit("will-quit", preventable());
    await turn();
    assert.equal(kit.tray.showing, false);
    electron.app.emit("second-instance", {}, [process.execPath]);
    assert.equal(created.length, 2);
    assert.equal(created[1].isVisible(), true);
});

test("a quit held back and then let through isn't undone by the first", async () => {
    const { win, electron, beforeQuit } = await app();
    let ready = false;
    electron.app.on("before-quit", (event) => {
        if (!ready) event.preventDefault();
    });
    beforeQuit();
    ready = true;
    beforeQuit();
    await turn();
    win.closeNow();
    assert.equal(win.isDestroyed(), true);
});

test("an app that held a quit back to clean up isn't asked to quit again as its work is cancelled", async () => {
    const { win, electron, now, beforeQuit, calls } = await app();
    electron.app.on("before-quit", (event) => event.preventDefault());
    win.closeNow();
    beforeQuit();
    await turn();
    await now({ count: 1 });
    await now({ count: 0 });
    assert.equal(calls.quit, 0);
});

test("hide() takes the icon away, for an app cleaning up before it quits", async () => {
    const { kit, win, now, trays, calls } = await app();
    win.closeNow();
    kit.tray.hide();
    assert.equal(kit.tray.showing, false);
    await now({ count: 0 });
    assert.equal(trays[0].destroyed, true);
    assert.equal(calls.quit, 0);
});

test("closing() is heard before what's going is asked: false keeps the window open, and what it stops isn't counted", async () => {
    let answer = false;
    const { win, work, trays } = await app({
        closing: () => {
            work.count = 0;
            return answer;
        },
    });
    win.closeNow();
    assert.equal(win.isVisible(), true);
    assert.equal(trays.length, 0);
    answer = undefined;
    win.closeNow();
    assert.equal(win.isDestroyed(), true);
});

test("open and quit are the app's own when it gives them; the end of the work still just quits", async () => {
    const heard = [];
    const { win, trays, now, calls } = await app({ open: () => heard.push("open"), quit: () => heard.push("quit") });
    win.closeNow();
    click(trays[0], "Open Demo App");
    click(trays[0], "Quit");
    assert.deepEqual(heard, ["open", "quit"]);
    assert.equal(calls.quit, 0);
    await now({ count: 0 });
    assert.equal(calls.quit, 1);
    assert.deepEqual(heard, ["open", "quit"]);
});

test("show() goes to the tray with no window, says nothing, and stays or quits as its work ends", async () => {
    let stays = true;
    const { kit, now, trays, notifications, electron, calls } = await app({ window: false, stays: () => stays });
    kit.tray.show();
    assert.equal(trays.length, 1);
    assert.equal(notifications.length, 0);
    await now({ count: 0 });
    // A window it opened to ask something closes: the last one, but the app is in the tray.
    electron.app.emit("window-all-closed");
    await turn();
    assert.equal(calls.quit, 0);
    stays = false;
    electron.app.emit("window-all-closed");
    await turn();
    assert.equal(calls.quit, 1);
});

test("show() with nothing going and nothing to stay for quits; with the window open, it does nothing", async () => {
    const hidden = await app({ window: false, going: { count: 0 } });
    hidden.kit.tray.show();
    await turn();
    assert.equal(hidden.calls.quit, 1);

    const open = await app();
    open.kit.tray.show();
    assert.equal(open.trays.length, 0);
});

test("Open makes the main window again if it has gone, shown, and the icon goes", async () => {
    const { kit, win, work, trays, created } = await app();
    work.count = 0;
    win.closeNow();
    work.count = 1;
    kit.tray.show();
    click(trays[0], "Open Demo App");
    assert.equal(created.length, 2);
    assert.equal(kit.windows.main().isVisible(), true);
    assert.equal(kit.tray.showing, false);
});

test("with another window open, the end of the work closes the hidden main window only; a hidden one, such as a worker's, doesn't count", async () => {
    for (const show of [true, false]) {
        const { win, now, electron, kit, calls } = await app();
        new electron.BrowserWindow({ show });
        win.closeNow();
        await now({ count: 0 });
        assert.equal(calls.quit, show ? 0 : 1);
        assert.equal(win.isDestroyed(), show);
        assert.equal(kit.tray.showing, !show);
    }
});

test("another window that's minimised, which Windows says isn't visible, isn't closed as the work ends", async () => {
    const { win, now, electron, calls } = await app();
    const other = new electron.BrowserWindow({ show: false });
    other.state.minimized = true;
    win.closeNow();
    await now({ count: 0 });
    assert.equal(calls.quit, 0);
    assert.equal(win.isDestroyed(), true);
    assert.equal(other.isDestroyed(), false);
});

test("a hidden main window that refuses to close as the work ends is asked once, and keeps its icon, the way back to it", async () => {
    let refused = 0;
    const { win, now, electron, kit, trays } = await app({
        closing: () => {
            if (win.isVisible()) return true;
            refused++;
            return false;
        },
    });
    new electron.BrowserWindow({ show: true });
    win.closeNow();
    await now({ count: 0 });
    await now({});
    assert.equal(refused, 1);
    assert.equal(win.isDestroyed(), false);
    assert.equal(kit.tray.showing, true);
    click(trays[0], "Open Demo App");
    assert.equal(win.isVisible(), true);
});

test("in the tray with no window, a second launch opens one, unless the launch is the app's own to handle", async () => {
    const loaded = loadMain();
    let opened = 0;
    const work = { ...GOING, count: 0 };
    const kit = loaded.main.start({ files: { except: ["--upload"] }, tray: { icon: ICON, status: () => work, stays: () => true, open: () => opened++ } });
    await kit.ready;
    const launch = (...argv) => loaded.electron.app.emit("second-instance", {}, [process.execPath, ...argv]);
    launch();
    assert.equal(opened, 0, "nothing going and not in the tray: the app is still starting, or quitting");
    kit.tray.show();
    launch("--upload");
    assert.equal(opened, 0);
    launch();
    assert.equal(opened, 1);
    kit.tray.hide();
    work.count = 1;
    launch();
    assert.equal(opened, 2, "work going on with no icon, as after a quit another window refused");
    loaded.electron.app.emit("before-quit", preventable());
    await turn();
    launch();
    assert.equal(opened, 2, "quitting");
});

test("a main window made already showing takes the icon away", async () => {
    const { kit, trays } = await app({ window: false });
    kit.tray.show();
    kit.windows.createMain(MAIN_OPTIONS);
    await turn();
    assert.equal(trays[0].destroyed, true);
});

test("a Quit from the tray that a window refuses leaves the app to quit as its work ends", async () => {
    const { win, electron, now, beforeQuit, calls } = await app();
    const other = new electron.BrowserWindow({ show: false });
    win.closeNow();
    other.once("close", (event) => event.preventDefault());
    beforeQuit();
    other.closeNow();
    await turn();
    await now({ count: 0 });
    assert.equal(calls.quit, 1);
});

test("a window that refuses the first quit doesn't undo a second that's let through", async () => {
    const { win, beforeQuit } = await app();
    win.once("close", (event) => event.preventDefault());
    beforeQuit();
    win.closeNow();
    beforeQuit();
    await turn();
    win.closeNow();
    assert.equal(win.isDestroyed(), true);
});

test("on macOS the app goes on without its window as its work ends, and activating it opens the hidden window", async (t) => {
    onPlatform(t, "darwin");
    const { win, now, electron, calls } = await app();
    win.closeNow();
    electron.app.emit("activate");
    assert.equal(win.isVisible(), true);
    win.closeNow();
    await now({ count: 0 });
    assert.equal(win.isDestroyed(), true);
    assert.equal(calls.quit, 0);
});

test("the tray option is checked at launch", () => {
    const status = () => GOING;
    for (const [tray, message] of [
        [true, /tray must be \{ icon, status \}/],
        [null, /tray must be/],
        [{ status }, /tray\.icon must be the icon's path/],
        [{ icon: ICON }, /tray\.status must be a function/],
        [{ icon: ICON, status: 3 }, /tray\.status must be a function/],
        [{ icon: ICON, status, stays: true }, /tray\.stays must be a function/],
        [{ icon: ICON, status, name: "x" }, /tray\.name isn't an option/],
        [{ icon: path.join(DIR, "missing"), status }, /tray\.icon has no .*missing/],
    ]) assert.throws(() => loadMain().main.start({ tray }), message);
});

test("status() must say how many, what they are and the line", async () => {
    for (const [status, message] of [
        [null, /must give count/],
        [{ count: -1 }, /must give count/],
        [{ count: 1.5 }, /must give count/],
        [{ count: 1, line: "1 Uploading" }, /must give noun/],
        [{ count: 1, noun: ["copy"], line: "1 Copying" }, /must give noun/],
        [{ count: 1, noun: "upload" }, /must give line/],
    ]) {
        const { win } = await app({ status: () => status });
        assert.throws(() => win.closeNow(), message);
    }
});

test("without the tray option, closing is as it was, and kit.tray says what's missing", async () => {
    const { main } = loadMain();
    const kit = main.start({});
    await kit.ready;
    const win = kit.windows.createMain(MAIN_OPTIONS);
    win.closeNow();
    assert.equal(win.isDestroyed(), true);
    assert.equal(kit.tray.showing, false);
    for (const method of ["update", "show", "hide"]) assert.throws(() => kit.tray[method](), new RegExp(`kit\\.tray\\.${method}\\(\\): start\\(\\) wasn't given tray`));
});
