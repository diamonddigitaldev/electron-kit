"use strict";

// The app-release workflow runs this before it builds the demo: the build then
// looks for updates in GitHub's releases, as every app's must
// (electron-builder.cjs).

const fs = require("fs");

fs.appendFileSync(process.env.GITHUB_ENV, "KIT_DEMO_GITHUB_UPDATES=true\n");
