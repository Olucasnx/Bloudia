const CACHE_NAME = "bloudia-shell-v87";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./styles/tokens.css",
  "./styles/main.css",
  "./services/storage.js",
  "./services/assistantStatus.js",
  "./services/integrationStatus.js",
  "./services/groqModels.js",
  "./services/aiProvider.js",
  "./services/supabaseClient.js",
  "./services/deviceMode.js",
  "./services/voiceChat.js",
  "./components/AuthScreen.js",
  "./components/ProfileModal.js",
  "./components/Sidebar.js",
  "./components/DailyQuota.js",
  "./components/ChatArea.js",
  "./components/BrandMark.js",
  "./components/Composer.js",
  "./components/VoiceConversation.js",
  "./components/SettingsModal.js",
  "./components/ConnectorsModal.js",
  "./components/StaticProjectWorkspace.js",
  "./utils/dom.js",
  "./utils/markdown.js",
  "./utils/sourceLinks.js",
  "./utils/staticProject.js",
  "./utils/staticProjectZip.js",
  "./app.js",
  "./assets/app-icon.svg",
  "./assets/brand-mark.svg",
  "./assets/provider-logos/openrouter.svg",
  "./assets/provider-logos/groq.svg",
  "./assets/provider-logos/gemini.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => (
        key.startsWith("bloudia-shell-") && key !== CACHE_NAME
      )).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") {
          return (await caches.match("./index.html")) ?? Response.error();
        }
        return Response.error();
      }),
  );
});
