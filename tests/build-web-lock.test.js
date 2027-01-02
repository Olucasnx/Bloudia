import assert from "node:assert/strict";
import { lstat, mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { buildWeb } from "../scripts/build-web.mjs";

const rootFiles = ["index.html", "app.js", "manifest.webmanifest", "service-worker.js"];
const staticDirs = ["assets", "components", "services", "styles", "utils"];

async function fixture(t) {
  const base = await mkdtemp(path.join(tmpdir(), "bloudia-build-lock-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const source = path.join(base, "source");
  const output = path.join(base, "vercel-output");
  await mkdir(source, { recursive: true });
  for (const file of rootFiles) await writeFile(path.join(source, file), `${file}:fresh-generation`);
  for (const directory of staticDirs) {
    await mkdir(path.join(source, directory), { recursive: true });
    await writeFile(path.join(source, directory, "payload.txt"), `${directory}:fresh-generation`);
  }
  return { base, source, output, lockPath: path.join(base, ".vercel-output.bloudia-build.lock") };
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

async function waitForOwner(lockPath, predicate = () => true) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const bytes = await readFile(lockPath);
      const records = [0, 1].map((slot) => {
        const start = slot * 4096;
        try { return JSON.parse(bytes.subarray(start, start + 4096).toString("utf8").split("\0", 1)[0]); }
        catch { return null; }
      }).filter(Boolean).filter((entry) => {
        const material = canonical({ generation: entry.generation, owner: entry.owner });
        const checksum = createHash("sha256").update(material).digest("hex");
        return entry.sha256 === checksum && entry.owner && typeof entry.owner.token === "string";
      });
      const newest = records.sort((a, b) => b.generation - a.generation)[0]?.owner;
      if (newest && predicate(newest)) return newest;
    } catch { /* wait until the lock file exists and its record is written */ }
    await delay(10);
  }
  throw new Error("Timed out waiting for a build lock owner record");
}

async function assertCompleteOutput(output) {
  for (const file of rootFiles) assert.equal(await readFile(path.join(output, file), "utf8"), `${file}:fresh-generation`);
  for (const directory of staticDirs) assert.equal(await readFile(path.join(output, directory, "payload.txt"), "utf8"), `${directory}:fresh-generation`);
  assert.equal((await readdir(output)).includes(".bloudia-build-owner.json"), false);
}

test("concurrent builds serialize under a stable kernel lock and publish a complete generation", async (t) => {
  const { source, output, lockPath } = await fixture(t);
  const builds = Array.from({ length: 5 }, () => buildWeb({ rootDir: source, outDir: output }));
  await Promise.all(builds);
  await assertCompleteOutput(output);
  const lockInfo = await stat(lockPath);
  assert.ok(lockInfo.isFile());
  const finalOwner = await waitForOwner(lockPath);
  assert.equal(finalOwner.output, output);
  assert.ok(Number.isInteger(finalOwner.pid));
  assert.match(finalOwner.token, /^[a-f0-9]{48}$/);
});

test("an old owner cannot unlink or replace the lock held by the next owner", async (t) => {
  const { source, output, lockPath } = await fixture(t);
  const first = buildWeb({ rootDir: source, outDir: output, testHoldMs: 250 });
  const firstOwner = await waitForOwner(lockPath);
  const firstLockStat = await stat(lockPath);
  const second = buildWeb({ rootDir: source, outDir: output });
  await delay(60);
  const waitingOwner = await waitForOwner(lockPath);
  assert.equal(waitingOwner.token, firstOwner.token);
  await first;
  await second;
  const finalLockStat = await stat(lockPath);
  const finalOwner = await waitForOwner(lockPath);
  assert.equal(finalLockStat.ino, firstLockStat.ino);
  assert.notEqual(finalOwner.token, firstOwner.token);
  assert.equal(await readFile(lockPath).then(() => true), true);
  await assertCompleteOutput(output);
});

test("a forced worker termination releases the kernel lock and the next build reclaims its orphan stage", async (t) => {
  const { source, output, lockPath } = await fixture(t);
  await mkdir(output);
  await writeFile(path.join(output, "index.html"), "previous-valid-generation");
  await assert.rejects(buildWeb({ rootDir: source, outDir: output, testFailpoint: "crash-after-stage" }));
  assert.equal(await readFile(path.join(output, "index.html"), "utf8"), "previous-valid-generation");
  const abandonedOwner = await waitForOwner(lockPath, (owner) => typeof owner.workspace === "string");
  const orphanPath = abandonedOwner.workspace;
  assert.equal(await readdir(orphanPath).then(() => true), true);

  await buildWeb({ rootDir: source, outDir: output });
  await assertCompleteOutput(output);
  await assert.rejects(readdir(orphanPath), { code: "ENOENT" });
});

test("abrupt termination of the Node parent cancels its lock-holder before publication", async (t) => {
  const { source, output, lockPath } = await fixture(t);
  await mkdir(output);
  await writeFile(path.join(output, "index.html"), "parent-crash-previous-build");
  const runnerUrl = pathToFileURL(path.resolve("scripts/build-web.mjs")).href;
  const script = `import { buildWeb } from ${JSON.stringify(runnerUrl)}; await buildWeb({ rootDir: ${JSON.stringify(source)}, outDir: ${JSON.stringify(output)}, testHoldMs: 1800 });`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.resume();
  child.stderr.resume();
  const owner = await waitForOwner(lockPath);
  const procStat = await readFile(`/proc/${owner.pid}/stat`, "utf8");
  const parentPid = Number(procStat.slice(procStat.lastIndexOf(")") + 2).split(/\s+/)[1]);
  assert.equal(parentPid, child.pid);
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("close", resolve));
  await buildWeb({ rootDir: source, outDir: output });
  await assertCompleteOutput(output);
});

