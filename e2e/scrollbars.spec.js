"use strict";

// The kit's scrollbars, in real Electron: every element that scrolls has a
// thin bar, 6px, with no arrow buttons, its thumb the theme's text colour at
// half on a track that isn't drawn, 3:1 or more against the page in both
// themes, and 8px clear of the content. Measured on what the window draws,
// not only on what the page computes: Chromium's standard scrollbar-width:
// thin is thin too, but still draws an arrow button at each end, on Windows
// and on Linux.

const { test, expect } = require("./helpers/demo");
const { contrastRatio, over, parseColor } = require("../testing/contrast");

// One device pixel to a CSS pixel, so a screenshot's rows are the page's.
test.use({ demoSwitches: ["--force-device-scale-factor=1"] });

/** A scroller of each kind the kit draws, reached and made to scroll. */
const SCROLLERS = {
    // A section, Controls, made taller than the window.
    "a section": async (main) => {
        await main.getByRole("button", { name: "Controls", exact: true }).click();
        const section = main.locator(".app-content");
        await section.evaluate((el) => {
            el.querySelector(".zz-filler")?.remove();
            el.append(Object.assign(document.createElement("div"), { className: "zz-filler", style: "flex: none; height: 2000px" }));
        });
        return section;
    },
    // The Settings pane, on the Update tab, taller than the window: it scrolls as it is.
    "the Settings pane": async (main) => {
        await main.getByRole("button", { name: "Settings", exact: true }).click();
        await main.getByRole("tab", { name: /^Update/ }).click();
        await main.locator("#settings-pane-update").evaluate((pane) => {
            pane.querySelector(".zz-filler")?.remove();
            pane.append(Object.assign(document.createElement("div"), { className: "zz-filler", style: "height: 2000px" }));
        });
        return main.locator(".settings-panes");
    },
    // The Queue's card grid, held to a height, as an app's list of transfers is.
    "a card grid": async (main) => {
        await main.getByRole("button", { name: "Queue", exact: true }).click();
        const grid = main.locator("#queue");
        await expect(grid).toHaveClass(/kit-card-grid/);
        // "a section" is its usual height again, so the box round the grid shows all of it.
        await main.locator(".app-content > .zz-filler").evaluate((el) => el.remove());
        await grid.evaluate((el) => Object.assign(el.style, { maxHeight: "200px", overflowY: "auto" }));
        return grid;
    },
    // The bottom bar's panel, held to a height, its content taller.
    "the bar's panel": async (main) => {
        await main.getByRole("button", { name: "Controls", exact: true }).click();
        await main.evaluate(() => window.demoShell.statusBar.show(true));
        await main.locator("#kit-statusbar-checks").click();
        const panel = main.getByRole("dialog", { name: "Check Details" });
        await expect(panel).toBeFocused();
        await panel.evaluate((el) => {
            Object.assign(el.style, { maxHeight: "180px", overflowY: "auto" });
            el.append(Object.assign(document.createElement("div"), { style: "height: 1000px" }));
        });
        return panel;
    },
};

/**
 * What the page computes for a scroller's bar, and the thumb's contrast
 * against what's under it: each layer from the page up, laid over the one
 * below.
 */
function computedBar(scroller) {
    return scroller.evaluate((el) => {
        const own = getComputedStyle(el);
        const bar = getComputedStyle(el, "::-webkit-scrollbar");
        const layers = [];
        for (let node = el; node; node = node.parentElement) layers.push(getComputedStyle(node).backgroundColor);
        return {
            standard: [own.scrollbarWidth, own.scrollbarColor],
            width: bar.width,
            height: bar.height,
            track: bar.backgroundColor,
            thumb: getComputedStyle(el, "::-webkit-scrollbar-thumb").backgroundColor,
            text: getComputedStyle(document.body).color,
            thickness: el.offsetWidth - el.clientWidth - parseFloat(own.borderLeftWidth) - parseFloat(own.borderRightWidth),
            layers,
        };
    });
}

/**
 * The vertical bar as the window draws it, the scroller scrolled to the top:
 * the column of pixels down the thumb's middle, from the top of the scroller
 * to the bottom, and the row across the bar, from the content's side to the
 * scroller's edge, 10px down, where the thumb is. A rounded scroller's corners
 * clip its bar, so they're left out.
 */
