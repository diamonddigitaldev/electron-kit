"use strict";

// What kit.ui.dialog() takes for a picture, in real Electron, with the demo's
// Choose a Frame: the wide size at the windows the apps open in, the element
// the focus starts on, the line beside the buttons, and text that can't be
// selected in any kit dialog, bar fields and what the app marks.

const { test, expect } = require("./helpers/demo");

/** Set the main window's page size. */
async function resize(demo, main, width, height) {
    const win = await demo.app.browserWindow(main);
    await win.evaluate((win, [width, height]) => win.setContentSize(width, height), [width, height]);
    await expect.poll(() => main.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}

/** Open clip.mp4's Choose a Frame, by a click or by keyboard. */
async function chooseFrame(main, keyboard = false) {
    await main.getByRole("button", { name: "Queue", exact: true }).click();
    const opener = main.getByRole("group", { name: "clip.mp4", exact: true }).getByRole("button", { name: "Advanced Options" });
    if (keyboard) await opener.press("Enter");
    else await opener.click();
    const dialog = main.getByRole("dialog", { name: "Choose a Frame" });
    await expect(dialog).toBeVisible();
    await settled(main);
    return dialog;
}

const settled = (page) => page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => {}))));

/** Open a form from the page with these options, its body two fields and a button turned off. */
const openForm = (page, options, focus) => page.evaluate(([options, focus]) => {
    const [first, second, off] = ["First", "Second", "Off"].map((name) => {
        const field = document.createElement("input");
        field.className = "form-control";
        field.setAttribute("aria-label", name);
        return field;
    });
    off.disabled = true;
    const how = { second, off, action: () => window.form.action("later"), nothing: () => null, outside: () => document.body, line: () => document.querySelector("dialog[open] h2"), mistake: () => window.form.action("latr") };
    window.form = window.kit.ui.dialog({
        title: "A Form", icon: "tune", body: [first, second, off],
        actions: [{ label: "Later", value: "later" }, { label: "Done", value: true, variant: "primary" }],
        ...options, ...(focus ? { focus: how[focus] } : {}),
    });
}, [options, focus]);

test("a wide dialog fits its picture, whole and unscrolled, in small windows and large", async ({ demo }) => {
    const main = await demo.mainWindow();
    const widths = [];
    for (const [width, height] of [[760, 560], [880, 600], [1100, 780]]) {
        await resize(demo, main, width, height);
        const dialog = await chooseFrame(main);
        const at = await dialog.evaluate((d) => {
            const box = d.getBoundingClientRect();
            const picture = d.querySelector(".demo-frame").getBoundingClientRect();
            return { left: box.left, right: innerWidth - box.right, top: box.top, bottom: innerHeight - box.bottom, scrolls: d.scrollHeight > d.clientHeight || d.scrollWidth > d.clientWidth, width: box.width, shape: picture.width / picture.height };
        });
        expect(Math.min(at.left, at.right)).toBeGreaterThanOrEqual(16);
        expect(Math.min(at.top, at.bottom)).toBeGreaterThanOrEqual(8);
        expect(at.scrolls, `scrolls at ${width}x${height}`).toBe(false);
        expect(at.shape).toBeCloseTo(16 / 9, 1);
        widths.push(at.width);
        await main.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
    }
    expect(widths[0]).toBeGreaterThanOrEqual(560);
    expect(widths[2]).toBeGreaterThan(900);

    // With no --dialog-width, it's 960px, or the window's, less its margins.
    for (const [width, height, wide] of [[1200, 700, 960], [800, 600, 768]]) {
        await resize(demo, main, width, height);
        await openForm(main, { wide: true });
        const form = main.getByRole("dialog", { name: "A Form" });
        await settled(main);
        expect((await form.boundingBox()).width).toBe(wide);
        await main.keyboard.press("Escape");
        await expect(form).toHaveCount(0);
    }
});

