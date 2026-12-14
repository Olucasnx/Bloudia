import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GROQ_MODEL_ID, DEFAULT_MODEL_ID, GEMMA_MODEL_ID, MODEL_CATALOG } from "../services/groqModels.js";

globalThis.window = { addEventListener() {}, localStorage: { setItem() {} } };
const { BloudiaApp } = await import("../app.js");

function makeApp({ invokeFunction, controller = new AbortController() }) {
  const chat = { id: "chat-1", title: "Teste", messages: [], updatedAt: Date.now() };
  const assistantMessage = { id: "assistant-1", role: "assistant", content: "", status: "streaming" };
  chat.messages.push(assistantMessage);
  const app = Object.create(BloudiaApp.prototype);
  app.authSession = { user: { id: "user-1" } };
  app.supabaseClient = { invokeFunction };
  app.settings = { systemPrompt: "", temperature: 0.7 };
  app.chats = [chat];
  app.activeChatId = chat.id;
  app.generations = new Map([[chat.id, { controller, messageId: assistantMessage.id }]]);
  app.searchSuggestionsByMessage = new Map();
  app.composer = { availableModels: MODEL_CATALOG };
  app.toasts = [];
  app.selectedModelId = GEMMA_MODEL_ID;
  app.scheduleStreamRender = () => {};
  app.updateDailyQuota = () => {};
  app.selectModel = (modelId) => { app.selectedModelId = modelId; };
  app.showToast = (message, type) => app.toasts.push({ message, type });
  app.renderAll = () => {};
  app.persist = () => {};
  app.refreshDailyQuota = async () => null;
  app.sidebar = { renderChats: () => {} };
  return { app, chat, assistantMessage, controller };
}

function quotaLimitedGemmaResponse() {
  return Response.json({
    error: { code: "RATE_LIMITED", provider: "gemini", message: "rate limited" },
  }, { status: 429 });
}

const groqStreamResponse = () => new Response([
  `data: ${JSON.stringify({ choices: [{ delta: { content: "Resposta da Groq." } }] })}\n\n`,
  "data: [DONE]\n\n",
].join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

const groundedStreamResponse = () => new Response([
  `data: ${JSON.stringify({ choices: [{ delta: { content: "Resposta pesquisada." } }] })}\n\n`,
  `event: sources\ndata: ${JSON.stringify({
    sources: [{ title: "Fonte oficial", url: "https://example.com/fonte" }],
    searchSuggestionsHtml: "<a>Google</a>",
  })}\n\n`,
  "data: [DONE]\n\n",
].join(""), { status: 200, headers: { "content-type": "text/event-stream" } });

const partialGemmaFailureResponse = () => {
  const partial = JSON.stringify({ choices: [{ delta: { content: "Gemma parcial." } }] });
  const failure = JSON.stringify({ error: { code: "PROVIDER_UNAVAILABLE" } });
  return new Response(`data: ${partial}\n\nevent: error\ndata: ${failure}\n\n`, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
};

function makeStaticProject(title = "Site de teste") {
  return {
    title,
    files: [
      { path: "index.html", content: "<!doctype html><main>Olá</main>" },
      { path: "styles.css", content: "main { color: black; }" },
      { path: "script.js", content: "document.title = 'Site';" },
    ],
  };
}

async function withLocalStorage(callback) {
  const originalWindow = globalThis.window;
  const entries = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, String(value)),
    },
  };
  try {
    await callback(entries);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
}

