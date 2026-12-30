"use strict";

// The parts of a section that works through a list of files, in real
// Electron: kit.ui.progress() (null is "not known"), kit.ui.actionBar(),
// kit.ui.dropZone() with real files from disk, and kit.keys (the key guard).
// Each is built on the demo's Overview by the test, with axe in both themes,
// the keyboard's rings, and reduced motion.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { default: AxeBuilder } = require("@axe-core/playwright");
const { test, expect } = require("./helpers/demo");
const { focused, ringProblem } = require("./helpers/focus");

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function violations(page) {
    const { violations } = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG_22_AA).analyze();
    return violations.flatMap((v) => v.nodes.map((node) => `${v.id}: ${node.target.join(" ")}: ${node.failureSummary.replace(/\s+/g, " ")}`));
}

/** Wait for every transition and animation in the page to end (not the endless ones). */
const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => {}))));

/**
 * A section of files on the Overview: an area taking drops, with the drop zone
 * in it, a progress bar and an action bar. What each part does is kept on
 * window.seen.
 */
function buildSection(page) {
    return page.evaluate(() => {
        window.seen = { paths: [], browsed: 0, run: 0, abort: 0, clear: 0 };
        const area = document.createElement("div");
        area.id = "files";
        document.getElementById("overview-view").prepend(area);
        const { zone } = window.kit.ui.dropZone(area, {
            onPaths: (paths) => window.seen.paths.push(paths),
            icon: "swap_horiz",
            label: "Drag & Drop Files or Folders Here",
            onBrowse: () => window.seen.browsed++,
        });
        area.append(zone);
        const one = window.kit.ui.progress({ label: "clip.mp4", thin: true });
        one.element.id = "one";
        area.append(one.element);
        const bar = window.kit.ui.actionBar({
            run: { label: "Convert", onClick: () => window.seen.run++ },
            abort: { onClick: () => window.seen.abort++ },
            clear: { onClick: () => window.seen.clear++ },
            progressLabel: "Converting",
        });
        bar.element.id = "bar";
        area.append(bar.element);
        window.parts = { one, bar };
    });
}

// -- Progress ----------------------------------------------------------------------

test("progress: a percent sets its width and value; null is a bar sliding across, with no value", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const one = main.getByRole("progressbar", { name: "clip.mp4" });
    await expect(one).toHaveAttribute("aria-valuenow", "0");
    expect(await one.evaluate((el) => el.getBoundingClientRect().height)).toBe(4);
    expect(await main.getByRole("progressbar", { name: "Converting" }).evaluate((el) => el.getBoundingClientRect().height)).toBe(6);

    await main.evaluate(() => window.parts.one.set(42.4));
    await expect(one).toHaveAttribute("aria-valuenow", "42");
    await expect(one.locator(".progress-bar")).toHaveAttribute("style", "width: 42%;");
    await main.evaluate(() => window.parts.one.set(250));
    await expect(one).toHaveAttribute("aria-valuenow", "100");

    await main.evaluate(() => window.parts.one.set(null));
    await expect(one).not.toHaveAttribute("aria-valuenow");
    const sliding = await one.locator(".progress-bar").evaluate((el) => {
        const style = getComputedStyle(el);
        return { name: style.animationName, iterations: style.animationIterationCount, width: el.getBoundingClientRect().width / el.parentElement.getBoundingClientRect().width };
    });
    expect(sliding).toEqual({ name: "kit-progress-slide", iterations: "infinite", width: expect.closeTo(0.4, 2) });
    // Known again, it stops sliding.
    await main.evaluate(() => window.parts.one.set(10));
    expect(await one.locator(".progress-bar").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");

    const errors = await main.evaluate(() => [() => window.kit.ui.progress({}), () => window.kit.ui.progress({ label: "A", thin: "yes" }), () => window.parts.one.set("50")].map((call) => {
        try {
            call();
            return "made";
        } catch (err) {
            return err.message;
        }
    }));
    expect(errors).toEqual([
        "kit.ui.progress(): label must name what it measures.",
        "kit.ui.progress(): thin must be true or false.",
        "kit.ui.progress(): set() takes a percent, or null when it isn't known.",
    ]);
});

