"use strict";

// Icons beside text, in real Electron: each is level with the middle of the
// text's capitals, measured by where they're drawn, not by their boxes. A
// glyph can move inside a box that stays put, so boxes alone miss it. The
// icon is drawn as a circle and the text as an H while they're measured: each
// has its middle where the font says, whatever the icon and the words are.

const { test, expect } = require("./helpers/demo");
const { drawnMiddle, drawnRows } = require("./helpers/pixels");

/** The most an icon may be from level, in CSS pixels. */
const LEVEL = 0.5;

// Four device pixels to a CSS one, so a quarter of a pixel shows.
test.use({ demoSwitches: ["--force-device-scale-factor=4", "--disable-lcd-text"] });

/** How far an icon (or a dot, or a box) is below the middle of the capitals beside it. */
async function below(page, icon, text) {
    const swap = (locator, words) => locator.evaluate((element, words) => {
        const was = element.textContent;
        element.textContent = words;
        return was;
    }, words);
    await icon.scrollIntoViewIfNeeded();
    const glyph = await icon.evaluate((element) => element.matches(".material-icons-round"));
    const wasIcon = glyph ? await swap(icon, "circle") : null;
    const wasText = await swap(text, "H");
    const offset = await drawnMiddle(page, icon) - await drawnMiddle(page, text);
    if (glyph) await swap(icon, wasIcon);
    await swap(text, wasText);
    return offset;
}

/** Every place given that isn't level, as "name: offset". */
async function uneven(page, places) {
    const out = [];
    for (const [name, icon, text] of places) {
        const offset = await below(page, icon.first(), text.first());
        if (Math.abs(offset) > LEVEL) out.push(`${name}: ${offset.toFixed(2)}`);
    }
    return out;
}

test("every icon, dot and box beside text in the kit's parts is level with its capitals, in both themes", async ({ demo }) => {
    test.setTimeout(90_000);
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    const at = (selector) => main.locator(selector);
    const go = (name) => main.getByRole("button", { name, exact: true }).click();
    await main.evaluate(() => window.demoShell.statusBar.show(true));
    for (const theme of ["light", "dark"]) {
        await demo.useTheme(main, theme);
        await go("Controls");
        expect(await uneven(main, [
            ["the rail", at(".nav-item .nav-icon"), at(".nav-item .nav-label")],
            ["a button", at("#open-isolated .material-icons-round"), at("#open-isolated span:last-child")],
            ["a checkbox", at("#sample-check"), at("label[for=sample-check]")],
            ["a switch", at("#sample-switch"), at("label[for=sample-switch]")],
            ["the bottom bar", at("#kit-statusbar-checks .kit-status-dot"), at("#kit-statusbar-checks .kit-status-text")],
        ]), theme).toEqual([]);

        await go("Queue");
        expect(await uneven(main, [
            ["a card's name", at(".kit-card-icon"), at(".kit-card-name")],
            ["a card's box", at(".kit-card-select"), at(".kit-card-name")],
            ["a card's arrow", at(".kit-card-arrow"), at(".kit-card-from")],
            ["a status line", at(".kit-card-status:visible .kit-status-dot"), at(".kit-card-status:visible .kit-status-text")],
            ["the bulk bar", at(".kit-bulk-select"), at(".kit-bulk-count")],
        ]), theme).toEqual([]);

        await go("Settings");
        expect(await uneven(main, [
            ["a settings card's title", at(".kit-settings-card-icon"), at(".kit-settings-card-title")],
            ["a settings card's badge", at(".kit-settings-card-icon"), at(".kit-settings-card-badge")],
            ["a settings card's chevron", at(".kit-settings-card-toggle .material-icons-round"), at(".kit-settings-card-title")],
        ]), theme).toEqual([]);

        const toast = await main.evaluateHandle(() => window.kit.ui.toast("Saved.", { timeout: 0 }));
        expect(await uneven(main, [
            ["a toast", at(".toast-icon"), at(".toast-body")],
            ["a toast's close", at(".toast-close .material-icons-round"), at(".toast-body")],
        ]), theme).toEqual([]);
        await toast.evaluate((shown) => shown.close());

        await main.evaluate(() => {
            window.kit.ui.confirm({ title: "Remove This Upload?", body: "Its link stops working." });
        });
        expect(await uneven(main, [["a prompt's title", at("dialog[open] .kit-dialog-icon"), at("dialog[open] .kit-dialog-title span:last-child")]]), theme).toEqual([]);
        await main.keyboard.press("Escape");
        await expect(at("dialog[open]")).toHaveCount(0);
    }
});