test("agent-mode generation calls the dedicated agent route and preserves pending approval cards", async () => {
  await withLocalStorage(async () => {
    const actionId = "00000000-0000-4000-8000-000000000001";
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async () => { assert.fail("agent mode must not call the normal chat route"); },
    });
    let request;
    app.settings.systemPrompt = "Use respostas curtas.";
    app.supabaseClient.invokeAgentFunction = async (payload, signal) => {
      request = { payload, signal };
      return Response.json({
        text: "Preparei a solicitação para sua revisão.",
        modelId: DEFAULT_GROQ_MODEL_ID,
        sources: [
          { title: "Fonte oficial", url: "https://example.com/guia" },
          { title: "URL insegura", url: "javascript:alert(1)" },
        ],
        pendingActions: [{
          id: actionId,
          provider: "github",
          actionType: "github_create_issue",
          title: "ignored client title",
          preview: { repository: "acme/roadmap", title: "Ajustar guia", body: "Adicionar detalhes." },
        }],
      });
    };

    await app.runGeneration(chat, [{ role: "user", content: "Crie uma issue." }], assistantMessage, controller, GEMMA_MODEL_ID, "agent");

    assert.deepEqual(request.payload, {
      action: "run",
      messages: [{ role: "user", content: "Crie uma issue." }],
      systemPrompt: "Use respostas curtas.",
    });
    assert.equal(request.signal, controller.signal);
    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "Preparei a solicitação para sua revisão.");
    assert.deepEqual(assistantMessage.sources, [{ title: "Fonte oficial", url: "https://example.com/guia" }]);
    assert.deepEqual(assistantMessage.pendingActions, [{
      id: actionId,
      provider: "github",
      actionType: "github_create_issue",
      title: "Criar issue no GitHub",
      preview: { repository: "acme/roadmap", title: "Ajustar guia", body: "Adicionar detalhes." },
      status: "pending",
    }]);
    assert.deepEqual(app.toasts, [{ message: "Gemini indisponível; continuei pela Groq.", type: undefined }]);
  });
});

test("agent requests cap long chat history to the backend message and context limits", async () => {
  const { app } = makeApp({ invokeFunction: async () => Response.json({}) });
  let request;
  app.supabaseClient.invokeAgentFunction = async (payload) => {
    request = payload;
    return Response.json({ text: "context bounded", pendingActions: [] });
  };
  const history = Array.from({ length: 35 }, (_, index) => ({
    role: index % 2 ? "assistant" : "user",
    content: `${index}: ${"x".repeat(10_000)}`,
  }));
  history[history.length - 1].role = "user";

  await app.requestAgent(history, new AbortController().signal);

  assert.equal(request.messages.length <= 24, true);
  assert.equal(request.messages.reduce((total, message) => total + message.content.length, 0) <= 70_000, true);
  assert.equal(request.messages.every((message) => message.content.length <= 20_000), true);
  assert.equal(request.messages.at(-1).role, "user");
});

test("new messages send recent valid history without failed or interrupted assistant responses", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.generations.clear();
  chat.messages = Array.from({ length: 90 }, (_, index) => ({
    role: index % 2 ? "assistant" : "user", content: `mensagem ${index}`,
    ...(index === 89 ? { status: "error", content: "resposta incompleta" } : {}),
  }));
  let history;
  app.beginGeneration = (_chat, messages) => { history = messages; return true; };
  assert.equal(app.submitMessage("Pergunta atual"), true);
  assert.ok(history.length <= 80);
  assert.equal(history[0].role, "user");
  assert.equal(history.at(-1).content, "Pergunta atual");
  assert.equal(history.some((message) => message.content === "resposta incompleta"), false);
  assert.match(app.toasts[0].message, /mensagens recentes/i);
});

test("large latest agent input is rejected before creating a message or losing the draft", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  chat.messages = [];
  app.generations.clear();
  assert.equal(app.submitMessage("Analise", [{ name: "arquivo.txt", text: "x".repeat(20_000) }], DEFAULT_MODEL_ID, "agent"), false);
  assert.equal(chat.messages.length, 0);
  assert.match(app.toasts[0].message, /grandes demais.*Chat/i);
});

test("chat bounds JSON bytes without cutting a current attachment or old messages in half", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.generations.clear();
  chat.messages = [
    { role: "user", content: "\\".repeat(320_000) },
    { role: "assistant", content: "Resposta anterior", status: "complete" },
  ];
  let history;
  app.beginGeneration = (_chat, messages) => { history = messages; return true; };
  const attachment = "Olá mundo".repeat(1_000);
  assert.equal(app.submitMessage("Veja", [{ name: "texto.txt", text: attachment }]), true);
  assert.deepEqual(history, [{ role: "user", content: `Veja\n\nConteúdo do arquivo “texto.txt”:\n${attachment}` }]);
});

