# Page Components

The page library's parts: icons, toasts, prompts, form dialogs, the parts of a section of files, cards and the status line, the card grid and its bulk bar, busy buttons, the switch, mixed fields, the settings card, the menu button, the stepped slider, the key guard, the house's wording for numbers, and its copy rules.

[All the docs](README.md)

## Icons

A Material icon (`<span class="material-icons-round" aria-hidden="true">settings</span>`) can't be selected or
copied, in the kit's parts or an app's own HTML, while the text around it still can. `kit.css` does it for the
class, so an app needs no CSS of its own.

An icon beside text is level with the middle of its capitals. In a plain line box it isn't: most fonts leave more
room above the capitals than below the baseline, so a centred icon looks up to 1.25px too high. The kit's own parts,
and Bootstrap's checkbox and switch labels, do this already. For the app's own:

- **A button's label goes in a `<span>`** after its icon. Text on its own can't be styled, so it stays as it was.
- **Any other text beside an icon** takes the class `kit-beside-icon`, in a row that centres its items. The icon is then
  centred on the whole text, however many lines it's on.

```html
<button type="button" class="btn btn-sm btn-secondary d-inline-flex align-items-center gap-1">
    <span class="material-icons-round" aria-hidden="true">add</span><span>Add Files</span>
</button>
```

An icon-only button takes `kit-icon-button` beside `btn`: it's square, as tall as the buttons next to it, with its icon
in the middle. It works with `btn-sm`, in an input group and in the kit's cards. Name it with an `aria-label` and a
`title`.

```html
<button type="button" class="btn btn-sm btn-outline-secondary kit-icon-button" title="Move Up" aria-label="Move Up">
    <span class="material-icons-round" aria-hidden="true">arrow_upward</span>
</button>
```

> [!WARNING]
> Never put `kit-beside-icon` on the icon. It moves the glyph and leaves its box where it was, so a check that
> measures boxes misses it.

Text that wraps avoids leaving one word alone on its last line: `kit.css` sets `text-wrap-style: pretty` on the page, so
an app's own text has it too. Text boxes don't, as their lines would move while someone types. A toast's
button may still sit alone on its last line.

## Toasts