async function drawnBar(main, scroller) {
    const box = await scroller.evaluate((el) => {
        el.scrollTop = 0;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        const right = r.right - parseFloat(s.borderRightWidth);
        const width = el.offsetWidth - el.clientWidth - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
        const top = parseFloat(s.borderTopRightRadius);
        const bottom = parseFloat(s.borderBottomRightRadius);
        return { x: right - width, y: r.top + parseFloat(s.borderTopWidth) + top, width, height: el.clientHeight - top - bottom };
    });
    // Parked where nothing hovers, so the thumb is at rest.
    await main.mouse.move(380, 12);
    const png = await main.screenshot({ clip: box, animations: "disabled" });
    return main.evaluate(async ({ bytes }) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]), { colorSpaceConversion: "none" });
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const pixels = (...area) => {
            const { data } = context.getImageData(...area);
            return Array.from({ length: data.length / 4 }, (_, i) => ({ r: data[i * 4], g: data[i * 4 + 1], b: data[i * 4 + 2], a: 1 }));
        };
        return { column: pixels(image.width - 3, 0, 1, image.height), row: pixels(0, 10, image.width, 1) };
    }, { bytes: [...png] });
}

/** Two drawn colours that are the same, give or take a step of rounding. */
const same = (x, y) => ["r", "g", "b"].every((c) => Math.abs(x[c] - y[c]) <= 2);

for (const theme of ["light", "dark"]) {
    test(`every scroller's bar is 6px, 8px clear of its content, with no arrow buttons, its thumb 3:1 or more against the page: ${theme}`, async ({ demo }) => {
        const main = await demo.mainWindow();
        const win = await demo.app.browserWindow(main);
        await win.evaluate((w) => w.setContentSize(760, 600));
        await main.emulateMedia({ reducedMotion: "reduce" });
        await demo.useTheme(main, theme);
        const seen = {};
        for (const [name, reach] of Object.entries(SCROLLERS)) {
            const scroller = await reach(main);
            await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight * 2), name).toBe(true);

            // What the page computes: the standard properties left alone (Chromium ignores ::-webkit-scrollbar
            // wherever either is set), and the kit's bar, 14px each way (the thumb's 6px and the 8px gap), its
            // track not drawn, its thumb the theme's text colour at half.
            const bar = await computedBar(scroller);
            expect(bar.standard, name).toEqual(["auto", "auto"]);
            expect([bar.width, bar.height, bar.track, bar.thickness], name).toEqual(["14px", "14px", "rgba(0, 0, 0, 0)", 14]);
            const text = parseColor(bar.text);
            expect(parseColor(bar.thumb), name).toEqual({ r: text.r, g: text.g, b: text.b, a: 0.5 });
            const page = bar.layers.reverse().reduce((below, layer) => over(layer, below), { r: 255, g: 255, b: 255, a: 1 });
            const computed = contrastRatio(bar.thumb, page);

            // What the window draws, down the thumb's middle: the thumb from its very top, where an arrow button
            // would be, then the page to the very bottom, where the other would be.
            const { column, row } = await drawnBar(main, scroller);
            const track = column.at(-1);
            expect(same(track, page), `${name}: the track isn't drawn`).toBe(true);
            const marked = column.map((pixel) => !same(pixel, track));
            const start = marked.indexOf(true);
            const end = marked.indexOf(false, start);
            expect(start, `${name}: the thumb starts at the top`).toBeLessThanOrEqual(1);
            expect(end, `${name}: the thumb is drawn`).toBeGreaterThanOrEqual(8);
            expect(marked.slice(end).includes(true), `${name}: nothing is drawn under the thumb`).toBe(false);
            // Across the bar: the gap, where the page shows, then the thumb to the scroller's edge.
            expect(row.map((pixel) => !same(pixel, track)), `${name}: 8px of gap, then the 6px thumb`).toEqual([...Array(8).fill(false), ...Array(6).fill(true)]);
            const drawn = contrastRatio(column[Math.floor(end / 2)], track);
            seen[name] = [Math.round(computed * 100) / 100, Math.round(drawn * 100) / 100];

            if (name === "the bar's panel") {
                await main.keyboard.press("Escape");
                await main.evaluate(() => window.demoShell.statusBar.show(false));
            }
        }
        expect(Object.keys(seen)).toEqual(Object.keys(SCROLLERS));
        const short = Object.entries(seen).filter(([, ratios]) => ratios.some((ratio) => ratio < 3));
        expect(short, JSON.stringify(seen)).toEqual([]);
    });
}

