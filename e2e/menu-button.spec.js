"use strict";

// kit.ui.menuButton(), in real Electron. Most tests build one on the demo's
// Overview, in a card's route beside a select, so what onChange and the card
// hear can be watched: its names and roles, its keys, what closes it, the
// card's lock, where it opens at the window's edges and in a scrolling list,
// set(), its refusals, its icons, both themes and forced colours. The demo's
// own are on the Queue's uploads.

const fs = require("fs");
const path = require("path");
const { default: AxeBuilder } = require("@axe-core/playwright");
const { contrastRatio, parseColor } = require("../testing");
const { test, expect, transitionsDone } = require("./helpers/demo");
const { focused, ringProblem } = require("./helpers/focus");
const { drawnMiddle } = require("./helpers/pixels");

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_ACCENTS = ["file-converter", "media-player", "dropgate"];

const CHOICES = [
    { value: "public", icon: "public", name: "Public", help: "Anyone with the link can open it." },
    { value: "people", icon: "group", name: "People You Choose", help: "They sign in to open it.", disabled: "Not Supported" },
    { value: "private", icon: "lock", name: "Private", help: "Only you can open it." },
    { value: "none", icon: "link_off", name: "No Link" },
];

/**
 * A menu button, window.access, beside a select in a card's route, window.made,
 * first on the Overview. wrap: "list" (the kit's), "own" (the app's own wrapper)
 * or "alone" (the menu button is the whole route). What's heard goes on window.heard.
 */
function build(page, { wrap = "list", choices = CHOICES, value = "public" } = {}) {
    return page.evaluate(({ wrap, choices, value }) => {
        window.heard = { changes: [], picks: 0, keys: [] };
        window.made?.element.remove();
        window.access = window.kit.ui.menuButton({ label: "Link Access", choices, value, onChange: (chosen) => window.heard.changes.push(chosen) });
        const select = document.createElement("select");
        select.className = "form-select form-select-sm";
        select.setAttribute("aria-label", "Upload to");
        select.append(new Option("Example Drop", "drop"), new Option("Family Files", "family"));
        window.select = select;
        const own = document.createElement("div");
        own.className = "d-flex";
        if (wrap === "own") own.append(select, window.access.element);
        window.made = window.kit.ui.card({
            icon: "upload_file",
            name: "a.txt",
            route: { label: "To", control: { list: [select, window.access.element], own, alone: window.access.element }[wrap] },
            onPick: () => window.heard.picks++,
        });
        window.made.element.id = "made";
        window.made.element.style.maxWidth = "320px";
        document.getElementById("overview-view").prepend(window.made.element);
        window.unhear?.();
        window.unhear = window.kit.keys.onKey((event) => window.heard.keys.push(event.key));
    }, { wrap, choices, value });
}

const heard = (page) => page.evaluate(() => window.heard);
const opener = (page) => page.locator("#made .kit-menu-toggle");
const menuOf = (page) => page.getByRole("menu", { name: "Link Access" });
const choice = (page, name) => page.getByRole("menuitemradio", { name, exact: true });

