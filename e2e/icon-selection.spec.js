"use strict";

// Material icons and text selection, in real Electron. An icon is drawn from
// its name ("settings"), so selecting one highlights it and copying it pastes
// the name. These tests drag, press Ctrl+A and copy, as a person would, then
// look at the clipboard and at what the window draws.
//
// There's one clipboard, so don't run this file twice at once (--repeat-each
// needs --workers=1): each run would read the other's copy.

const { test, expect } = require("./helpers/demo");
const { readPng } = require("../builder/sidebar");

// One device pixel to a CSS pixel, so a screenshot's rows are the page's.
test.use({ demoSwitches: ["--force-device-scale-factor=1"] });

const GLYPH = (name) => `<span class="material-icons-round" aria-hidden="true">${name}</span>`;

/**
 * The page's own content, replaced by icons in each place an app has one: in
 * a line of text, on its own, in text that turns selection on for itself, and
 * under a rule that turns it on for everything inside.
 */
const SAMPLE = `
    <style>
        #sample { position: fixed; inset: 0; z-index: 9999; padding: 20px; background: #fff; color: #000; font-size: 16px; user-select: text; }
        #sample > * { margin: 0 0 16px; }
        #sample ::selection { background: #f0f; color: #000; }
        #nested * { user-select: text; }
    </style>
    <p id="line">Open ${GLYPH("settings")} to change it</p>
    <div id="alone">${GLYPH("delete")}</div>
    <p id="name" class="toast-detail-name">report ${GLYPH("folder")} final</p>
    <p id="nested"><span>before ${GLYPH("warning")} after</span></p>
    <p id="last">The last line</p>`;

const NAMES = ["settings", "delete", "folder", "warning"];

/** The main window with the sample over it, its icon font loaded. */
async function sample(demo) {
    const main = await demo.mainWindow();
    await main.evaluate(async (html) => {
        const box = Object.assign(document.createElement("div"), { id: "sample", innerHTML: html });
        document.body.replaceChildren(box);
        await document.fonts.load('24px "Material Icons Round"', "settings");
    }, SAMPLE);
    return main;
}

/**
 * Copy as the Edit menu does, and what the clipboard then holds, as text (runs of white space as one space) and as
 * HTML. It's the system's clipboard, so what was on it is put back.
 */
async function copied(demo, page) {
    const id = await (await demo.app.browserWindow(page)).evaluate((win) => win.id);
    const held = await demo.app.evaluate(async ({ BrowserWindow, ClipboardItem, clipboard }, id) => {
        const before = [];
        for (const item of await clipboard.read()) {
            const kept = {};
            // A type that can't be read back is left out.
            for (const type of item.types) await item.getType(type).then((data) => (kept[type] = data), () => {});
            if (Object.keys(kept).length > 0) before.push(new ClipboardItem(kept));
        }
        try {
            clipboard.clear();
            BrowserWindow.fromId(id).webContents.copy();
            // The page writes it a moment later.
            for (let tries = 0; tries < 100 && !(await clipboard.has("text/html")); tries++) await new Promise((done) => setTimeout(done, 50));
            const [item] = await clipboard.read();
            return { text: await clipboard.readText(), html: await (await item.getType("text/html")).text() };
        } finally {
            clipboard.clear();
            if (before.length > 0) await clipboard.write(before);
        }
    }, id);
    return { text: held.text.replace(/\s+/g, " ").trim(), html: held.html };
}

/** How many pixels of an element are drawn in the sample's selection colour. */
async function highlighted(page, locator) {
    const box = await locator.boundingBox();
    const { width, height, data } = readPng(await page.screenshot({ clip: box }));
    let count = 0;
    for (let i = 0; i < width * height * 4; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) count++;
    return count;
}

/** Drag from one point to another. */
async function drag(page, from, to) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
}

/** A point at an element's left edge, middle or right edge. */
async function at(locator, part) {
    const { x, y, width, height } = await locator.boundingBox();
    return { x: { left: x + 1, middle: x + width / 2, right: x + width - 1 }[part], y: y + height / 2 };
}

/** No icon in the sample is highlighted. */
async function noIconHighlighted(page) {
    for (const glyph of await page.locator("#sample .material-icons-round").all()) {
        expect(await highlighted(page, glyph), await glyph.textContent()).toBe(0);
    }
}

test("Ctrl+A highlights and copies the text, and no icon", async ({ demo }) => {
    const main = await sample(demo);
    await main.keyboard.press("ControlOrMeta+a");
    expect(await highlighted(main, main.locator("#line")), "the text is highlighted").toBeGreaterThan(100);
    await noIconHighlighted(main);
    const { text, html } = await copied(demo, main);
    expect(text).toBe("Open to change it report final before after The last line");
    for (const name of NAMES) expect(html, "the copied HTML").not.toContain(name);
});

test("dragging across icons highlights and copies the text either side of them, and no icon", async ({ demo }) => {
    const main = await sample(demo);
    for (const [id, words] of [["line", "Open to change it"], ["name", "report final"], ["nested", "before after"]]) {
        const line = main.locator(`#${id}`);
        const { x, y, height } = await line.boundingBox();
        await drag(main, { x: x + 1, y: y + height / 2 }, { x: x + 400, y: y + height / 2 });
        expect(await highlighted(main, line), `${id}: the text is highlighted`).toBeGreaterThan(100);
        await noIconHighlighted(main);
        const { text, html } = await copied(demo, main);
        expect(text, id).toBe(words);
        for (const name of NAMES) expect(html, `${id}: the copied HTML`).not.toContain(name);
    }
    // Down the whole sample, across the icon on its own too.
    await drag(main, await at(main.locator("#line"), "left"), { x: 420, y: (await at(main.locator("#last"), "left")).y });
    await noIconHighlighted(main);
    expect((await copied(demo, main)).text).toBe("Open to change it report final before after The last line");
});

test("an icon on its own can't be selected by dragging over it or double-clicking it", async ({ demo }) => {
    const main = await sample(demo);
    const glyph = main.locator("#alone .material-icons-round");
    const selected = () => main.evaluate(() => String(getSelection()).trim());
    await drag(main, await at(glyph, "left"), await at(glyph, "right"));
    expect(await selected()).toBe("");
    await noIconHighlighted(main);
    await glyph.dblclick();
    expect(await selected()).not.toContain("delete");
    await noIconHighlighted(main);
});

test("the kit's own icons aren't copied with the page", async ({ demo }) => {
    const main = await demo.mainWindow();
    const names = await main.locator(".material-icons-round").allTextContents();
    expect(names).toContain("settings");
    await main.keyboard.press("ControlOrMeta+a");
    const { text } = await copied(demo, main);
    expect(text).toContain("Shared Bridge (kitAPI)");
    // Whole words, in their own case: the rail's "Settings" is a label.
    for (const name of new Set(names)) expect(text.split(/\s+/), name).not.toContain(name);
});
