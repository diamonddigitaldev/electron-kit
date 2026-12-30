"use strict";

// kit.ui.settingsCard(), in real Electron: each test builds a card on the
// demo's Overview, so what onToggle hears can be watched. The demo's own, two
// servers, are on Settings > General.

const { default: AxeBuilder } = require("@axe-core/playwright");
const { test, expect } = require("./helpers/demo");
const { focused, ringProblem } = require("./helpers/focus");
const { drawnRows } = require("./helpers/pixels");

/** A card, "Home Server", closed, on the Overview, as window.made; what onToggle hears goes on window.toggles. */
function buildCard(page, options = {}) {
    return page.evaluate((options) => {
        const part = (tag, textContent) => Object.assign(document.createElement(tag), { textContent });
        window.toggles = [];
        window.pressed = 0;
        const copy = part("button", "Copy");
        copy.addEventListener("click", () => window.pressed++);
        window.made = window.kit.ui.settingsCard({
            icon: "dns",
            title: "Home Server",
            badge: "Default",
            controls: copy,
            summary: part("div", "The address"),
            body: [part("div", "The settings")],
            footer: part("button", "Test"),
            onToggle: (open) => window.toggles.push(open),
            ...options,
        });
        document.getElementById("overview-view").prepend(window.made.element);
    }, options);
}

const toggles = (page) => page.evaluate(() => window.toggles);

test("a click anywhere on the header bar opens and closes it, and the chevron turns; the summary and the buttons stay", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    await buildCard(main);
    const card = main.getByRole("group", { name: "Home Server" });
    const button = card.getByRole("button", { name: "Home Server" });
    const head = card.locator(".kit-settings-card-head");
    const settings = card.getByText("The settings");
    const turned = () => card.locator(".kit-settings-card-toggle span").evaluate((el) => getComputedStyle(el).transform.startsWith("matrix(-1"));
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(settings).toBeHidden();
    await expect(card.getByText("The address")).toBeVisible();
    await expect(card.getByRole("button", { name: "Test" })).toBeVisible();

    const { width, height } = await head.boundingBox();
    // The icon, the title, the empty middle, the bar's near edge, and the chevron.
    const presses = [
        () => card.locator(".kit-settings-card-icon").click(),
        () => card.locator(".kit-settings-card-title").click(),
        () => head.click({ position: { x: width / 2, y: height / 2 } }),
        () => head.click({ position: { x: 2, y: height / 2 } }),
        () => button.click(),
    ];
    let open = false;
    for (const press of presses) {
        await press();
        open = !open;
        await expect(button).toHaveAttribute("aria-expanded", String(open));
        await expect(settings).toBeVisible({ visible: open });
        await expect.poll(turned).toBe(open);
        await expect(card.getByText("The address")).toBeVisible();
    }
    expect(await toggles(main)).toEqual([true, false, true, false, true]);
    // The button points at the settings it opens.
    expect(await button.evaluate((el) => document.getElementById(el.getAttribute("aria-controls")).textContent)).toBe("The settings");
    // A click under the header isn't one on it.
    await card.getByText("The address").click();
    await expect(settings).toBeVisible();
});

test("a control in the header does its own thing; a click that ends a selection of the title leaves the card as it was", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildCard(main);
    const card = main.getByRole("group", { name: "Home Server" });
    await card.getByRole("button", { name: "Copy" }).click();
    expect(await main.evaluate(() => window.pressed)).toBe(1);
    expect(await toggles(main)).toEqual([]);

    // Busy, so disabled: a press on it still isn't one on the bar.
    await card.getByRole("button", { name: "Copy" }).evaluate((button) => {
        button.className = "btn btn-sm btn-secondary";
        window.kit.ui.busy(button, "Copying…");
    });
    const busy = await card.getByRole("button", { name: "Copying…" }).boundingBox();
    await main.mouse.click(busy.x + busy.width / 2, busy.y + busy.height / 2);
    await main.mouse.click(busy.x + 3, busy.y + 3);
    expect(await toggles(main)).toEqual([]);

    const title = await card.locator(".kit-settings-card-title").boundingBox();
    const y = title.y + title.height / 2;
    await main.mouse.move(title.x + 2, y);
    await main.mouse.down();
    await main.mouse.move(title.x + title.width - 2, y, { steps: 5 });
    await main.mouse.up();
    expect(await main.evaluate(() => getSelection().toString())).toContain("ome Serve");
    expect(await toggles(main)).toEqual([]);
    // The next click opens it, whether or not the selection is still there.
    await card.locator(".kit-settings-card-icon").click();
    expect(await toggles(main)).toEqual([true]);
});