/** Set the main window's page size. */
async function resize(demo, main, width, height) {
    const win = await demo.app.browserWindow(main);
    await win.evaluate((win, [width, height]) => win.setContentSize(width, height), [width, height]);
    await expect.poll(() => main.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}

/** Whether the open menu is whole: inside the window, unscrolled, and on top at each of its corners. */
const whole = (page) => menuOf(page).evaluate((menu) => {
    const { left, top, right, bottom } = menu.getBoundingClientRect();
    const corners = [[left + 6, top + 6], [right - 6, top + 6], [left + 6, bottom - 6], [right - 6, bottom - 6]];
    return {
        inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
        unscrolled: menu.scrollHeight <= menu.clientHeight,
        onTop: corners.every(([x, y]) => menu.contains(document.elementFromPoint(x, y))),
    };
});
const WHOLE = { inside: true, unscrolled: true, onTop: true };

// -- Names, roles and choosing -------------------------------------------------------

test("the button is named by its label and choice; the menu's choices have their names, lines, tick and reason", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    const button = main.getByRole("button", { name: "Link Access: Public", exact: true });
    await expect(button).toHaveAttribute("title", "Link Access: Public");
    await expect(button).toHaveAttribute("aria-haspopup", "menu");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(menuOf(main)).toHaveCount(0);

    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    expect(await button.evaluate((el) => document.getElementById(el.getAttribute("aria-controls")).getAttribute("role"))).toBe("menu");
    await expect(menuOf(main).getByRole("menuitemradio")).toHaveCount(4);
    for (const [name, line, checked, disabled] of [
        ["Public", "Anyone with the link can open it.", true, false],
        // The reason is in place of the help.
        ["People You Choose", "Not Supported", false, true],
        ["Private", "Only you can open it.", false, false],
        ["No Link", "", false, false],
    ]) {
        const item = choice(main, name);
        await expect(item).toHaveAccessibleDescription(line);
        await expect(item).toBeChecked({ checked });
        await expect(item.locator(".kit-menu-tick")).toBeVisible({ visible: checked });
        await expect(item).toBeEnabled({ enabled: !disabled });
    }
    for (const glyph of await menuOf(main).locator(".material-icons-round").all()) await expect(glyph).toHaveAttribute("aria-hidden", "true");

    await choice(main, "Private").click();
    await expect(menuOf(main)).toHaveCount(0);
    const now = main.getByRole("button", { name: "Link Access: Private", exact: true });
    await expect(now).toBeFocused();
    await expect(now).toHaveAttribute("title", "Link Access: Private");
    await expect(now.locator(".material-icons-round").first()).toHaveText("lock");
    expect(await main.evaluate(() => window.access.value)).toBe("private");

    // The same one again changes nothing, and neither does one that's disabled, which leaves the menu open.
    await now.click();
    await choice(main, "Private").click();
    await expect(menuOf(main)).toHaveCount(0);
    await now.click();
    await choice(main, "People You Choose").click({ force: true });
    await expect(menuOf(main)).toBeVisible();
    expect(await heard(main)).toMatchObject({ changes: ["private"], picks: 0 });
});

// -- Keys ----------------------------------------------------------------------------

test("by keyboard: Enter, Space and Down open it on the chosen one; arrows, Home and End move; Enter and Space choose", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main, { value: "private" });
    for (const key of ["Enter", " ", "ArrowDown"]) {
        await opener(main).press(key);
        await expect(choice(main, "Private")).toBeFocused();
        await main.keyboard.press("Escape");
        await expect(menuOf(main)).toHaveCount(0);
        await expect(opener(main)).toBeFocused();
    }
    await opener(main).press("Enter");
    // Round the ends, and through the disabled one, so its reason is read.
    for (const [key, name] of [["ArrowDown", "No Link"], ["ArrowDown", "Public"], ["ArrowDown", "People You Choose"], ["ArrowUp", "Public"], ["ArrowUp", "No Link"], ["Home", "Public"], ["End", "No Link"]]) {
        await main.keyboard.press(key);
        await expect(choice(main, name)).toBeFocused();
    }
    await main.keyboard.press("Enter");
    await expect(menuOf(main)).toHaveCount(0);
    await expect(opener(main)).toBeFocused();
    await main.keyboard.press("ArrowDown");
    await main.keyboard.press("Home");
    await main.keyboard.press("ArrowDown");
    await main.keyboard.press("Enter");
    await expect(menuOf(main), "a disabled one can't be chosen").toBeVisible();
    await main.keyboard.press("ArrowUp");
    await main.keyboard.press(" ");
    await expect(menuOf(main)).toHaveCount(0);
    expect((await heard(main)).changes).toEqual(["none", "public"]);
});

test("Enter held down opens it and chooses nothing; held down as it chooses, it doesn't open it again", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    await opener(main).focus();
    await main.keyboard.down("Enter");
    for (let i = 0; i < 4; i++) await main.keyboard.down("Enter");
    await main.keyboard.up("Enter");
    await expect(choice(main, "Public")).toBeFocused();
    await main.keyboard.press("End");
    for (let i = 0; i < 4; i++) await main.keyboard.down("Enter");
    await main.keyboard.up("Enter");
    await expect(menuOf(main)).toHaveCount(0);
    expect((await heard(main)).changes).toEqual(["none"]);
});

