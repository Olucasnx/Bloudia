import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GROQ_MODEL_ID } from "../services/modelUsage.js";
import { installRuntimeSupabaseConfig } from "./helpers/test-supabase-config.js";

installRuntimeSupabaseConfig();
globalThis.window = { addEventListener() {}, localStorage: { setItem() {} } };
const { BloudiaApp } = await import("../app.js");

function makeApp({ invokeFunction, controller = new AbortController() }) {
  const chat = { id: "chat-1", title: "Teste", messages: [], updatedAt: Date.now() };
  const assistantMessage = { id: "assistant-1", role: "assistant", content: "", status: "streaming" };
  chat.messages.push(assistantMessage);
  const app = Object.create(BloudiaApp.prototype);
  app.authSession = { user: { id: "user-1" } };
  app.supabaseClient = { invokeFunction, getAccessToken: async () => "test-user-token" };
  app.settings = { systemPrompt: "", temperature: 0.7 };
  app.chats = [chat];
  app.activeChatId = chat.id;
  app.generations = new Map([[chat.id, { controller, messageId: assistantMessage.id }]]);
  app.searchSuggestionsByMessage = new Map();
  app.composer = {};
  app.toasts = [];
  app.scheduleStreamRender = () => {};
  app.updateDailyQuota = () => {};
  app.showToast = (message, type) => app.toasts.push({ message, type });
  app.renderAll = () => {};
  app.persist = () => {};
  app.refreshDailyQuota = async () => null;
  app.sidebar = { renderChats: () => {} };
  return { app, chat, assistantMessage, controller };
}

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