`kit.ui.toast(message, { type, timeout, action })` shows something the person should know but not answer, under
the header: `type` is `"info"` (the default), `"success"`, `"warning"` or `"danger"`, each filled with its colour
and text that holds AA on it, with its glyph and a `Dismiss` button. It closes itself after `--timing-toast`
(4.5 s), or `timeout` ms (`0` keeps it until it's dismissed), and returns `{ element, close() }`. The message
is text, never markup. The host is a polite live region; a danger toast is `role="alert"`. It slides in and
out over `--dur-state`, at once under reduced motion.

An `action` puts a button in the message that shows a list under it, and `Hide` hides it again, for a toast
with more to say than a sentence (the files a drop skipped, and why):

```js
kit.ui.toast("Added 12 files, skipped 2.", {
    type: "warning",
    action: { label: "Show Them", items: () => skipped.map((s) => ({ name: s.file, note: "not a supported format" })) },
});
```

`items()` is called once, when the button is first pressed, and returns the rows: text, or `{ name, note }`,
shown as the name in bold (the one part that can be selected and copied) and ` — note`. The list shows the
first 50 and then says how many more there are. It scrolls past 12rem and takes the keyboard's focus to
scroll. The button has `aria-expanded`, and the list isn't read out as it opens. A toast with an action stays
until it's dismissed, unless it's given a `timeout`.

Toasts show over an open prompt or form dialog too, in the same place, and can be pressed and read out there. The kit
moves the host into the dialog once it has opened, and back as it starts to close. A toast that's already showing
stays as it is, and isn't read out twice. One that comes while a dialog is opening or closing, or just before, shows once
that's done, and its time starts then.

## Prompts

`kit.ui.confirm(options)` asks a question only the person can answer, in a modal over the page, and resolves
with the answer. It's drawn as Dropgate's Upload Security Warning, a Bootstrap centred modal, is: the glyph
beside the title (in a warning's or a danger's colour for those), the body in the page's text, an optional
`detail` under it in small grey text, Cancel a filled grey button, and Bootstrap's spacing but for half the gap
under the title (`1rem`), sliding down into place. It's a native modal `<dialog>` (`role="alertdialog"`), so it needs no Bootstrap script: the page behind can't be reached while it's open, Tab stays inside it,
and the focus goes back to what had it once it closes. Prompts are asked one at a time, with the form dialogs below: one asked while
another shows waits until that one is answered. Everything in it is text, never markup.

```js
const ok = await kit.ui.confirm({
    title: "Large Frame Export",                // Title Case
    body: `This writes about ${n} images.`,
    detail: "Narrow the range if that's more than you meant.",   // optional
    confirmLabel: "Write Them",                 // "Confirm" if not given; cancelLabel is "Cancel"
    variant: "warning",                         // the confirm button's: "primary" if not given
    icon: "burst_mode",                         // "help_outline" if not given
});
```

It resolves `true` on the confirm button, and `false` every other way out: Cancel (first, on the left, `btn-secondary`),
Escape, the backdrop or the close button. The focus starts on the confirm button, or on Cancel when the
variant is `warning` or `danger`.

**The batch form** is for a question asked of each item in a batch, as when an output already exists:

```js
const { choice, all } = await kit.ui.confirm({
    title: "File Already Exists",
    body: `${name} already exists.`,
    choices: [
        { value: "cancelAll", label: "Cancel All" },
        { value: "skip", label: "Skip This File" },
        { value: "overwrite", label: "Overwrite" },
        { value: "unique", label: "Save as New" },
    ],
    cancel: "cancelAll",        // what Escape, the backdrop and the close button answer: the first choice if not given
    defaultChoice: "unique",    // takes the focus, as btn-primary: the last choice if not given
    applyToAll: true,           // an "Apply to All Remaining" checkbox, or its label as text
});
```

It resolves `{ choice, all }`: the value of the choice made, and whether the box was ticked (it starts
unticked each time). Each choice is `btn-secondary` unless it names its `variant` (`primary`,
`secondary`, `success`, `warning`, `danger`, `outline-secondary` or `outline-danger`). What the answers mean
for the batch, such as a Cancel All ending the prompts still to come, is the app's. A mistake in the options
throws before anything shows.

A prompt's text can't be selected, and leaves the page once the prompt has closed.

## Form Dialogs

`kit.ui.dialog(options)` is a small form in the same modal as a prompt, for an app's own options: Advanced
Options on an upload, Add Server. The kit draws the title, the buttons and the way out; the body is the app's own
elements.

```js
const lifetime = formRow("advanced-lifetime", "File lifetime", lifetimeGroup);   // the app's own form rows
const downloads = formRow("advanced-downloads", "Max downloads", downloadsField);

const dialog = kit.ui.dialog({
    title: "Advanced Options",                  // Title Case
    icon: "tune",                               // its Material Icons Round glyph
    body: [nameLine, lifetime, downloads],      // an element, or a list of them
    actions: [
        { label: "Cancel", value: false, cancel: true },
        { label: "Apply", value: true, variant: "primary" },
    ],
});
dialog.action(true).disabled = !valid;          // Apply off while a value is outside the server's limits
if (await dialog.closed) apply();
```

- **It's drawn and animated as a prompt is**, from the same rules (`.kit-dialog`): the glyph beside the title, the
  close button, the same spacing, sliding down into place, with the body's rows `0.75rem` apart. It's a native
  modal `<dialog>` named by its title, so the page behind can't be reached and Tab stays inside it. It's in the page
  only while it shows: `element` is the `<dialog>`.
- **The actions** are its buttons, left to right, each `{ label, value, variant }`: `btn-secondary` unless it names its
  `variant` (`primary`, `secondary`, `success`, `warning`, `danger`, `outline-secondary` or `outline-danger`). At
  most one is `primary`, and at most one is the `cancel: true` action. Their values are any value but `undefined`,
  each different.
- **A required field** is one in the body with HTML's `required`. While one is empty, the primary button is off and
  Enter does nothing. The kit does this by itself, from the moment the form opens:
  - **Empty** means no text, only spaces, nothing chosen in a select or a group of radio buttons, or a box not ticked.
    A wrong value isn't empty: the app says what's wrong with it. Nor is `"(Mixed)"` (`kit.ui.mixedField()`) or a
    half-ticked box.
  - It follows typing, a value set by the app's code, and a field added, hidden, disabled or made required while the
    form is open, by the next frame. To press or focus the button straight after filling in a field from code, get it
    from `dialog.action(value)` again, which looks at once.
  - A disabled field doesn't count, nor does one that isn't shown. A read-only one does, such as a folder chosen with
    a Browse button, and so does one in a closed settings card or `<details>`. To hide a row inside a settings card,
    use `hidden`, `d-none` or `invisible`.
  - **The button's `disabled` stays the app's.** The button is on only when the app hasn't turned it off and no required
    field is empty, so the app checks only for wrong values. Reading `disabled` gives only what the app set; use
    `button.matches(":disabled")` to know whether it can be pressed.
  - A screen reader says that the field is required. Nothing on screen marks it.
- **The ways out:** a button gives its value; Escape and the close button give the cancel action's value, or `false`
  with none. **A click on the backdrop does nothing**: what was typed is never thrown away by a stray click. `closed`
  resolves with the value, once it has faded out. If the app takes `element` out of the page itself, that's a
  cancel too.
- **Enter in a field** (a text, number or other one-line input) presses the primary button, unless it's off.
  Enter in a text area is a new line, and on a button it presses that button.
- **The focus** starts on the first field that can take it (a hidden row or a disabled field is passed over); with
  none, on the primary button, or, while that's disabled, on the last button that isn't. It goes back to what had it
  once the form closes.
- **`action(value)`** is that action's button, for the app to turn on and off (Apply while a field is invalid), or to
  listen to. **`close(value)`** closes it from the app, faded out like a button press, with that value.
- **A button that leaves it open:** an action with `close: false` doesn't close the form when it's pressed (or when
  Enter presses it). The app listens to it and calls `close(value)` once its work is done, as Add Server's Check does:
  it checks the address, says what it found, and turns into Add Server. The address is required, so there's always one
  to check.

  ```js
  address.required = true;                       // Check is off until there's an address
  const check = dialog.action("check");          // { label: "Check", value: "check", variant: "primary", close: false }
  check.addEventListener("click", async () => {
      const restore = kit.ui.busy(check, "Checking…");
      const found = await checkServer(address.value).finally(restore);
      if (found) dialog.close(found);
  });
  ```

- **Room for a picture:** `wide: true` makes the dialog 960px wide, or as wide as the window allows. Where the width goes
  by the picture's shape, set `--dialog-width` on `element` in the app's CSS. The dialog stays between 560px and the
  window's width, whatever it's set to:

  ```css
  /* As wide as a 16:9 picture can be with 250px of controls and buttons under it. */
  .frame-dialog { --dialog-width: calc((100vh - 250px) * 16 / 9 + 2rem); }
  ```

- **`focus`** is what the focus starts on instead of the first field: an element in the body, or a function returning one
  of the dialog's, such as `() => dialog.action("check")`. If it can't take the focus as the dialog opens (it's
  hidden or disabled), the focus starts where it would have.
- **`note`** is a short line at the left of the buttons, level with them. It wraps to two even lines in a narrow dialog.
  `dialog.note.set(text, { wrong: true })` changes it, in `text-danger-emphasis` while something is wrong, and a screen
  reader reads the change. Give `""` to start with it empty. `dialog.note.element` is the line, whose `id` a field can
  name in `aria-describedby`.
- **Its text can't be selected**, bar what's in its fields. Chromium turns selection back on inside a modal dialog
  whatever the page's own CSS says, so the kit turns it off again. Put `kit-selectable` on anything worth copying,
  such as a path or an error.
- **One at a time, with the prompts:** a form opened while a prompt or another form shows waits its turn, and a
  prompt asked while a form shows waits for it, either way round. A form closed by the app before its turn never
  shows; its `closed` resolves at once.
- A mistake in the options, in `action()`'s value, or a `close()` without a value throws.

**The house's form row** is the label, the control, then a help line under it that keeps its height
(`.form-text.reserved`, which the kit's CSS gives `min-height: 1.5em`), so nothing below it jumps as its text comes
and goes. Every `.form-text` wraps at a reading measure (`max-width: 75ch`), while its field fills the row. The help line describes the control (`aria-describedby`), says what's allowed, and says what's wrong, in
`text-danger-emphasis`, while it is:

```js
function formRow(id, label, control) {
    const row = document.createElement("div");
    const labelElement = document.createElement("label");
    labelElement.className = "form-label";
    labelElement.htmlFor = id;
    labelElement.textContent = label;
    const help = document.createElement("div");
    help.className = "form-text reserved";
    help.id = `${id}-help`;
    control.id = id;                          // a group's input takes the id instead
    control.setAttribute("aria-describedby", help.id);
    row.append(labelElement, control, help);
    return row;
}
```

The words follow the copy rules below: "Too long: The server keeps files up to 30 days." A switch in a form is
`kit.ui.switchField()`, whose help line already says what each state does.

## A Section of Files

The parts of a section that works through a list of files, each built with `createElement` and optional:

```js
// Files dropped anywhere in the section, and the house drop zone for when it's empty.
const { zone } = kit.ui.dropZone($("convert-view"), {
    onPaths: (paths) => addFiles(paths),
    icon: "swap_horiz",
    label: "Drag & Drop Files or Folders Here",   // Title Case
    onBrowse: () => browseFiles(),                // the box and its Select Files button (browseLabel)
});
$("empty-state").append(zone);

const bar = kit.ui.progress({ label: file.name, thin: true });   // one item's, 4px; a batch's is 6px
bar.set(42);        // a percent
bar.set(null);      // not known: a bar slides across, never a frozen 0%

const actions = kit.ui.actionBar({
    run:   { label: "Convert", onClick: convert },
    abort: { onClick: cancelAll },               // "Cancel"
    clear: { onClick: clearAll },                // "Clear All"; leave it out for none
    progressLabel: "Converting",
});
actions.update({ summary: "3 files queued", detail: "Ready to convert", percent: 0, running: false, canRun: true, canClear: true });
actions.update({ runLabel: "Convert 2 Selected" });   // the primary action's words, as what it runs changes
```

- **`kit.ui.dropZone(area, options)`** takes files dropped anywhere in `area`. Each file's path comes from
  `kitAPI.getPathForFile()`, one `File` at a time (a `FileList` can't cross the bridge); a file that isn't on disk
  is left out, and `onPaths` is called only with paths. While files are over the area it has the class
  `drag-over`, which stays on as they cross from one child to another. A list box lights then (below). A drop
  anywhere else in the page opens nothing, where the window would otherwise navigate to the file. With `icon`,
  `label` and `onBrowse`, it also builds `zone`, the dashed box: the glyph, the label, "or" and a `Select Files`
  button. The whole box browses, bar its button, and it's lit while files are over the area. The app puts `zone` where it goes, and hides it with `zone.hidden` once there are files.
- **`.kit-list-box`** is the box the section's files are in, cards or rows. Put it on your own element, straight in the
  section, with anything else above or below it. It takes the height that's left and scrolls inside, so the rest stays
  put. While files are dragged over it, or over the area it's in, its border is dashed in the accent, and nothing
  moves. With `zone` straight in it and showing, the zone takes its place. In a window too short for it, the whole
  section scrolls. Inside a layout of your own, such as beside a side panel, the section and each element down to the
  box pass the height on: `display: flex; flex: 1 1 auto; min-height: 0`, as a column where things are stacked.

  ```html
  <div id="convert-view">
      <!-- the bulk bar -->
      <div id="convert-box" class="kit-list-box"><!-- zone --><div id="cards"></div></div>
      <!-- the action bar -->
  </div>
  ```
- **`kit.ui.progress({ label, thin })`** is Bootstrap's `.progress` in the accent, `role="progressbar"`, named by
  `label`. `set(null)` takes the value away and slides a 40% bar across; under reduced motion that bar is full,
  faded and still. `set(percent, { paused: true })` is paused work: the bar keeps its value (and `aria-valuenow`),
  faded to 0.45 and still; a paused bar whose amount isn't known doesn't slide, it's full and faded. The next
  `set()` without `paused` brings it back.
- **`kit.ui.actionBar(options)`** is the bar under a list: a status line (a live region; `summary` on the left,
  `detail` on the right), the batch's progress, then `Clear All` and the primary action. The primary action
  and its abort share one place, so only one is ever there: `update({ running: true })` swaps `Convert` for
  `Cancel`, and the keyboard's focus moves with it. `update({ runLabel })` changes the primary action's words
  in place, so it says what it will run: the verb, the count, then "Selected" with items selected
  (`Convert 3 Selected`, `Upload 1 Selected`), the bare verb with none. A label that isn't text throws, and
  nothing in that `update()` changes. `size: "sm"` makes its buttons small. The `detail` is
  the app's text: a count of each state, in bullets and Title Case as the house's copy rules have it
  ("1 Paused · 2 Ready"); the `summary` is Title Case too ("3 Uploads"). However narrow the window, no word
  runs under a button: the buttons go under the status line when it would be narrower than 12rem, `detail`
  goes under `summary` when they don't fit side by side, and either is cut short with an ellipsis only when it
  alone is too wide, its whole text then its tooltip.

## Cards

`kit.ui.card()` is one piece of work in a list: a file to convert, a transfer. The app keeps the state and draws
it with `update()`, as it does the action bar:

```js
const select = document.createElement("select");          // the app's own control, with its own name
select.className = "form-select form-select-sm";
select.setAttribute("aria-label", "Upload to");

const card = kit.ui.card({
    icon: "upload_file",                // the kind's glyph, aria-hidden
    name: "site-backup.tar",            // never recased; its title, and the names below
    onConfigure: () => openAdvanced(),  // Advanced Options (tune); leave it out for none
    onRemove: () => removeIt(),         // Remove (close), named "Remove site-backup.tar"; leave it out for none
    route: { label: "To", control: select },   // or { from: "MP4", control }: "MP4 →"; leave it out for none
                                        // control: [select, menu.element] puts several side by side
    onPick: (event, { box }) => pick(event, box),   // a click on the card, or its box
});
list.append(card.element);

card.update({
    meta: "3.1 GB",
    settings: "3 Days · 10 Downloads",  // or { text, tone: "warning" }
    status: { text: "Paused. Kept until 14:32.", tone: "warning" },
    percent: 35, paused: true,          // the thin bar; null is "not known"; leave percent out for no bar
    actions: [
        { label: "Resume", variant: "outline-secondary", onClick: (button) => resume(button) },
        { label: "Cancel", variant: "outline-danger", onClick: () => cancel() },
        // { label: "Upload", variant: "primary", disabled: true, onClick }: shown, but it can't be pressed yet
    ],
    rows: [linkRow],                    // the app's own elements, under the bar
    locked: true,                       // Advanced Options, the route's control and Remove are disabled
    canRemove: true,                    // but Remove isn't: it follows locked unless given
});
```

- **The head:** a selection box named `Select <name>`, the kind's glyph, the name (cut off with an ellipsis, the
  whole name its title), then Advanced Options and Remove when they're given. The card is a group named by its
  name.
- **Under it, in order:** the meta line (secondary text), the settings line (what has been set on it, in the
  accent's text shade, or `tone: "warning"`), the route (an uppercase label such as "To", or "MP4 →", then the
  app's control, which the card disables while it's `locked`), the status line, the thin bar, the app's `rows`,
  and the card's buttons. Each line is one line, cut off with an ellipsis, its whole text the title. A
  `form-select` as the route's control is fitted to the card: a long option is cut off short of its arrow, and the
  label (or "MP4 →") sits on the line of its text.
- **Several controls in the route:** give `control` a list, such as a select and a menu button (below). The first,
  and any select or text field, share the room. All are as tall as each other. A wrapper of the app's own works too. While the card is
  `locked`, every field and button in them is disabled. One the app disabled itself is still disabled after.
- **`update()` takes the whole state each time**: what's left out is drawn empty or hidden (no `meta` hides the
  meta line, no `status` the status line, no `percent` the bar, no `actions` the buttons; `locked` and `paused`
  are false, and `canRemove` follows `locked`). The exception is `name`, which, when given, renames the card, its
  box, its Remove and its bar.
  `route: false` hides the route. A mistake in the state throws before anything is drawn.
- **The status line** has a dot coloured by its `tone`: `ready` (the accent), `running` (the accent, pulsing; still
  under reduced motion, and its text in the accent's text shade), `warning`, `danger`, `success` and `muted`, each
  text in Bootstrap's colour for it, which holds AA in both themes. The words follow the house's copy rules:
  "Queued: Starts when one of the 3 running finishes.", "Uploaded · End-to-End Encrypted".
- **The buttons** are `btn-sm` in a `variant` (`outline-secondary` if not given: `primary`, `secondary`, `success`,
  `warning`, `danger`, `outline-secondary` or `outline-danger`). They're rebuilt only when their labels or variants
  change, so one isn't swapped out from under the pointer as the card ticks; each calls the `onClick` it was last
  given, with the button, so it can be made busy. `disabled: true` shows a button that can't be pressed yet (Upload
  on a card with nowhere to go); left out, it's enabled. A busy button stays busy through an update until it's
  restored. **Every button on a card is one size**, whatever its variant and
  while it's busy: 24px tall, `0.1rem 0.45rem` of padding, `0.72rem` text, a line height of 1.5 and a 1px border,
  set outright. It's taller with larger text. A Bootstrap button in the app's rows is the same size, and one in the
  route is as tall as the control beside it.
- **`locked` and `canRemove`:** `locked` is for a card whose work is under way: Advanced Options and the route's
  control are disabled, and so is Remove, unless `canRemove` says otherwise. A card waiting its turn, such as a
  queued upload, is locked but can still be taken off the list: `{ locked: true, canRemove: true }`.
- **Picking:** a click on the card, or on its box, calls `onPick(event, { box })`; a click on one of its controls
  (a button, a field, a select, a link) doesn't. With `onPick` the card washes in the accent when hovered. What a
  pick selects is the app's, or, in a card grid (below), the grid's: a card in a grid is made without `onPick`.
- **The outline buttons** (`outline-secondary`, `outline-danger`) are filled with the page's colour on a card, as
  its Remove is, so their text holds AA on a hovered or selected card's wash too.

`kit.ui.busy(button, label)` shows a button doing what it says, as a card's Pause does while it pauses: the button
is disabled, with Bootstrap's small spinner (`aria-hidden`, sized to the button's text so the button doesn't grow)
before a "[Doing it]…" label. It returns `restore()`, which puts the button's own label back, and the enabled state
it had; calling it twice does nothing more. A button already busy is refused. The kit's own buttons use it too:
Settings > Update's `Check for Updates` is "Checking…" while a check runs, and `Restart Now` "Restarting…".

```js
onClick: (button) => {
    const restore = kit.ui.busy(button, "Pausing…");
    pause().catch(() => restore());    // a card's buttons are rebuilt anyway once its state changes
}
```

## The Status Line

`kit.ui.statusLine({ text, tone, title })` is a card's status line on its own, for a state shown outside a card: a
Settings tab's, a bottom bar item's. A card builds its own line through it, so the two never drift.

```js
const line = kit.ui.statusLine({ text: "Connected", tone: "success", title: "Connected, through whichever adapter Windows chooses." });
pane.append(line.element);
line.set({ text: "Checking…", tone: "running" });       // the whole of it each time; the title is the text again
```

- `element` is a `span.kit-card-status.kit-tone-<tone>` holding `.kit-status-dot` and `.kit-status-text`, so it can
  sit in a button. The text is one line, cut off with an ellipsis; `title` is its tooltip, the text unless given.
- **The tones** are a card's: `ready`, `running` (pulsing; still under reduced motion), `warning`, `danger`,
  `success` and `muted`, as under Cards above. The words follow the copy rules below.
- A tone that isn't one of them, text that isn't text, or an option it doesn't take throws, from `set()` too,
  which leaves the line as it was.

## The Card Grid

`kit.ui.cardGrid(container, { view, onSelect })` lays out a list's cards and selects them, by the rules File
Converter's cards have always had:

```js
const grid = kit.ui.cardGrid($("job-grid"), {
    view: "convert",                         // the shell's view the grid is in: its keys work only there
    onSelect: (selection) => render(),       // told each time the selection changes, however it changed
});
const card = kit.ui.card({ icon: "movie", name: "clip.mp4", onRemove: () => grid.remove(card) });   // no onPick
grid.add(card);

grid.selection;                    // the cards selected, in their order on screen
grid.cards;                        // every card, in the order they were added
grid.select([card]);               // or one card; selectAll(), clear()
grid.remove(card);                 // and out of the selection with it

// Delete is the app's: only it knows when a card can go.
kit.keys.onKey((event) => {
    if (event.key === "Delete" && grid.selection.length > 0 && !converting) {
        event.preventDefault();
        removeJobs(grid.selection);
    }
}, { view: "convert" });
```

- **The layout:** as many columns of at least 272px as fit, `0.75rem` apart, the cards in the order they're added.
  A row's cards are as tall as its tallest, each with its buttons on its bottom edge.
  Where 272px doesn't fit, one column fills what there is.
  `container` is the app's element; the grid takes it over (`.kit-card-grid`), and one that's a grid already is refused.
- **A click:** a plain click selects that card alone, or, when it's one of several selected, keeps them all (so a
  group can be acted on without collapsing to one first). `Ctrl` (`Cmd` on a Mac) adds or takes away one card.
  `Shift` selects the range from the anchor (the last card clicked without `Shift`) to this one, replacing the
  selection; `Ctrl+Shift` adds the range to it. A card's box toggles just its card, whatever is held down, and is
  ticked while its card is selected. A click on one of a card's controls picks nothing, and a click on the grid's
  empty space clears the selection. A `Shift` click doesn't select the text between.