test("Tab closes it and goes on from the button, Shift+Tab before it; the page's own keys aren't heard while it's open", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    await main.evaluate(() => window.made.update({ actions: [{ label: "Upload", onClick() {} }] }));
    await opener(main).press("Enter");
    for (const key of ["Delete", "Control+a", "Escape"]) await main.keyboard.press(key);
    expect((await heard(main)).keys.filter((key) => key !== "Enter")).toEqual([]);
    expect(await main.evaluate(() => getSelection().toString())).toBe("");
    await expect(menuOf(main)).toHaveCount(0);
    // Closed, they are.
    await main.keyboard.press("Escape");
    expect((await heard(main)).keys).toContain("Escape");

    await main.keyboard.press("ArrowDown");
    await main.keyboard.press("Tab");
    await expect(menuOf(main)).toHaveCount(0);
    await expect(main.locator("#made").getByRole("button", { name: "Upload", exact: true })).toBeFocused();
    await opener(main).press("Enter");
    await main.keyboard.press("Shift+Tab");
    await expect(menuOf(main)).toHaveCount(0);
    await expect(main.locator("#made select")).toBeFocused();
});

test("in a form, Escape closes the menu and leaves the form open", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate((choices) => {
        window.access = window.kit.ui.menuButton({ label: "Link Access", choices, value: "public" });
        window.kit.ui.dialog({ title: "A Form", icon: "tune", body: [window.access.element], actions: [{ label: "Done", value: true, variant: "primary" }] });
    }, CHOICES);
    const dialog = main.getByRole("dialog", { name: "A Form" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Link Access: Public" }).click();
    expect(await whole(main)).toEqual(WHOLE);
    await main.keyboard.press("Escape");
    await expect(menuOf(main)).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await main.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
});

test("with the menu open and the focus on its button, Escape closes just the menu, and Down goes into it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    // Pressed on the button, let go of elsewhere: no click, so it stays open, with the focus on the button.
    const press = async () => {
        const box = await opener(main).boundingBox();
        await main.mouse.move(box.x + 5, box.y + 5);
        await main.mouse.down();
        await main.mouse.move(box.x + 5, box.y - 40);
        await main.mouse.up();
        await expect(opener(main)).toBeFocused();
        await expect(menuOf(main)).toBeVisible();
    };
    await opener(main).click();
    await press();
    await main.keyboard.press("ArrowDown");
    await expect(choice(main, "Public")).toBeFocused();
    await press();
    for (const key of ["Delete", "Control+a", "Escape"]) await main.keyboard.press(key);
    await expect(menuOf(main)).toHaveCount(0);
    expect((await heard(main)).keys).toEqual([]);
});

test("last in the bottom bar's panel, Tab from the open menu closes both and goes to the bar's item", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.evaluate((choices) => {
        window.demoShell.statusBar.show(true);
        window.access = window.kit.ui.menuButton({ label: "Link Access", choices, value: "public" });
        window.demoShell.statusBar.item("checks").panel.append(window.access.element);
    }, CHOICES);
    const item = main.locator("#kit-statusbar-checks");
    await item.click();
    await main.getByRole("button", { name: "Link Access: Public" }).press("Enter");
    await expect(choice(main, "Public")).toBeFocused();
    await main.keyboard.press("Tab");
    await expect(menuOf(main)).toHaveCount(0);
    await expect(main.getByRole("dialog", { name: "Check Details" })).toBeHidden();
    await expect(item).toBeFocused();
});

// -- What closes it ---------------------------------------------------------------------

