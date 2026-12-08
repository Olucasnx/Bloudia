#!/usr/bin/env node
import { OpenRouter } from "@openrouter/sdk";
import {
  DEFAULT_OPENROUTER_MODEL,
  readOpenRouterConfig,
  redactSecret,
  requestOpenRouterChat,
} from "../services/openrouter.js";

async function main() {
  let config;
  try {
    config = readOpenRouterConfig(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "OPENROUTER_API_KEY is not set.");
    process.exitCode = 1;
    return;
  }

  const prompt = process.argv.slice(2).join(" ").trim()
    || "Reply in Portuguese with one short sentence confirming the OpenRouter connection.";
  const client = new OpenRouter({
    apiKey: config.apiKey,
    appTitle: "Bloudia",
    retryConfig: { strategy: "none" },
    timeoutMs: 60000,
  });

  try {
    process.stderr.write(`OpenRouter model: ${config.model || DEFAULT_OPENROUTER_MODEL}\n`);
    await requestOpenRouterChat({
      client,
      model: config.model,
      prompt,
      onText: (delta) => process.stdout.write(delta),
    });
    process.stdout.write("\n");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error(`OpenRouter request failed: ${redactSecret(message, config.apiKey)}`);
    process.exitCode = 1;
  }
}

await main();