test("by keyboard it's one stop, with a ring round the bar; Enter and Space press it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildCard(main, { controls: undefined });
    const button = main.getByRole("button", { name: "Home Server" });
    await main.getByRole("button", { name: "Open Isolated Window" }).focus();
    await main.keyboard.press("Tab");
    await expect(button).toBeFocused();
    for (const theme of ["light", "dark"]) {
        await demo.useTheme(main, theme);
        const info = await focused(main);
        expect(info.role).toBe("button");
        expect(ringProblem(info)).toBeNull();
    }
    await main.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await main.keyboard.press("Space");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    expect(await toggles(main)).toEqual([true, false]);
    await expect(button).toBeFocused();
});

test("open(), close() and set() change it without onToggle; only what set() is given changes", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildCard(main, { open: true });
    const card = main.locator("#overview-view .kit-settings-card");
    await expect(card.getByText("The settings")).toBeVisible();
    expect(await main.evaluate(() => {
        const { made } = window;
        const seen = [made.opened];
        made.close();
        seen.push(made.opened);
        made.open();
        seen.push(made.opened);
        return seen;
    })).toEqual([true, false, true]);
    await main.evaluate(() => window.made.set({ title: "Backup Server" }));
    await expect(main.getByRole("group", { name: "Backup Server" }).getByRole("button", { name: "Backup Server" })).toBeVisible();
    await expect(card.locator(".kit-settings-card-badge")).toHaveText("Default");
    await main.evaluate(() => window.made.set({ badge: "", icon: "lan" }));
    await expect(card.locator(".kit-settings-card-badge")).toBeHidden();
    await expect(card.locator(".kit-settings-card-icon")).toHaveText("lan");
    await expect(card.locator(".kit-settings-card-title")).toHaveText("Backup Server");
    expect(await toggles(main)).toEqual([]);
});

test("the settings slide open and closed over --dur-state, at once under reduced motion", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildCard(main);
    // The slide is held still and set to its middle and its end, so how fast the machine is doesn't matter.
    const slide = (open) => main.evaluate((open) => {
        const { made } = window;
        const clip = made.element.querySelector(".kit-settings-card-clip");
        const height = () => made.element.getBoundingClientRect().height;
        const look = () => ({ height: height(), overflow: getComputedStyle(clip).overflowY, visibility: getComputedStyle(clip).visibility });
        const start = height();
        open ? made.open() : made.close();
        const running = clip.parentElement.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition);
        running.forEach((a) => a.pause());
        const at = (ms) => {
            running.forEach((a) => {
                a.currentTime = ms;
            });
            return look();
        };
        const seen = { start, times: running.map((a) => a.effect.getTiming().duration), first: at(0), middle: at(100) };
        running.forEach((a) => a.finish());
        return { ...seen, end: look() };
    }, open);

    const opening = await slide(true);
    expect(opening.times.length).toBeGreaterThan(0);
    expect(new Set(opening.times)).toEqual(new Set([200]));
    expect(opening.first).toEqual({ height: opening.start, overflow: "clip", visibility: "visible" });
    expect(opening.middle).toMatchObject({ overflow: "clip", visibility: "visible" });
    expect(opening.middle.height).toBeGreaterThan(opening.start);
    expect(opening.middle.height).toBeLessThan(opening.end.height);
    expect(opening.end).toMatchObject({ overflow: "visible", visibility: "visible" });

    const closing = await slide(false);
    expect(new Set(closing.times)).toEqual(new Set([200]));
    expect(closing.first).toEqual({ height: opening.end.height, overflow: "clip", visibility: "visible" });
    expect(closing.middle).toMatchObject({ overflow: "clip", visibility: "visible" });
    expect(closing.middle.height).toBeGreaterThan(closing.end.height);
    expect(closing.middle.height).toBeLessThan(opening.end.height);
    expect(closing.end).toEqual({ height: opening.start, overflow: "clip", visibility: "hidden" });

    await main.emulateMedia({ reducedMotion: "reduce" });
    const reduced = await slide(true);
    expect(reduced.times.every((ms) => ms <= 0.01)).toBe(true);
    expect(reduced.end).toEqual(opening.end);
});