test("the button again, a click elsewhere, a scroll, a prompt, another view, and leaving the page each close it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    const closed = async (how) => {
        await expect(menuOf(main), how).toHaveCount(0);
        await expect(opener(main), how).toHaveAttribute("aria-expanded", "false");
    };
    await opener(main).click();
    await opener(main).click();
    await closed("the button again");

    await opener(main).click();
    await main.locator("#made .kit-card-name").click();
    await closed("a click elsewhere");
    expect((await heard(main)).picks).toBe(1);

    // A press on the menu's own edge is neither: it stays, and the card isn't picked.
    await opener(main).click();
    const box = await menuOf(main).boundingBox();
    await main.mouse.click(box.x + 2, box.y + 2);
    await expect(menuOf(main)).toBeVisible();
    expect((await heard(main)).picks).toBe(1);
    await main.keyboard.press("ArrowDown");
    await expect(choice(main, "Public")).toBeFocused();

    await main.evaluate(() => {
        for (const id of ["other", "scroller"]) {
            const scroller = Object.assign(document.createElement("div"), { id });
            scroller.style.cssText = "height: 120px; overflow: auto";
            scroller.append(Object.assign(document.createElement("div"), { style: "height: 400px" }));
            document.getElementById("overview-view").prepend(scroller);
        }
        document.getElementById("scroller").prepend(window.made.element);
    });
    // Moving the card closed it, as it left the page for a moment.
    await closed("moved");
    // A scroll just before it opens, heard once it has, isn't one; nor is another list's.
    await main.evaluate(() => {
        document.getElementById("scroller").scrollTop = 10;
        window.access.button.click();
    });
    await main.evaluate(() => new Promise((done) => {
        document.getElementById("other").addEventListener("scroll", () => requestAnimationFrame(done));
        document.getElementById("other").scrollTop = 50;
        // Moved at the same time, by something growing above it, not by the scroll.
        window.made.element.before(Object.assign(document.createElement("div"), { style: "height: 5px" }));
    }));
    await expect(menuOf(main)).toBeVisible();
    await main.evaluate(() => { document.getElementById("scroller").scrollTop = 40; });
    await closed("a scroll");
    await expect(opener(main)).toBeFocused();

    await opener(main).click();
    await main.evaluate(() => { window.kit.ui.confirm({ title: "Remove This?", body: "It goes." }); });
    await expect(main.locator("dialog[open]")).toBeVisible();
    await closed("a prompt");
    await main.keyboard.press("Escape");
    await expect(main.locator("dialog[open]")).toHaveCount(0);

    await opener(main).click();
    await main.evaluate(() => window.demoShell.showView("queue"));
    await closed("another view");
    await main.evaluate(() => window.demoShell.showView("overview"));
    await expect(opener(main)).toBeVisible();
    await closed("back again");

    await opener(main).click();
    await main.evaluate(() => window.made.element.remove());
    await expect(menuOf(main)).toHaveCount(0);
    await main.evaluate(() => document.getElementById("overview-view").prepend(window.made.element));
    await closed("taken out and put back");
    await opener(main).click();
    await expect(menuOf(main)).toBeVisible();
});

// -- On a card -----------------------------------------------------------------------------

for (const wrap of ["list", "own", "alone"]) {
    test(`a locked card disables it and closes its menu, and what the app disabled itself stays so: ${wrap}`, async ({ demo }) => {
        const main = await demo.mainWindow();
        await build(main, { wrap });
        const lock = (locked) => main.evaluate((locked) => window.made.update({ locked }), locked);
        const select = main.locator("#made select");
        await opener(main).click();
        await expect(menuOf(main)).toBeVisible();
        await lock(true);
        await expect(menuOf(main)).toHaveCount(0);
        await expect(opener(main)).toBeDisabled();
        if (wrap !== "alone") await expect(select).toBeDisabled();
        // Bootstrap would let the press through to the card, and hide the tooltip.
        expect(await opener(main).evaluate((button) => getComputedStyle(button).pointerEvents)).toBe("auto");
        // A press on it doesn't open it, and isn't one on the card behind it.
        const box = await opener(main).boundingBox();
        await main.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(menuOf(main)).toHaveCount(0);
        expect((await heard(main)).picks).toBe(0);

        await lock(false);
        await expect(opener(main)).toBeEnabled();
        if (wrap !== "alone") await expect(select).toBeEnabled();

        await main.evaluate(() => { window.access.button.disabled = true; });
        await lock(true);
        await lock(false);
        await expect(opener(main)).toBeDisabled();
        if (wrap !== "alone") await expect(select).toBeEnabled();
    });
}

test("a list of one keeps what the app disabled, too; a plain button after a select takes only its own width", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    const seen = await main.evaluate(() => {
        const field = () => Object.assign(window.select.cloneNode(true), { disabled: false });
        const show = (control) => {
            const card = window.kit.ui.card({ icon: "upload_file", name: "b.txt", route: { label: "To", control } });
            card.element.style.maxWidth = "320px";
            window.made.element.after(card.element);
            return card;
        };
        const off = field();
        off.disabled = true;
        const one = show([off]);
        const states = [off.disabled];
        for (const locked of [true, false]) {
            one.update({ locked });
            states.push(off.disabled);
        }
        const [wide, button] = [field(), Object.assign(document.createElement("button"), { className: "btn btn-sm btn-secondary", textContent: "Test" })];
        show([wide, button]);
        // Two fields share the room, and one after a menu button takes what's left.
        const pair = [field(), field()];
        show(pair);
        const after = field();
        const fits = show([window.kit.ui.menuButton({ label: "Access", choices: [{ value: "a", icon: "lock", name: "A" }], value: "a" }).element, after]);
        const route = fits.element.querySelector(".kit-card-route");
        return {
            states, wide: wide.offsetWidth, button: button.offsetWidth,
            pair: pair.map((one) => one.offsetWidth), after: after.offsetWidth,
            over: after.getBoundingClientRect().right - route.getBoundingClientRect().right,
        };
    });
    expect(Math.abs(seen.pair[0] - seen.pair[1])).toBeLessThanOrEqual(1);
    expect(seen.pair[0]).toBeGreaterThan(100);
    expect(seen.after).toBeGreaterThan(180);
    expect(seen.over).toBeLessThan(0.5);
    expect(seen.states).toEqual([true, true, true]);
    expect(seen.button).toBeLessThan(60);
    expect(seen.wide).toBeGreaterThan(180);
});

