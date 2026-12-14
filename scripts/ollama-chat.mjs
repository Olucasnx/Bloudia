#!/usr/bin/env node
import {
  createOllamaClient,
  formatOllamaError,
  readOllamaConfig,
  requestOllamaChat,
} from "../services/ollama.js";

async function main() {
  let config;
  try {
    config = readOllamaConfig(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "OLLAMA_API_KEY is not set.");
    process.exitCode = 1;
    return;
  }

  const prompt = process.argv.slice(2).join(" ").trim()
    || "Responda em português com uma frase curta confirmando a conexão com Ollama Cloud.";
  const client = createOllamaClient(config.apiKey);

  try {
    process.stderr.write(`Ollama model: ${config.model}\n`);
    await requestOllamaChat({
      client,
      model: config.model,
      prompt,
      onText: (delta) => process.stdout.write(delta),
    });
    process.stdout.write("\n");
  } catch (error) {
    console.error(`Ollama request failed: ${formatOllamaError(error, config.apiKey)}`);
    process.exitCode = 1;
  }
}

await main();
