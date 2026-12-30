"use strict";

// npm test never asks for the real "electron", in any test file
// (test/helpers/no-electron.js): its package downloads its binary the first
// time, and two files doing that at once fail.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

test("npm test loads the stand-in before every test file, so Electron is never downloaded", () => {
    const { scripts } = require("../package.json");
    assert.match(scripts.test, /--require \.\/test\/helpers\/no-electron\.js /);
    assert.ok(process.execArgv.includes("./test/helpers/no-electron.js"), "this test file was run without it");
    // The real one is a path, and asking for it here would download it.
    assert.deepEqual(require("electron"), {});
    assert.equal(Object.keys(require.cache).some((file) => file.includes(`${path.sep}node_modules${path.sep}electron${path.sep}`)), false);
});