- **The keys,** through `kit.keys.onKey()` (never while someone types, under a modal, or while another view shows):
  `Ctrl+A` selects every card and `Escape` clears. Give `view` when the grid is in the shell; without it, they work
  in every view. **`Delete` is the app's**, as above.
- **The look:** a selected card has the accent's border and active wash (`.kit-card.selected`); hovered, its wash is
  stronger, so it never looks less selected than a card that's only hovered. In a grid, every card washes when
  hovered and shows the pointer.
- **`add(card)`** takes a card from `kit.ui.card()` made without `onPick` (the grid hears its picks) and not in a
  grid already. **`remove(card)`** takes it out of the page, the grid and the selection (if it was the anchor, the
  next `Shift` click is a plain one), and it can be added again. `select()` takes cards in the grid; its anchor is
  the first of them on screen. `onSelect` isn't told when nothing changed.
- **The rules on their own,** for a list that isn't cards: `kit.ui.cardGrid.resolveSelection(items, current,
  clicked, { ctrl, shift }, anchor)` returns `{ selection, anchor }` (a new `Set`), and
  `kit.ui.cardGrid.pruneSelection(selection, items)` drops what's no longer in the list.

## The Bulk Bar

`kit.ui.bulkBar(grid, { noun, target, actions })` is the bar over a grid that acts on its selection, or on every card
when none is selected (the scope):

```js
const scope = () => (grid.selection.length > 0 ? grid.selection : grid.cards);
const target = document.createElement("select");          // the app's own select, which the bar labels
target.className = "form-select form-select-sm";
target.addEventListener("change", () => setTarget(scope(), target.value));