test("closed, it leaves no gap and nothing in it can be focused, from the moment it closes; open() lets a field be focused at once", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    await buildCard(main);
    const card = main.getByRole("group", { name: "Home Server" });
    await expect(card.getByText("The settings")).toBeHidden();
    // Between the summary and the footer: the card's own gap, once.
    expect(await main.evaluate(() => {
        const box = (part) => window.made.element.querySelector(`.kit-settings-card-${part}`).getBoundingClientRect();
        return box("footer").top - box("summary").bottom - parseFloat(getComputedStyle(window.made.element).rowGap);
    })).toBeCloseTo(0, 1);

    await main.emulateMedia({ reducedMotion: "no-preference" });
    const focus = await main.evaluate(() => {
        const field = document.createElement("input");
        window.made.element.querySelector(".kit-settings-card-body").append(field);
        const takes = () => {
            field.focus();
            return document.activeElement === field;
        };
        const closed = takes();
        window.made.open();
        const open = takes();
        field.blur();
        window.made.close();
        return { closed, open, closing: takes() };
    });
    expect(focus).toEqual({ closed: false, open: true, closing: false });
});

test("a field focused as the card opens is scrolled to once it's open, in a pane that scrolls", async ({ demo }) => {
    const main = await demo.mainWindow();
    for (const reducedMotion of ["no-preference", "reduce"]) {
        await main.emulateMedia({ reducedMotion });
        await main.evaluate(() => {
            document.getElementById("test-pane")?.remove();
            const pane = Object.assign(document.createElement("div"), { id: "test-pane" });
            pane.style.cssText = "height: 120px; overflow-y: auto";
            const above = document.createElement("div");
            above.style.height = "300px";
            const tall = document.createElement("div");
            tall.style.height = "80px";
            const field = document.createElement("input");
            const card = window.kit.ui.settingsCard({ icon: "dns", title: "Last Server", body: [tall, field] });
            pane.append(above, card.element);
            document.getElementById("overview-view").prepend(pane);
            pane.scrollTop = pane.scrollHeight;
            card.open();
            field.focus();
        });
        await expect.poll(() => main.evaluate(() => {
            const pane = document.getElementById("test-pane").getBoundingClientRect();
            const field = document.activeElement.getBoundingClientRect();
            return document.activeElement.tagName === "INPUT" && field.height > 0 && field.top >= pane.top && field.bottom <= pane.bottom + 0.5;
        }), reducedMotion).toBe(true);
    }
});

test("a long title is cut off, and the badge and the chevron stay in the card", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildCard(main, { title: "A server with a very long name ".repeat(8).trim() });
    const fits = await main.evaluate(() => {
        const card = window.made.element.getBoundingClientRect();
        return [...window.made.element.querySelectorAll(".kit-settings-card-head > *")].every((part) => part.getBoundingClientRect().right <= card.right);
    });
    expect(fits).toBe(true);
    await expect(main.locator("#overview-view .kit-settings-card-title")).toHaveCSS("text-overflow", "ellipsis");
});

test("an icon button in an input group under the settings is as tall as the group, and square", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildCard(main);
    const boxes = await main.evaluate(() => ["input-group-sm", "input-group-lg"].map((size) => {
        const footer = document.querySelector(".kit-settings-card-footer");
        footer.innerHTML = `<div class="input-group ${size}"><input class="form-control" aria-label="Name"><button type="button" class="btn btn-secondary kit-icon-button" aria-label="Copy"><span class="material-icons-round" aria-hidden="true">content_copy</span></button></div>`;
        const { width, height } = footer.querySelector("button").getBoundingClientRect();
        return { square: Math.abs(width - height) < 0.5, asTall: height === footer.firstChild.getBoundingClientRect().height };
    }));
    expect(boxes).toEqual([{ square: true, asTall: true }, { square: true, asTall: true }]);
});

