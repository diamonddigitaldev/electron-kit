"use strict";

// kit.ui.mixedField() and a mixed kit.ui.switchField(), in real Electron: one
// control for several things, which says "(Mixed)", or shows a dash, where they
// differ. Each test builds its own on the demo's Overview; the demo's Bulk Edit,
// with all of them in a form, is last.

const { default: AxeBuilder } = require("@axe-core/playwright");
const { test, expect, transitionsDone } = require("./helpers/demo");

const HELP = { on: "The next server is tried.", off: "Each goes to its own server only.", mixed: "On for some of these uploads." };
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** A select, a number box, a text box and a text area at the top of the Overview, each mixed, as window.made[its id]. */
function buildFields(page, options) {
    return page.evaluate((options) => {
        const host = document.createElement("div");
        host.id = "made-fields";
        const control = (tag, id, label, props) => {
            const made = Object.assign(document.createElement(tag), { id, ...props });
            const name = Object.assign(document.createElement("label"), { htmlFor: id, className: "form-label", textContent: label });
            host.append(name, made);
            return made;
        };
        const mode = control("select", "mode", "Upload mode", { className: "form-select" });
        mode.append(new Option("Standard", "standard"), new Option("Direct Transfer", "direct"));
        mode.value = "direct";
        const controls = {
            mode,
            count: control("input", "count", "Max downloads", { type: "number", className: "form-control", min: "1", max: "100", value: "10" }),
            note: control("input", "note", "Note", { type: "text", className: "form-control", placeholder: "Add a note", value: "Hello" }),
            long: control("textarea", "long", "Description", { className: "form-control", value: "Hello" }),
        };
        document.getElementById("overview-view").prepend(host);
        window.made = Object.fromEntries(Object.entries(controls).map(([id, made]) => [id, window.kit.ui.mixedField(made, options)]));
    }, options);
}

/** Whether a field was left as it was. */
const mixed = (page, id) => page.evaluate((id) => window.made[id].mixed, id);

/** A switch, mixed, at the top of the Overview, as window.made; what onChange hears goes on window.changes. */
function buildSwitch(page, options = {}) {
    return page.evaluate((options) => {
        window.changes = [];
        window.made = window.kit.ui.switchField({ id: "made-switch", label: "Allow Fallback", checked: "mixed", onChange: (checked) => window.changes.push(checked), ...options });
        document.getElementById("overview-view").prepend(window.made.element);
    }, { help: HELP, ...options });
}

test("each kind of field says (Mixed) and is left so until the person changes it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildFields(main);
    const mode = main.getByRole("combobox", { name: "Upload mode" });
    await expect(mode.locator("option:checked")).toHaveText("(Mixed)");
    await expect(mode).toHaveValue("");
    for (const id of ["count", "note", "long"]) {
        await expect(main.locator(`#${id}`), id).toHaveValue("");
        await expect(main.locator(`#${id}`), id).toHaveAttribute("placeholder", "(Mixed)");
    }
    for (const id of ["mode", "count", "note", "long"]) {
        expect(await mixed(main, id), id).toBe(true);
        // Reached by keyboard and left again isn't a change.
        await main.locator(`#${id}`).focus();
        await main.keyboard.press("Tab");
        expect(await mixed(main, id), `${id}, passed through`).toBe(true);
    }

    // (Mixed) is never in the select's list, and is gone once something is chosen, by keyboard as well.
    await expect(mode.locator("option", { hasText: "(Mixed)" })).toHaveAttribute("hidden", "");
    await mode.focus();
    await main.keyboard.press("S");
    await expect(mode).toHaveValue("standard");
    expect(await mixed(main, "mode")).toBe(false);
    await expect(mode.locator("option")).toHaveText(["Standard", "Direct Transfer"]);

    for (const [id, typed] of [["count", "5"], ["note", "Hi"], ["long", "Hi"]]) {
        await main.locator(`#${id}`).fill(typed);
        expect(await mixed(main, id), `${id}, typed in`).toBe(false);
    }
});

test("emptied again, a number box is (Mixed) again, and a text box is an empty text", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildFields(main);
    await main.locator("#count").pressSequentially("5");
    await main.keyboard.press("Backspace");
    await expect(main.locator("#count")).toHaveAttribute("placeholder", "(Mixed)");
    expect(await mixed(main, "count")).toBe(true);
    // What isn't a number has no value either, but isn't nothing.
    await main.locator("#count").pressSequentially("-");
    await expect(main.locator("#count")).toHaveValue("");
    expect(await mixed(main, "count")).toBe(false);

    // A text can be empty on purpose, so it no longer says (Mixed): its own placeholder is back.
    for (const [id, placeholder] of [["note", "Add a note"], ["long", ""]]) {
        await main.locator(`#${id}`).pressSequentially("a");
        await main.keyboard.press("Backspace");
        await expect(main.locator(`#${id}`)).toHaveValue("");
        await expect(main.locator(`#${id}`)).toHaveJSProperty("placeholder", placeholder);
        expect(await mixed(main, id), id).toBe(false);
    }
});