test("progress: under reduced motion, a bar whose amount isn't known is still, full and faded", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    await buildSection(main);
    await main.evaluate(() => window.parts.one.set(null));
    const still = await main.locator("#one .progress-bar").evaluate((el) => ({
        name: getComputedStyle(el).animationName,
        opacity: getComputedStyle(el).opacity,
        width: el.getBoundingClientRect().width === el.parentElement.getBoundingClientRect().width,
    }));
    expect(still).toEqual({ name: "none", opacity: "0.5", width: true });
});

// -- The action bar ----------------------------------------------------------------

test("the action bar: one primary action, its abort in its place while it runs, and the focus moves with it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const bar = main.locator("#bar");
    await expect(bar.getByRole("button")).toHaveText(["Clear All", "Convert"]);
    await expect(bar.getByRole("button", { name: "Convert" })).toBeDisabled();

    await main.evaluate(() => window.parts.bar.update({ summary: "3 files queued", detail: "Ready to convert", canRun: true }));
    await expect(bar.getByRole("status")).toHaveText("3 files queuedReady to convert");
    const convert = bar.getByRole("button", { name: "Convert" });
    await convert.focus();
    await main.keyboard.press("Enter");
    expect(await main.evaluate(() => window.seen.run)).toBe(1);

    await main.evaluate(() => window.parts.bar.update({ running: true, summary: "Converting 3 files…", detail: "2 running", percent: null, canClear: false }));
    await expect(bar.getByRole("button")).toHaveText(["Clear All", "Cancel"]);
    await expect(bar.getByRole("button", { name: "Clear All" })).toBeDisabled();
    await expect(bar.getByRole("button", { name: "Cancel" })).toBeFocused();
    await expect(bar.getByRole("progressbar", { name: "Converting" })).not.toHaveAttribute("aria-valuenow");
    await main.keyboard.press("Enter");
    expect(await main.evaluate(() => window.seen.abort)).toBe(1);

    await main.evaluate(() => window.parts.bar.update({ running: false, percent: 100, summary: "3 files converted", detail: "", canClear: true }));
    await expect(convert).toBeFocused();
    await expect(bar.getByRole("progressbar", { name: "Converting" })).toHaveAttribute("aria-valuenow", "100");
    await bar.getByRole("button", { name: "Clear All" }).click();
    expect(await main.evaluate(() => window.seen.clear)).toBe(1);

    const errors = await main.evaluate(() => [
        {},
        { run: { label: "Go" } },
        { run: { label: "Go", onClick() {} }, abort: {} },
        { run: { label: "Go", onClick() {} }, abort: { onClick() {} }, size: "lg" },
    ].map((options) => {
        try {
            window.kit.ui.actionBar(options);
            return "made";
        } catch (err) {
            return err.message;
        }
    }));
    expect(errors).toEqual([
        "kit.ui.actionBar(): run is the primary action: { label, onClick }.",
        "kit.ui.actionBar(): run.onClick must be a function.",
        "kit.ui.actionBar(): abort.onClick must be a function.",
        'kit.ui.actionBar(): size must be "sm", or left out.',
    ]);
});

test("the action bar: update() changes the primary action's words, and refuses a label that isn't text", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const bar = main.locator("#bar");
    await main.evaluate(() => window.parts.bar.update({ canRun: true, runLabel: "Convert 3 Selected" }));
    const run = bar.getByRole("button", { name: "Convert 3 Selected" });
    await expect(bar.getByRole("button")).toHaveText(["Clear All", "Convert 3 Selected"]);
    await run.focus();
    await main.keyboard.press("Enter");
    expect(await main.evaluate(() => window.seen.run)).toBe(1);

    // Its words change in place: the same button, still focused.
    await main.evaluate(() => window.parts.bar.update({ runLabel: "Convert 1 Selected" }));
    await expect(bar.getByRole("button", { name: "Convert 1 Selected" })).toBeFocused();

    // While it runs, the label waits on the hidden button and is there when it comes back.
    await main.evaluate(() => window.parts.bar.update({ running: true, runLabel: "Convert" }));
    await expect(bar.getByRole("button")).toHaveText(["Clear All", "Cancel"]);
    await main.evaluate(() => window.parts.bar.update({ running: false }));
    await expect(bar.getByRole("button")).toHaveText(["Clear All", "Convert"]);

    const errors = await main.evaluate(() => ["", 3, null].map((runLabel) => {
        try {
            window.parts.bar.update({ summary: "changed", runLabel });
            return "updated";
        } catch (err) {
            return err.message;
        }
    }));
    expect(errors).toEqual(Array(3).fill("kit.ui.actionBar(): update()'s runLabel must be text."));
    // Nothing changed: the bad call was refused whole.
    await expect(bar.getByRole("button")).toHaveText(["Clear All", "Convert"]);
    await expect(bar.getByRole("status")).not.toContainText("changed");
});