/** The kit's scrolling boxes with rounded corners, each made to scroll, and how far its thumb is from its outer edge, border and all. */
const ROUNDED = {
    "a list box": {
        clear: 5,
        reach: async (main) => {
            await main.getByRole("button", { name: "Queue", exact: true }).click();
            return main.locator("#queue-box");
        },
    },
    "a dialog": {
        clear: 5,
        reach: async (main) => {
            await main.evaluate(() => { void window.kit.ui.confirm({ title: "Read This?", body: "A line of words in a dialog. ".repeat(200) }); });
            return main.locator("dialog[open]");
        },
    },
    // Too many choices for the window.
    "a menu": {
        clear: 3,
        reach: async (main) => {
            await main.evaluate(() => {
                const choices = Array.from({ length: 30 }, (_, i) => ({ value: `${i}`, name: `Choice ${i + 1}`, icon: "public" }));
                const { element } = window.kit.ui.menuButton({ label: "Access", choices, value: "0" });
                element.id = "zz-menu";
                document.getElementById("overview-view").prepend(element);
            });
            await main.locator("#zz-menu .kit-menu-toggle").click();
            return main.locator("#zz-menu .kit-menu");
        },
    },
    "a toast's list": {
        clear: 2,
        reach: async (main) => {
            await main.evaluate(() => { window.kit.ui.toast("Skipped 40 files.", { timeout: 0, action: { label: "Show Them", items: () => Array.from({ length: 40 }, (_, i) => `clip-${i}.mp4`) } }); });
            await main.getByRole("button", { name: "Show Them" }).click();
            return main.locator(".toast-detail");
        },
    },
};

for (const scale of [1, 1.25, 1.5, 1.75]) {
    test.describe(`boxes with rounded corners at ${scale * 100}% scaling`, () => {
        test.use({ demoSwitches: [`--force-device-scale-factor=${scale}`, "--disable-lcd-text"] });

        for (const [name, { reach, clear }] of Object.entries(ROUNDED)) test(`${name}'s thumb is clear of its edge at the side, and of its corners at both ends of the scroll`, async ({ demo }) => {
            const main = await demo.mainWindow();
            await main.emulateMedia({ reducedMotion: "reduce" });
            const box = await reach(main);
            await expect.poll(() => box.evaluate((el) => el.scrollHeight > el.clientHeight + 40)).toBe(true);
            // Only the thumb is red, on a box that's blue to its edges.
            await box.evaluate((el) => { el.style.setProperty("--scrollbar-thumb", "#f00"); el.style.borderColor = "#00f"; el.style.backgroundColor = "#00f"; });
            await main.mouse.move(0, 0);
            const red = async () => {
                const png = await box.screenshot({ animations: "disabled" });
                return main.evaluate(async (bytes) => {
                    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]), { colorSpaceConversion: "none" });
                    const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
                    context.drawImage(image, 0, 0);
                    // The bar's part of the box: nothing in the content counts.
                    const from = image.width - Math.round(14 * devicePixelRatio);
                    const { data, width } = context.getImageData(from, 0, image.width - from, image.height);
                    // Where a colour is drawn. The picture can have a row or two past the box's own edge, so the thumb's distances are from the blue.
                    const drawn = (is) => {
                        const at = [];
                        for (let i = 0; i < data.length; i += 4) if (is(data[i], data[i + 1], data[i + 2])) at.push([(i / 4) % width, Math.floor(i / 4 / width)]);
                        const [xs, ys] = [at.map(([x]) => x), at.map(([, y]) => y)];
                        return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
                    };
                    const thumb = drawn((r, g, b) => r > 200 && g < 60 && b < 60);
                    const edge = drawn((r, g, b) => b > 200 && r < 60 && g < 60);
                    const px = (n) => n / devicePixelRatio;
                    return { right: px(edge.right - thumb.right), width: px(thumb.right - thumb.left + 1), top: px(thumb.top - edge.top), bottom: px(edge.bottom - thumb.bottom) };
                }, [...png]);
            };
            const scroll = (part) => box.evaluate((el, part) => { el.scrollTop = part * (el.scrollHeight - el.clientHeight); }, part);
            await scroll(0);
            const start = await red();
            await scroll(1);
            const end = await red();
            // Give or take the rounding to screen pixels, of the box and of the thumb.
            for (const [where, drawn] of Object.entries({ "at the side": start.right, "at the top": start.top, "at the bottom": end.bottom })) {
                expect(Math.abs(drawn - clear), `${where}: ${drawn}px`).toBeLessThanOrEqual(1.25);
            }
            expect(Math.abs(start.width - 6), `${start.width}px wide`).toBeLessThanOrEqual(1);
            expect(end.top).toBeGreaterThan(start.top + 10);
        });
    });
}