test("set() makes a field mixed, or not; not mixed to start with, it's left as the app made it", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildFields(main, { mixed: false });
    const values = () => main.evaluate(() => Object.fromEntries(Object.entries(window.made).map(([id, field]) => [id, [field.control.value, field.control.placeholder ?? "", field.mixed]])));
    expect(await values()).toEqual({ mode: ["direct", "", false], count: ["10", "", false], note: ["Hello", "Add a note", false], long: ["Hello", "", false] });
    // Emptied, a number box that wasn't mixed isn't left alone: it's just empty.
    await main.locator("#count").fill("");
    expect(await mixed(main, "count")).toBe(false);

    await main.evaluate(() => Object.values(window.made).forEach((field) => field.set(true)));
    expect(await values()).toEqual({ mode: ["", "", true], count: ["", "(Mixed)", true], note: ["", "(Mixed)", true], long: ["", "(Mixed)", true] });
    await main.evaluate(() => Object.values(window.made).forEach((field) => field.set(false)));
    expect(await values()).toEqual({ mode: ["standard", "", false], count: ["", "", false], note: ["", "Add a note", false], long: ["", "", false] });
    // A value the app puts in ends it too.
    await main.evaluate(() => {
        for (const field of Object.values(window.made)) field.set(true);
        window.made.mode.control.value = "direct";
        window.made.count.control.value = "3";
    });
    expect([await mixed(main, "mode"), await mixed(main, "count"), await mixed(main, "note")]).toEqual([false, false, true]);
});

test("made again on the same control, such as each time its form opens, it's the same field, and the app's own placeholder is kept", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildFields(main);
    const again = await main.evaluate(() => Object.values(window.made).map((field) => window.kit.ui.mixedField(field.control) === field));
    // What the box says and what the app is told agree: an emptied text is an empty text.
    const note = main.locator("#note");
    await note.pressSequentially("a");
    await main.keyboard.press("Backspace");
    expect(await note.evaluate((box) => [box.placeholder, window.made.note.mixed])).toEqual(["Add a note", false]);

    const mode = main.getByRole("combobox", { name: "Upload mode" });
    await expect(mode.locator("option", { hasText: "(Mixed)" })).toHaveCount(1);
    await mode.selectOption("direct");
    await expect(mode.locator("option")).toHaveText(["Standard", "Direct Transfer"]);
    expect(await mixed(main, "mode")).toBe(false);
    expect(again).toEqual([true, true, true, true]);

    // Made again once its form has other things in it: mixed, or not.
    const states = (options) => main.evaluate((options) => {
        const { mode, count, note } = window.made;
        mode.control.value = "direct";
        count.control.value = "3";
        note.control.value = "Hello";
        return [mode, count, note].map(({ control }) => {
            const field = window.kit.ui.mixedField(control, options);
            return [field.mixed, control.value, control.placeholder ?? ""];
        });
    }, options);
    expect(await states({ mixed: true })).toEqual([[true, "", ""], [true, "", "(Mixed)"], [true, "", "(Mixed)"]]);
    expect(await states({ mixed: false })).toEqual([[false, "direct", ""], [false, "3", ""], [false, "Hello", "Add a note"]]);
    // A placeholder the app changes meanwhile is the one that comes back.
    expect(await main.evaluate(() => {
        const { note } = window.made;
        note.control.placeholder = "Say why";
        note.set(true);
        const during = note.control.placeholder;
        note.set(false);
        return [during, note.control.placeholder];
    })).toEqual(["(Mixed)", "Say why"]);
});

