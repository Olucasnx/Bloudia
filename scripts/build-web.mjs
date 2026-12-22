#!/usr/bin/env node
import { spawn } from "node:child_process";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUTPUT = "vercel-output";
const LOCK_RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), "build-web-lock.py");

async function validateOutputPath(rawPath, output) {
  if (typeof rawPath !== "string" || !rawPath || rawPath.includes("\0")
    || rawPath.split(/[\\/]+/).includes("..")) {
    throw new Error("The static build output path contains an invalid component.");
  }
  const root = path.parse(output).root;
  const parent = path.dirname(output);
  const relativeParent = path.relative(root, parent);
  let current = root;
  for (const component of relativeParent.split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new Error("The static build output parent must contain only real directories.");
      }
    } catch (error) {
      if (error?.code === "ENOENT") break;
      throw error;
    }
  }
  try {
    const info = await lstat(output);
    if (info.isSymbolicLink()) throw new Error("The static build output cannot be a symbolic link.");
    if (!info.isDirectory()) throw new Error("The existing static build output must be a real directory.");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

/** Build into a fresh generation; the lock runner atomically swaps it into place. */
export async function buildWeb({
  rootDir = ROOT,
  outDir = path.join(rootDir, DEFAULT_OUTPUT),
  testFailpoint = "",
  testHoldMs = 0,
} = {}) {
  const root = path.resolve(rootDir);
  const output = path.resolve(outDir);
  await validateOutputPath(outDir, output);
  const relative = path.relative(output, root);
  if (output === root || (relative && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) {
    throw new Error("The static build output cannot contain the source root.");
  }
  if (!Number.isSafeInteger(testHoldMs) || testHoldMs < 0 || testHoldMs > 30_000) {
    throw new Error("testHoldMs must be an integer between 0 and 30000");
  }

  const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
  const args = [LOCK_RUNNER, root, output, testFailpoint, String(testHoldMs)];
  await new Promise((resolve, reject) => {
    const child = spawn(python, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", (error) => reject(new Error(`Static build lock runner could not start (${error.code || error.name}).`)));
    child.once("close", (code, signal) => {
      if (code !== 0) {
        const reason = stderr.trim().split("\n").at(-1)
          || (signal
            ? `runner terminated (${signal}); publication may have committed, so do not assume the previous generation is active`
            : `runner exited (${code})`);
        reject(new Error(`Static build failed safely: ${reason}`));
        return;
      }
      try {
        const result = JSON.parse(stdout.trim().split("\n").at(-1));
        resolve({ outputDirectory: result.outputDirectory });
      } catch {
        reject(new Error("Static build runner returned an invalid completion record."));
      }
    });
  });
  return { outputDirectory: output };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await buildWeb();
    process.stdout.write(`Build estático do Bloudia concluído; configuração Supabase será validada em runtime. Saída: ${path.relative(ROOT, result.outputDirectory)}.\n`);
  } catch {
    process.stderr.write("Build estático interrompido; nenhum valor de ambiente foi exibido.\n");
    process.exitCode = 1;
  }
}