for (const forcedColors of ["none", "active"]) test(`a sideways bar's gap is above its thumb, and both thumbs' ends are round: forced colours ${forcedColors}`, async ({ demo }) => {
    const main = await demo.mainWindow();
    // Forced colours are Windows' contrast themes. The light one's text is black on white, as the boxes are.
    await main.emulateMedia({ forcedColors, colorScheme: "light" });
    const [vertical, horizontal] = await main.evaluate(() => {
        // Black on white, so each pixel says how much of it is thumb.
        const boxes = ["width: 100px; height: 2000px", "width: 2000px; height: 100px"].map((size, i) => {
            const box = Object.assign(document.createElement("div"), { className: "zz-box", style: `position: fixed; z-index: 9999; top: 0; left: ${i * 220}px; width: 200px; height: 200px; overflow: auto; background: #fff; --scrollbar-thumb: #000` });
            box.append(Object.assign(document.createElement("div"), { style: size }));
            document.body.append(box);
            return box;
        });
        return boxes.map((box) => [box.offsetWidth - box.clientWidth, box.offsetHeight - box.clientHeight]);
    });
    expect({ vertical, horizontal }).toEqual({ vertical: [14, 0], horizontal: [0, 14] });
    await main.mouse.move(600, 400);
    const png = await main.screenshot({ clip: { x: 0, y: 0, width: 420, height: 200 }, animations: "disabled" });
    const drawn = await main.evaluate(async (bytes) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]), { colorSpaceConversion: "none" });
        const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
        context.drawImage(image, 0, 0);
        const dark = (x, y) => context.getImageData(x, y, 1, 1).data[0] < 128;
        const bar = Array.from({ length: 14 }, (_, i) => i);
        return {
            // Across each bar, the content's side first, at its thumb's middle and at its very start.
            vertical: { middle: bar.map((i) => dark(186 + i, 10)), start: bar.map((i) => dark(186 + i, 0)) },
            horizontal: { middle: bar.map((i) => dark(230, 186 + i)), start: bar.map((i) => dark(220, 186 + i)) },
        };
    }, [...png]);
    const middle = [...Array(8).fill(false), ...Array(6).fill(true)];
    for (const [name, bar] of Object.entries(drawn)) {
        expect(bar.middle, name).toEqual(middle);
        // Round: the thumb's first line of pixels is its middle ones only.
        const start = bar.start.slice(8);
        expect([start[0], start[5]], `${name}: its corners are cut`).toEqual([false, false]);
        expect(start.includes(true), `${name}: its middle is drawn`).toBe(true);
    }
});

test("a toast's list keeps its thumb clear of the content, its thumb 3:1 or more on every toast's fill, in both themes, hovered too", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    const seen = {};
    for (const type of ["info", "success", "warning", "danger"]) {
        await main.evaluate((type) => window.kit.ui.toast("Skipped 40 files.", {
            type,
            action: { label: "Show Them", items: () => Array.from({ length: 40 }, (_, i) => `clip-${i}.mp4`) },
        }), type);
        await main.getByRole("button", { name: "Show Them" }).click();
        const list = main.locator(".toast-detail");
        await expect(list).toBeVisible();
        for (const theme of ["light", "dark"]) {
            await demo.useTheme(main, theme);
            const { column, row } = await drawnBar(main, list);
            const track = column.at(-1);
            expect(row.map((pixel) => !same(pixel, track)), `${type}, ${theme}: the 6px thumb, then 2px to the edge`).toEqual([...Array(6).fill(true), ...Array(2).fill(false)]);
            seen[`${type}, ${theme}`] = Math.round(contrastRatio(row.at(3), track) * 100) / 100;
        }
        // Hovered, it's the toast's text colour in full.
        expect(await list.evaluate((el) => getComputedStyle(el).getPropertyValue("--scrollbar-thumb-hover").trim().toLowerCase())).toBe("currentcolor");
        await main.locator("#toast-host .toast-note").evaluateAll((notes) => notes.forEach((note) => note.remove()));
    }
    expect(Object.keys(seen)).toHaveLength(8);
    expect(Object.entries(seen).filter(([, ratio]) => ratio < 3), JSON.stringify(seen)).toEqual([]);
});

test("an element that sets the standard scrollbar-width gets Chromium's own bar, as the docs say", async ({ demo }) => {
    const main = await demo.mainWindow();
    const thickness = await main.evaluate(() => {
        const box = Object.assign(document.createElement("div"), { style: "position: fixed; top: 0; left: 0; width: 100px; height: 100px; overflow: scroll; scrollbar-width: thin" });
        document.body.append(box);
        const kit = Object.assign(document.createElement("div"), { style: "position: fixed; top: 0; left: 120px; width: 100px; height: 100px; overflow: scroll" });
        document.body.append(kit);
        const sizes = [box.offsetWidth - box.clientWidth, kit.offsetWidth - kit.clientWidth];
        box.remove();
        kit.remove();
        return sizes;
    });
    expect(thickness[1]).toBe(14);
    // Chromium's own thin bar, not the kit's.
    expect(thickness[0]).toBeGreaterThan(6);
    expect(thickness[0]).not.toBe(14);
});