test("a busy button's spinner is level with its label, and kit-beside-icon levels an app's own text", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    await main.evaluate(() => {
        const button = document.createElement("button");
        button.className = "btn btn-sm btn-secondary";
        button.textContent = "Test";
        const row = document.createElement("div");
        row.id = "own";
        row.className = "d-flex align-items-center";
        for (const [className, text] of [["material-icons-round", "info"], ["kit-beside-icon", "Ready"]]) row.append(Object.assign(document.createElement("span"), { className, textContent: text }));
        document.getElementById("overview-view").prepend(button, row);
        window.kit.ui.busy(button, "Testing…");
        // The label's text, in an element so it can be measured.
        const label = document.createElement("span");
        label.id = "label";
        button.lastChild.replaceWith(label);
        label.textContent = "Testing…";
    });
    expect(await uneven(main, [
        ["the spinner", main.locator(".kit-busy .spinner-border"), main.locator("#label")],
        ["the app's own", main.locator("#own .material-icons-round"), main.locator("#own .kit-beside-icon")],
    ])).toEqual([]);

    // The check sees an icon out of place, its glyph moved while its box stays: by a set pixel, as how far the rule
    // itself would move one depends on the system.
    const icon = main.locator("#own .material-icons-round");
    const box = await icon.boundingBox();
    await main.addStyleTag({ content: "#own .material-icons-round { box-sizing: border-box; height: 24px; padding-top: 1px; }" });
    expect(await icon.boundingBox()).toEqual(box);
    expect(await uneven(main, [["the app's own", main.locator("#own .material-icons-round"), main.locator("#own .kit-beside-icon")]])).toHaveLength(1);
});

/** Rows on the Overview, each a text button and an icon-only one: every size, in a card, under settings and in input groups. */
const BUTTON_ROWS = ["small", "usual", "large", "card", "settings", "group", "small-group", "large-group"];
function buildButtonRows(main) {
    return main.evaluate(() => {
        const make = (tag, className, ...children) => {
            const element = Object.assign(document.createElement(tag), { className });
            element.append(...children);
            return element;
        };
        const pair = (size) => {
            const icon = make("span", "material-icons-round", "circle");
            return [make("button", `btn ${size} btn-outline-secondary words`, "Test"), make("button", `btn ${size} btn-outline-secondary kit-icon-button`, icon)];
        };
        const rows = {
            small: make("div", "d-flex align-items-center", ...pair("btn-sm")),
            usual: make("div", "d-flex align-items-center", ...pair("")),
            large: make("div", "d-flex align-items-center", ...pair("btn-lg")),
            card: make("div", "kit-card d-flex flex-row align-items-center", ...pair("btn-sm")),
            settings: make("div", "kit-settings-card-footer", ...pair("btn-sm")),
            group: make("div", "input-group", make("input", "form-control"), ...pair("")),
            "small-group": make("div", "input-group input-group-sm", make("input", "form-control"), ...pair("")),
            "large-group": make("div", "input-group input-group-lg", make("input", "form-control"), ...pair("")),
        };
        for (const [id, row] of Object.entries(rows)) row.id = `row-${id}`;
        // A gap between them, so a row's faint redrawn pixels aren't measured with the next one's button.
        const gap = () => Object.assign(document.createElement("div"), { style: "height: 1rem" });
        document.getElementById("overview-view").prepend(...Object.values(rows).flatMap((row) => [row, gap()]));
    });
}

