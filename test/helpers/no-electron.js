"use strict";

// Loaded before each test file (npm test's --require), so none asks for the
// real "electron". Its package downloads its binary the first time it's asked
// for, with no lock, so after a fresh npm ci two test files would unpack it
// over each other and fail. A module that takes Electron's parts as it loads
// gets none; loadMain() (main.js) hands it a stand-in with them.

const Module = require("module");

const load = Module._load;
Module._load = function (request, ...rest) {
    return request === "electron" ? {} : load.call(this, request, ...rest);
};