test("regeneration excludes failed prior answers from its context", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.generations.clear();
  chat.messages = [
    { id: "u1", role: "user", content: "Primeira pergunta" },
    { id: "a1", role: "assistant", content: "Resposta parcial", status: "stopped" },
    { id: "u2", role: "user", content: "Segunda pergunta" },
    { id: "a2", role: "assistant", content: "Erro", status: "error" },
  ];
  let history;
  app.beginGeneration = (_chat, messages) => { history = messages; };
  app.regenerateResponse(chat.id, "a2");
  assert.deepEqual(history, [
    { role: "user", content: "Primeira pergunta" },
    { role: "user", content: "Segunda pergunta" },
  ]);
});

test("site agent requests send only approved local project files and require a structured project response", async () => {
  const { app } = makeApp({ invokeFunction: async () => Response.json({}) });
  const approvedProject = { id: "site-1", chatId: "chat-1", ...makeStaticProject("Projeto aprovado") };
  let request;
  app.supabaseClient.invokeAgentFunction = async (payload) => {
    request = payload;
    return Response.json({
      text: "Atualizei o portfólio.",
      pendingActions: [],
      sources: [],
      staticProject: makeStaticProject("Portfólio atualizado"),
    });
  };

  const result = await app.requestAgent([{ role: "user", content: "Adicione uma seção de contato." }], new AbortController().signal, {
    staticSiteMode: true,
    currentProject: approvedProject,
  });

  assert.equal(request.mode, "static-site");
  assert.deepEqual(request.projectContext, { title: "Projeto aprovado", files: approvedProject.files });
  assert.deepEqual(result.staticProject, makeStaticProject("Portfólio atualizado"));
  assert.equal(result.text, "Atualizei o portfólio.");
});

test("site visual references are sent to generation but their image bytes are never persisted in chat history", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.generations.clear();
  app.staticProjects = [];
  chat.messages = [];
  const imageData = "QUJDRA==";
  const attachment = {
    id: "image-1",
    name: "referencia.png",
    kind: "image",
    type: "image/jpeg",
    size: 12,
    data: imageData,
  };
  let history;
  app.beginGeneration = (_chat, messages) => { history = messages; return true; };

  assert.equal(app.submitMessage("Crie um site inspirado nesta referência.", [attachment], DEFAULT_MODEL_ID, "site"), true);
  assert.deepEqual(history.at(-1).images, [{ mimeType: "image/jpeg", data: imageData }]);
  assert.deepEqual(chat.messages[0].attachments, [{ name: "referencia.png", kind: "image" }]);
  assert.equal(JSON.stringify(chat.messages[0]).includes(imageData), false);
  assert.match(chat.messages[0].content, /imagem não é retida no histórico local/i);
  assert.equal(chat.messages[0].displayContent, "Crie um site inspirado nesta referência.");
});

test("visual references are rejected outside Site mode without consuming the draft", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.generations.clear();
  chat.messages = [];
  const attachment = { name: "referencia.jpg", kind: "image", type: "image/jpeg", data: "QUJDRA==" };
  app.beginGeneration = () => assert.fail("no generation should start outside Site mode");

  assert.equal(app.submitMessage("Analise", [attachment], DEFAULT_MODEL_ID, "chat"), false);
  assert.equal(chat.messages.length, 0);
  assert.match(app.toasts[0].message, /modo Site/i);
});

test("site requests preserve the last visual reference when preparing agent context", async () => {
  const { app } = makeApp({ invokeFunction: async () => Response.json({}) });
  let request;
  app.supabaseClient.invokeAgentFunction = async (payload) => {
    request = payload;
    return Response.json({ text: "Site pronto.", pendingActions: [], sources: [], staticProject: makeStaticProject() });
  };
  const image = { mimeType: "image/webp", data: "QUJDRA==" };

  await app.requestAgent([{ role: "user", content: "Siga esta referência.", images: [image] }], new AbortController().signal, {
    staticSiteMode: true,
  });

  assert.deepEqual(request.messages[0].images, [image]);
  assert.equal(request.mode, "static-site");
});

test("a follow-up site request can use the latest unapproved draft from the same conversation", () => {
  const { app, chat } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.staticProjects = [];
  const draft = makeStaticProject("Rascunho local");
  chat.messages.unshift({
    id: "previous-site-proposal",
    role: "assistant",
    content: "Proposta de site.",
    staticProject: { ...draft, projectId: "site-draft", status: "proposed" },
  });

  assert.deepEqual(app.getCurrentStaticProject(chat.id), {
    id: "site-draft",
    chatId: chat.id,
    ...draft,
  });
});