test("beside a select it's as tall as it, the select takes the room, and the route's label stays on its text's line", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    const parts = await main.locator("#made").evaluate((card) => {
        const box = (selector) => card.querySelector(selector).getBoundingClientRect().toJSON();
        return { route: box(".kit-card-route"), label: box(".kit-card-route-label"), select: box("select"), button: box(".kit-menu-toggle") };
    });
    expect(Math.abs(parts.button.height - parts.select.height)).toBeLessThan(0.1);
    expect(Math.abs(parts.button.top - parts.select.top)).toBeLessThan(0.1);
    expect(Math.abs(parts.button.right - parts.route.right)).toBeLessThan(0.1);
    expect(parts.select.width).toBeGreaterThan(180);
    // The label is where it is with the select alone.
    const alone = await main.evaluate(() => {
        const select = document.querySelector("#made select").cloneNode(true);
        const card = window.kit.ui.card({ icon: "upload_file", name: "b.txt", route: { label: "To", control: select } });
        window.made.element.after(card.element);
        const label = card.element.querySelector(".kit-card-route-label").getBoundingClientRect().top;
        return label - select.getBoundingClientRect().top;
    });
    expect(Math.abs(parts.label.top - parts.select.top - alone)).toBeLessThan(0.1);
});

// -- Where it opens --------------------------------------------------------------------------

test("it's whole at every edge of the window, at the smallest size too, below the button or above it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    for (const [width, height] of [[760, 600], [480, 400]]) {
        await resize(demo, main, width, height);
        for (const [x, y, below] of [["left", "top", true], ["right", "top", true], ["left", "bottom", false], ["right", "bottom", false]]) {
            await main.evaluate(([x, y]) => {
                const { element } = window.access;
                document.body.append(element);
                element.style.cssText = `position: fixed; z-index: 5; ${x}: 0; ${y}: 0`;
            }, [x, y]);
            const button = main.locator("body > .kit-menu-button .kit-menu-toggle");
            await button.click();
            const where = `${width}×${height}, ${x} ${y}`;
            expect(await whole(main), where).toEqual(WHOLE);
            const menu = await menuOf(main).boundingBox();
            const at = await button.boundingBox();
            const gap = below ? menu.y - (at.y + at.height) : at.y - (menu.y + menu.height);
            expect(Math.abs(gap - 4), `${where}: the gap`).toBeLessThan(1);
            await main.keyboard.press("Escape");
        }
    }
});

test("its corners are its button's, whatever the button's size, its edge is on the button's, and a choice's corners are inside them", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    const measure = () => main.evaluate(() => {
        const button = document.querySelector("#made .kit-menu-toggle");
        const menu = document.querySelector("#made .kit-menu");
        const [at, box] = [button.getBoundingClientRect(), menu.getBoundingClientRect()];
        const corners = (el) => {
            const style = getComputedStyle(el);
            return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map(parseFloat);
        };
        return { button: corners(button), menu: corners(menu), item: corners(menu.querySelector(".kit-menu-item"))[0], half: at.height / 2, left: box.left - at.left, right: box.right - at.right };
    });
    for (const [size, item] of [["btn-sm", 2], ["", 2], ["btn-lg", 3]]) {
        await opener(main).evaluate((button, size) => {
            button.classList.remove("btn-sm", "btn-lg");
            if (size) button.classList.add(size);
        }, size);
        await opener(main).click();
        const now = await measure();
        expect(now.button[0], size).toBeGreaterThan(0);
        expect(now.menu, size).toEqual(now.button);
        expect(now.item, size).toBe(item);
        expect(Math.abs(now.right), size).toBeLessThan(0.05);
        await main.keyboard.press("Escape");
    }

    // One a group squared on its left, and one that's a pill.
    await opener(main).evaluate((button) => { button.style.borderRadius = "0 6px 6px 0"; });
    await opener(main).click();
    expect((await measure()).menu).toEqual([6, 6, 6, 6]);
    await opener(main).evaluate((button) => { button.style.borderRadius = "50rem"; });
    await expect.poll(async () => { const now = await measure(); return now.menu[0] - now.half; }).toBeCloseTo(0, 1);
    await main.keyboard.press("Escape");

    // At the window's left there's no room to its left, so it's the left edges that meet.
    await opener(main).evaluate((button) => { button.style.cssText = "position: fixed; left: 20px; top: 60px"; });
    await opener(main).click();
    expect(Math.abs((await measure()).left)).toBeLessThan(0.05);
});

