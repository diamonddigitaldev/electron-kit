"use strict";

// The apps' release workflow, .github/workflows/app-release.yml, and its
// scripts: which runs attach files, what stops a release, what each build must
// hold, and the order the files go up in, against a stand-in for GitHub. The
// last tests hold the workflow to its permissions.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const script = (name) => import(`../.github/scripts/app-release/${name}.mjs`);
const REPOSITORY = "diamonddigitaldev/Some-App";
const VERSION = "2.0.0-beta.1";
const COMMIT = "a".repeat(40);

function temp(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "app-release-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

// --- check.mjs

const published = { event: "release", action: "published", dryRun: false, tag: VERSION, prerelease: true, version: VERSION };

test("only a published release attaches files, and dry-run stops that too", async () => {
    const { checkRelease } = await script("check");
    assert.deepEqual(checkRelease(published), { dryRun: false, tag: VERSION, prerelease: true, problems: [] });
    assert.equal(checkRelease({ ...published, dryRun: true }).dryRun, true);
    for (const event of ["workflow_dispatch", "push", "pull_request", "schedule", ""]) {
        assert.deepEqual(checkRelease({ event, action: "", dryRun: false, tag: "", prerelease: undefined, version: "2.0.0" }), { dryRun: true, tag: "2.0.0", prerelease: false, problems: [] }, event);
    }
});

test("a release that doesn't match its version is refused", async () => {
    const { checkRelease } = await script("check");
    const problems = (change) => checkRelease({ ...published, ...change }).problems;
    assert.match(problems({ tag: "v2.0.0-beta.1" })[0], /must be package\.json's version/);
    assert.match(problems({ prerelease: false })[0], /must be a pre-release/);
    assert.match(problems({ version: "2.0.0", tag: "2.0.0" })[0], /mustn't be a pre-release/);
    assert.match(problems({ prerelease: undefined })[0], /isn't there any more/);
    assert.match(problems({ action: "edited" })[0], /published only/);
    for (const version of [undefined, "2.0", "v2.0.0", "2.0.0+build", "2.0.0\nx"]) assert.match(problems({ version, tag: version })[0], /isn't one a release can have/);
});

test("the commit must be on a release branch, which a tag of the same name doesn't stand in for", async () => {
    const { branchWith } = await script("check");
    const tip = "b".repeat(40);
    const asked = [];
    const api = (status, refs = ["master", "2.0.0", "release/2"]) => (apiPath) => {
        asked.push(apiPath);
        if (apiPath.includes("/compare/")) return { status };
        const name = apiPath.split("/git/ref/heads/")[1];
        return refs.includes(name) ? { ref: `refs/heads/${name}`, object: { sha: tip } } : undefined;
    };
    const find = (branches, read) => branchWith({ repository: REPOSITORY, commit: COMMIT, branches, api: read });
    assert.equal(find(["2.0.0"], api("ahead")), "2.0.0");
    assert.deepEqual(asked, [`repos/${REPOSITORY}/git/ref/heads/2.0.0`, `repos/${REPOSITORY}/compare/${COMMIT}...${tip}`]);
    assert.equal(find(["master"], api("identical")), "master");
    assert.equal(find(["release/2"], api("ahead")), "release/2");
    assert.equal(find(["gone", "master"], api("ahead")), "master");
    for (const status of ["behind", "diverged", undefined]) assert.equal(find(["master"], api(status)), undefined);
    assert.equal(find([], api("ahead")), undefined);
});

// --- files.mjs

const sha512 = (data) => crypto.createHash("sha512").update(data).digest("base64");
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

const PACKAGES = {
    windows: [`Some-App-Setup-${VERSION}.exe`],
    linux: [`Some-App-${VERSION}.AppImage`, `Some-App-${VERSION}.deb`, `Some-App-${VERSION}.rpm`],
};

/** An update file naming the packages, as electron-builder writes it. */
function updateFile(names, { version = VERSION, size = (name) => name.length, hash = (name) => sha512(name) } = {}) {
    return [
        `version: ${version}`,
        "files:",
        ...names.flatMap((name) => [`  - url: ${name}`, `    sha512: ${hash(name)}`, `    size: ${size(name)}`]),
        `path: ${names[0]}`,
        `sha512: ${hash(names[0])}`,
        "releaseDate: '2026-10-23T15:08:17.555Z'",
        "",
    ].join("\n");
}

/** A build's dist/: each package holds its own name. */
function makeDist(t, platform, { update = updateFile(PACKAGES[platform]), config = "provider: github\nowner: diamonddigitaldev\nrepo: Some-App\n" } = {}) {
    const dist = temp(t);
    for (const name of PACKAGES[platform]) fs.writeFileSync(path.join(dist, name), name);
    if (platform === "windows") fs.writeFileSync(path.join(dist, `${PACKAGES.windows[0]}.blockmap`), "blocks");
    fs.writeFileSync(path.join(dist, "builder-debug.yml"), "");
    if (update !== null) fs.writeFileSync(path.join(dist, platform === "windows" ? "latest.yml" : "latest-linux.yml"), update);
    const resources = path.join(dist, platform === "windows" ? "win-unpacked" : "linux-unpacked", "resources");
    fs.mkdirSync(resources, { recursive: true });
    if (config !== null) fs.writeFileSync(path.join(resources, "app-update.yml"), config);
    return dist;
}

async function check(dist, platform) {
    const { checkBuild, loadYaml } = await script("files");
    return checkBuild({ dist, platform, version: VERSION, repository: REPOSITORY, yaml: loadYaml(ROOT) });
}

test("each platform's build gives its packages, the blockmap and the update file, last", async (t) => {
    const windows = await check(makeDist(t, "windows"), "windows");
    assert.deepEqual(windows.problems, []);
    assert.deepEqual(windows.files.map(({ name }) => name), [PACKAGES.windows[0], `${PACKAGES.windows[0]}.blockmap`, "latest.yml"]);
    assert.equal(windows.files[0].sha256, sha256(PACKAGES.windows[0]));
    assert.deepEqual(windows.left, ["builder-debug.yml", "win-unpacked/"]);
    const linux = await check(makeDist(t, "linux"), "linux");
    assert.deepEqual(linux.problems, []);
    assert.deepEqual(linux.files.map(({ name }) => name), [...PACKAGES.linux, "latest-linux.yml"]);
});

test("a build with a file missing, extra or misnamed is refused", async (t) => {
    const refused = async (platform, change, expected) => {
        const dist = makeDist(t, platform);
        change(dist);
        const { problems } = await check(dist, platform);
        assert.ok(problems.some((problem) => expected.test(problem)), `${expected} isn't in: ${problems.join(" / ")}`);
    };
    const [setup] = PACKAGES.windows;
    await refused("windows", (dist) => fs.rmSync(path.join(dist, `${setup}.blockmap`)), /Expected one \.exe\.blockmap file/);
    await refused("windows", (dist) => fs.renameSync(path.join(dist, `${setup}.blockmap`), path.join(dist, `Other-${VERSION}.exe.blockmap`)), /no installer beside it/);
    await refused("windows", (dist) => fs.writeFileSync(path.join(dist, `Other-${VERSION}.exe`), ""), /Expected one \.exe file, but there are 2/);
    await refused("windows", (dist) => fs.writeFileSync(path.join(dist, "beta.yml"), ""), /beta\.yml isn't a file a release attaches/);
    await refused("windows", (dist) => fs.renameSync(path.join(dist, setup), path.join(dist, `Some App ${VERSION}.exe`)), /GitHub would rename/);
    await refused("windows", (dist) => fs.renameSync(path.join(dist, setup), path.join(dist, "Some-App.exe")), /doesn't have the version/);
    await refused("linux", (dist) => fs.rmSync(path.join(dist, PACKAGES.linux[2])), /Expected one \.rpm file/);
    await refused("linux", (dist) => fs.rmSync(path.join(dist, "latest-linux.yml")), /no latest-linux\.yml/);
});

test("the update file must name every package, as built, and nothing else", async (t) => {
    const refused = async (update, expected) => {
        const { problems } = await check(makeDist(t, "linux", { update }), "linux");
        assert.ok(problems.some((problem) => expected.test(problem)), `${expected} isn't in: ${problems.join(" / ")}`);
    };
    const names = PACKAGES.linux;
    await refused(updateFile(names, { version: "1.0.0" }), /gives the version as 1\.0\.0/);
    await refused(updateFile(names.slice(0, 2)), /doesn't name Some-App-2\.0\.0-beta\.1\.rpm/);
    await refused(updateFile([...names, "Other.AppImage"]), /names Other\.AppImage/);
    await refused(updateFile(names, { size: () => 1 }), /another size or SHA-512/);
    await refused(updateFile(names, { hash: () => sha512("other") }), /another size or SHA-512/);
    await refused(updateFile(names).replace(/^path: .*$/m, "path: Other.AppImage"), /path, Other\.AppImage/);
    await refused(updateFile(names).replace(/^sha512: .*$/m, "sha512: x"), /with its SHA-512/);
    await refused("", /gives the version as undefined/);
});

test("the packaged app must look for updates in the repository's own releases", async (t) => {
    const problems = async (config) => (await check(makeDist(t, "windows", { config }), "windows")).problems;
    assert.match((await problems("provider: github\nowner: diamonddigitaldev\nrepo: Other-App\n"))[0], /looks for updates at github diamonddigitaldev\/Other-App/);
    assert.match((await problems("provider: github\nowner: diamonddigitaldev\nrepo: Some-App\nhost: example.com\n"))[0], /looks for updates/);
    assert.match((await problems("provider: generic\nurl: https://example.com\n"))[0], /looks for updates/);
    assert.match((await problems(null))[0], /no app-update\.yml/);
});

// --- attach.mjs

/** Both builds' files, handed on, and the lists their builds gave. */
async function handedOn(t) {
    const folder = temp(t);
    const lists = {};
    for (const platform of ["windows", "linux"]) {
        const dist = makeDist(t, platform);
        const { files } = await check(dist, platform);
        lists[platform] = JSON.stringify(files.map(({ name, size, sha256: hash }) => ({ name, size, sha256: hash })));
        fs.mkdirSync(path.join(folder, `app-release-${platform}`));
        for (const { name } of files) fs.copyFileSync(path.join(dist, name), path.join(folder, `app-release-${platform}`, name));
    }
    return { folder, lists };
}

/** A stand-in for gh and the release: what it holds, and each upload's names. */
function fakeGitHub({ release = {}, commit = COMMIT, assets = [], take = (asset) => asset } = {}) {
    const github = { assets: [...assets], uploads: [], reads: 0 };
    github.gh = (args) => {
        if (args[0] === "release") {
            assert.deepEqual([args[1], args[2], ...args.slice(-2)], ["upload", VERSION, "--repo", REPOSITORY]);
            const files = args.slice(3, -2);
            github.uploads.push(files.map((file) => path.basename(file)));
            for (const file of files) {
                const data = fs.readFileSync(file);
                github.assets.push(take({ name: path.basename(file), size: data.length, digest: `sha256:${sha256(data)}`, state: "uploaded" }));
            }
            return "";
        }
        const apiPath = args.at(-1);
        if (apiPath === `repos/${REPOSITORY}/releases/tags/${VERSION}`) return JSON.stringify({ id: 7, draft: false, prerelease: true, ...release });
        if (apiPath === `repos/${REPOSITORY}/commits/tags/${VERSION}`) return JSON.stringify({ sha: commit });
        assert.equal(apiPath, `repos/${REPOSITORY}/releases/7/assets?per_page=100`);
        github.reads++;
        // Two pages, as --slurp gives them.
        return JSON.stringify([github.assets.slice(0, 1), github.assets.slice(1)]);
    };
    return github;
}

async function run({ folder, lists }, github) {
    const { attach, plan } = await script("attach");
    const steps = plan(lists);
    await attach({ folder, steps, release: { id: "7", tag: VERSION, prerelease: true, commit: COMMIT }, repository: REPOSITORY, gh: github.gh, wait: async () => {}, log: () => {} });
}

const ORDER = [[...PACKAGES.windows, ...PACKAGES.linux], [`${PACKAGES.windows[0]}.blockmap`], ["latest.yml"], ["latest-linux.yml"]];

test("the files go up in steps, latest.yml then latest-linux.yml last", async (t) => {
    const github = fakeGitHub();
    await run(await handedOn(t), github);
    assert.deepEqual(github.uploads, ORDER);
});

test("a file GitHub doesn't have as built stops the ones after it", async (t) => {
    const files = await handedOn(t);
    for (const change of [{ digest: "sha256:0" }, { size: 1 }, { state: "starter" }]) {
        const github = fakeGitHub({ take: (asset) => (asset.name.endsWith(".deb") ? { ...asset, ...change } : asset) });
        await assert.rejects(run(files, github), /doesn't have Some-App-2\.0\.0-beta\.1\.deb as built/);
        assert.deepEqual(github.uploads, ORDER.slice(0, 1));
    }
});

test("a SHA-256 GitHub hasn't worked out yet is waited for", async (t) => {
    const github = fakeGitHub();
    const { gh } = github;
    github.gh = (args) => {
        const answer = gh(args);
        return github.reads === 2 ? answer.replaceAll(/"digest":"[^"]*"/g, '"digest":null') : answer;
    };
    await run(await handedOn(t), github);
    assert.deepEqual(github.uploads, ORDER);
});

test("run again, it keeps the files already there and attaches the rest", async (t) => {
    const files = await handedOn(t);
    const github = fakeGitHub();
    await run(files, github);
    const again = fakeGitHub({ assets: github.assets.slice(0, 2) });
    await run(files, again);
    assert.deepEqual(again.uploads, [ORDER[0].slice(2), ...ORDER.slice(1)]);
    const done = fakeGitHub({ assets: github.assets });
    await run(files, done);
    assert.deepEqual(done.uploads, []);
});

test("a different file of the same name, or a release that changed, stops it before anything goes up", async (t) => {
    const files = await handedOn(t);
    const refused = async (options, expected) => {
        const github = fakeGitHub(options);
        await assert.rejects(run(files, github), expected);
        assert.deepEqual(github.uploads, []);
    };
    await refused({ assets: [{ name: "latest-linux.yml", size: 1, digest: "sha256:0", state: "uploaded" }] }, /different files named latest-linux\.yml/);
    await refused({ release: { id: 8 } }, /has changed/);
    await refused({ release: { draft: true } }, /has changed/);
    await refused({ release: { prerelease: false } }, /has changed/);
    await refused({ commit: "c".repeat(40) }, /is now at c/);
});

test("the files handed on must be exactly the ones each build gave", async (t) => {
    const refused = async (change, expected) => {
        const files = await handedOn(t);
        change(files);
        const github = fakeGitHub();
        await assert.rejects(run(files, github), expected);
        assert.deepEqual(github.uploads, []);
    };
    const linux = (files, name) => path.join(files.folder, "app-release-linux", name);
    await refused((files) => fs.writeFileSync(linux(files, PACKAGES.linux[0]), "x".repeat(PACKAGES.linux[0].length)), /isn't the file its build gave/);
    await refused((files) => fs.writeFileSync(linux(files, "extra"), ""), /handed on .*extra/);
    await refused((files) => fs.rmSync(linux(files, PACKAGES.linux[1])), /but handed on/);
});

test("a build that gave nothing, too little or an unsafe name is refused", async (t) => {
    const { plan } = await script("attach");
    const { lists } = await handedOn(t);
    const windows = JSON.parse(lists.windows);
    assert.throws(() => plan({ ...lists, linux: "" }), /linux build gave no files/);
    assert.throws(() => plan({ ...lists, windows: JSON.stringify(windows.slice(0, 2)) }), /one each of/);
    for (const name of ["../x.exe", "-x.exe", "a/b.exe", "a b.exe"]) {
        assert.throws(() => plan({ ...lists, windows: JSON.stringify([{ ...windows[0], name }, ...windows.slice(1)]) }), /can't be attached/);
    }
    assert.throws(() => plan({ ...lists, windows: JSON.stringify([{ ...windows[0], sha256: "" }, ...windows.slice(1)]) }), /can't be attached/);
});

// --- app-release.yml

async function workflow() {
    const { loadYaml } = await script("files");
    return loadYaml(ROOT).load(fs.readFileSync(path.join(ROOT, ".github", "workflows", "app-release.yml"), "utf8"));
}

test("only the job that attaches can write, and only a published release runs it", async () => {
    const { jobs, permissions } = await workflow();
    assert.deepEqual(permissions, { contents: "read" });
    for (const [name, job] of Object.entries(jobs)) {
        assert.deepEqual(job.permissions, { contents: name === "attach" ? "write" : "read" }, name);
        const uses = JSON.stringify(job).includes("github.token");
        assert.equal(uses, name === "attach" || name === "check", `${name} ${uses ? "has" : "hasn't"} the token`);
    }
    assert.equal(jobs.attach.if, "github.event_name == 'release' && needs.check.outputs.dry-run == 'false'");
    assert.equal(jobs.list.if, "needs.check.outputs.dry-run == 'true'");
    assert.deepEqual(jobs.attach.needs, ["check", "build-windows", "build-linux"]);
});

test("the job that attaches runs none of the app's code", async () => {
    const { jobs } = await workflow();
    const steps = jobs.attach.steps;
    for (const { uses, with: options } of steps.filter((step) => step.uses?.startsWith("actions/checkout@"))) {
        assert.equal(options.repository, "${{ job.workflow_repository }}", uses);
    }
    assert.ok(!steps.some(({ run: command }) => /\bnp[mx]\b/.test(command ?? "")));
});

test("no step puts an expression a caller or release fills into a shell command, and no checkout keeps its token", async () => {
    const { jobs } = await workflow();
    for (const step of Object.values(jobs).flatMap((job) => job.steps)) {
        assert.doesNotMatch(step.run ?? "", /\$\{\{[^}]*\b(inputs|github|needs)\b/, step.name);
        if (step.uses?.startsWith("actions/checkout@")) assert.equal(step.with["persist-credentials"], false);
    }
});

test("a dry run hands files on only when asked", async () => {
    const { jobs } = await workflow();
    for (const job of [jobs["build-windows"], jobs["build-linux"]]) {
        const upload = job.steps.find(({ uses }) => uses?.startsWith("actions/upload-artifact@"));
        assert.equal(upload.if, "needs.check.outputs.dry-run == 'false' || inputs.keep-files");
    }
});
