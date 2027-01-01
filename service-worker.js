const CACHE_NAME = "bloudia-shell-v202";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./styles/tokens.css",
  "./styles/main.css",
  "./styles/freebuff.css",
  "./styles/model-picker.css",
  "./styles/product-tone.css",
  "./styles/design-system.css",
  "./styles/landing-concept.css",
  "./styles/auth-entry.css",
  "./styles/editorial-ui.css",
  "./styles/auth-responsive.css",
  "./styles/chatbot-theme.css",
  "./styles/ui-consistency.css",
  "./styles/blou.css",
  "./styles/blou-refinements.css",
  "./styles/blou-professional.css",
  "./styles/professional-refinement.css",
  "./styles/sitewide-detail-polish.css",
  "./styles/media-studio.css",
  "./styles/button-system.css",
  "./styles/experience-polish.css",
  "./assets/icons/sprite.svg",
  "./services/storage.js",
  "./services/assistantStatus.js",
  "./services/integrationStatus.js",
  "./services/modelUsage.js",
  "./services/aiProvider.js",
  "./services/supabaseClient.js",
  "./services/supabaseEnvironment.js",
  "./services/supabaseBootstrap.js",
  "./services/deviceMode.js",
  "./services/voiceChat.js",
  "./services/blouStyleProfile.js",
  "./services/blouNeuralCore.js",
  "./components/AuthScreen.js",
  "./components/BlouPet.js",
  "./components/BloudOrb.js",
  "./components/LandingPage.js",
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
  "./components/MediaStudio.js",
  "./utils/dom.js",
  "./utils/markdown.js",
  "./utils/sourceLinks.js",
  "./utils/staticProject.js",
  "./utils/staticProjectZip.js",
  "./app.js",
  "./assets/app-icon.svg",
  "./assets/brand-mark.svg",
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
  if (requestUrl.origin !== self.location.origin
    || requestUrl.pathname.startsWith("/api/")
    || requestUrl.pathname.endsWith("/supabase-runtime-config.js")) return;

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
        const exactCached = await caches.match(request);
        if (exactCached) return exactCached;
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        if (request.mode === "navigate") {
          return (await caches.match("./index.html")) ?? Response.error();
        }
        return Response.error();
      }),
  );
});