test("failure during publication preserves the last valid output", async (t) => {
  const { source, output } = await fixture(t);
  await mkdir(output);
  await writeFile(path.join(output, "index.html"), "last-good-build");
  await writeFile(path.join(output, "user-note.txt"), "existing output content");
  await assert.rejects(buildWeb({ rootDir: source, outDir: output, testFailpoint: "publish-error" }), /failed safely/);
  assert.equal(await readFile(path.join(output, "index.html"), "utf8"), "last-good-build");
  assert.equal(await readFile(path.join(output, "user-note.txt"), "utf8"), "existing output content");
});

test("post-commit failure identifies the active generation and retains the prior generation until recovery", async (t) => {
  const { source, output, lockPath } = await fixture(t);
  await mkdir(output);
  await writeFile(path.join(output, "index.html"), "last-good-build");
  await assert.rejects(
    buildWeb({ rootDir: source, outDir: output, testFailpoint: "after-publish-error" }),
    /Publication committed: the new generation is active/i,
  );
  await assertCompleteOutput(output);
  const committed = await waitForOwner(lockPath);
  assert.equal(committed.publication.state, "committed");
  const previousGeneration = path.join(committed.workspace, "payload");
  assert.equal(await readFile(path.join(previousGeneration, "index.html"), "utf8"), "last-good-build");

  await buildWeb({ rootDir: source, outDir: output });
  await assertCompleteOutput(output);
  await assert.rejects(readdir(committed.workspace), { code: "ENOENT" });
});

test("crash immediately after atomic exchange leaves a complete new generation and old generation is recoverable", async (t) => {
  const { source, output, lockPath } = await fixture(t);
  await mkdir(output);
  await writeFile(path.join(output, "index.html"), "last-good-build");
  await assert.rejects(buildWeb({ rootDir: source, outDir: output, testFailpoint: "crash-after-publish" }));
  await assertCompleteOutput(output);
  const swappedOwner = await waitForOwner(lockPath, (owner) => typeof owner.workspace === "string");
  const oldOutputInStage = path.join(swappedOwner.workspace, "payload");
  assert.equal(await readFile(path.join(oldOutputInStage, "index.html"), "utf8"), "last-good-build");

  await buildWeb({ rootDir: source, outDir: output });
  await assertCompleteOutput(output);
  await assert.rejects(readdir(swappedOwner.workspace), { code: "ENOENT" });
});