test("an icon-only button is square, as tall as the buttons beside it, with its icon in the middle", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildButtonRows(main);
    for (const row of BUTTON_ROWS) {
        // The window can be shorter than the rows.
        await main.locator(`#row-${row}`).scrollIntoViewIfNeeded();
        const button = main.locator(`#row-${row} .kit-icon-button`);
        const box = await button.boundingBox();
        // The button beside it on its own: a group stretches its buttons to the tallest, so together they'd always match.
        await button.evaluate((element) => { element.hidden = true; });
        const words = await main.locator(`#row-${row} .words`).boundingBox();
        await button.evaluate((element) => { element.hidden = false; });
        expect(Math.abs(box.width - box.height), `${row} is square`).toBeLessThan(0.1);
        expect(Math.abs(box.height - words.height), `${row} is as tall as the button beside it`).toBeLessThan(0.1);
        // Down, by where it's drawn. Across, by its box, which a glyph fills evenly.
        const icon = button.locator(".material-icons-round");
        const glyph = await icon.boundingBox();
        const down = await drawnMiddle(main, icon) - (box.y + box.height / 2);
        const across = glyph.x + glyph.width / 2 - (box.x + box.width / 2);
        expect(Math.max(Math.abs(down), Math.abs(across)), `${row}'s icon is in the middle`).toBeLessThanOrEqual(0.25);
    }

    // Busy, it has room for its label.
    const busy = main.locator("#row-small .kit-icon-button");
    await busy.evaluate((button) => window.kit.ui.busy(button, "Testing…"));
    expect(await busy.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
});

test("a toast's icon and close button are centred on a message of any number of lines, and stay on it with its list open", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    // Words of capitals only, so the middle of what's drawn is the middle of the lines.
    for (const [lines, words] of [[1, 1], [2, 3], [3, 5]]) {
        for (const list of [false, true]) {
            const toast = await main.evaluateHandle(([words, list]) => {
                const shown = window.kit.ui.toast(Array(words).fill("HHHHHHHH").join(" "), { timeout: 0, ...(list && { action: { label: "HH", items: () => ["a.txt", "b.txt", "c.txt"] } }) });
                shown.element.style.width = "320px";
                for (const glyph of shown.element.querySelectorAll(".material-icons-round")) glyph.textContent = "circle";
                const action = shown.element.querySelector(".toast-action");
                action?.click();
                // Pressed, it says "Hide", whose d is taller than a capital. Its underline would move the middle too.
                if (action) action.textContent = "HH";
                action?.style.setProperty("text-decoration", "none");
                return shown;
            }, [words, list]);
            const name = `${lines} lines${list ? ", its list open" : ""}`;
            const body = main.locator(".toast-body");
            expect(await body.evaluate((element) => Math.round(element.clientHeight / parseFloat(getComputedStyle(element).lineHeight))), name).toBe(lines);
            const middle = await drawnMiddle(main, body);
            for (const part of [".toast-icon", ".toast-close .material-icons-round"]) {
                expect(Math.abs(await drawnMiddle(main, main.locator(part)) - middle), `${name}: ${part}`).toBeLessThanOrEqual(LEVEL);
            }
            await toast.evaluate((shown) => shown.element.remove());
        }
    }
});

test("a toast's list ends where the toast's padding starts, as it did before its text was levelled", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate(() => {
        window.kit.ui.toast("Added 3 files, skipped 1.", { action: { label: "Show Them", items: () => ["a.txt"] } });
    });
    await main.getByRole("button", { name: "Show Them" }).click();
    const gap = await main.evaluate(() => {
        const note = document.querySelector(".toast-note");
        return note.getBoundingClientRect().bottom - parseFloat(getComputedStyle(note).paddingBottom) - document.querySelector(".toast-detail").getBoundingClientRect().bottom;
    });
    expect(Math.abs(gap)).toBeLessThan(0.5);
});