const bar = kit.ui.bulkBar(grid, {
    noun: "file",                                         // or { one, many }: the box is "Select all files"
    target: {
        verb: "Convert",                                  // "Convert all to", or "Convert selected to"
        control: target,
        note: (scope, { all }) => (formatsFor(scope).length > 0 ? "" : `No format works for every ${all ? "queued" : "selected"} file`),
    },
    actions: [
        { label: "Bulk Edit", variant: "primary", selection: true, enabled: () => !converting, onClick: (scope) => openAdvanced(scope) },
        { label: "Remove", variant: "outline-danger", selection: true, onClick: (scope) => removeJobs(scope) },
    ],
});
$("convert-view").prepend(bar.element);
bar.refresh();                                            // when the app's own state changes what note() or enabled() says
```

- **In order:** the select-all box, "Select all" (or "3 selected": a live region, so `Ctrl+A` and `Escape` are
  heard), then, with a `target`, a rule, its label, the app's select and its note, then the actions on the right
  and Deselect. It wraps onto a second line when there isn't room, and actions on a line of their own start at the
  left. It shows only while the grid has cards.
- **The select-all box** is unticked with none selected, has a bar across it with some, and is ticked with all. It
  selects every card, or clears them when all are, and is named "Select all" and the noun's plural.
- **The target** is the app's `<select>`: the app fills it and acts on its changes; the bar labels it for the scope
  and describes it by its note (`aria-describedby`). `note(scope, { all })` returns text (`""` for none), and is
  asked each time the bar is drawn. While the select has no options (nowhere added yet), the rule, the label, the
  select and the note aren't shown; once the app adds one, `refresh()` shows them.
- **The actions** are `btn-sm` in a `variant` (`outline-secondary` if not given), each called with the scope. With
  `selection: true` an action shows only while something is selected; without, always. `enabled(scope)` disables it
  when it returns false. **Deselect** is the bar's own, last, and shows with a selection. When a button with the
  keyboard's focus goes, the focus moves to the select-all box. The bar's outline buttons are filled with the page's
  colour, so their text holds AA on its wash.
- **It's drawn again** whenever the selection or the cards change; `refresh()` draws it again for anything else.
  One bar per grid. A mistake in the options throws before anything is drawn.

The bar under the list, with the run's progress and its one primary action, is still `kit.ui.actionBar()`.

## The Switch

`kit.ui.switchField(options)` is a setting that's on or off, with a help line under it that says what the state
it's in does, changing as it's flipped. Settings > Update's `Download updates automatically` is one.

```js
const keepLog = kit.ui.switchField({
    id: "keep-log",
    label: "Keep a log on disk",
    checked: settings.keepLogOnDisk,
    help: {
        on: "Each run's log is written to debug.log in the app's data folder, for a bug report.",
        off: "The log is kept in memory only, and is gone when the app closes.",
    },
    onChange: (checked) => window.kitAPI.setSettings({ keepLogOnDisk: checked }),
});
$("general-pane").append(keepLog.element);
keepLog.set(false);                      // when the setting changes elsewhere: flips it without calling onChange
keepLog.input.disabled = true;           // the switch itself, for anything else
```

- **It's Bootstrap's switch** (`form-check form-switch`, a checkbox with `role="switch"`), named by `label`, drawn
  as the kit draws every switch. `id` is the switch's; its label and help line are tied to it.
- **Its help line** describes the switch (`aria-describedby`): `help.on` while it's on, `help.off` while it's off.
  Each says what happens in that state, as a sentence, never "On:" or "Off:" (a help line starting with either is
  refused): "Updates download by themselves and are installed when you close …" / "Updates are checked but not
  downloaded automatically. You'll be notified when one is available."
- **`onChange(checked)`** is called when a person flips it (on `change`). `set(checked)` flips it, and its help,
  without calling it. `checked` is `false` if not given.
- **`keepLog.checked`** is the state it's in: `true`, `false` or `"mixed"`.
- A mistake in the options throws before anything is drawn.

## Mixed Fields

One form can set several things at once, such as every upload selected. Where they differ, a switch shows a dash and a
field says "(Mixed)". What the person leaves that way stays as it is on each.

```js
const first = uploads[0];
const differ = (of) => uploads.some((upload) => of(upload) !== of(first));

