"use strict";

// css/kit.css, the token layer: the house tokens, everything but the accent
// (which is each app's accent.css), the Bootstrap bridge that binds the accent
// into Bootstrap's primary, and reduced motion.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { ACCENT_PROPERTIES } = require("../testing");

const KIT_CSS = fs.readFileSync(path.join(__dirname, "..", "css", "kit.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";
const FORCED_COLOURS = "@media (forced-colors: active)";

/** The house tokens and their values. */
const TOKENS = {
    "--dur-micro": "120ms",
    "--dur-state": "0.2s",
    "--dur-default": "0.3s",
    "--dur-enter": "0.4s",
    "--dur-ambient": "2s",
    "--ease-micro": "ease",
    "--ease-state": "ease-in-out",
    "--ease-standard": "cubic-bezier(0.4, 0, 0.2, 1)",
    "--ease-spring": "cubic-bezier(0.34, 1.56, 0.64, 1)",
    "--wash-hover-fill": "0.04",
    "--wash-active-fill": "0.06",
    "--wash-hover-border": "0.5",
    "--wash-active-border": "1",
    "--wash-semantic-fill": "0.1",
    "--wash-semantic-border": "0.3",
    "--radius-control": "5px",
    "--radius-card": "8px",
    "--radius-zone": "12px",
    "--radius-pill": "50rem",
    "--opacity-disabled": "0.5",
    "--opacity-muted": "0.75",
    "--timing-debounce": "500ms",
    "--timing-progress-reset": "3000ms",
    "--timing-toast": "4500ms",
    "--focus-ring-width": "2px",
    "--focus-ring-offset": "2px",
    "--scrollbar-width": "6px",
    "--scrollbar-gap": "8px",
};

/** The tokens each theme sets on its own root, worked out from its own text colour. */
const THEME_TOKENS = {
    "--scrollbar-thumb": "rgba(var(--bs-body-color-rgb), 0.5)",
    "--scrollbar-thumb-hover": "rgba(var(--bs-body-color-rgb), 0.7)",
};

/** A block's text, from its opening brace to the matching closing one. */
function blockAfter(css, start) {
    const open = css.indexOf("{", start);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
        if (css[i] === "{") depth++;
        if (css[i] === "}" && --depth === 0) return { body: css.slice(open + 1, i), end: i + 1 };
    }
    throw new Error("unbalanced braces");
}

/** A stylesheet's rules, as [{ selector, declarations }], with at-rules set apart. */
function rulesOf(css) {
    const rules = [];
    const atRules = {};
    let rest = css;
    for (let at = rest.indexOf("@"); at >= 0; at = rest.indexOf("@")) {
        const { body, end } = blockAfter(rest, at);
        // A media query written in more than one place counts as one.
        const name = rest.slice(at, rest.indexOf("{", at)).trim();
        atRules[name] = (atRules[name] ?? "") + body;
        rest = rest.slice(0, at) + rest.slice(end);
    }
    for (const [, selector, body] of rest.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const declarations = Object.fromEntries(body.split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
            const colon = d.indexOf(":");
            return [d.slice(0, colon).trim(), d.slice(colon + 1).trim()];
        }));
        rules.push({ selector: selector.trim().replace(/\s*,\s*/g, ", "), declarations });
    }
    return { rules, atRules };
}

const { rules: KIT_RULES, atRules: KIT_AT_RULES } = rulesOf(KIT_CSS);
const rule = (selector) => {
    const found = KIT_RULES.filter((r) => r.selector === selector);
    assert.equal(found.length, 1, `kit.css has one "${selector}" rule`);
    return found[0].declarations;
};

test("kit.css has the house tokens, in :root, with their values", () => {
    const root = rule(":root");
    for (const [name, value] of Object.entries(TOKENS)) assert.equal(root[name], value, name);
    assert.deepEqual(Object.keys(root).sort(), Object.keys(TOKENS).sort(), "kit.css's :root holds the tokens and nothing else");
});