test("the focus starts where the app asks, or where it would have if that can't take it", async ({ demo }) => {
    const main = await demo.mainWindow();
    for (const [focus, name] of [["second", "Second"], ["action", "Later"], ["off", "First"], ["nothing", "First"], ["outside", "First"], ["line", "First"], ["mistake", "First"], [null, "First"]]) {
        await openForm(main, {}, focus);
        const form = main.getByRole("dialog", { name: "A Form" });
        await expect(form.getByRole(name === "Later" ? "button" : "textbox", { name }), `focus: ${focus}`).toBeFocused();
        // It answers, whatever the app's function did.
        await form.getByRole("button", { name: "Done" }).click();
        expect(await main.evaluate(() => window.form.closed)).toBe(true);
        await expect(form).toHaveCount(0);
    }

    // A field that sends the focus on keeps it there, and a form closed by its own focus closes, and answers.
    await main.evaluate(() => {
        const [first, second, third] = ["One", "Two", "Three"].map((name) => Object.assign(document.createElement("input"), { ariaLabel: name }));
        first.addEventListener("focus", () => third.focus());
        window.form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body: [first, second, third], actions: [{ label: "Done", value: true }] });
    });
    await expect(main.getByRole("textbox", { name: "Three" })).toBeFocused();
    await main.evaluate(() => window.form.close(true));
    expect(await main.evaluate(() => {
        const form = window.kit.ui.dialog({ title: "A Form", icon: "tune", body: document.createElement("p"), actions: [{ label: "Done", value: true }], focus: () => form.close("early") });
        return form.closed;
    })).toBe("early");
    await expect(main.locator("dialog[open]")).toHaveCount(0);

    // The demo's starts on the slider, not the time before it, so the arrows work at once. The ring shows for the keyboard only.
    for (const keyboard of [false, true]) {
        const dialog = await chooseFrame(main, keyboard);
        const slider = dialog.getByRole("slider", { name: "Frame" });
        await expect(slider).toBeFocused();
        expect(await slider.evaluate((el) => el.matches(":focus-visible")), keyboard ? "by keyboard" : "by mouse").toBe(keyboard);
        await main.keyboard.press("ArrowRight");
        await expect(dialog.getByRole("textbox", { name: "Time" })).toHaveValue("0:08.44");
        await main.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
    }
});

test("the line beside the buttons is level with them, takes two even lines where it must, and says what's wrong", async ({ demo }) => {
    const main = await demo.mainWindow();
    const dialog = await chooseFrame(main);
    const note = dialog.getByRole("status");
    await expect(note).toHaveText("The arrow keys move one frame at a time.");
    const time = dialog.getByRole("textbox", { name: "Time" });
    await expect(time).toHaveAccessibleDescription("The arrow keys move one frame at a time.");
    await time.fill("9:00");
    await expect(note).toHaveText("Enter a time up to 2:14.00.");
    await expect(note).toHaveClass(/text-danger-emphasis/);
    await expect(dialog.getByRole("button", { name: "Use Frame" })).toBeDisabled();
    await time.fill("0:10");
    await expect(note).not.toHaveClass(/text-danger-emphasis/);
    await main.keyboard.press("Escape");
    // Closed, not only no longer open: the next form opens only then.
    await expect(main.locator("dialog.kit-form-dialog")).toHaveCount(0);

    /** Where the line and the buttons are: the line's own words, not only its box. */
    const measure = (text) => openForm(main, { note: text }).then(() => settled(main)).then(() => main.evaluate(() => {
        const line = document.querySelector("dialog[open] .kit-dialog-note");
        const range = document.createRange();
        range.selectNodeContents(line);
        const rows = [...range.getClientRects()];
        const buttons = [...document.querySelectorAll("dialog[open] .kit-dialog-footer .btn")].map((button) => button.getBoundingClientRect());
        const words = range.getBoundingClientRect();
        return {
            rows: rows.length,
            uneven: Math.max(...rows.map((row) => row.width)) - Math.min(...rows.map((row) => row.width)),
            off: (words.top + words.bottom - buttons[0].top - buttons[0].bottom) / 2,
            clear: buttons[0].left - words.right,
            left: words.left - document.querySelector("dialog[open] input").getBoundingClientRect().left,
        };
    }));
    const one = await measure("One short line.");
    expect(one.rows).toBe(1);
    expect(Math.abs(one.off)).toBeLessThanOrEqual(1);
    expect(one.left).toBe(0);
    await main.keyboard.press("Escape");
    await expect(main.locator("dialog.kit-form-dialog")).toHaveCount(0);
    const two = await measure("This line is too long for the room there is beside the buttons.");
    expect(two.rows).toBe(2);
    expect(two.uneven).toBeLessThan(80);
    expect(Math.abs(two.off)).toBeLessThanOrEqual(1);
    expect(two.clear).toBeGreaterThan(8);
});