async function withFetch(mock, callback) {
  const previous = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await callback();
  } finally {
    globalThis.fetch = previous;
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

    await app.runGeneration(chat, [{ role: "user", content: "Crie uma issue." }], assistantMessage, controller, "agent");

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
    assert.deepEqual(app.toasts, [{ message: "Tarefa executada pelo modelo Groq.", type: undefined }]);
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

test("unknown Agent errors show a safe diagnostic reference without response content", async () => {
  const { app } = makeApp({ invokeFunction: async () => Response.json({}) });
  app.supabaseClient.invokeAgentFunction = async () => Response.json({
    error: { code: "FUNCTION_BOOT_FAILED", message: "private server detail" },
  }, {
    status: 503,
    headers: {
      "X-Bloudia-Proxy": "bloudia-ai-proxy",
      "X-Bloudia-Diagnostic-Store": "stored",
    },
  });

  await assert.rejects(
    () => app.requestAgent([{ role: "user", content: "private prompt" }], new AbortController().signal),
    (error) => {
      assert.equal(error.code, "FUNCTION_BOOT_FAILED");
      assert.match(error.message, /HTTP 503/);
      assert.match(error.message, /code FUNCTION_BOOT_FAILED/);
      assert.match(error.message, /proxy yes/);
      assert.match(error.message, /Agent no/);
      assert.match(error.message, /diagnostic stored/);
      assert.equal(error.message.includes("private server detail"), false);
      assert.equal(error.message.includes("private prompt"), false);
      return true;
    },
  );
});

test("Agent provider outages and truncated responses show clear safe guidance", async () => {
  const cases = [
    {
      code: "AGENT_PROVIDERS_UNAVAILABLE",
      status: 502,
      expected: /provedores de IA não conseguiram concluir a tarefa/i,
    },
    {
      code: "AGENT_RESPONSE_TRUNCATED",
      status: 502,
      expected: /cortada pelo limite de saída.*partes menores/i,
    },
  ];

  for (const item of cases) {
    const { app } = makeApp({ invokeFunction: async () => Response.json({}) });
    app.supabaseClient.invokeAgentFunction = async () => Response.json({
      error: { code: item.code, message: "private provider response" },
    }, { status: item.status });

    await assert.rejects(
      () => app.requestAgent([{ role: "user", content: "Crie uma implementação completa." }], new AbortController().signal),
      (error) => {
        assert.equal(error.code, item.code);
        assert.match(error.message, item.expected);
        assert.equal(error.message.includes("private provider response"), false);
        return true;
      },
    );
  }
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
  assert.equal(app.submitMessage("Analise", [{ name: "arquivo.txt", text: "x".repeat(20_000) }], "agent"), false);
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

  assert.equal(app.submitMessage("Crie um site inspirado nesta referência.", [attachment], "site"), true);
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

  assert.equal(app.submitMessage("Analise", [attachment], "chat"), false);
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

    await app.runGeneration(chat, [{ role: "user", content: "Crie um portfólio." }], assistantMessage, controller, "site");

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

test("normal chat uses /api/agent and preserves complete Markdown plus provider attribution", async () => {
  await withLocalStorage(async (entries) => {
    let request;
    let supabaseCalls = 0;
    const { app, chat, assistantMessage, controller } = makeApp({
      invokeFunction: async () => { supabaseCalls += 1; return Response.json({}); },
    });
    app.settings.systemPrompt = "Use respostas objetivas.";
    app.settings.temperature = 0.3;

    await withFetch(async (url, init) => {
      request = { url, init, payload: JSON.parse(init.body) };
      return Response.json({
        reply: "## Exemplo\n\n```js\nconsole.log('olá');\n```",
        providerUsed: "nvidia",
      });
    }, async () => {
      await app.runGeneration(chat, [{ role: "user", content: "Mostre um exemplo." }], assistantMessage, controller);
    });

    assert.equal(request.url, "/api/agent");
    assert.equal(request.init.method, "POST");
    assert.equal(request.init.signal, controller.signal);
    assert.deepEqual(request.payload.messages, [{ role: "user", content: "Mostre um exemplo." }]);
    assert.match(request.payload.systemPrompt, /Não invente fatos/i);
    assert.match(request.payload.systemPrompt, /Use respostas objetivas/);
    assert.equal(request.payload.temperature, 0.3);
    assert.equal(supabaseCalls, 0);
    assert.equal(assistantMessage.status, "complete");
    assert.equal(assistantMessage.content, "## Exemplo\n\n```js\nconsole.log('olá');\n```");
    assert.equal(assistantMessage.providerUsed, "nvidia");
    assert.equal(JSON.parse(entries.get("bloudia:chats:v1"))[0].messages.at(-1).providerUsed, "nvidia");
  });
});

test("normal chat shows API errors without retrying providers from the browser", async () => {
  await withLocalStorage(async () => {
    let calls = 0;
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
    await withFetch(async () => {
      calls += 1;
      return Response.json({ error: "Os provedores configurados não conseguiram responder ou atingiram seus limites. Tente novamente em alguns instantes." }, { status: 502 });
    }, async () => {
      await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller);
    });

    assert.equal(calls, 1);
    assert.equal(assistantMessage.status, "error");
    assert.match(assistantMessage.error, /provedores configurados.*atingiram seus limites/i);
    assert.deepEqual(app.toasts, [{ message: assistantMessage.error, type: "error" }]);
  });
});

test("Agent sources remain available when the user switches chats during generation", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
    app.activeChatId = "outro-chat";
    app.supabaseClient.invokeAgentFunction = async () => Response.json({
      text: "Resposta com fontes.",
      sources: [{ title: "Fonte oficial", url: "https://example.com/guia" }],
      pendingActions: [],
    });

    await app.runGeneration(chat, [{ role: "user", content: "Pesquise" }], assistantMessage, controller, "agent");

    assert.equal(assistantMessage.status, "complete");
    assert.deepEqual(assistantMessage.sources, [{ title: "Fonte oficial", url: "https://example.com/guia" }]);
  });
});

test("a voice conversation speaks a completed API answer and resumes listening after playback", async () => {
  await withLocalStorage(async () => {
    let capturedPayload;
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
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

    await withFetch(async (_url, init) => {
      capturedPayload = JSON.parse(init.body);
      return Response.json({ reply: "Resposta da conversa por voz.", providerUsed: "gemini" });
    }, async () => {
      await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller);
    });

    assert.deepEqual(spoken, [{ text: "Resposta da conversa por voz.", options: { waitForEnd: true } }]);
    assert.match(capturedPayload.systemPrompt, /conversa por voz/i);
    assert.match(capturedPayload.systemPrompt, /uma a três frases curtas/i);
    assert.match(capturedPayload.systemPrompt, /Não invente fatos/i);
    assert.equal(app.voiceConversation.state, "speaking");
    assert.ok(voiceViewUpdates.every((state) => !Object.hasOwn(state, "userText") && !Object.hasOwn(state, "responseText")));
    assert.deepEqual(listeningDelays, [420]);
    assert.equal(assistantMessage.status, "complete");
  });
});