test("each token is set once, outside reduced motion, but for the scrollbar's thumb in a toast's list", () => {
    for (const name of [...Object.keys(TOKENS), ...Object.keys(THEME_TOKENS)]) {
        const set = KIT_RULES.filter((r) => r.selector !== ".toast-detail" && Object.hasOwn(r.declarations, name));
        assert.equal(set.length, 1, name);
    }
    // The list sits on the toast's fill, so its thumb is the toast's text colour.
    const list = Object.entries(rule(".toast-detail")).filter(([name]) => name.startsWith("--"));
    assert.deepEqual(list.filter(([name]) => Object.hasOwn(THEME_TOKENS, name)), [["--scrollbar-thumb", "color-mix(in srgb, currentColor 75%, transparent)"], ["--scrollbar-thumb-hover", "currentColor"]]);
});

test("kit.css leaves the accent to the app: it sets none of the accent's eight values", () => {
    for (const { selector, declarations } of KIT_RULES) {
        for (const name of Object.keys(ACCENT_PROPERTIES)) {
            assert.ok(!Object.hasOwn(declarations, name), `"${selector}" sets ${name}`);
        }
    }
});

test("kit.css reads only the accent's eight values and the theme's pair it picks from them", () => {
    const read = new Set([...KIT_CSS.matchAll(/var\((--accent[\w-]*)\)/g)].map(([, name]) => name));
    const allowed = new Set([...Object.keys(ACCENT_PROPERTIES), "--accent-text", "--accent-link"]);
    assert.deepEqual([...read].filter((name) => !allowed.has(name)), []);
    // Everything the app gives is used, except the per-theme shades, which are read through the pair.
    for (const name of ["--accent", "--accent-hover", "--accent-rgb", "--accent-contrast"]) assert.ok(read.has(name), name);
});

test("kit.css picks the light theme's text and link shades by default, and the dark theme's under [data-bs-theme=dark]", () => {
    assert.deepEqual(rule(':root, [data-bs-theme="light"]'), {
        "--accent-text": "var(--accent-text-light)",
        "--accent-link": "var(--accent-link-light)",
    });
    assert.deepEqual(rule('[data-bs-theme="dark"]'), {
        "--accent-text": "var(--accent-text-dark)",
        "--accent-link": "var(--accent-link-dark)",
    });
    // The dark rule comes after the light one, so it wins on an element that matches both (<html data-bs-theme="dark"> is also :root).
    assert.ok(KIT_CSS.indexOf('[data-bs-theme="dark"] {') > KIT_CSS.indexOf('[data-bs-theme="light"] {'));
});

test("the bridge binds the accent into Bootstrap's primary and its links, in both themes", () => {
    assert.deepEqual(rule(':root, [data-bs-theme="light"], [data-bs-theme="dark"]'), {
        "--bs-primary": "var(--accent)",
        "--bs-primary-rgb": "var(--accent-rgb)",
        "--bs-link-color": "var(--accent-link)",
        "--bs-link-hover-color": "var(--accent-text)",
        "--bs-link-color-rgb": "var(--accent-rgb)",
        "--bs-link-hover-color-rgb": "var(--accent-rgb)",
        "--bs-focus-ring-color": "rgba(var(--accent-rgb), 0.25)",
    });
    // Links take the shades directly, not the fill's triplet Bootstrap colours them from.
    assert.deepEqual(rule("a"), { color: "var(--bs-link-color)" });
    assert.deepEqual(rule("a:hover"), { color: "var(--bs-link-hover-color)" });
    assert.deepEqual(rule(".progress, .progress-stacked"), {
        "--bs-progress-bar-bg": "var(--accent)",
        "--bs-progress-bar-color": "var(--accent-contrast)",
    });
});