test("the action bar: however narrow, its line's words stay in their own space, never under a button, and the whole detail is its tooltip", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    await main.evaluate(() => window.parts.bar.update({ summary: "3 Uploads", detail: "1 Running · 2 Uploaded · 4 Paused", canRun: true, runLabel: "Upload 2 Selected", canClear: true }));
    /** At this width of the bar: whether each of the line's words is drawn inside the status's box, and clear of the buttons. */
    const at = (width) => main.evaluate((px) => {
        const bar = document.getElementById("bar");
        bar.style.width = `${px}px`;
        const box = (node) => node.getBoundingClientRect();
        const status = box(bar.querySelector(".kit-action-status"));
        const buttons = [...bar.querySelectorAll(".kit-action-buttons .btn:not([hidden])")].map(box);
        const words = [".kit-action-summary", ".kit-action-detail"].map((selector) => {
            const node = bar.querySelector(selector);
            // The text as drawn: a range over it, so a span's text running past its own box counts.
            const range = document.createRange();
            range.selectNodeContents(node);
            const drawn = box(range);
            const inside = drawn.left >= status.left - 0.5 && Math.min(drawn.right, box(node).right) <= status.right + 0.5 && box(node).right <= status.right + 0.5;
            const clear = buttons.every((b) => box(node).right <= b.left || box(node).left >= b.right || box(node).bottom <= b.top || box(node).top >= b.bottom);
            return { selector, inside, clear };
        });
        return words;
    }, width);
    for (const width of [900, 560, 420, 340, 260]) {
        for (const word of await at(width)) expect(word, `${word.selector} at ${width}px`).toEqual({ selector: word.selector, inside: true, clear: true });
    }
    await expect(main.locator("#bar .kit-action-detail")).toHaveAttribute("title", "1 Running · 2 Uploaded · 4 Paused");
});

// -- Dropping files --------------------------------------------------------------------

/** Real files on disk, handed to the page as File objects through a file input, so they have paths. */
async function filesFromDisk(page, names) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "electron-kit-drop-"));
    const files = names.map((name) => {
        const file = path.join(dir, name);
        fs.writeFileSync(file, "a test file");
        return file;
    });
    await page.evaluate(() => {
        const input = Object.assign(document.createElement("input"), { type: "file", multiple: true, id: "picker", hidden: true });
        document.body.append(input);
    });
    await page.locator("#picker").setInputFiles(files);
    return { dir, files };
}

/** Drag the picker's files onto an element and drop them: dragenter, then dragover, then drop. */
function dropOn(page, selector, { leaveFirst = false } = {}) {
    return page.evaluate(({ selector, leaveFirst }) => {
        const target = document.querySelector(selector);
        const transfer = new DataTransfer();
        for (const file of document.getElementById("picker").files) transfer.items.add(file);
        const fire = (type, on = target) => {
            const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
            on.dispatchEvent(event);
            return event.defaultPrevented;
        };
        fire("dragenter");
        fire("dragover");
        if (leaveFirst) return null;
        return fire("drop");
    }, { selector, leaveFirst });
}

