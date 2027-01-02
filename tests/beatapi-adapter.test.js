import assert from "node:assert/strict";
import test from "node:test";
import {
  BeatApiError,
  createBeatMediaTask,
  fetchBeatChatCompletion,
  fetchBeatMediaModels,
  fetchBeatMediaTask,
  fetchBeatTextModels,
} from "../supabase/functions/_shared/beatapi-adapter.js";

const apiKey = "beatapi-test-secret-never-used-live";

function modelCatalog() {
  return Response.json({ data: [{
    id: "nano-banana-2",
    name: "Nano Banana 2",
    media_type: "image",
    provider: "Google",
    input_modes: ["text", "image"],
    requires_topup: false,
    input_schema: {
      type: "object",
      required: ["model", "prompt"],
      properties: {
        model: { type: "string" },
        prompt: { type: "string", title: "Prompt" },
        aspect_ratio: { type: "string", enum: ["1:1", "16:9"] },
        resolution: { type: "string", enum: ["1K", "2K"] },
        raw_payload: { type: "object" },
      },
    },
  }] });
}

test("BeatAPI text discovery uses authorized data[].id entries and sanitizes metadata", async () => {
  let requestedUrl = "";
  const models = await fetchBeatTextModels({ apiKey, fetchImpl: async (url, init) => {
    requestedUrl = String(url);
    assert.equal(init.headers.Authorization, `Bearer ${apiKey}`);
    return Response.json({ data: [
      { id: "claude-4.5-sonnet", name: "Claude 4.5 Sonnet", provider: "Anthropic" },
      { id: "gemini-4.1-pro", name: "Gemini 4.1 Pro" },
      { id: "bad model", name: "Bad" },
      { id: "claude-4.5-sonnet", name: "Duplicate" },
    ] });
  } });
  assert.equal(requestedUrl, "https://direct.beatapi.io/v1/models");
  assert.deepEqual(models, [
    { id: "claude-4.5-sonnet", displayName: "Claude 4.5 Sonnet", providerId: "beatapi", providerName: "Anthropic" },
    { id: "gemini-4.1-pro", displayName: "Gemini 4.1 Pro", providerId: "beatapi", providerName: "Empresa do modelo" },
  ]);
});

test("BeatAPI chat forwards only the selected text model and valid OpenAI-compatible payload", async () => {
  const completion = await fetchBeatChatCompletion({
    apiKey,
    model: "claude-4.5-sonnet",
    messages: [{ role: "user", content: "Oi" }],
    temperature: 0.4,
    maxOutputTokens: 120,
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "https://direct.beatapi.io/v1/chat/completions");
      assert.equal(init.headers.Authorization, `Bearer ${apiKey}`);
      assert.deepEqual(JSON.parse(init.body), {
        model: "claude-4.5-sonnet",
        messages: [{ role: "user", content: "Oi" }],
        stream: true,
        temperature: 0.4,
        max_tokens: 120,
      });
      return Response.json({ choices: [{ message: { content: "Olá" } }], usage: { prompt_tokens: 2, completion_tokens: 1 } });
    },
  });
  assert.equal(completion.jsonPayload.choices[0].message.content, "Olá");
});

test("media catalog preserves the full model schema for the model-specific form", async () => {
  const models = await fetchBeatMediaModels({ apiKey, mediaType: "image", fetchImpl: async (url, init) => {
    const parsed = new URL(String(url));
    assert.equal(parsed.origin, "https://api.beatapi.io");
    assert.equal(parsed.pathname, "/v1/media/models");
    assert.equal(parsed.searchParams.get("media_type"), "image");
    assert.equal(init.headers.Authorization, `Bearer ${apiKey}`);
    return modelCatalog();
  } });
  assert.equal(models.length, 1);
  assert.equal(models[0].providerName, "Google");
  assert.deepEqual(models[0].inputSchema.properties.aspect_ratio.enum, ["1:1", "16:9"]);
  assert.deepEqual(models[0].inputSchema.properties.raw_payload.type, "object");
  assert.deepEqual(models[0].required, ["model", "prompt"]);
  assert.equal(models[0].requiresTopup, false);
});