test("site mode stores a reviewable, unsaved HTML CSS and JavaScript proposal on the assistant message", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
    app.staticProjects = [];
    let requestOptions;
    app.requestAgent = async (_history, _signal, options) => {
      requestOptions = options;
      return {
        text: "Preparei o site para sua revisão.",
        pendingActions: [],
        sources: [],
        staticProject: makeStaticProject(),
      };
    };

    await app.runGeneration(chat, [{ role: "user", content: "Crie um portfólio." }], assistantMessage, controller, GEMMA_MODEL_ID, "site");

    assert.equal(requestOptions.staticSiteMode, true);
    assert.equal(requestOptions.currentProject, null);
    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "Preparei o site para sua revisão.");
    assert.equal(assistantMessage.staticProject.status, "proposed");
    assert.match(assistantMessage.staticProject.projectId, /^site-/);
    assert.deepEqual(assistantMessage.staticProject.files, makeStaticProject().files);
  });
});

test("agent writes require a second explicit browser confirmation before the approval API is called", async () => {
  const previousConfirm = window.confirm;
  const actionId = "00000000-0000-4000-8000-000000000002";
  const { app, chat, assistantMessage } = makeApp({ invokeFunction: async () => Response.json({}) });
  assistantMessage.status = "complete";
  assistantMessage.pendingActions = [{
    id: actionId,
    provider: "gmail",
    actionType: "gmail_send_email",
    title: "Enviar e-mail",
    preview: { to: "ana@example.com", subject: "Resumo", body: "Olá Ana" },
    status: "pending",
  }];
  let confirmations = 0;
  let apiCalls = 0;
  window.confirm = () => ++confirmations > 1;
  app.supabaseClient.invokeAgentFunction = async (payload) => {
    apiCalls += 1;
    assert.deepEqual(payload, { action: "approve", actionId });
    return Response.json({ status: "executed", result: { provider: "gmail", sent: true } });
  };

  try {
    await app.handleAgentAction(chat.id, assistantMessage.id, actionId, "approve");
    assert.equal(confirmations, 1);
    assert.equal(apiCalls, 0);
    assert.equal(assistantMessage.pendingActions[0].status, "pending");

    await app.handleAgentAction(chat.id, assistantMessage.id, actionId, "approve");
    assert.equal(confirmations, 2);
    assert.equal(apiCalls, 1);
    assert.equal(assistantMessage.pendingActions[0].status, "executed");
  } finally {
    if (previousConfirm === undefined) delete window.confirm;
    else window.confirm = previousConfirm;
  }
});

test("Gemma rate limits automatically fall back to Groq and notify the user", async () => {
  await withLocalStorage(async () => {
    const modelIds = [];
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async ({ modelId }) => {
        modelIds.push(modelId);
        return modelId === GEMMA_MODEL_ID ? quotaLimitedGemmaResponse() : groqStreamResponse();
      },
    });

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, GEMMA_MODEL_ID);

    assert.deepEqual(modelIds, [GEMMA_MODEL_ID, DEFAULT_GROQ_MODEL_ID]);
    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "Resposta da Groq.");
    assert.equal(app.selectedModelId, DEFAULT_GROQ_MODEL_ID);
    assert.deepEqual(app.toasts, [{ message: "Gemma indisponível; continuei pela Groq.", type: undefined }]);
    assert.equal(app.generations.has(chat.id), false);
  });
});

test("partial Gemma output is discarded before the Groq fallback streams", async () => {
  await withLocalStorage(async () => {
    const modelIds = [];
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async ({ modelId }) => {
        modelIds.push(modelId);
        return modelId === GEMMA_MODEL_ID ? partialGemmaFailureResponse() : groqStreamResponse();
      },
    });

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, GEMMA_MODEL_ID);

    assert.deepEqual(modelIds, [GEMMA_MODEL_ID, DEFAULT_GROQ_MODEL_ID]);
    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "Resposta da Groq.");
    assert.doesNotMatch(assistantMessage.content, /Gemma/);
  });
});