test("a select with an empty option of its own, such as None, can be set to it by the app and by the person", async ({ demo }) => {
    const main = await demo.mainWindow();
    for (const grouped of [false, true]) {
        await main.evaluate((grouped) => {
            document.getElementById("made-select")?.remove();
            const control = Object.assign(document.createElement("select"), { id: "made-select", className: "form-select" });
            control.setAttribute("aria-label", "Folder");
            const none = new Option("None", "");
            const group = document.createElement("optgroup");
            group.label = "Usual";
            group.append(none);
            control.append(grouped ? group : none, new Option("Photos", "photos"), new Option("Videos", "videos"));
            document.getElementById("overview-view").prepend(control);
            window.made = window.kit.ui.mixedField(control);
        }, grouped);
        const select = main.locator("#made-select");
        const now = () => main.evaluate(() => [window.made.mixed, window.made.control.value, window.made.control.selectedOptions[0].text]);
        expect(await now(), "mixed, its value is still empty").toEqual([true, "", "(Mixed)"]);
        await main.evaluate(() => { window.made.control.value = ""; });
        expect(await now(), "by the app").toEqual([false, "", "None"]);

        await main.evaluate(() => window.made.set(true));
        expect(await now()).toEqual([true, "", "(Mixed)"]);
        await select.selectOption({ label: "None" });
        expect(await now(), "by the person").toEqual([false, "", "None"]);
        await expect(select.locator("option")).toHaveText(["None", "Photos", "Videos"]);

        // By keyboard, the options either side of it can be reached.
        for (const [key, text] of [["ArrowUp", "None"], ["ArrowDown", "Photos"]]) {
            await main.evaluate(() => window.made.set(true));
            await select.focus();
            await main.keyboard.press(key);
            expect((await now())[2], key).toBe(text);
        }
    }
});

test("a mistake in a field's options is refused with what's wrong", async ({ demo }) => {
    const main = await demo.mainWindow();
    const refused = await main.evaluate(() => {
        const box = (type) => Object.assign(document.createElement("input"), { type });
        return [
            () => window.kit.ui.mixedField(null),
            () => window.kit.ui.mixedField(box("checkbox")),
            () => window.kit.ui.mixedField(box("date")),
            () => window.kit.ui.mixedField(Object.assign(document.createElement("select"), { multiple: true })),
            () => window.kit.ui.mixedField(box("text"), null),
            () => window.kit.ui.mixedField(box("text"), { text: "Various" }),
            () => window.kit.ui.mixedField(box("text"), { mixed: "yes" }),
            () => window.kit.ui.mixedField(box("text")).set("mixed"),
            () => window.kit.ui.mixedField(box("text")),
        ].map((call) => {
            try {
                call();
                return "made";
            } catch (err) {
                return err.message;
            }
        });
    });
    const control = "kit.ui.mixedField(): control must be a select, a text box or a number box.";
    expect(refused).toEqual([
        control, control, control, control,
        "kit.ui.mixedField(): options must be { mixed }.",
        'kit.ui.mixedField(): it has no option "text".',
        "kit.ui.mixedField(): mixed must be true or false.",
        "kit.ui.mixedField(): set() takes true or false.",
        "made",
    ]);
});

for (const press of ["a click", "the Space bar"]) test(`a mixed switch is a mixed checkbox to a screen reader, and ${press} turns it on, an ordinary switch from then`, async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSwitch(main);
    const field = main.locator(".kit-switch-field:has(#made-switch)");
    const input = main.locator("#made-switch");
    await expect(field).toMatchAriaSnapshot('- checkbox "Allow Fallback" [checked=mixed]');
    await expect(input).toHaveAccessibleDescription(HELP.mixed);
    expect(await main.evaluate(() => window.made.checked)).toBe("mixed");

    if (press === "a click") await input.click();
    else {
        await input.focus();
        await main.keyboard.press("Space");
    }
    await expect(field).toMatchAriaSnapshot('- switch "Allow Fallback" [checked]');
    await expect(input).toHaveAccessibleDescription(HELP.on);
    expect(await main.evaluate(() => [window.made.checked, window.changes])).toEqual([true, [true]]);
    await expect(input).not.toHaveClass(/kit-from-mixed/);
    // No tick was asked for: it was never a tick box.
    await expect(input).not.toHaveAttribute("data-kit-tick");

    await input.click();
    await expect(input).toHaveAccessibleDescription(HELP.off);
    expect(await main.evaluate(() => [window.made.checked, window.changes])).toEqual([false, [true, false]]);

    // set(): mixed again, and out of it, without calling onChange.
    for (const [checked, role] of [["mixed", "checkbox"], [true, "switch"], ["mixed", "checkbox"], [false, "switch"]]) {
        await main.evaluate((checked) => window.made.set(checked), checked);
        await expect(field.getByRole(role, { name: "Allow Fallback" })).toHaveAccessibleDescription(HELP[checked === true ? "on" : checked === false ? "off" : "mixed"]);
        expect(await main.evaluate(() => window.made.checked)).toBe(checked);
    }
    expect(await main.evaluate(() => window.changes)).toEqual([true, false]);
});