test("a symlinked output directory is rejected without touching its external target", async (t) => {
  const { source, base, output } = await fixture(t);
  const external = path.join(base, "external-target");
  await mkdir(external);
  await writeFile(path.join(external, "user-data.txt"), "must survive");
  await symlink(external, output, "dir");

  await assert.rejects(buildWeb({ rootDir: source, outDir: output }), /symbolic link/i);
  assert.equal((await lstat(output)).isSymbolicLink(), true);
  assert.equal(await readFile(path.join(external, "user-data.txt"), "utf8"), "must survive");
  assert.equal((await readdir(base)).some((name) => name.startsWith(".vercel-output.bloudia-stage-")), false);
});

test("a broken symlink output is rejected before lock or staging side effects", async (t) => {
  const { source, base, output } = await fixture(t);
  await symlink(path.join(base, "missing-target"), output);
  await assert.rejects(buildWeb({ rootDir: source, outDir: output }), /symbolic link/i);
  assert.equal((await lstat(output)).isSymbolicLink(), true);
  assert.equal((await readdir(base)).some((name) => name.includes("bloudia-build.lock") || name.includes("bloudia-stage-")), false);
});

test("a symlinked parent component is rejected and its target remains unchanged", async (t) => {
  const { source, base } = await fixture(t);
  const external = path.join(base, "external-parent");
  await mkdir(external);
  await writeFile(path.join(external, "user-data.txt"), "untouched");
  const parentLink = path.join(base, "output-parent-link");
  await symlink(external, parentLink, "dir");
  const output = path.join(parentLink, "vercel-output");

  await assert.rejects(buildWeb({ rootDir: source, outDir: output }), /parent.*real directories|symbolic link/i);
  assert.equal(await readFile(path.join(external, "user-data.txt"), "utf8"), "untouched");
  assert.deepEqual(await readdir(external), ["user-data.txt"]);
});

test("parent traversal components fail closed before creating output", async (t) => {
  const { source, base } = await fixture(t);
  const output = `${base}/nested/../unexpected-output`;
  await assert.rejects(buildWeb({ rootDir: source, outDir: output }), /invalid component/i);
  await assert.rejects(stat(path.join(base, "unexpected-output")), { code: "ENOENT" });
});

test("a symlink substituted after output validation is detected and atomically rolled back", async (t) => {
  const { source, base, output } = await fixture(t);
  await mkdir(output);
  await writeFile(path.join(output, "previous.txt"), "previous generation stays intact");
  const external = path.join(base, `.${path.basename(output)}.bloudia-race-target`);
  await mkdir(external);
  await writeFile(path.join(external, "user-data.txt"), "external sentinel");

  await assert.rejects(
    buildWeb({ rootDir: source, outDir: output, testFailpoint: "replace-output-during-validation" }),
    /rolled back|changed during validation/i,
  );
  assert.equal((await lstat(output)).isSymbolicLink(), true);
  assert.equal(await readFile(path.join(external, "user-data.txt"), "utf8"), "external sentinel");
  const displacedOriginal = path.join(base, `.${path.basename(output)}.bloudia-race-original`);
  assert.equal(await readFile(path.join(displacedOriginal, "previous.txt"), "utf8"), "previous generation stays intact");
  assert.equal((await readdir(base)).some((name) => name.startsWith(".vercel-output.bloudia-stage-")), false);
});

test("an externally replaced non-directory output fails closed without deleting it", async (t) => {
  const { source, output } = await fixture(t);
  await writeFile(output, "user-file-to-preserve");
  await assert.rejects(buildWeb({ rootDir: source, outDir: output }));
  assert.equal(await readFile(output, "utf8"), "user-file-to-preserve");
});