test("in a scrolling list it isn't cut off; as the list grows above it, it stays by its button", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    await main.evaluate(() => {
        const list = Object.assign(document.createElement("div"), { id: "list" });
        list.style.cssText = "height: 110px; overflow: auto; contain: paint";
        window.made.element.before(list);
        list.append(window.made.element);
    });
    await opener(main).click();
    expect(await whole(main)).toEqual(WHOLE);
    const list = await main.locator("#list").boundingBox();
    const menu = await menuOf(main).boundingBox();
    expect(menu.y + menu.height).toBeGreaterThan(list.y + list.height);

    const gap = async () => {
        const [at, shown] = [await opener(main).boundingBox(), await menuOf(main).boundingBox()];
        return shown.y - (at.y + at.height);
    };
    const before = await gap();
    const top = menu.y;
    await main.evaluate(() => document.getElementById("list").before(Object.assign(document.createElement("div"), { style: "height: 30px" })));
    await expect.poll(async () => (await menuOf(main).boundingBox()).y - top).toBeCloseTo(30, 0);
    expect(Math.abs(await gap() - before)).toBeLessThan(0.5);
});

test("with more choices than the window is tall, it scrolls, and the keys reach the last", async ({ demo }) => {
    const main = await demo.mainWindow();
    await resize(demo, main, 480, 400);
    await build(main, { choices: Array.from({ length: 14 }, (_, i) => ({ value: `${i}`, icon: "tune", name: `Choice ${i + 1}`, help: "What it does." })), value: "0" });
    await opener(main).click();
    const shown = await whole(main);
    expect(shown).toMatchObject({ inside: true, unscrolled: false });
    await main.keyboard.press("End");
    await expect(choice(main, "Choice 14")).toBeFocused();
    await expect(choice(main, "Choice 14")).toBeInViewport({ ratio: 0.95 });
    // Its own scroll doesn't close it.
    await expect(menuOf(main)).toBeVisible();
});

// -- set() and mistakes ---------------------------------------------------------------------

test("set() changes the choice, the choices or both, without onChange; an open menu keeps the focus", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    await main.evaluate(() => window.access.set({ value: "private" }));
    await expect(opener(main)).toHaveAccessibleName("Link Access: Private");
    await opener(main).press("Enter");
    await main.evaluate((choices) => window.access.set({ choices }), CHOICES.map(({ disabled, ...rest }) => (rest.value === "private" ? { ...rest, name: "Only Me", disabled: "Not Supported" } : rest)));
    await expect(choice(main, "Only Me")).toBeFocused();
    await expect(choice(main, "Only Me")).toBeDisabled();
    await expect(choice(main, "People You Choose")).toBeEnabled();
    await expect(choice(main, "People You Choose")).toHaveAccessibleDescription("They sign in to open it.");
    // In another order, with a new one: the focus stays on its choice, so Enter chooses what it was on.
    await main.evaluate((choices) => window.access.set({ choices }), [CHOICES[3], { value: "team", icon: "groups", name: "Team" }, CHOICES[0], CHOICES[1], CHOICES[2]]);
    await expect(choice(main, "Private")).toBeFocused();
    // Fewer, the focused one gone: the focus goes to the chosen one.
    await main.evaluate((choices) => window.access.set({ choices, value: "public" }), CHOICES.slice(0, 2));
    await expect(menuOf(main).getByRole("menuitemradio")).toHaveCount(2);
    await expect(choice(main, "Public")).toBeFocused();
    expect((await heard(main)).changes).toEqual([]);
});