test("mixed needs its own help line, in the same words as the others", async ({ demo }) => {
    const main = await demo.mainWindow();
    const refused = await main.evaluate((help) => [
        () => window.kit.ui.switchField({ id: "r", label: "R", checked: "mixed", help: { on: help.on, off: help.off } }),
        () => window.kit.ui.switchField({ id: "r", label: "R", help: { on: help.on, off: help.off } }).set("mixed"),
        () => window.kit.ui.switchField({ id: "r", label: "R", help: { ...help, mixed: "" } }),
        () => window.kit.ui.switchField({ id: "r", label: "R", help: { ...help, mixed: "Mixed: On for some." } }),
        () => window.kit.ui.switchField({ id: "r", label: "R", help }),
    ].map((call) => {
        try {
            call();
            return "made";
        } catch (err) {
            return err.message;
        }
    }), HELP);
    const needed = "kit.ui.switchField(): help.mixed must be text that says what the switch does when it's mixed.";
    expect(refused).toEqual([needed, needed, needed, 'kit.ui.switchField(): help.mixed says what it does, without "On:" or "Off:".', "made"]);
});

/** The knob as it's drawn: how far across its middle is, in em, and its clip. */
const knobOf = (page) => page.evaluate(() => {
    const input = document.getElementById("made-switch");
    const { transform, clipPath, width, left } = getComputedStyle(input, "::before");
    const em = parseFloat(getComputedStyle(input).fontSize);
    const middle = new DOMMatrix(transform).m41 + parseFloat(width) / 2 + parseFloat(left);
    return { middle: Math.round(middle / em * 100) / 100, whole: /^inset\(0(px|%)? round/.test(clipPath) || clipPath === "none" };
});

test("its dash is in the middle and holds still while pressed; let go, it opens into the knob, which then slides to on", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildSwitch(main);
    const input = main.locator("#made-switch");
    const atRest = await knobOf(main);
    expect(atRest.whole).toBe(false);
    await input.hover();
    await main.mouse.down();
    await transitionsDone(main);
    expect(await knobOf(main)).toEqual(atRest);

    // Held as it starts, then looked at a moment at a time.
    await main.evaluate(() => document.getElementById("made-switch").addEventListener("change", ({ target }) => {
        target.getAnimations({ subtree: true }).forEach((a) => a.pause());
    }, { once: true }));
    await main.mouse.up();
    await expect(input).toBeChecked();
    const at = async (ms) => {
        await main.evaluate((ms) => document.getElementById("made-switch").getAnimations({ subtree: true }).forEach((a) => {
            a.currentTime = ms;
        }), ms);
        return knobOf(main);
    };
    expect((await at(0)).middle).toBe(atRest.middle);
    // By 120ms the dash is the whole knob, still in the middle. Then it goes right.
    expect(await at(119.9)).toEqual({ middle: atRest.middle, whole: false });
    const sliding = await at(180);
    expect(sliding.middle).toBeGreaterThan(atRest.middle);
    expect(sliding.whole).toBe(true);
    await main.evaluate(() => document.getElementById("made-switch").getAnimations({ subtree: true }).forEach((a) => a.finish()));
    await expect(input).not.toHaveClass(/kit-from-mixed/);
    expect(await knobOf(main)).toEqual({ middle: atRest.middle + 0.5, whole: true });
});

test("with reduced motion it goes straight to on", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.emulateMedia({ reducedMotion: "reduce" });
    await buildSwitch(main);
    const longest = await main.evaluate(() => {
        const { input } = window.made;
        input.getBoundingClientRect();
        getComputedStyle(input, "::before").transform;
        input.click();
        return Math.max(0, ...input.getAnimations({ subtree: true }).map((a) => a.effect.getComputedTiming().endTime));
    });
    expect(longest).toBeLessThan(1);
    await expect(main.locator("#made-switch")).not.toHaveClass(/kit-from-mixed/);
});

test("axe finds nothing on a mixed switch and mixed fields, in both themes", async ({ demo }) => {
    const main = await demo.mainWindow();
    await buildFields(main);
    await buildSwitch(main);
    const found = [];
    for (const theme of ["light", "dark"]) {
        await demo.useTheme(main, theme);
        const { violations } = await new AxeBuilder({ page: main }).include(".kit-switch-field:has(#made-switch)").include("#made-fields").setLegacyMode(true).withTags(WCAG).analyze();
        found.push(...violations.flatMap((v) => v.nodes.map((n) => `${theme}: ${v.id}: ${n.target.join(" ")}`)));
    }
    expect(found).toEqual([]);
});