test("a failed voice playback stays visible instead of silently resuming microphone listening", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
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

    await withFetch(async () => Response.json({ reply: "Resposta da conversa por voz.", providerUsed: "groq" }), async () => {
      await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller);
    });

    assert.equal(assistantMessage.content, "Resposta da conversa por voz.");
    assert.equal(app.voiceConversation.state, "error");
    assert.match(app.voiceConversation.error, /não consegui iniciar o áudio/i);
    assert.deepEqual(listeningDelays, []);
    assert.ok(voiceViewUpdates.some((state) => state.state === "error"));
  });
});

test("voice mode speaks a completed response only while enabled", async () => {
  await withLocalStorage(async () => {
    let capturedPayload;
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
    const spoken = [];
    app.settings.voiceMode = true;
    app.voiceChat = { speak: (text) => spoken.push(text) };

    await withFetch(async (_url, init) => {
      capturedPayload = JSON.parse(init.body);
      return Response.json({ reply: "Resposta para leitura.", providerUsed: "groq" });
    }, async () => {
      await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller);
    });

    assert.deepEqual(spoken, ["Resposta para leitura."]);
    assert.match(capturedPayload.systemPrompt, /Não invente fatos/i);
    assert.match(capturedPayload.systemPrompt, /não invente.*URLs/i);
    assert.equal(assistantMessage.status, "complete");
  });
});

test("voice mode does not read failed or stopped responses aloud", async () => {
  await withLocalStorage(async () => {
    const { app, chat, assistantMessage, controller } = makeApp({ invokeFunction: async () => Response.json({}) });
    const spoken = [];
    app.settings.voiceMode = true;
    app.voiceChat = { speak: (text) => spoken.push(text) };

    await withFetch(async () => Response.json({ error: "Provedores indisponíveis." }, { status: 502 }), async () => {
      await app.runGeneration(chat, [{ role: "user", content: "Olá" }], assistantMessage, controller);
    });

    assert.equal(assistantMessage.status, "error");
    assert.deepEqual(spoken, []);
  });
});

test("stopping an API request aborts the request and does not start another provider call in the browser", async () => {
  await withLocalStorage(async () => {
    let calls = 0;
    let observedSignal;
    const result = makeApp({ invokeFunction: async () => Response.json({}) });

    await withFetch(async (_url, init) => {
      calls += 1;
      observedSignal = init.signal;
      result.controller.abort();
      return Response.json({ error: "limite" }, { status: 502 });
    }, async () => {
      await result.app.runGeneration(
        result.chat,
        [{ role: "user", content: "Olá" }],
        result.assistantMessage,
        result.controller,
      );
    });

    assert.equal(calls, 1);
    assert.equal(observedSignal, result.controller.signal);
    assert.equal(result.assistantMessage.status, "stopped");
    assert.deepEqual(result.app.toasts, []);
  });
});


test("Agent fallback retries send a server-issued one-time token instead of a provider override", async () => {
  const { app } = makeApp({ invokeFunction: async () => Response.json({}) });
  let request;
  app.supabaseClient.invokeAgentFunction = async (payload) => {
    request = payload;
    return Response.json({
      text: "Resposta pelo provedor alternativo.",
      pendingActions: [],
      sources: [],
    });
  };

  await app.requestAgent(
    [{ role: "user", content: "Continue a tarefa original." }],
    new AbortController().signal,
    { fallbackApprovalToken: "A".repeat(43) },
  );

  assert.equal(request.fallbackApprovalToken, "A".repeat(43));
  assert.equal(Object.hasOwn(request, "approvedFallbackProvider"), false);
});