test("a mistake in the options or in set() throws, and leaves it as it was", async ({ demo }) => {
    const main = await demo.mainWindow();
    await build(main);
    const refusals = await main.evaluate(() => {
        const one = { value: "a", icon: "lock", name: "A" };
        const good = { label: "Access", choices: [one], value: "a" };
        const make = (change) => () => window.kit.ui.menuButton({ ...good, ...change });
        const set = (state) => () => window.access.set(state);
        return [
            () => window.kit.ui.menuButton(), () => window.kit.ui.menuButton(null), make({ title: "x" }), make({ label: "" }), make({ choices: [] }),
            make({ choices: ["a"] }), make({ choices: [{ ...one, value: 1 }] }), make({ choices: [{ ...one, name: "" }] }), make({ choices: [{ ...one, icon: undefined }] }),
            make({ choices: [{ ...one, help: 3 }] }), make({ choices: [{ ...one, disabled: true }] }), make({ choices: [{ ...one, hint: "x" }] }),
            make({ choices: [one, one] }), make({ value: "b" }), make({ onChange: "x" }),
            set(null), set({ label: "x" }), set({ value: "nope" }), set({ choices: [one] }), set({ choices: [] }),
        ].map((call) => {
            try {
                call();
                return "made";
            } catch (err) {
                return err.message.replace("kit.ui.menuButton(): ", "");
            }
        });
    });
    expect(refusals).toEqual([
        "label must be text.",
        "options must be { label, choices, value, onChange }.",
        'it has no option "title".',
        "label must be text.",
        "choices must be a list of { value, icon, name, help, disabled }.",
        "choices[0] must be { value, icon, name, help, disabled }.",
        "choices[0].value must be text.",
        "choices[0].name must be text.",
        "choices[0].icon must be a Material Icons Round glyph.",
        "choices[0].help must be text, or left out.",
        "choices[0].disabled must be why it can't be chosen, or left out.",
        'choices[0] has no option "hint".',
        "choices must each have a value of their own.",
        "value must be one of the choices' values.",
        "onChange must be a function, or left out.",
        "set() takes { value, choices }.",
        'set() has no option "label".',
        "value must be one of the choices' values.",
        "value must be one of the choices' values.",
        "choices must be a list of { value, icon, name, help, disabled }.",
    ]);
    await expect(opener(main)).toHaveAccessibleName("Link Access: Public");
    await opener(main).click();
    await expect(menuOf(main).getByRole("menuitemradio")).toHaveCount(4);
});

// -- Its looks -------------------------------------------------------------------------------

test("axe finds nothing in it, closed or open, and each choice's ring holds 3:1, in both themes, in every accent", async ({ demo }) => {
    test.setTimeout(120_000);
    const main = await demo.mainWindow();
    await build(main);
    const found = [];
    for (const name of [null, ...APP_ACCENTS]) {
        const style = name && await main.addStyleTag({ content: fs.readFileSync(path.join(__dirname, "..", "test", "fixtures", "accents", `${name}.css`), "utf8") });
        for (const theme of ["light", "dark"]) {
            await demo.useTheme(main, theme);
            for (const open of [false, true]) {
                if (open) await opener(main).press("Enter");
                await main.mouse.move(0, 0);
                await transitionsDone(main);
                const { violations } = await new AxeBuilder({ page: main }).setLegacyMode(true).include("#made").withTags(WCAG_22_AA).analyze();
                const where = `${name ?? "the demo"}'s accent, ${theme}${open ? ", open" : ""}`;
                found.push(...violations.flatMap((v) => v.nodes.map((node) => `${where}: ${v.id}: ${node.target.join(" ")}`)));
            }
            for (let i = 0; i < CHOICES.length; i++) {
                await main.keyboard.press("ArrowDown");
                found.push(...[ringProblem(await focused(main))].filter(Boolean));
            }
            // The tick and the reason, against the menu.
            const colours = await menuOf(main).evaluate((menu) => {
                const colour = (selector, key = "color") => getComputedStyle(menu.querySelector(selector))[key];
                return { tick: colour(".kit-menu-tick.on"), reason: colour("[aria-disabled] .kit-menu-help"), menu: getComputedStyle(menu).backgroundColor };
            });
            expect(contrastRatio(parseColor(colours.tick), parseColor(colours.menu)), `${name}, ${theme}: the tick`).toBeGreaterThanOrEqual(3);
            expect(contrastRatio(parseColor(colours.reason), parseColor(colours.menu)), `${name}, ${theme}: the reason`).toBeGreaterThanOrEqual(4.5);
            await main.keyboard.press("Escape");
        }
        await style?.evaluate((element) => element.remove());
    }
    expect(found).toEqual([]);
});