test("the demo's Bulk Edit shows where the uploads differ, and Apply sets only what was changed", async ({ demo }) => {
    const main = await demo.mainWindow();
    await main.getByRole("button", { name: "Queue", exact: true }).click();
    const card = (name) => main.getByRole("group", { name, exact: true });
    // receipts.csv keeps files 12 hours, for 1 download, with fallback; printer-manual.pdf 7 days, for 10, without.
    await card("receipts.csv").getByRole("button", { name: "Cancel" }).click();
    await card("receipts.csv").getByRole("button", { name: "Retry" }).click();
    await card("receipts.csv").locator(".kit-card-meta").click();
    await card("printer-manual.pdf").locator(".kit-card-meta").click({ modifiers: ["Control"] });
    const dialog = main.getByRole("dialog", { name: "Advanced Options" });
    const open = () => main.getByRole("button", { name: "Bulk Edit" }).click();
    const lifetime = dialog.getByRole("spinbutton", { name: "File lifetime" });
    const unit = dialog.getByRole("combobox", { name: "Unit" });
    const downloads = dialog.getByRole("spinbutton", { name: "Max downloads" });
    const apply = dialog.getByRole("button", { name: "Apply" });
    await open();
    await expect(lifetime).toHaveAttribute("placeholder", "(Mixed)");
    await expect(unit.locator("option:checked")).toHaveText("(Mixed)");
    await expect(downloads).toHaveAttribute("placeholder", "(Mixed)");
    await expect(dialog).toMatchAriaSnapshot('- checkbox "Allow Fallback" [checked=mixed]');
    await expect(apply).toBeEnabled();

    // A number needs a unit, and a unit a number.
    await lifetime.fill("2");
    await expect(lifetime).toHaveAccessibleDescription("Choose a unit.");
    await expect(apply).toBeDisabled();
    await lifetime.fill("");
    await expect(apply).toBeEnabled();
    await unit.selectOption("days");
    await expect(lifetime).toHaveAccessibleDescription("Enter a lifetime of more than 0.");
    await expect(lifetime).not.toHaveAttribute("placeholder", "(Mixed)");
    await expect(apply).toBeDisabled();
    // Typed and emptied again beside the new unit, it still needs a number: the unit chosen isn't dropped.
    await lifetime.fill("5");
    await expect(apply).toBeEnabled();
    await lifetime.fill("");
    await expect(lifetime).toHaveAccessibleDescription("Enter a lifetime of more than 0.");
    await expect(apply).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // The same with the number typed before the unit's chosen.
    await open();
    await lifetime.fill("5");
    await unit.selectOption("days");
    await lifetime.fill("");
    await expect(lifetime).toHaveAccessibleDescription("Enter a lifetime of more than 0.");
    await expect(apply).toBeDisabled();
    await lifetime.fill("3");
    await apply.click();
    await expect(dialog).toHaveCount(0);
    await expect(card("receipts.csv").locator(".kit-card-settings")).toHaveText("3 Days · 1 Download");

    // The lifetimes now agree; the rest was left as it was on each.
    await open();
    await expect(lifetime).toHaveValue("3");
    await expect(unit).toHaveValue("days");
    await expect(downloads).toHaveAttribute("placeholder", "(Mixed)");
    await dialog.getByRole("checkbox", { name: "Allow Fallback" }).click();
    await apply.click();
    await expect(dialog).toHaveCount(0);
    await open();
    await expect(dialog.getByRole("switch", { name: "Allow Fallback" })).toBeChecked();
    await expect(downloads).toHaveAttribute("placeholder", "(Mixed)");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Numbers that differ beside one unit: another unit needs a number, and the unit they had is "(Mixed)" again.
    await card("receipts.csv").getByRole("button", { name: "Advanced Options" }).click();
    await lifetime.fill("2");
    await apply.click();
    await open();
    await expect(unit).toHaveValue("days");
    for (const typed of ["", "5"]) {
        await lifetime.fill(typed);
        await unit.selectOption("hours");
        await lifetime.fill("");
        await expect(lifetime, `typed "${typed}"`).toHaveAccessibleDescription("Enter a lifetime of more than 0.");
        await expect(apply).toBeDisabled();
        await unit.selectOption("days");
        await expect(lifetime, `typed "${typed}"`).toHaveAttribute("placeholder", "(Mixed)");
        await expect(apply).toBeEnabled();
    }
    await apply.click();
    await expect(card("receipts.csv").locator(".kit-card-settings")).toHaveText("2 Days · 1 Download");
});