test("failed Groq fallback reports both the original model failure and fallback failure", async () => {
  await withLocalStorage(async () => {
    const modelIds = [];
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async ({ modelId }) => {
        modelIds.push(modelId);
        if (modelId === GEMMA_MODEL_ID) return quotaLimitedGemmaResponse();
        return Response.json({
          error: { code: "PROVIDER_UNAVAILABLE", provider: "groq", message: "temporarily unavailable" },
        }, { status: 502 });
      },
    });

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, GEMMA_MODEL_ID);

    assert.deepEqual(modelIds, [GEMMA_MODEL_ID, DEFAULT_GROQ_MODEL_ID]);
    assert.equal(assistantMessage.status, "error");
    assert.ok(assistantMessage.error.startsWith("Gemma indisponível; a Groq também falhou."));
    assert.deepEqual(app.toasts, [{ message: assistantMessage.error, type: "error" }]);
  });
});

test("completed Gemini responses display sources but keep Google grounding out of saved chats", async () => {
  await withLocalStorage(async (entries) => {
    let capturedSystemPrompt = "";
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async ({ systemPrompt }) => {
        capturedSystemPrompt = systemPrompt;
        return groundedStreamResponse();
      },
    });

    await app.runGeneration(chat, [{ role: "user", content: "Pesquise isso" }], assistantMessage, controller, DEFAULT_MODEL_ID);

    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "Resposta pesquisada.");
    assert.match(capturedSystemPrompt, /pesquisa na web disponível/i);
    assert.deepEqual(assistantMessage.sources, [{ title: "Fonte oficial", url: "https://example.com/fonte" }]);
    assert.equal(app.searchSuggestionsByMessage.get(assistantMessage.id), "<a>Google</a>");
    const savedChat = JSON.parse(entries.get("bloudia:chats:v1"))[0];
    assert.equal(Object.hasOwn(savedChat.messages[0], "sources"), false);
    assert.equal(JSON.stringify(savedChat).includes("searchSuggestionsHtml"), false);
  });
});

test("sources remain available when the user switches chats during generation", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => groundedStreamResponse() });
    app.activeChatId = "outro-chat";
    await app.runGeneration(chat, [{ role: "user", content: "Pesquise" }], assistantMessage, controller, DEFAULT_MODEL_ID);
    assert.deepEqual(assistantMessage.sources, [{ title: "Fonte oficial", url: "https://example.com/fonte" }]);
    assert.equal(app.searchSuggestionsByMessage.get(assistantMessage.id), "<a>Google</a>");
  });
});

test("a voice conversation speaks completed answers and resumes listening after playback", async () => {
  await withLocalStorage(async () => {
    let capturedSystemPrompt = "";
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async (payload) => {
        capturedSystemPrompt = payload.systemPrompt;
        return groqStreamResponse();
      },
    });
    const spoken = [];
    const listeningDelays = [];
    app.voiceConversation = {
      active: true,
      chatId: chat.id,
      state: "thinking",
      userText: "Olá",
      error: "",
      listenTimer: null,
    };
    const voiceViewUpdates = [];
    app.voiceConversationView = { update: (state) => voiceViewUpdates.push(state) };
    let responseRenderedBeforeSpeech = false;
    app.renderAll = () => {
      if (assistantMessage.status === "complete" && assistantMessage.content) responseRenderedBeforeSpeech = true;
    };
    app.voiceChat = {
      speak: async (text, options) => {
        spoken.push({ text, options });
        assert.equal(app.voiceConversation.state, "preparing-audio");
        assert.equal(responseRenderedBeforeSpeech, true);
        app.handleVoicePlaybackState("started");
        return true;
      },
    };
    app.scheduleVoiceConversationListening = (delay) => listeningDelays.push(delay);

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, DEFAULT_GROQ_MODEL_ID);

    assert.deepEqual(spoken, [{ text: "Resposta da Groq.", options: { waitForEnd: true } }]);
    assert.match(capturedSystemPrompt, /conversa por voz/i);
    assert.match(capturedSystemPrompt, /uma a três frases curtas/i);
    assert.match(capturedSystemPrompt, /Não invente fatos/i);
    assert.equal(app.voiceConversation.state, "speaking");
    assert.ok(voiceViewUpdates.every((state) => !Object.hasOwn(state, "userText") && !Object.hasOwn(state, "responseText")));
    assert.deepEqual(listeningDelays, [420]);
    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "Resposta da Groq.");
  });
});

