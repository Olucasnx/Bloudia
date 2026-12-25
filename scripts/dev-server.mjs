#!/usr/bin/env node
import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { requireRequestSupabaseEnvironment, requireSupabaseEnvironment } from "../services/supabaseEnvironment.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED_ROOT_FILES = new Set(["index.html", "app.js", "manifest.webmanifest", "service-worker.js"]);
const ALLOWED_STATIC_DIRECTORIES = new Set(["assets", "components", "services", "styles", "utils"]);
const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"], [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"], [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"], [".mjs", "text/javascript; charset=utf-8"],
  [".png", "image/png"], [".svg", "image/svg+xml"], [".webmanifest", "application/manifest+json"],
  [".webp", "image/webp"], [".woff2", "font/woff2"],
]);

export async function loadLocalEnv(env = process.env, filePath = path.join(ROOT, ".env")) {
  let source;
  try { source = await readFile(filePath, "utf8"); } catch (error) {
    if (error?.code === "ENOENT") return env;
    throw error;
  }
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || Object.hasOwn(env, match[1])) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    env[match[1]] = value;
  }
  return env;
}

export function createDevRequestHandler({ env = process.env, rootDir = ROOT } = {}) {
  const root = path.resolve(rootDir);
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/api/runtime-config") {
      response.setHeader("Cache-Control", "no-store, max-age=0");
      response.setHeader("Vary", "Host");
      if (request.method !== "GET") {
        response.setHeader("Allow", "GET");
        response.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({ error: { code: "METHOD_NOT_ALLOWED", message: "Use GET." } }));
        return;
      }
      try {
        const config = requireRequestSupabaseEnvironment(env, request);
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        response.end(JSON.stringify(config));
      } catch {
        response.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({
          error: {
            code: "SUPABASE_RUNTIME_CONFIGURATION_UNAVAILABLE",
            message: "A configuração deste ambiente não está disponível.",
          },
        }));
      }
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end();
      return;
    }
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch {
      response.writeHead(400);
      response.end();
      return;
    }
    const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const filePath = path.resolve(root, relativePath);
    const firstSegment = relativePath.split(/[\\/]/, 1)[0];
    const permitted = relativePath.includes("/")
      ? ALLOWED_STATIC_DIRECTORIES.has(firstSegment)
      : ALLOWED_ROOT_FILES.has(relativePath);
    if (!permitted || (filePath !== root && !filePath.startsWith(`${root}${path.sep}`))) {
      response.writeHead(404);
      response.end();
      return;
    }
    try {
      const resolvedPath = await realpath(filePath);
      if (resolvedPath !== root && !resolvedPath.startsWith(`${root}${path.sep}`)) throw new Error("path escapes static root");
      const info = await stat(resolvedPath);
      if (!info.isFile()) throw new Error("not a file");
      const content = await readFile(resolvedPath);
      response.writeHead(200, {
        "Content-Type": MIME_TYPES.get(path.extname(filePath).toLowerCase()) ?? "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-cache",
      });
      response.end(request.method === "HEAD" ? undefined : content);
    } catch {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
    }
  };
}

async function start() {
  const env = await loadLocalEnv();
  const config = requireSupabaseEnvironment(env);
  if (config.environment !== "development") {
    throw new Error("npm start aceita somente configuração Supabase Development.");
  }
  const host = process.env.HOST || "0.0.0.0";
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT inválida.");
  const server = createServer(createDevRequestHandler({ env }));
  server.listen(port, host, () => {
    process.stdout.write(`Bloudia Development disponível em http://${host}:${port}. Configuração validada sem exibir credenciais.\n`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().catch((error) => {
    const code = error && typeof error === "object" && typeof error.code === "string" ? error.code : "LOCAL_CONFIGURATION_INVALID";
    process.stderr.write(`npm start interrompido por configuração local inválida (${code}). Nenhum valor de configuração foi exibido.\n`);
    process.exitCode = 1;
  });
}