const fallback = kit.ui.switchField({
    id: "fallback",
    label: "Allow Fallback",
    checked: differ((u) => u.fallback) ? "mixed" : first.fallback,
    help: {
        on: "If the server can't take an upload, the next one is tried.",
        off: "Each upload goes to its own server only.",
        mixed: "On for some of these uploads.",
    },
});

downloads.value = first.downloads;              // the app's own <input type="number">
const limit = kit.ui.mixedField(downloads, { mixed: differ((u) => u.downloads) });

// Apply: only what was changed
const changes = {
    ...(fallback.checked === "mixed" ? {} : { fallback: fallback.checked }),
    ...(limit.mixed ? {} : { downloads: Number(downloads.value) }),
};
```

**The switch** takes `"mixed"` for `checked`, and in `set()`. It then needs `help.mixed`, its help line while it's mixed.

- The first press turns it on: the dash opens into the knob, which slides across. After that it's an ordinary switch.
- A screen reader hears a mixed checkbox until then, as a switch can only be on or off.
- `onChange` is only ever called with `true` or `false`.

**`kit.ui.mixedField(control, { mixed })`** takes a `<select>`, a text box, a text area or a number box that the app made,
and returns `{ control, mixed, set(mixed) }`. `mixed` is `true` if not given.

- **`field.mixed`** is `true` while the field is left as "(Mixed)". Read it before the field's value, which is empty then.
- **A select** shows "(Mixed)" but never lists it, so once something is chosen it's gone. If the app fills the select
  again, call `set(true)` after that to keep it mixed. It can have an empty option of its own, such as "None".
- **A number box** that's emptied again goes back to "(Mixed)", as an empty number means nothing. Text that isn't a
  number doesn't count as empty.
- **A text box** that's emptied again is an empty text, so the app can clear a note on every item. It shows its own
  placeholder from then on.
- **`set(true)`** clears the field and shows "(Mixed)". `set(false)` ends it: a box keeps its value, and a select shows
  its first option until the app chooses one.
- **A number with a unit beside it** is two fields, and a new unit needs a number too. Each time the unit changes, call
  `set(false)` on the number, even if something is typed in it. Otherwise it's "(Mixed)" again once it's emptied, and the
  new unit is lost.
- **Called again on the same control,** such as each time its form opens, it gives the same field, set to `mixed`.
- A mistake in the options throws.

A tick box needs no help from the kit: set its `indeterminate`, and it shows the same dash.
The dash grows, shrinks away and turns into a tick by itself.

## The Settings Card

`kit.ui.settingsCard(options)` is one thing's settings, such as a server's, in a card opened and closed by its
header bar.

```js
const card = kit.ui.settingsCard({
    icon: "dns",
    title: server.name,
    badge: "Default",                    // a pill after the title; left out or "" for none
    summary: [address, status.element],  // under the header, always there
    body: [lifetime, fallback.element],  // the settings, there while it's open
    footer: [test, setDefault],          // its buttons, always there
    onToggle: (open) => remember(server.id, open),
});
$("servers-pane").append(card.element);
card.set({ title: "Home Server", badge: "" });   // only what's given changes
card.open();                             // or close(); card.opened says which. Neither calls onToggle
```

- **The header bar** is the icon, the title, the badge, the app's own `controls`, then the chevron. A click anywhere on
  it opens or closes the card. A button or link in `controls` does its own thing instead.
- **The settings slide** open and closed over `--dur-state`, at once under reduced motion. Closed, or closing, nothing
  in them can be focused. After `card.open()`, a field in them can be focused straight away.
- **The title can be copied.** A click that ends a selection of it leaves the card as it was.
- **By keyboard,** the header is one stop, the chevron's button, with its ring round the whole bar; Enter and Space
  press it. A screen reader hears a button named by the title, expanded or collapsed.
- **The footer's buttons are one height,** 24px, with text or an icon. They're taller with larger text.
- **`icon`, `title` and `body` are needed.** `controls`, `summary`, `body` and `footer` each take an element or a list
  of them. `open: true` starts it open.
- **`onToggle(open)`** is called when a person opens or closes it.
- A mistake in the options throws before anything is drawn.

## The Menu Button

`kit.ui.menuButton(options)` is an icon button with a small arrow that opens a menu of choices. Use it for a choice
that's seldom changed, where a select's words wouldn't fit, such as beside the select on a card.

```js
const access = kit.ui.menuButton({
    label: "Link Access",
    choices: [
        { value: "public", icon: "public", name: "Public", help: "Anyone with the link can open it." },
        { value: "people", icon: "group", name: "People You Choose", disabled: "Not Supported" },
        { value: "private", icon: "lock", name: "Private", help: "Only you can open it." },
    ],
    value: "public",
    onChange: (value) => setAccess(value),   // a person chose another one
});
const card = kit.ui.card({ icon: "upload_file", name: file.name, route: { label: "To", control: [select, access.element] } });