test("a failed voice playback stays visible instead of silently resuming microphone listening", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => groqStreamResponse() });
    const listeningDelays = [];
    app.voiceConversation = {
      active: true,
      chatId: chat.id,
      state: "thinking",
      userText: "Olá",
      error: "",
      listenTimer: null,
    };
    const voiceViewUpdates = [];
    app.voiceConversationView = { update: (state) => voiceViewUpdates.push(state) };
    app.voiceChat = { speak: async () => false };
    app.scheduleVoiceConversationListening = (delay) => listeningDelays.push(delay);

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, DEFAULT_GROQ_MODEL_ID);

    assert.equal(assistantMessage.content, "Resposta da Groq.");
    assert.equal(app.voiceConversation.state, "error");
    assert.match(app.voiceConversation.error, /não consegui iniciar o áudio/i);
    assert.deepEqual(listeningDelays, []);
    assert.ok(voiceViewUpdates.some((state) => state.state === "error"));
  });
});

test("voice mode speaks a completed response only while its conversation is active", async () => {
  await withLocalStorage(async () => {
    let capturedSystemPrompt = "";
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async (payload) => {
        capturedSystemPrompt = payload.systemPrompt;
        return groqStreamResponse();
      },
    });
    const spoken = [];
    app.settings.voiceMode = true;
    app.voiceChat = { speak: (text) => spoken.push(text) };

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, DEFAULT_GROQ_MODEL_ID);

    assert.deepEqual(spoken, ["Resposta da Groq."]);
    assert.match(capturedSystemPrompt, /Não invente fatos/i);
    assert.match(capturedSystemPrompt, /não invente.*URLs/i);
    assert.equal(assistantMessage.status, "complete");
  });
});

test("voice mode does not read failed or stopped responses aloud", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async () => Response.json({ error: { message: "temporarily unavailable" } }, { status: 502 }),
    });
    const spoken = [];
    app.settings.voiceMode = true;
    app.voiceChat = { speak: (text) => spoken.push(text) };

    await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, DEFAULT_GROQ_MODEL_ID);

    assert.equal(assistantMessage.status, "error");
    assert.deepEqual(spoken, []);
  });
});

test("stopping a Gemma request does not start a Groq fallback", async () => {
  await withLocalStorage(async () => {
    const modelIds = [];
    let controller;
    const result = makeApp({
      invokeFunction: async ({ modelId }) => {
        modelIds.push(modelId);
        controller.abort();
        return quotaLimitedGemmaResponse();
      },
    });
    controller = result.controller;

    await result.app.runGeneration(
      result.chat,
      [{ role: "user", content: "Olá" }],
      result.assistantMessage,
      controller,
      GEMMA_MODEL_ID,
    );

    assert.deepEqual(modelIds, [GEMMA_MODEL_ID]);
    assert.equal(result.assistantMessage.status, "stopped");
    assert.deepEqual(result.app.toasts, []);
  });
});

test("Gemini provider limits fall back to Groq without changing the selected model", async () => {
  const modelIds = [];
  const { app, chat, assistantMessage, controller } = makeApp({
    invokeFunction: async ({ modelId }) => {
      modelIds.push(modelId);
      return modelId === DEFAULT_MODEL_ID ? quotaLimitedGemmaResponse() : groqStreamResponse();
    },
  });
  app.selectedModelId = DEFAULT_MODEL_ID;
  await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, DEFAULT_MODEL_ID);
  assert.deepEqual(modelIds, [DEFAULT_MODEL_ID, DEFAULT_GROQ_MODEL_ID]);
  assert.equal(assistantMessage.status, "complete");
  assert.equal(assistantMessage.content, "Resposta da Groq.");
  assert.equal(app.selectedModelId, DEFAULT_MODEL_ID);
});

test("shared app quota exhaustion does not start a second provider request", async () => {
  let calls = 0;
  const { app, chat, assistantMessage, controller } = makeApp({
    invokeFunction: async () => {
      calls += 1;
      return Response.json({ error: { code: "DAILY_QUOTA_EXCEEDED" } }, { status: 429 });
    },
  });
  await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller, DEFAULT_MODEL_ID);
  assert.equal(calls, 1);
  assert.equal(assistantMessage.status, "error");
  assert.match(assistantMessage.error, /cota diária/);
});