for (const scale of [1, 1.25, 1.5, 1.75]) {
    test.describe(`its buttons at ${scale * 100}% scaling`, () => {
        test.use({ demoSwitches: [`--force-device-scale-factor=${scale}`, "--disable-lcd-text"] });

        test("every button under the settings is drawn at one height wherever it falls, with text or an icon", async ({ demo }) => {
            const main = await demo.mainWindow();
            await main.emulateMedia({ reducedMotion: "reduce" });
            await buildCard(main);
            await main.evaluate(() => {
                const button = (label, variant, glyph) => {
                    const b = Object.assign(document.createElement("button"), { type: "button", className: `btn btn-sm btn-${variant}`, textContent: glyph ? "" : label });
                    b.setAttribute("aria-label", label);
                    if (glyph) {
                        b.classList.add("kit-icon-button");
                        b.innerHTML = `<span class="material-icons-round" aria-hidden="true">${glyph}</span>`;
                    }
                    return b;
                };
                const off = button("Off", "outline-secondary");
                off.disabled = true;
                const busy = button("Check", "primary");
                document.querySelector(".kit-settings-card-footer").replaceChildren(button("Test", "outline-secondary"), button("Move Up", "outline-secondary", "arrow_upward"),
                    button("Move Down", "outline-secondary", "arrow_downward"), button("Remove", "outline-danger"), off, busy);
                window.kit.ui.busy(busy, "Checking…");
            });
            const buttons = main.locator("#overview-view .kit-settings-card-footer .btn");
            await expect(buttons).toHaveCount(6);
            for (const offset of [0, 0.3, 0.5, 0.8]) {
                await main.evaluate((offset) => { window.made.element.style.marginTop = `${offset}px`; }, offset);
                const drawn = {};
                for (const button of await buttons.all()) drawn[await button.getAttribute("aria-label")] = (await drawnRows(main, button)).count;
                const tall = 24 * scale;
                expect(drawn, `at ${offset}px`).toEqual({ Test: tall, "Move Up": tall, "Move Down": tall, Remove: tall, Off: tall, Check: tall });
            }

            // Larger text makes them taller, and still one height.
            await main.evaluate(() => { document.documentElement.style.fontSize = "20px"; });
            expect(await buttons.evaluateAll((all) => [...new Set(all.map((b) => b.getBoundingClientRect().height))])).toEqual([32]);
        });
    });
}

test("the demo's servers: Move Up and Move Down swap them, and the keyboard stays on a button that works", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.getByRole("button", { name: "Settings", exact: true }).click();
    const names = main.locator(".demo-servers .kit-settings-card-title");
    const home = main.getByRole("group", { name: "Home Server" });
    await expect(home.getByRole("button", { name: "Move Up" })).toBeDisabled();
    await home.getByRole("button", { name: "Move Down" }).press("Enter");
    await expect(names).toHaveText(["Backup Server", "Home Server"]);
    await expect(home.getByRole("button", { name: "Move Down" })).toBeDisabled();
    await expect(home.getByRole("button", { name: "Move Up" })).toBeFocused();
    await main.keyboard.press("Enter");
    await expect(names).toHaveText(["Home Server", "Backup Server"]);
});

test("the demo's servers: Set as Default moves the badge; axe finds nothing with one open, in both themes", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.getByRole("button", { name: "Settings", exact: true }).click();
    const home = main.getByRole("group", { name: "Home Server" });
    const backup = main.getByRole("group", { name: "Backup Server" });
    await expect(home.getByText("Default", { exact: true })).toBeVisible();
    await backup.getByRole("button", { name: "Set as Default" }).click();
    await expect(backup.getByText("Default", { exact: true })).toBeVisible();
    await expect(home.getByText("Default", { exact: true })).toBeHidden();
    await expect(backup.getByRole("button", { name: "Backup Server" })).toHaveAttribute("aria-expanded", "false");
    await backup.getByRole("button", { name: "Backup Server" }).click();
    for (const theme of ["light", "dark"]) {
        await demo.useTheme(main, theme);
        const { violations } = await new AxeBuilder({ page: main }).setLegacyMode(true).analyze();
        expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
    }
});

test("settingsCard() is checked: a mistake throws before anything shows", async ({ demo }) => {
    const main = await demo.mainWindow();
    const refused = await main.evaluate(() => {
        const ok = { icon: "dns", title: "Home Server", body: document.createElement("div") };
        const { settingsCard } = window.kit.ui;
        return [
            () => settingsCard(null),
            () => settingsCard({ ...ok, name: "Home" }),
            () => settingsCard({ ...ok, icon: undefined }),
            () => settingsCard({ ...ok, title: "" }),
            () => settingsCard({ ...ok, badge: 1 }),
            () => settingsCard({ ...ok, body: undefined }),
            () => settingsCard({ ...ok, footer: ["Test"] }),
            () => settingsCard({ ...ok, open: "yes" }),
            () => settingsCard({ ...ok, onToggle: true }),
            () => settingsCard(ok).set({ open: true }),
            () => settingsCard(ok).set({ title: "" }),
        ].map((call) => {
            try {
                call();
                return "made";
            } catch (err) {
                return err.message.replace("kit.ui.settingsCard(): ", "");
            }
        });
    });
    expect(refused).toEqual([
        "options must be { icon, title, body, … }.",
        'it has no option "name".',
        "icon must be a Material Icons Round glyph.",
        "title must be text.",
        'badge must be text, or "" for none.',
        "body must be the app's element, or a list of them.",
        "footer must be the app's element, or a list of them.",
        "open must be true or false.",
        "onToggle must be a function, or left out.",
        'set() has no option "open".',
        "set(): title must be text.",
    ]);
});