access.value;                                // "public"
access.set({ value: "private" });            // or { choices }, or both; it doesn't call onChange
access.button.disabled = true;               // a locked card does this for you
```

- **The button** shows the chosen choice's icon. Its tooltip and accessible name are the label and the choice:
  "Link Access: Public".
- **Each choice** has a `value`, an `icon` and a `name`. `help` is an optional line on what it does. The chosen one has
  a tick.
- **`disabled` is the reason** a choice can't be made, in a few words. It's shown in place of the help. The choice can
  still be reached by keyboard, so a screen reader reads the reason.
- **By keyboard,** Enter, Space or Down opens the menu on the chosen one. Up, Down, Home and End move, and Enter or
  Space chooses. Escape closes it and gives the focus back to the button. Tab closes it and moves on. A list's own keys,
  such as Delete, do nothing while it's open.
- **It closes** on a click elsewhere, when a scroll moves the button, or when the button is disabled or goes from the page.
- **It's never cut off** by a scrolling list or a dialog. It opens below the button, or above where there's more room,
  and scrolls if the window is shorter than it.
- **To a screen reader** it's a `menu` of `menuitemradio` choices.
- A mistake in the options, or in `set()`, throws before anything is drawn.

## The Stepped Slider

`kit.ui.stepSlider(options)` is a choice of a few whole numbers, such as how many transfers run at once: a line
with a node per value that the knob snaps to, filled in the accent up to the knob as it moves.

```js
const atOnce = kit.ui.stepSlider({
    id: "transfers-at-once",
    label: "Transfers at once",
    min: 1,
    max: 6,
    value: settings.transfersAtOnce,
    valueText: (n) => kit.format.countOf(n, "transfer"),          // "3 transfers", what a screen reader says
    help: (n) => `Up to ${kit.format.countOf(n, "transfer")} at once. The rest wait as Queued.`,
    onChange: (n) => window.kitAPI.setSettings({ transfersAtOnce: n }),
});
$("transfers-pane").append(atOnce.element);
atOnce.set(4);                           // when the setting changes elsewhere: moves it without calling onChange
atOnce.input.disabled = true;            // the range itself, for anything else
```

- **It's a native range** (`<input type="range">`, step 1), named by `label`, so the arrows, Home and End, a click
  (snapped to the nearest value) and a drag work as they always do, and a screen reader hears a slider. `id` is the
  range's; its label and help line are tied to it.
- **The nodes:** a dot for each whole value from `min` to `max`, with its number under it; they're `aria-hidden`,
  since the range says its own value. The line and the dots up to the knob are the accent's fill (3:1 on the
  page in every app's accent and both themes); past it, the theme's border colour.
- **Its words:** `valueText(n)` gives the range's `aria-valuetext` ("3 transfers" rather than "3"), and `help(n)`
  the line under it, which describes the range (`aria-describedby`). Both follow the knob as it moves, so the help
  says what the value it's at means. Either can be left out: the range then says its number, with no help line.
- **`onChange(n)`** is called once a value is chosen: at each key press, at a click, or when a drag lets go, never
  at every step of a drag. `set(n)` moves it, its words and its fill without calling it.
- **Whole numbers, at most 10 values:** `min` and `max` are whole numbers, `max` more than `min`, and a range of
  more than 10 values is refused (a number field suits it better). `value` is a whole number between them.
- **Disabled** through `input.disabled`: faded, grey where it was the accent. The focus ring is the house's, around
  the range. A mistake in the options throws before anything is drawn.

## Keys

`kit.keys.onKey(handler, { view })` listens for a section's own shortcuts (Delete, Escape, `Ctrl+A` on a list),
and returns a function that stops listening. The handler isn't called while someone is typing, while a modal
is open (a prompt, a form, or one of Bootstrap's), or, given a `view`, while another view shows. `kit.keys.isTyping()`
says whether a key goes into something being typed in: a text field, a text area or anything editable. A
checkbox isn't, and neither is a select, which keeps the focus after a choice and would swallow the next
Escape.

## Format

`kit.format` is the house's wording for numbers. Every count on screen goes through `countOf()`, so "1 files"
can't happen:

| Helper | Gives |
|---|---|
| `plural(n, one, many?)` | the word that agrees: `plural(3, "file")` is `"files"`, `plural(1, "needs", "need")` is `"needs"` |
| `countOf(n, one, many?)` | the count and its word: `"1 file"`, `"18,000 frames"` |
| `groupDigits(n)` | `"18,000"` |
| `formatBytes(bytes)` | `"512 B"`, `"1.5 KB"`, `"12 MB"`: binary units, one decimal below 10; `null` if unknown |
| `formatEta(seconds)` | `"45s"`, `"2m 05s"`, `"1h 02m"`; `null` if unknown |
| `formatDuration(seconds)` | `"9:05"`, `"1:02:03"`; `null` if unknown |
| `summarise({ done, failed, skipped, cancelled }, { one, done })` | `"3 Files Converted · 1 Failed · 1 Skipped · 2 Cancelled"`: its clauses between bullets in Title Case, the first count naming the item (`"1 File Converted"`, `"5 Files Skipped"`); or the sentence `"Nothing converted"`. The app gives its words in lower case (`{ one: "file", done: "converted" }`), and the kit title-cases them, leaving the rest of each word as given (`"MP4 file"` is `"MP4 File"`) |

A file loaded both in the page and under Node (a module of helpers its tests require) takes the same helpers
under Node from `require("@diamonddigitaldev/electron-kit/format")`, which runs `kit.js`'s own code, so the
house's wording has one implementation.

## Copy Rules

Two rules for the words every app shows, the kit's own included, beside the Title Case of buttons, headlines and
titles:

- **After a colon, the next word is capitalised:** "Queued: Starts when one of the 3 running finishes.",
  "Failed: The server closed the connection."
- **Items between bullets (` · `) are Title Case, unless an item is a sentence:** "3 Files Converted · 1 Failed"
  (`summarise()`), "1 Paused · 2 Ready", "Uploaded · End-to-End Encrypted",
  "Uploading · 81% Complete · File 32 of 38". Short words after an item's first stay small ("to", "of", "the"). Two
  things a status line would join with a comma are bullet-separated items instead.
- **A name or an address is never recased**, wherever it stands: a file's name (`IMG_2041.jpg and 37 More`), a
  server's address, an app's name.