test("the drop zone takes real files' paths, one File at a time, anywhere in its area", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const { dir, files } = await filesFromDisk(main, ["a.mp4", "b c.wav"]);
    try {
        // Onto the zone's label, deep in the area.
        expect(await dropOn(main, "#files .kit-drop-label")).toBe(true);
        expect(await main.evaluate(() => window.seen.paths)).toEqual([files]);
        await expect(main.locator("#files")).not.toHaveClass(/drag-over/);

        // Files made in the page have no path: nothing is handed on.
        await main.evaluate(() => {
            const transfer = new DataTransfer();
            transfer.items.add(new File(["x"], "made.txt"));
            document.querySelector("#files").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
        });
        expect(await main.evaluate(() => window.seen.paths)).toHaveLength(1);

        // Outside the area, a drop opens nothing: the page is guarded, and the window stays.
        expect(await dropOn(main, ".app-header")).toBe(true);
        expect(await main.evaluate(() => window.seen.paths)).toHaveLength(1);
        await expect(main).toHaveURL(/index\.html$/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("the drop zone lights while files are over its area, counted in and out across its children", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const { dir } = await filesFromDisk(main, ["a.mp4"]);
    try {
        const area = main.locator("#files");
        await dropOn(main, "#files", { leaveFirst: true });
        await expect(area).toHaveClass(/drag-over/);
        // Onto a child: another dragenter, then the area's own dragleave. Still over it.
        await main.evaluate(() => {
            const transfer = new DataTransfer();
            transfer.items.add(document.getElementById("picker").files[0]);
            const fire = (type, on) => on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
            fire("dragenter", document.querySelector("#files .kit-drop-label"));
            fire("dragleave", document.querySelector("#files"));
        });
        await expect(area).toHaveClass(/drag-over/);
        const lit = await main.locator("#files .kit-drop-zone").evaluate((el) => getComputedStyle(el).borderStyle);
        expect(lit).toBe("dashed");
        await main.evaluate(() => {
            const transfer = new DataTransfer();
            transfer.items.add(document.getElementById("picker").files[0]);
            document.querySelector("#files .kit-drop-label").dispatchEvent(new DragEvent("dragleave", { bubbles: true, dataTransfer: transfer }));
        });
        await expect(area).not.toHaveClass(/drag-over/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("the drop zone browses from anywhere in the box, once from its button, and its options are checked", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const zone = main.locator("#files .kit-drop-zone");
    await expect(zone.locator(".kit-drop-icon")).toHaveAttribute("aria-hidden", "true");
    await zone.locator(".kit-drop-label").click();
    await zone.getByRole("button", { name: "Select Files" }).click();
    expect(await main.evaluate(() => window.seen.browsed)).toBe(2);

    const errors = await main.evaluate(() => [
        [null, { onPaths() {} }],
        [document.body, {}],
        [document.createElement("div"), { onPaths() {}, icon: "add" }],
        [document.createElement("div"), { onPaths() {}, icon: "add", label: "Drop Here" }],
        [document.getElementById("files"), { onPaths() {} }],
        [document.createElement("div"), { onPaths() {}, icon: "add", label: "Drop Here", onBrowse() {}, fill: "yes" }],
        [document.createElement("div"), { onPaths() {}, fill: true }],
        [document.createElement("div"), { onPaths() {}, icon: "add", label: "Drop Here", onBrowse() {}, fill: true }],
    ].map(([area, options]) => {
        try {
            window.kit.ui.dropZone(area, options);
            return "made";
        } catch (err) {
            return err.message;
        }
    }));
    expect(errors).toEqual([
        "kit.ui.dropZone(): the area must be an element.",
        "kit.ui.dropZone(): onPaths must be a function.",
        "kit.ui.dropZone(): label must be text, in Title Case.",
        "kit.ui.dropZone(): onBrowse must be a function.",
        "kit.ui.dropZone(): the area already takes drops.",
        "kit.ui.dropZone(): fill must be true or false.",
        "kit.ui.dropZone(): fill needs the zone's icon, label and onBrowse.",
        "kit.ui.dropZone(): fill needs list, the element in the area that holds the files.",
    ]);
});

/** The demo's Queue, whose drop zone fills it, emptied from the menu. */
async function emptyQueue(demo, main) {
    await main.getByRole("button", { name: "Queue", exact: true }).click();
    await demo.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === "Empty Queue").click());
    await expect(main.locator("#queue-view .kit-drop-zone")).toBeVisible();
}

/** Where the empty view's zone is, what's left round it, and whether anything scrolls. */
const zoneFit = (main) => main.evaluate(() => {
    const content = document.querySelector(".app-content");
    const style = getComputedStyle(content);
    const view = content.getBoundingClientRect();
    const zone = document.querySelector("#queue-view .kit-drop-zone").getBoundingClientRect();
    return {
        left: zone.left - view.left - parseFloat(style.paddingLeft),
        right: view.right - parseFloat(style.paddingRight) - zone.right,
        bottom: view.bottom - parseFloat(style.paddingBottom) - zone.bottom,
        tall: zone.height / view.height,
        scrolls: content.scrollHeight > content.clientHeight || content.scrollWidth > content.clientWidth,
    };
});

test("a zone that fills is the whole empty view, down to the smallest window, and takes a file dropped anywhere in it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await emptyQueue(demo, main);
    const win = await demo.app.browserWindow(main);
    for (const [width, height] of [[1100, 780], [760, 600], [480, 400]]) {
        await win.evaluate((win, [width, height]) => win.setSize(width, height), [width, height]);
        await expect.poll(async () => {
            const { left, right, bottom, scrolls } = await zoneFit(main);
            return [Math.max(...[left, right, bottom].map(Math.abs)) < 1, scrolls];
        }, `${width} x ${height}`).toEqual([true, false]);
        expect((await zoneFit(main)).tall, `${width} x ${height}`).toBeGreaterThan(0.6);
    }

    const { dir } = await filesFromDisk(main, ["a.mp4"]);
    try {
        // Each corner of the dashed box, by what's there under the pointer.
        const corners = await main.locator("#queue-view .kit-drop-zone").evaluate((zone) => {
            const { left, right, top, bottom } = zone.getBoundingClientRect();
            return [[left + 10, top + 10], [right - 10, top + 10], [left + 10, bottom - 10], [right - 10, bottom - 10]]
                .map(([x, y]) => document.elementFromPoint(x, y).closest(".kit-drop-area")?.id);
        });
        expect(corners).toEqual(Array(4).fill("queue-view"));
        await dropOn(main, "#queue-view .kit-drop-zone", { leaveFirst: true });
        await expect(main.locator("#queue-view")).toHaveClass(/drag-over/);
        await expect(main.locator("#queue-view")).not.toHaveClass(/drag-over-list/);
        await dropOn(main, "#queue-view .kit-drop-zone");
        await expect(main.getByRole("group", { name: "a.mp4" })).toBeVisible();
        await expect(main.locator("#queue-view .kit-drop-zone")).toBeHidden();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

/** Where the dashed edge is, against the bar over the cards, the cards, the scroller and its scrollbar. */
const edgeFit = (main) => main.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    const content = document.querySelector(".app-content");
    const view = content.getBoundingClientRect();
    const edge = rect(".kit-drop-edge");
    return {
        edge: edge.toJSON(),
        list: rect("#queue").toJSON(),
        above: rect("#queue-view .kit-bulk-bar").bottom,
        header: rect(".app-header").bottom,
        view: view.toJSON(),
        // Where the scrollbar's thumb starts: its bar is a transparent gap, then the 6px thumb.
        thumb: view.left + content.clientLeft + content.clientWidth + 8,
        scrolled: content.scrollTop,
        most: content.scrollHeight - content.clientHeight,
    };
});

for (const [width, height] of [[760, 600], [480, 400]]) {
    test(`with files there, a dashed edge goes round what shows of the list while more are over it, however far it's scrolled: ${width} x ${height}`, async ({ demo }) => {
        const main = await demo.mainWindow();
        const win = await demo.app.browserWindow(main);
        await win.evaluate((win, [width, height]) => win.setSize(width, height), [width, height]);
        await main.getByRole("button", { name: "Queue", exact: true }).click();
        const area = main.locator("#queue-view");
        const card = main.locator("#queue .kit-card").first();
        const { dir } = await filesFromDisk(main, ["a.mp4"]);
        try {
            await expect(area.locator(".kit-drop-zone")).toBeHidden();
            await expect(main.locator(".kit-drop-edge")).toHaveCount(0);
            const [before, count] = [await card.boundingBox(), await main.locator("#queue .kit-card").count()];
            await dropOn(main, "#queue .kit-card", { leaveFirst: true });
            await expect(area).toHaveClass(/drag-over-list/);
            await expect(main.locator(".kit-drop-edge")).toHaveCount(1);
            expect(await card.boundingBox()).toEqual(before);

            // At the top: under the bar, round the cards.
            const top = await edgeFit(main);
            expect(top.edge.top).toBeGreaterThan(top.above);
            expect(top.edge.top).toBeCloseTo(top.list.top - 6, 1);

            const bottoms = [top.edge.bottom];
            for (const part of [10, 0.5, 1]) {
                // A little (the heading half gone, the bar still there), halfway, and all the way.
                await main.locator(".app-content").evaluate((content, part) => {
                    content.scrollTop = part > 1 ? part : part * (content.scrollHeight - content.clientHeight);
                }, part);
                await main.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
                const now = await edgeFit(main);
                expect(now.edge.top, `scrolled ${now.scrolled}`).toBeGreaterThan(now.above);
                expect(now.edge.top, `scrolled ${now.scrolled}`).toBeGreaterThan(now.header);
                // Once the list is past the top, the edge is just outside where the view cuts it off.
                if (part <= 1) expect(now.edge.top, `scrolled ${now.scrolled}`).toBeCloseTo(now.view.top - 2, 1);
                bottoms.push(now.edge.bottom);
            }
            expect(new Set(bottoms).size).toBe(1);
            const last = await edgeFit(main);
            expect(last.edge.bottom).toBeCloseTo(last.view.bottom + 2, 1);
            expect(last.edge.right).toBeLessThan(last.thumb - 1);
            expect(last.edge.left).toBeCloseTo(last.view.left - 2, 1);

            // Something after the cards isn't in it either.
            await main.evaluate(() => document.getElementById("queue").after(Object.assign(document.createElement("p"), { id: "after", textContent: "After" })));
            await main.locator("#after").scrollIntoViewIfNeeded();
            await expect.poll(() => main.evaluate(() => document.getElementById("after").getBoundingClientRect().top - document.querySelector(".kit-drop-edge").getBoundingClientRect().bottom)).toBeCloseTo(-6, 1);

            await dropOn(main, "#queue .kit-card");
            await expect(area).not.toHaveClass(/drag-over/);
            await expect(main.locator(".kit-drop-edge")).toHaveCount(0);
            await expect(main.locator("#queue .kit-card")).toHaveCount(count + 1);
            // The bar over the cards isn't in the edge, but takes a drop.
            await dropOn(main, "#queue-view .kit-bulk-bar");
            await expect(main.locator("#queue .kit-card")).toHaveCount(count + 2);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
}

/** Wait for the edge to be placed again. */
const nextFrame = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test("the dashed edge keeps to its list in a wrapper with a bar after it, and in every box that cuts the list off", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate(() => {
        const area = Object.assign(document.createElement("div"), { id: "files" });
        area.innerHTML = `<h2>Files</h2><div class="wrapper"><div class="list"></div></div><p class="after">After</p>`;
        const list = area.querySelector(".list");
        for (let i = 0; i < 30; i++) list.append(Object.assign(document.createElement("div"), { textContent: `File ${i}` }));
        document.getElementById("overview-view").replaceChildren(area);
        const { zone } = window.kit.ui.dropZone(area, { onPaths() {}, icon: "add", label: "Drop Here", onBrowse() {}, fill: true, list });
        list.parentElement.before(zone);
        zone.hidden = true;
        const transfer = new DataTransfer();
        transfer.items.add(new File(["x"], "a.txt"));
        area.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    const boxes = () => main.evaluate(() => Object.fromEntries([["edge", ".kit-drop-edge"], ["list", "#files .list"], ["wrapper", "#files .wrapper"], ["view", ".app-content"]]
        .map(([name, selector]) => [name, document.querySelector(selector).getBoundingClientRect().toJSON()])));
    const scroll = (selector, top) => main.locator(selector).evaluate((element, top) => { element.scrollTop = top; }, top);

    // Scrolled to the end, the bar after the wrapper isn't in it.
    await scroll(".app-content", 1e6);
    await nextFrame(main);
    let now = await boxes();
    expect(now.edge.bottom).toBeCloseTo(now.list.bottom + 6, 0);

    // A wrapper that only scrolls sideways doesn't stand in for the view.
    await main.locator("#files .wrapper").evaluate((wrapper) => { wrapper.style.overflowX = "auto"; });
    await scroll(".app-content", 200);
    await nextFrame(main);
    now = await boxes();
    expect(now.wrapper.top).toBeLessThan(now.view.top - 50);
    expect(now.edge.top).toBeCloseTo(now.view.top - 2, 0);
    expect(now.edge.bottom).toBeCloseTo(now.view.bottom + 2, 0);

    // A padded wrapper that scrolls: what's in it shows in its padding too, so the edge is outside that.
    await main.locator("#files .wrapper").evaluate((wrapper) => { wrapper.style.cssText = "overflow-y: auto; max-height: 200px; padding: 20px"; });
    await scroll(".app-content", 0);
    await scroll("#files .wrapper", 100);
    await nextFrame(main);
    now = await boxes();
    expect(now.edge.top).toBeCloseTo(now.wrapper.top - 2, 0);
    expect(now.edge.bottom).toBeCloseTo(now.wrapper.bottom + 2, 0);
});

test("the edge goes when the files leave, though what they were over has been taken out of the page", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.getByRole("button", { name: "Queue", exact: true }).click();
    const edge = main.locator(".kit-drop-edge");
    const fire = (type, selector) => main.evaluate(([type, selector]) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File(["x"], "a.txt"));
        document.querySelector(selector).dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, [type, selector]);
    await fire("dragenter", "#queue .kit-card .kit-card-name");
    await expect(edge).toHaveCount(1);
    // Redrawn under the files: the browser says they're over what's there now, and its dragleave goes to what's gone.
    await main.evaluate(() => document.querySelector("#queue .kit-card .kit-card-name").remove());
    await fire("dragenter", "#queue .kit-card");
    await expect(edge).toHaveCount(1);
    await fire("dragleave", "#queue .kit-card");
    await expect(edge).toHaveCount(0);
});

test("emptied under its open Advanced Options, the demo's Queue takes Apply without a fault", async ({ demo }) => {
    const main = await demo.mainWindow();
    const faults = [];
    main.on("pageerror", (error) => faults.push(error.message));
    await main.getByRole("button", { name: "Queue", exact: true }).click();
    await main.getByRole("group", { name: "printer-manual.pdf", exact: true }).getByRole("button", { name: "Advanced Options" }).click();
    await demo.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items[0].submenu.items.find((item) => item.label === "Empty Queue").click());
    await expect(main.locator("#queue .kit-card")).toHaveCount(0);
    await main.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(main.locator("dialog[open]")).toHaveCount(0);
    await nextFrame(main);
    expect(faults).toEqual([]);
});

test("axe finds nothing in a list with the dashed edge round it, in both themes", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.getByRole("button", { name: "Queue", exact: true }).click();
    const { dir } = await filesFromDisk(main, ["a.mp4"]);
    try {
        await dropOn(main, "#queue .kit-card", { leaveFirst: true });
        await expect(main.locator(".kit-drop-edge")).toHaveCount(1);
        const found = [];
        for (const theme of ["light", "dark"]) {
            await demo.useTheme(main, theme);
            await settled(main);
            found.push(...(await violations(main)).map((line) => `${theme}: ${line}`));
        }
        expect(found).toEqual([]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("axe finds nothing in an empty view its zone fills, at rest and lit, in both themes; Select Files has its ring", async ({ demo }) => {
    const main = await demo.mainWindow();
    await emptyQueue(demo, main);
    const { dir } = await filesFromDisk(main, ["a.mp4"]);
    try {
        const found = [];
        for (const lit of [false, true]) {
            if (lit) await dropOn(main, "#queue-view", { leaveFirst: true });
            for (const theme of ["light", "dark"]) {
                await demo.useTheme(main, theme);
                await main.mouse.move(0, 0);
                await settled(main);
                found.push(...(await violations(main)).map((line) => `${theme}: ${line}`));
            }
        }
        await main.getByRole("button", { name: "Select Files" }).focus();
        await main.keyboard.press("Shift+Tab");
        await main.keyboard.press("Tab");
        const stop = await focused(main);
        expect(stop.name).toBe("Select Files");
        found.push(ringProblem(stop));
        expect(found.filter(Boolean)).toEqual([]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// -- Keys ------------------------------------------------------------------------------

test("kit.keys: isTyping() knows a text field from a checkbox or a select, and onKey() stays out of typing, prompts and other views", async ({ demo }) => {
    const main = await demo.mainWindow();
    const typing = await main.evaluate(() => {
        const make = (html) => {
            const holder = document.createElement("div");
            holder.innerHTML = html;
            return holder.firstElementChild;
        };
        return Object.fromEntries([
            ["text", '<input type="text">'], ["search", '<input type="search">'], ["number", '<input type="number">'],
            ["checkbox", '<input type="checkbox">'], ["range", '<input type="range">'], ["select", "<select></select>"],
            ["textarea", "<textarea></textarea>"], ["editable", '<div contenteditable="true"></div>'], ["button", "<button></button>"],
        ].map(([name, html]) => [name, window.kit.keys.isTyping(make(html))]));
    });
    expect(typing).toEqual({ text: true, search: true, number: true, checkbox: false, range: false, select: false, textarea: true, editable: true, button: false });

    await main.evaluate(() => {
        window.heard = [];
        window.stopKeys = window.kit.keys.onKey((event) => window.heard.push(event.key), { view: "controls" });
    });
    const heard = () => main.evaluate(() => window.heard);

    // Another view shows: nothing.
    await main.keyboard.press("Delete");
    expect(await heard()).toEqual([]);
    await main.getByRole("button", { name: "Controls", exact: true }).click();
    await main.keyboard.press("Delete");
    expect(await heard()).toEqual(["Delete"]);
    // Typing: nothing. A checkbox, or a select after a choice: heard.
    await main.getByLabel("A text field").focus();
    await main.keyboard.press("Delete");
    await main.getByLabel("A checked box").focus();
    await main.keyboard.press("Escape");
    await main.getByLabel("A select").focus();
    await main.keyboard.press("Escape");
    expect(await heard()).toEqual(["Delete", "Escape", "Escape"]);
    // A prompt open: nothing, and its Escape answers it.
    await main.evaluate(() => {
        window.kit.ui.confirm({ title: "A Question", body: "Text." }).then((answer) => {
            window.answer = answer;
        });
    });
    await expect(main.getByRole("alertdialog")).toBeVisible();
    await main.keyboard.press("Delete");
    await main.keyboard.press("Escape");
    await expect(main.getByRole("alertdialog")).toBeHidden();
    // Its answer comes with its close event, about a frame after it has gone.
    await expect.poll(() => main.evaluate(() => window.answer)).toBe(false);
    expect(await heard()).toEqual(["Delete", "Escape", "Escape"]);
    // Stopped: nothing.
    await main.evaluate(() => window.stopKeys());
    await main.locator("body").focus();
    await main.keyboard.press("Delete");
    expect(await heard()).toEqual(["Delete", "Escape", "Escape"]);
});

// -- Accessibility -----------------------------------------------------------------------

test("axe finds nothing in a section of files, with the zone lit and a bar not known, in both themes; each control has its ring", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSection(main);
    const { dir } = await filesFromDisk(main, ["a.mp4"]);
    try {
        await main.evaluate(() => {
            window.parts.bar.update({ summary: "3 files queued", detail: "Ready to convert", canRun: true, percent: 40 });
            window.parts.one.set(null);
        });
        const found = [];
        for (const theme of ["light", "dark"]) {
            await demo.useTheme(main, theme);
            await dropOn(main, "#files", { leaveFirst: true });
            await main.mouse.move(0, 0);
            await settled(main);
            found.push(...(await violations(main)).map((line) => `${theme}: ${line}`));
            const stops = [];
            for (const name of ["Select Files", "Clear All", "Convert"]) {
                await main.getByRole("button", { name, exact: true }).focus();
                await main.keyboard.press("Shift+Tab");
                await main.keyboard.press("Tab");
                stops.push(await focused(main));
            }
            expect(stops.map((stop) => stop.name)).toEqual(["Select Files", "Clear All", "Convert"]);
            found.push(...stops.map(ringProblem).filter(Boolean).map((line) => `${theme}: ${line}`));
        }
        expect(found).toEqual([]);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