// Chromium draws a border, and a glyph, on whole screen pixels, so what's level at 100% can be a pixel out at another scaling.
for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
    test.describe(`at ${scale * 100}% scaling`, () => {
        test.use({ demoSwitches: [`--force-device-scale-factor=${scale}`, "--disable-lcd-text"] });

        test("an icon-only button is drawn exactly as tall as the text button beside it, wherever the row falls", async ({ demo }) => {
            const main = await demo.mainWindow();
            await buildButtonRows(main);
            /** A button's rows. A group stretches what's in it to the tallest, so there it's measured with the rest taken out. */
            const drawnAlone = async (row, part) => {
                const button = main.locator(`#row-${row} ${part}`);
                const others = (display) => button.evaluate((element, display) => {
                    for (const other of element.parentElement.children) if (other !== element) other.style.display = display;
                }, display);
                if (row.endsWith("group")) await others("none");
                const rows = await drawnRows(main, button);
                await others("");
                return rows;
            };
            const apart = [];
            for (const row of BUTTON_ROWS) {
                for (const offset of [0, 0.3, 0.5, 0.8]) {
                    await main.locator(`#row-${row}`).evaluate((element, offset) => { element.style.marginTop = `${offset}px`; element.scrollIntoView({ block: "center" }); }, offset);
                    const [words, icon] = [await drawnAlone(row, ".words"), await drawnAlone(row, ".kit-icon-button")];
                    if (words.count !== icon.count || words.middle !== icon.middle) apart.push(`${row} at ${offset}px: ${words.count} and ${icon.count} screen pixels`);
                }
            }
            expect(apart).toEqual([]);
        });

        test("a toast's icon, text and close button are level, in every toast of a stack: one line, wrapped, and with its list open", async ({ demo }) => {
            const main = await demo.mainWindow();
            await main.emulateMedia({ reducedMotion: "reduce" });
            await main.evaluate(() => {
                // Words of capitals only, so the middle of what's drawn is the middle of the lines.
                for (const [words, list] of [[1], [3], [1, true], [1], [5], [1]]) {
                    const { element } = window.kit.ui.toast(Array(words).fill("HHHHHHHH").join(" "), { timeout: 0, ...(list && { action: { label: "HH", items: () => ["a.txt", "b.txt"] } }) });
                    element.style.width = "320px";
                    for (const glyph of element.querySelectorAll(".material-icons-round")) glyph.textContent = "circle";
                    const action = element.querySelector(".toast-action");
                    action?.click();
                    if (action) action.textContent = "HH";
                    action?.style.setProperty("text-decoration", "none");
                }
            });
            // Text is drawn on whole screen pixels from its font's own measurements, so the odd font is rounded the other way
            // from the icons: the one a Linux runner falls back to is 0.6px out at 125%. Ubuntu, Noto Sans, DejaVu Sans and
            // Liberation Sans are level at each scaling, so on Linux it's the one of them that Playwright installs.
            if (process.platform === "linux") await main.addStyleTag({ content: '.toast-note { font-family: "Liberation Sans"; }' });
            const most = process.platform === "win32" ? 0.25 : LEVEL;
            const uneven = [];
            for (const [i, note] of (await main.locator(".toast-note").all()).entries()) {
                // A small window can't hold the whole stack, so it's moved up until this toast is in view. Moved by
                // 4px at a time, it's a whole number of screen pixels at each scaling, so nothing is rounded differently.
                await note.evaluate((element) => {
                    element.parentElement.style.marginTop = "0px";
                    element.parentElement.style.marginTop = `${-4 * Math.floor((element.getBoundingClientRect().top - 60) / 4)}px`;
                });
                const text = (await drawnRows(main, note.locator(".toast-body"))).exact;
                for (const part of [".toast-icon", ".toast-close .material-icons-round"]) {
                    const offset = (await drawnRows(main, note.locator(part))).exact - text;
                    if (Math.abs(offset) > most) uneven.push(`toast ${i + 1}, ${part}: ${offset.toFixed(2)}`);
                }
            }
            expect(uneven).toEqual([]);
            expect((await main.locator(".toast-note").first().boundingBox()).height).toBeCloseTo(44, 1);
        });
    });
}