test("no text in a kit dialog can be selected, but its fields' can, and what the app marks", async ({ demo }) => {
    const main = await demo.mainWindow();
    // As an app's page has it. A modal dialog turns selection back on by itself.
    await main.addStyleTag({ content: "body { user-select: none; }" });
    const selected = async (locator) => {
        await main.evaluate(() => getSelection().removeAllRanges());
        await locator.click({ clickCount: 3 });
        return main.evaluate(() => getSelection().toString().trim());
    };
    await main.evaluate(() => {
        window.kit.ui.confirm({ title: "File Already Exists", body: "clip.mp4 already exists.", detail: "It's in the destination.", applyToAll: true, choices: [{ value: "a", label: "Skip" }, { value: "b", label: "Overwrite" }] });
    });
    await settled(main);
    const prompt = main.getByRole("alertdialog");
    for (const part of [".kit-dialog-title span:last-child", ".kit-dialog-text", ".kit-dialog-detail", ".form-check-label"]) expect(await selected(prompt.locator(part)), part).toBe("");
    // Nor by selecting all of it.
    await main.keyboard.press("Control+A");
    expect(await main.evaluate(() => getSelection().toString().trim())).toBe("");
    await main.keyboard.press("Escape");
    await expect(prompt).toHaveCount(0);

    await main.evaluate(() => {
        const part = (tag, props) => Object.assign(document.createElement(tag), props);
        window.kit.ui.dialog({
            title: "A Form", icon: "tune", note: "A line by the buttons.",
            body: [
                part("p", { className: "kit-dialog-text", textContent: "Words to read." }),
                part("p", { className: "kit-selectable", textContent: "C:/Videos/clip.mp4" }),
                part("input", { className: "form-control", value: "typed" }),
                part("input", { className: "form-control", value: "copied", readOnly: true }),
                part("textarea", { className: "form-control", value: "written" }),
            ],
            actions: [{ label: "Done", value: true }],
        });
    });
    await settled(main);
    const form = main.getByRole("dialog", { name: "A Form" });
    for (const part of [".kit-dialog-title span:last-child", ".kit-dialog-text", ".kit-dialog-note"]) expect(await selected(form.locator(part)), part).toBe("");
    expect(await selected(form.locator(".kit-selectable"))).toBe("C:/Videos/clip.mp4");
    for (const [i, value] of ["typed", "copied"].entries()) expect(await selected(form.locator("input").nth(i))).toBe(value);
    expect(await selected(form.locator("textarea"))).toBe("written");
});

test("a mistake in wide, focus or note throws before anything shows", async ({ demo }) => {
    const main = await demo.mainWindow();
    const errors = await main.evaluate(() => [{ wide: "yes" }, { focus: document.createElement("input") }, { focus: "slider" }, { note: 5 }].map((options) => {
        try {
            window.kit.ui.dialog({ title: "A Form", icon: "tune", body: document.createElement("p"), actions: [{ label: "Done", value: true }], ...options });
            return null;
        } catch (err) {
            return err.message;
        }
    }));
    expect(errors).toEqual([
        "kit.ui.dialog(): wide must be true or false.",
        ...Array(2).fill("kit.ui.dialog(): focus must be an element in the body, or a function returning one of the dialog's."),
        "kit.ui.dialog(): note must be text, or left out.",
    ]);
    await expect(main.locator("dialog[open]")).toHaveCount(0);
});