test("under forced colours the menu has an edge, what's hovered is outlined, and a disabled choice is in the system's grey", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ forcedColors: "active", colorScheme: "light" });
    await build(main);
    await opener(main).click();
    await choice(main, "Private").hover();
    const look = await menuOf(main).evaluate((menu) => {
        const probe = (colour) => {
            const element = Object.assign(document.createElement("i"), { style: `forced-color-adjust: none; color: ${colour}` });
            document.body.append(element);
            const { color } = getComputedStyle(element);
            element.remove();
            return color;
        };
        const items = [...menu.querySelectorAll(".kit-menu-item")].map((item) => getComputedStyle(item));
        const off = menu.querySelector("[aria-disabled] .kit-menu-name");
        return {
            edge: getComputedStyle(menu).borderTopStyle,
            hovered: items[2].outlineStyle === "solid" && items[2].outlineColor === probe("Highlight"),
            others: items[3].outlineStyle,
            grey: getComputedStyle(off).color === probe("GrayText"),
            faded: getComputedStyle(off).opacity,
        };
    });
    expect(look).toEqual({ edge: "solid", hovered: true, others: "none", grey: true, faded: "1" });
});

test("a choice's words wrap on even lines, with no word alone on the last", async ({ demo }) => {
    const main = await demo.mainWindow();
    // A word longer each time, so at some length, lines that were simply filled would leave one alone.
    const words = "Anyone who has the link can open it here until it closes or you stop it".split(" ");
    const choices = words.map((_, i) => ({ value: `${i}`, icon: "lock", name: `Choice ${i}`, help: words.slice(0, 1 + i).join(" ") }));
    await build(main, { choices, value: "0" });
    await opener(main).click();
    const lastLines = (wrap) => menuOf(main).evaluate((menu, wrap) => [...menu.querySelectorAll(".kit-menu-help")].map((help) => {
        if (wrap) help.style.textWrap = wrap;
        const lines = new Map();
        for (const { index, 0: word } of help.textContent.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(help.firstChild, index);
            range.setEnd(help.firstChild, index + word.length);
            const top = Math.round(range.getBoundingClientRect().top);
            lines.set(top, (lines.get(top) ?? 0) + 1);
        }
        const counts = [...lines.values()];
        return { lines: counts.length, last: counts.at(-1) };
    }), wrap);
    const alone = ({ lines, last }) => lines > 1 && last === 1;
    expect((await lastLines()).filter(alone)).toEqual([]);
    // Filled, at least one is left alone, or this would prove nothing.
    expect((await lastLines("wrap")).some(alone)).toBe(true);
});

test.describe("its icons, at 4x", () => {
    test.use({ demoSwitches: ["--force-device-scale-factor=4", "--disable-lcd-text"] });

    test("the button's icon and arrow are in its middle, with even space at the sides; a choice's icon and tick are level with its words", async ({ demo }) => {
        const main = await demo.mainWindow();
        await main.emulateMedia({ reducedMotion: "reduce" });
        // Circles, so the middle is the glyph's own.
        await build(main, { choices: [{ value: "a", icon: "circle", name: "H" }, { value: "b", icon: "circle", name: "H", help: "H" }], value: "a" });
        for (const theme of ["light", "dark"]) {
            await demo.useTheme(main, theme);
            const box = await opener(main).boundingBox();
            const middle = box.y + box.height / 2;
            const glyph = opener(main).locator(".material-icons-round").first();
            expect(Math.abs(await drawnMiddle(main, glyph) - middle), `${theme}: the button's icon`).toBeLessThanOrEqual(0.5);

            await opener(main).click();
            const item = menuOf(main).getByRole("menuitemradio").first();
            const name = await drawnMiddle(main, item.locator(".kit-menu-name"));
            expect(Math.abs(await drawnMiddle(main, item.locator(".kit-menu-icon")) - name), `${theme}: a choice's icon`).toBeLessThanOrEqual(0.5);
            // Two lines: the icon is level with the middle of both.
            const two = menuOf(main).getByRole("menuitemradio").nth(1);
            expect(Math.abs(await drawnMiddle(main, two.locator(".kit-menu-icon")) - await drawnMiddle(main, two.locator(".kit-menu-words"))), `${theme}: over two lines`).toBeLessThanOrEqual(0.5);
            await main.keyboard.press("Escape");
        }
    });
});