test("media discovery includes reference-only models and schemas with required arrays", async () => {
  const models = await fetchBeatMediaModels({ apiKey, mediaType: "video", fetchImpl: async () => Response.json({ data: { data: [{
    id: "pixverse-v7",
    name: "PixVerse V7",
    media_type: "video",
    input_modes: ["image", "reference"],
    input_schema: {
      type: "object",
      required: ["model", "prompt", "reference_images"],
      properties: {
        model: { type: "string" },
        prompt: { type: "string" },
        reference_images: { type: "array", items: { type: "string", format: "uri" }, minItems: 1 },
        duration: { type: "integer", enum: [4, 8, 12] },
      },
    },
  }] } }) });
  assert.equal(models.length, 1);
  assert.equal(models[0].id, "pixverse-v7");
  assert.deepEqual(models[0].inputModes, ["image", "reference"]);
  assert.deepEqual(models[0].required, ["model", "prompt", "reference_images"]);
  assert.equal(models[0].inputSchema.properties.reference_images.type, "array");
});

test("image task creation revalidates model schema and sanitizes task output", async () => {
  const seen = [];
  const task = await createBeatMediaTask({
    apiKey,
    mediaType: "image",
    input: { model: "nano-banana-2", prompt: "Uma paisagem ao pôr do sol", aspect_ratio: "16:9", resolution: "2K" },
    fetchImpl: async (url, init) => {
      const parsed = new URL(String(url));
      seen.push({ url: parsed.toString(), method: init.method, headers: init.headers, body: init.body });
      return parsed.pathname.endsWith("/v1/media/models")
        ? modelCatalog()
        : Response.json({ data: {
          id: "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ",
          model: "nano-banana-2",
          media_type: "image",
          status: "queued",
          poll_after_seconds: 5,
          output: null,
        } }, { status: 201 });
    },
  });
  assert.equal(seen[1].url, "https://api.beatapi.io/v1/images/tasks");
  assert.equal(seen[1].method, "POST");
  assert.ok(seen[1].headers["Idempotency-Key"]);
  assert.deepEqual(JSON.parse(seen[1].body), { model: "nano-banana-2", prompt: "Uma paisagem ao pôr do sol", aspect_ratio: "16:9", resolution: "2K" });
  assert.equal(task.id, "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ");
  assert.equal(task.status, "queued");
});

test("media task forwarding accepts required arrays and model-specific URLs from the published schema", async () => {
  const sent = [];
  const task = await createBeatMediaTask({
    apiKey,
    mediaType: "video",
    input: {
      model: "pixverse-v7",
      prompt: "A traveler crosses a desert at sunrise",
      reference_images: ["https://cdn.example.test/ref.png"],
      duration: 8,
    },
    fetchImpl: async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === "/v1/media/models") return Response.json({ data: { data: [{
        id: "pixverse-v7", name: "PixVerse V7", media_type: "video", input_modes: ["image", "reference"],
        input_schema: { type: "object", required: ["model", "prompt", "reference_images"], properties: {
          model: { type: "string" }, prompt: { type: "string" },
          reference_images: { type: "array", items: { type: "string" } }, duration: { type: "integer", enum: [4, 8, 12] },
        } },
      }] } });
      sent.push({ url: String(url), body: JSON.parse(init.body) });
      return Response.json({ data: { id: "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ", model: "pixverse-v7", media_type: "video", status: "queued" } }, { status: 201 });
    },
  });
  assert.deepEqual(sent[0].body, {
    model: "pixverse-v7", prompt: "A traveler crosses a desert at sunrise", reference_images: ["https://cdn.example.test/ref.png"], duration: 8,
  });
  assert.equal(task.mediaType, "video");
});

test("media input rejects schema-unknown options and task output discards non-BeatAPI URLs", async () => {
  await assert.rejects(createBeatMediaTask({
    apiKey,
    mediaType: "image",
    input: { model: "nano-banana-2", prompt: "test", admin: true },
    fetchImpl: async () => modelCatalog(),
  }), (error) => error instanceof BeatApiError && error.status === 400);

  const task = await fetchBeatMediaTask({ apiKey, taskId: "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ", fetchImpl: async (url) => {
    assert.equal(String(url), "https://api.beatapi.io/v1/tasks/task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ");
    return Response.json({ data: {
      id: "task_7Qm2Xc9LpR4vT8sKa1Nf6YbH3eWdJ0uZ", model: "nano-banana-2", media_type: "image", status: "succeeded",
      output: { media: [
        { type: "image", url: "https://media.beatapi.io/outputs/task.png", mime_type: "image/png" },
        { type: "image", url: "https://attacker.example/fake.png", mime_type: "image/png" },
      ] },
      usage: { credits_charged: 0.04, credits_refunded: 0 },
    } });
  } });
  assert.equal(task.media.length, 1);
  assert.equal(task.media[0].url, "https://media.beatapi.io/outputs/task.png");
  assert.equal(task.usage.creditsCharged, 0.04);
});