test("the bridge sets every colour Bootstrap's .btn-primary sets, each from the accent", () => {
    const bootstrap = rulesOf(fs.readFileSync(require.resolve("bootstrap/dist/css/bootstrap.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""));
    const theirs = bootstrap.rules.find((r) => r.selector === ".btn-primary").declarations;
    const ours = rule(".btn-primary");
    const colours = Object.keys(theirs).filter((name) => name !== "--bs-btn-active-shadow");
    assert.deepEqual(Object.keys(ours).sort(), colours.sort());
    for (const [name, value] of Object.entries(ours)) {
        const expected = /^--bs-btn-((hover|active|disabled)-)?color$/.test(name) ? "var(--accent-contrast)"
            : name === "--bs-btn-focus-shadow-rgb" ? "var(--accent-rgb)"
                : /^--bs-btn-(hover|active)-/.test(name) ? "var(--accent-hover)"
                    : "var(--accent)";
        assert.equal(value, expected, name);
    }
});

test("under reduced motion every duration token goes to (near) zero, the ambient pulse stops, and the update dot and a card's running dot are still", () => {
    assert.ok(Object.hasOwn(KIT_AT_RULES, REDUCED_MOTION), `kit.css has ${REDUCED_MOTION}`);
    const { rules, atRules } = rulesOf(KIT_AT_RULES[REDUCED_MOTION]);
    assert.deepEqual(rules.map((r) => r.selector), [":root", ".update-dot", ".kit-progress-unknown .progress-bar", ".kit-tone-running .kit-status-dot"]);
    assert.deepEqual(atRules, {});
    // The update dot doesn't breathe.
    assert.deepEqual(rules[1].declarations, { animation: "none" });
    // A progress bar whose amount isn't known stops sliding, and fills, faded.
    assert.deepEqual(rules[2].declarations, { width: "100%", opacity: "var(--opacity-disabled)", animation: "none" });
    // A card's running dot doesn't pulse.
    assert.deepEqual(rules[3].declarations, { animation: "none" });
    // There's one reduced-motion block: a second would go unseen here.
    assert.equal(KIT_CSS.split(REDUCED_MOTION).length, 2);
    const durations = Object.keys(TOKENS).filter((name) => name.startsWith("--dur-"));
    assert.deepEqual(Object.keys(rules[0].declarations).sort(), durations.sort(), "every --dur-* token, and nothing else");
    for (const [name, value] of Object.entries(rules[0].declarations)) {
        // A pulse repeats forever: at a near-zero duration it would flicker, so it's 0s, which isn't drawn.
        assert.equal(value, name === "--dur-ambient" ? "0s" : "0.01ms", name);
    }
});

test("kit.css has no at-rule but the tick's drawing, a toast's and a prompt's arrival, the unknown progress's slide, the dot's breath, a card's pulse, forced colours, and reduced motion", () => {
    assert.deepEqual(Object.keys(KIT_AT_RULES).sort(), ["@keyframes kit-backdrop-in", "@keyframes kit-dialog-in", "@keyframes kit-dot-breathe", "@keyframes kit-progress-slide", "@keyframes kit-status-pulse", "@keyframes kit-tick-draw", "@keyframes kit-toast-in", FORCED_COLOURS, REDUCED_MOTION].sort());
});

test("a card's running dot pulses, fading a little at the middle, timed by the ambient token; no other tone moves", () => {
    const { rules } = rulesOf(KIT_AT_RULES["@keyframes kit-status-pulse"]);
    assert.deepEqual(rules.map((r) => [r.selector, r.declarations.opacity]), [["0%, 100%", "0.75"], ["50%", "0.4"]]);
    assert.equal(rule(".kit-tone-running .kit-status-dot").animation, "kit-status-pulse var(--dur-ambient) var(--ease-state) infinite");
    for (const tone of ["ready", "warning", "danger", "success", "muted"]) {
        assert.equal(rule(`.kit-tone-${tone} .kit-status-dot`).animation, undefined, tone);
    }
});

test("every button on a card is set to one size outright, and a paused bar is faded and still", () => {
    assert.deepEqual(rule(".kit-card .btn"), { padding: "0.1rem 0.45rem", "border-width": "1px", "font-size": "0.72rem", "line-height": "1.5", "min-height": "var(--kit-card-button-height)" });
    // Heights that are whole pixels at 125% and 150% scaling too, or a button's size goes by where it falls.
    assert.equal(rule(".kit-card")["--kit-card-button-height"], "round(up, 1.5rem, 4px)");
    const icon = rule(":where(.kit-card) .btn.kit-icon-button, :where(.kit-settings-card-footer) .btn.kit-icon-button:not(:where(.input-group > *))");
    assert.deepEqual([icon.width, icon["min-height"]], ["var(--kit-card-button-height)", "var(--kit-card-button-height)"]);
    assert.equal(rule(".kit-card-route .form-select")["min-height"], "round(up, 1.625rem, 4px)");
    assert.equal(rule(".kit-card-route .form-control-sm")["min-height"], "round(up, 1.95rem, 4px)");
    assert.equal(rule(".kit-bulk-bar .kit-bulk-target, .kit-bulk-actions .btn")["min-height"], "round(up, 1.95rem, 4px)");
    assert.deepEqual(rule(".kit-progress-paused"), { opacity: "0.45" });
    assert.deepEqual(rule(".kit-progress-paused.kit-progress-unknown .progress-bar"), { width: "100%", opacity: "var(--opacity-disabled)", animation: "none" });
});

test("the update dot breathes slowly: a little fainter and smaller at the middle of a breath, timed by the ambient token", () => {
    const { rules } = rulesOf(KIT_AT_RULES["@keyframes kit-dot-breathe"]);
    assert.deepEqual(rules.map((r) => [r.selector, r.declarations.opacity, r.declarations.transform]), [
        ["0%, 100%", "1", "scale(1)"],
        ["50%", "0.45", "scale(0.8)"],
    ]);
    assert.equal(rule(".update-dot").animation, "kit-dot-breathe calc(var(--dur-ambient) * 1.75) var(--ease-state) infinite");
});

test("a ticked checkbox draws its tick, short stroke then long, timed by a token; unticking keeps its spring", () => {
    const { rules } = rulesOf(KIT_AT_RULES["@keyframes kit-tick-draw"]);
    assert.deepEqual(rules.map((r) => [r.selector, r.declarations["clip-path"]]), [
        ["0%", "inset(75% 100% 0 0)"],     // nothing
        ["40%", "inset(75% 0 0 0)"],       // the short stroke, drawn to the corner
        ["100%", "inset(0 0 0 0)"],        // then the long one, up
    ]);
    const drawing = rule('.form-check-input[type="checkbox"]:not([role="switch"])[data-kit-tick="draw"]:checked:not(:indeterminate)::after');
    assert.equal(drawing.animation, "kit-tick-draw var(--dur-default) var(--ease-standard) both");
    assert.equal(drawing.transition, "none");
    // Unticking isn't drawn: the tick shrinks away on the spring.
    assert.equal(rule('.form-check-input[type="checkbox"]:not([role="switch"])::after').transition.split(",")[0], "scale var(--dur-state) var(--ease-spring)");
});

test("the rail's active item is drawn in the accent's text shade, never its fill (every app's fill is under 3:1 on the rail in one theme)", () => {
    const active = rule(".nav-rail .nav-item.active");
    assert.equal(active.color, "var(--accent-text)");
    assert.equal(active["border-color"], "var(--accent-text)");
    assert.equal(active["background-color"], "rgba(var(--accent-rgb), var(--wash-active-fill))");
    for (const { selector, declarations } of KIT_RULES.filter((r) => r.selector.includes(".nav-rail"))) {
        for (const [name, value] of Object.entries(declarations)) {
            assert.doesNotMatch(value, /var\(--accent\)/, `${selector} { ${name} } uses the fill`);
        }
    }
});

test("a collapsed rail fades its labels as the rail closes, never removing them, so each item keeps its name and nothing jumps", () => {
    assert.deepEqual(rule(".nav-rail.collapsed .nav-label"), { opacity: "0" });
    assert.equal(rule(".nav-rail .nav-label").transition, "opacity var(--dur-state) var(--ease-state)");
    // The narrowing item clips the label, rather than the label changing its layout.
    const item = rule(".nav-rail .nav-item, .nav-rail .nav-collapse");
    assert.equal(item.overflow, "hidden");
    assert.equal(item["white-space"], "nowrap");
    for (const { selector, declarations } of KIT_RULES.filter((r) => r.selector.includes("nav-label"))) {
        assert.notEqual(declarations.display, "none", selector);
        assert.notEqual(declarations.visibility, "hidden", selector);
        assert.ok(!["absolute", "fixed"].includes(declarations.position), `${selector} takes the label out of the flow`);
    }
    // Trimmed to its capitals, so they centre on the icon in any font.
    assert.equal(rule(".nav-rail .nav-label")["text-box"], "trim-both cap alphabetic");
    // Nothing about an item's layout changes when the rail collapses: only its width does.
    assert.deepEqual(KIT_RULES.filter((r) => /\.collapsed \.nav-(item|collapse)(,|$)/.test(r.selector)).map((r) => r.selector), []);
});

test("every focus ring the kit draws is a solid ring in the accent's text shade, and Bootstrap's glow is gone", () => {
    const ring = "var(--focus-ring-width) solid var(--accent-text)";
    // A toast's controls are the one exception (its close button, its action and the action's list): they're on
    // the toast's semantic fill, where the accent's text shade isn't made to hold, so their ring is the toast's
    // own text colour, which is AA on the fill.
    const onFill = new Set([".toast-close:focus-visible, .toast-action:focus-visible, .toast-detail:focus-visible"]);
    // Not a focus ring: a list box's line while files are dragged over it, dashed as the drop zone's border is.
    const lit = ".kit-list-box.kit-drop-area.drag-over, .kit-drop-area.drag-over .kit-list-box";
    assert.equal(rule(lit).outline, `2px dashed ${rule(".kit-drop-area.drag-over .kit-drop-zone")["border-color"]}`);
    const rings = KIT_RULES.filter((r) => Object.hasOwn(r.declarations, "outline") && !["none", "0"].includes(r.declarations.outline) && r.selector !== lit);
    assert.ok(rings.length >= 3);
    for (const { selector, declarations } of rings) {
        assert.equal(declarations.outline, onFill.has(selector) ? "var(--focus-ring-width) solid currentColor" : ring, selector);
    }
    assert.deepEqual(rings.filter((r) => onFill.has(r.selector)).map((r) => r.selector), [...onFill]);
    const focus = rule(":focus-visible, .btn:focus-visible, .nav-link:focus-visible, .form-check-input:focus-visible, .form-range:focus-visible");
    assert.equal(focus["box-shadow"], "none");
    assert.equal(rule(".btn")["--bs-btn-focus-box-shadow"], "none");
    assert.equal(rule(".btn-close")["--bs-btn-close-focus-shadow"], "none");
    assert.equal(rule(".form-control:focus, .form-select:focus")["box-shadow"], "none");
    // Nothing that can take focus goes without a ring, but a bar item's panel itself: it takes the focus as it opens,
    // so a screen reader reads its name, and Tab goes on to its controls, which have theirs; and a settings card's
    // chevron, whose ring is round the header bar it presses.
    assert.deepEqual(KIT_RULES.filter((r) => r.declarations.outline === "none" || r.declarations.outline === "0").map((r) => r.selector), [".kit-statusbar-panel:focus", ".kit-settings-card-toggle:focus-visible", ".kit-list-box:has(> .kit-drop-zone:not([hidden]))"]);
    assert.equal(rule(".kit-settings-card-head:has(> .kit-settings-card-toggle:focus-visible)").outline, ring);
});

test("every range's knob is the accent's fill, its hover shade while pressed, with no glow; Bootstrap's grey when disabled", () => {
    assert.equal(rule(".form-range::-webkit-slider-thumb")["background-color"], "var(--accent)");
    assert.deepEqual(rule(".form-range::-webkit-slider-thumb:active"), { "background-color": "var(--accent-hover)" });
    assert.deepEqual(rule(".form-range:focus::-webkit-slider-thumb"), { "box-shadow": "none" });
    // Bootstrap's disabled knob outranks the bridge's, and the stepped slider sets no knob colour of its own but that.
    const knobs = KIT_RULES.filter((r) => r.selector.includes("slider-thumb") && Object.hasOwn(r.declarations, "background-color"));
    assert.deepEqual(knobs.map((r) => r.selector).filter((s) => s.includes("kit-step")), [
        ".kit-step-slider:has(.form-range:disabled) :is(.kit-step-fill, .kit-step-node.on .kit-step-dot), .kit-step-slider .form-range:disabled::-webkit-slider-thumb",
    ]);
});

test("checked boxes and switches fill with the accent, and unchecked ones are outlined in the secondary text colour", () => {
    assert.deepEqual(rule('.form-check-input:checked, .form-check-input[type="checkbox"]:indeterminate'), {
        "background-color": "var(--accent)",
        "border-color": "var(--accent)",
    });
    assert.equal(rule(".form-check-input")["border-color"], "var(--bs-secondary-color)");
    // The switch's knob: the secondary text colour when off, the fill's text colour when on.
    assert.equal(rule(".form-switch .form-check-input::before")["background-color"], "var(--bs-secondary-color)");
    assert.equal(rule(".form-switch .form-check-input:checked::before")["background-color"], "var(--accent-contrast)");
    // The tick, in the fill's text colour.
    assert.equal(rule('.form-check-input[type="checkbox"]:not([role="switch"])::after').border, "solid var(--accent-contrast)");
});

test("the tick and the knob are drawn by the kit, spring into place, and are timed by the tokens that reduced motion takes to zero", () => {
    // Bootstrap's images, which can't move, are gone.
    assert.equal(rule('.form-check-input[type="checkbox"]:not([role="switch"])')["background-image"], "none");
    assert.equal(rule(".form-switch .form-check-input")["background-image"], "none");
    const tick = rule('.form-check-input[type="checkbox"]:not([role="switch"])::after');
    const shown = rule('.form-check-input[type="checkbox"]:not([role="switch"]):checked::after, .form-check-input[type="checkbox"]:not([role="switch"]):indeterminate::after');
    assert.deepEqual([tick.scale, shown.scale], ["0", "1"]);
    for (const { transition } of [tick, shown]) assert.match(transition, /^scale var\(--dur-state\) var\(--ease-spring\),/);
    // Emptied, it keeps its shape until it has shrunk away.
    for (const part of ["rotate", "translate", "width"]) assert.ok(tick.transition.includes(`${part} var(--dur-state) step-end`), part);
    assert.match(rule(".form-switch .form-check-input::before").transition, /^transform var\(--dur-state\) var\(--ease-spring\)/);
    // Every animated control is timed by a --dur-* token, never a literal.
    for (const { selector, declarations } of KIT_RULES.filter((r) => r.selector.includes("form-check-input"))) {
        if (declarations.transition) assert.doesNotMatch(declarations.transition.replace(/var\(--dur-[a-z]+\)/g, ""), /\d(ms|s)/, selector);
    }
});

test("a switch's background and border fade by the state token, in a rule that outranks Bootstrap's own transition for a switch", () => {
    assert.equal(rule(".form-switch .form-check-input").transition.replace(/\s+/g, " "), "background-color var(--dur-state) var(--ease-standard), border-color var(--dur-state) var(--ease-standard)");
});

test("under forced colours, checkboxes and switches take the contrast theme's own colours", () => {
    const { rules } = rulesOf(KIT_AT_RULES[FORCED_COLOURS]);
    assert.deepEqual(rules.filter((r) => r.selector.includes("form-check-input")), [
        {
            selector: ".form-check-input[type]",
            declarations: {
                "--bs-secondary-color": "ButtonText", "--bs-form-check-bg": "ButtonFace",
                "--accent": "Highlight", "--accent-contrast": "HighlightText", "--accent-text": "Highlight", "forced-color-adjust": "none",
            },
        },
        {
            selector: ".form-check-input[type]:disabled",
            declarations: { "--bs-secondary-color": "GrayText", "--accent": "GrayText", "--accent-contrast": "Canvas", opacity: "1" },
        },
    ]);
});

test("a settings card's settings slide by the state token: hidden once shut, shown from the start of opening, and cut off only while they slide", () => {
    const flat = (value) => value.replace(/\s+/g, " ");
    const slide = rule(".kit-settings-card-slide");
    assert.equal(slide["grid-template-rows"], "0fr");
    assert.equal(flat(slide.transition), "grid-template-rows var(--dur-state) var(--ease-standard), margin-top var(--dur-state) var(--ease-standard)");
    // Closed, the margin takes back exactly the card's gap.
    assert.equal(slide["margin-top"], `-${rule(".kit-settings-card").gap}`);
    assert.deepEqual(rule(".kit-settings-card.open > .kit-settings-card-slide"), { "grid-template-rows": "1fr", "margin-top": "0" });
    assert.deepEqual(rule(".kit-settings-card-clip"), {
        "min-height": "0", "overflow-y": "clip", visibility: "hidden", transition: "visibility var(--dur-state)",
    });
    assert.deepEqual(rule(".kit-settings-card.open > .kit-settings-card-slide > .kit-settings-card-clip"), {
        "overflow-y": "visible", visibility: "visible", transition: "overflow-y var(--dur-state) step-end allow-discrete",
    });
});

test("the Settings tabs sit on a thin line, with a bar in the accent's fill that moves by transition", () => {
    assert.equal(rule(".settings-tabs")["border-bottom"], "1px solid var(--bs-border-color)");
    const bar = rule(".settings-tab-indicator");
    assert.equal(bar["background-color"], "var(--accent)");
    assert.equal(bar.width, "var(--indicator-width, 0)");
    assert.equal(bar.transform, "translateX(var(--indicator-x, 0))");
    assert.equal(bar.transition.replace(/\s+/g, " "), "transform var(--dur-default) var(--ease-standard), width var(--dur-default) var(--ease-standard)");
});

test("a dialog's title sits 1rem above its content, half of it the header's and half the body's, in prompts and forms alike", () => {
    assert.equal(rule(".kit-dialog-header").padding, "1rem 1rem 0.5rem");
    assert.equal(rule(".kit-dialog-body").padding, "0.5rem 1rem 1rem");
    // No other rule sets them apart for one kind of dialog.
    const padded = KIT_RULES.filter((r) => /kit-dialog-(header|body)/.test(r.selector) && Object.keys(r.declarations).some((name) => name.startsWith("padding")));
    assert.deepEqual(padded.map((r) => r.selector), [".kit-dialog-header", ".kit-dialog-body"]);
});

test("a form dialog is a prompt's dialog with its rows apart, and the house's help line keeps its height", () => {
    assert.deepEqual(rule(".kit-form-dialog .kit-dialog-body"), { display: "flex", "flex-direction": "column", gap: "0.75rem" });
    assert.deepEqual(rule(".form-text.reserved"), { "min-height": "1.5em" });
});

test("the scrollbar's thumb is each theme's text colour, at half and at 0.7 hovered, set on every theme's root", () => {
    assert.deepEqual(rule(":root, [data-bs-theme]"), THEME_TOKENS);
});

test("every scrollbar is thin, its thumb the token's on a track that isn't drawn, with no arrow buttons", () => {
    const thickness = "calc(var(--scrollbar-width) + var(--scrollbar-gap))";
    assert.deepEqual(rule("::-webkit-scrollbar"), { width: thickness, height: thickness, "background-color": "transparent" });
    assert.deepEqual(rule("::-webkit-scrollbar-thumb"), {
        "--round": "calc(var(--scrollbar-width) / 2)",
        "--round-gap": "calc(var(--scrollbar-gap) + var(--round))",
        border: "0 solid transparent",
        "background-color": "var(--scrollbar-thumb)",
        "background-clip": "padding-box",
    });
    assert.deepEqual(rule("::-webkit-scrollbar-thumb:hover"), { "background-color": "var(--scrollbar-thumb-hover)" });
    assert.deepEqual(rule("::-webkit-scrollbar-corner"), { "background-color": "transparent" });
    // No rule draws an arrow button: Chromium draws none unless one is styled.
    assert.deepEqual(KIT_RULES.filter((r) => r.selector.includes("scrollbar-button")).map((r) => r.selector), []);
    // The standard properties are never set: Chromium ignores ::-webkit-scrollbar wherever either is, and its
    // scrollbar-width: thin still draws an arrow button at each end.
    for (const { selector, declarations } of KIT_RULES) {
        for (const name of ["scrollbar-width", "scrollbar-color", "scrollbar-gutter"]) assert.ok(!Object.hasOwn(declarations, name), `"${selector}" sets ${name}`);
    }
});

test("every scrollbar keeps a gap on its content's side, inside the bar, and its thumb's ends stay round", () => {
    assert.deepEqual(rule("::-webkit-scrollbar-thumb:vertical"), {
        "border-left-width": "var(--scrollbar-gap)",
        "border-radius": "var(--round-gap) var(--round) var(--round) var(--round-gap) / var(--round)",
    });
    assert.deepEqual(rule("::-webkit-scrollbar-thumb:horizontal"), {
        "border-top-width": "var(--scrollbar-gap)",
        "border-radius": "var(--round) / var(--round-gap) var(--round-gap) var(--round) var(--round)",
    });
});

test("in a box with rounded corners, the thumb is as clear of the edge at its side as at its ends, with 8px or more to the content", () => {
    const boxes = ":is(.kit-dialog, .kit-list-box, .kit-menu, .toast-detail)";
    assert.deepEqual(rule(`${boxes}::-webkit-scrollbar`), { width: "calc(var(--kit-scroll-gap) + var(--scrollbar-width) + var(--kit-scroll-inset))" });
    assert.deepEqual(rule(`${boxes}::-webkit-scrollbar-track`), { "margin-block": "var(--kit-scroll-inset)" });
    assert.equal(rule(`${boxes}::-webkit-scrollbar-thumb:vertical`)["border-width"], "0 var(--kit-scroll-inset) 0 var(--kit-scroll-gap)");
    // Each sets both, so one inside another never has the outer one's.
    const set = [".kit-dialog", ".kit-list-box", ".kit-menu", ".toast-detail"].map((box) => [rule(box)["--kit-scroll-inset"], rule(box)["--kit-scroll-gap"]]);
    assert.deepEqual(set, [["4px", "0px"], ["4px", "0px"], ["2px", "4px"], ["2px", "0px"]]);
});

test("under forced colours the scrollbar's thumb keeps its gap clear, in the contrast theme's text colour, hovered too", () => {
    const { rules, atRules } = rulesOf(KIT_AT_RULES[FORCED_COLOURS]);
    assert.deepEqual(atRules, {});
    assert.deepEqual(rules.filter((r) => r.selector.includes("scrollbar")), [{
        selector: "::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover",
        declarations: { "forced-color-adjust": "none", "background-color": "CanvasText" },
    }]);
});

test("the Update tab's cards fill the pane: nothing on a Settings tab caps its width but the channel's select, and the download's bar is as long", () => {
    assert.deepEqual(rule(".update-tab"), { display: "flex", "flex-direction": "column", gap: "1rem" });
    const capped = KIT_RULES.filter((r) => /settings|update|credits/.test(r.selector) && Object.hasOwn(r.declarations, "max-width"));
    assert.deepEqual(capped.map((r) => [r.selector, r.declarations["max-width"]]), [[".update-progress", "100%"], [".update-channel", "16rem"]]);
    // One length, and never past the card in a narrow window.
    assert.equal(rule(".update-progress").width, "16rem");
});
