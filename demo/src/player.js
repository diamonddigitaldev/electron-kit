"use strict";

// The demo's sample player: kit.ui.mountShell() with a dock (the controls,
// under every view) and full screen. Nothing plays: the seek bar moves the
// picture's sun, and Play moves the seek bar.

const $ = (id) => document.getElementById(id);

/** The sample's length, in seconds. */
const LENGTH = 240;

/** Name an icon button, and give it its glyph. */
function setButton(button, glyph, label) {
    button.querySelector(".material-icons-round").textContent = glyph;
    button.title = label;
    button.setAttribute("aria-label", label);
}

/** Draw the position: the times either side of the bar, and the picture's sun. */
function drawPosition() {
    const at = Number($("seek").value);
    $("position").textContent = window.kit.format.formatDuration(at);
    $("left").textContent = `-${window.kit.format.formatDuration(LENGTH - at)}`;
    $("seek").setAttribute("aria-valuetext", window.kit.format.formatDuration(at));
    $("film").style.setProperty("--at", String(at / LENGTH));
}

/** Move the seek bar, as Play, Previous and Next do. */
function seekTo(seconds) {
    $("seek").value = String(Math.min(seconds, LENGTH));
    drawPosition();
}

let playing = null;
function togglePlay() {
    if (playing) {
        clearInterval(playing);
        playing = null;
    } else {
        playing = setInterval(() => seekTo(Number($("seek").value) + 1), 1000);
    }
    setButton($("play"), playing ? "pause" : "play_arrow", playing ? "Pause" : "Play");
}

// What each files:opened brought, kept for the tests: the paths, then { more } if the kit said it.
window.filesOpened = [];
window.kitAPI?.onFilesOpened((...args) => window.filesOpened.push(args));

/** Each full screen change the shell told, for the tests. */
window.fullScreenChanges = [];

async function init() {
    for (let i = 1; i <= 24; i++) $("list").append(Object.assign(document.createElement("li"), { textContent: `Coastal Walk, Part ${i}.mkv` }));

    const shell = window.kit.ui.mountShell({
        title: "Sample Player",
        sections: [
            { view: "player", label: "Player", icon: "play_circle", element: $("player-view"), edgeToEdge: true },
            { view: "list", label: "Queue", icon: "queue_music", element: $("list-view") },
        ],
        toolbar: $("toolbar"),
        dock: $("dock"),
        credits: { logo: "assets/logo.svg" },
        onFullScreenChange: (on) => {
            window.fullScreenChanges.push(on);
            setButton($("full-screen"), on ? "fullscreen_exit" : "fullscreen", on ? "Leave full screen" : "Full screen");
        },
    });
    window.demoShell = shell;

    $("seek").addEventListener("input", drawPosition);
    $("play").addEventListener("click", togglePlay);
    $("previous").addEventListener("click", () => seekTo(0));
    $("next").addEventListener("click", () => seekTo(LENGTH));
    $("full-screen").addEventListener("click", () => shell.setFullScreen(!shell.fullScreen));
    $("show-dock").addEventListener("click", () => {
        $("dock").hidden = !$("dock").hidden;
        $("show-dock").textContent = $("dock").hidden ? "Show Controls" : "Hide Controls";
    });
    drawPosition();

    await shell.ready;
    document.body.dataset.ready = "true";
}

init();
