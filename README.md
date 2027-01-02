# Bloudia

Bloudia é um app de conversas mobile-first para navegador, Android WebView e instalação como PWA.

## Executar

Requer Node.js 20+:

```bash
cp .env.example .env
# Preencha SUPABASE_PROJECT_REF, SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY
npm start
```

Use somente um projeto Supabase Development dedicado ou a instância local do Supabase (`SUPABASE_PROJECT_REF=local`, `SUPABASE_URL=http://127.0.0.1:54321`). Não use os valores de Production. O servidor local carrega `.env`, valida a configuração e serve o endpoint sem cache `/api/runtime-config`; sem configuração válida ele não inicia. Abra `http://localhost:4173`. Como antes, `npm start` não executa o relay `/api/agent`; para testar essa rota local é necessário `vercel dev` com as variáveis locais apropriadas.

## Login com Google

A tela de acesso usa o fluxo OAuth PKCE do Supabase. Para habilitar o botão **Continuar com Google**:

1. No Google Cloud, crie um OAuth Client ID do tipo aplicação Web e autorize o callback do projeto Supabase que está sendo configurado: `<SUPABASE_URL>/auth/v1/callback` (por exemplo, para Supabase local: `http://127.0.0.1:54321/auth/v1/callback`). Cada projeto Supabase tem callback próprio; nunca substitua o callback de Production pelo de staging.
2. No projeto Supabase correspondente, abra **Authentication → Providers → Google** e configure credenciais OAuth destinadas àquele ambiente. Para staging, use um OAuth Client separado, com callback e credenciais exclusivos de staging; não copie o Client Secret de Production.
3. Em **Authentication → URL Configuration**, configure a Site URL e as redirect URLs para as origens daquele ambiente. Production usa `https://bloudia.vercel.app`; Preview deve permitir somente o domínio de Preview designado; Development pode permitir `http://localhost:4173`. Não adicione a origem Production à lista de staging sem uma necessidade aprovada.
4. Se a tela de consentimento do Google estiver em modo de teste, adicione contas sintéticas de staging como usuários de teste.

O Client Secret deve ser cadastrado somente no painel do Supabase; não o coloque no código, no Git nem no chat.

## Chat, provedores e cota

O chat normal do PWA envia as mensagens a `POST /api/agent`, uma rota da Vercel que encaminha a solicitação autenticada ao proxy e à Edge Function dedicada `bloudia-provider-chat` do Supabase. Ela tenta **NVIDIA NIM**, **Groq** e **Gemini**; quando Claude está explicitamente ativado e tem uma política de uso válida, ele também aparece no seletor e pode ser escolhido diretamente ou usado pela seleção Automática. Os provedores sem chave são ignorados e há fallback se uma conexão inicial ou chamada falhar; erros após o início do streaming encerram essa resposta. O adapter Anthropic usa Messages API e SSE, e só o texto final é apresentado. A lista de modelos é obtida do servidor; o app existente já encaminha a escolha à API autenticada.

As chaves dos provedores são lidas exclusivamente pelas Edge Functions do **Supabase**, nunca pelo código do navegador. Cadastre `CLAUDE_API_KEY`, `CLAUDE_API_ENABLED=true`, `CLAUDE_MODEL_ID` e `CLAUDE_MODEL_NAME` nas Edge Function Secrets de um ambiente Supabase isolado, depois publique `bloudia-provider-chat` e o proxy. Antes de ativar Claude, aplique a migration de cotas no ambiente autorizado e configure limites aprovados para a política por usuário; a migration inicial deixa Claude desligado e não define limites. A Edge Function solicita à Anthropic a contagem exata dos tokens da conversa antes de reservar o uso. Se a contagem, a chave ou a política falhar, a chamada é bloqueada com uma mensagem amigável; estimativas do navegador nunca são aceitas.

O `.env.example` lista os nomes das variáveis, mas a chave fica vazia. **Não** copie a chave para `.env`, Vercel, browser, `localStorage`, Git ou chat. A Vercel só mantém a configuração Supabase do ambiente; o `/api/agent` continua um relay autenticado, sem guardar nem usar a chave Anthropic. Para a prévia Vercel, configure as secrets no projeto Supabase de staging apontado pelas variáveis Preview da Vercel, nunca no projeto Production. O `GET /api/agent` informa provedores disponíveis sem devolver valores secretos.

`npm start` serve somente arquivos estáticos e não implementa `/api/agent`; para testar localmente use `supabase start` e `supabase functions serve` com um arquivo de ambiente ignorado pelo Git, ou `vercel dev` com Supabase Development dedicado. Os testes de integração usam mocks; nenhum teste automatizado chama Anthropic real. CORS não substitui controle de uso: usuários autenticados continuam sujeitos aos limites configurados pelo administrador.

A cota interna compartilhada de **5 horas por usuário/dia**, renovada à meia-noite UTC, continua aplicada aos modos **Agente** e **Site**. O chat normal usa as quotas próprias dos provedores e não consome essa cota interna. O compositor indica a rota automática do chat; Agente e Site continuam usando o modelo integrado.

## Catálogo de modelos de mídia

O seletor do compositor reúne os modelos de conversa do NightRouter e da BeatAPI com os modelos de imagem e vídeo da BeatAPI, inclusive na prévia local sem sessão. A lista é carregada por `bloudia-public-model-catalog`, uma Edge Function somente de leitura, com cache curto e `verify_jwt = false`; os schemas são sanitizados no servidor. Configure `BLOUDIA_API_KEY` e `BEAT_API_KEY` ou `BEATAPI_API_KEY` somente nas secrets do Supabase de staging para popular os catálogos. As chaves nunca vão ao navegador. Escolher um modelo na prévia é apenas local; enviar mensagens ou gerar mídia continua exigindo uma conta autenticada e usa os endpoints protegidos.

## Apps conectados e modo Agente

O modo **Agente** pode pesquisar informações públicas na web pela ferramenta Google Search do Gemini sem depender de uma conexão Gmail/GitHub; as fontes retornadas pela busca aparecem junto à resposta. A pesquisa usa a mesma `GEMINI_API_KEY` já configurada no servidor. Não inclua informações privadas, dados pessoais ou credenciais em consultas públicas.

Quando conectados, o agente também consulta Gmail, issues e pull requests dos repositórios autorizados. Ele pode preparar um e-mail, uma nova issue ou um comentário, mas nenhuma escrita é executada automaticamente: a conversa mostra o destinatário/repositório, o assunto/título e o conteúdo; é preciso selecionar **Aprovar e executar** e confirmar no navegador. Pedidos pendentes expiram em 10 minutos e só podem ser usados pela conta que os criou.

Para habilitar as conexões na implantação:

1. Aplique as migrations do projeto (`supabase db push`) e publique as Edge Functions `bloudia-provider-chat`, `bloudia-ai`, `bloudia-ai-proxy`, `bloudia-integrations`, `bloudia-oauth-callback` e `bloudia-agent`. O proxy encaminha o chat hospedado, modo Agente e voz às funções com JWT obrigatório; `bloudia-ai` permanece apenas para consultar tempos de resposta históricos; o callback OAuth é público apenas para consumir estado de uso único.
2. Cadastre nas secrets do Supabase, somente no servidor: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` e `BLOUDIA_INTEGRATION_ENCRYPTION_KEY`. Configure também `BLOUDIA_ALLOWED_ORIGINS` com as origens exatas permitidas, separadas por vírgula. `SUPABASE_SERVICE_ROLE_KEY`, `NVIDIA_API_KEY`, `GROQ_API_KEY` e `GEMINI_API_KEY` devem estar disponíveis às Edge Functions; a chave Gemini também é usada pelo Agente e pela voz. As variáveis cadastradas na Vercel não são compartilhadas automaticamente com o Supabase, mas as chaves de provedores do chat não precisam ser copiadas para a Vercel. Nunca coloque esses valores no navegador, em `.env` versionado, no `localStorage`, no Git ou no chat.
3. No Google Cloud, use um OAuth Client Web e adicione `<SUPABASE_URL>/functions/v1/bloudia-oauth-callback` para o projeto correspondente. Configure callbacks e credenciais OAuth independentes para staging e Production; não use o callback de Production em staging. O Client OAuth precisa permitir os escopos Gmail de leitura e envio solicitados pelo fluxo; grants que não incluam ambos não são armazenados. A chave de integração deve ser uma chave aleatória de 32 bytes codificada em Base64 (por exemplo, gerada com `openssl rand -base64 32`).
4. Crie uma GitHub App por ambiente e configure o **Setup URL** para `<SUPABASE_URL>/functions/v1/bloudia-oauth-callback` do projeto correspondente. Para staging, use uma App e credenciais próprias; não altere nem reutilize a App/Setup URL de Production. Conceda `Metadata: read`, `Issues: write` e `Pull requests: read`; publique somente o slug, ID e chave privada daquele ambiente nas Edge Function Secrets do Supabase correspondente. A instalação permite escolher quais repositórios a App pode acessar.
5. No Bloudia, entre em **Configurações → Apps conectados**, conecte as contas e ative **Agente** no compositor para fazer consultas. O histórico e a prévia da aprovação ficam salvos localmente no dispositivo; tokens OAuth permanecem cifrados no servidor.

## Modo de voz

O botão de microfone abre uma **tela dedicada de conversa por voz**, com animação de ondas e estados de escuta, resposta e fala. A conversa segue por turnos: o que você disser é transcrito e enviado automaticamente; a resposta aparece no histórico escrito e é narrada; em seguida, o microfone volta a ouvir. Toque em **Encerrar conversa** para voltar ao chat. A conversa continua salva no histórico local do dispositivo.

O botão **Voz IA** é uma opção separada para narrar respostas de mensagens digitadas. A narração usa Gemini 2.5 Flash TTS com a voz `Aoede` e funciona com respostas de qualquer modelo de chat. Na conversa por voz, a narração é ativada para a sessão mesmo que a opção persistente Voz IA esteja desligada. Para sintetizar o áudio, o texto da resposta é enviado ao Gemini; o Bloudia não salva o arquivo de áudio. A geração depende da configuração `GEMINI_API_KEY` e está sujeita aos limites e às condições de cobrança da conta Google. Se a voz IA estiver temporariamente indisponível, o app tenta usar a voz de leitura do navegador como alternativa.

O reconhecimento de fala usa a API do navegador, reconhece em português brasileiro e requer permissão para o microfone; o suporte varia entre navegadores e dispositivos. O Bloudia salva no histórico o texto reconhecido, não grava nem armazena a fala original. O processamento do áudio pelo reconhecimento pode seguir as práticas do navegador.

## API de desenvolvedor e catálogo de modelos

A API v1 e o formato OpenAI-compatible implementados estão documentados em [`docs/BLOUDIA_API_V1.md`](docs/BLOUDIA_API_V1.md), com o contrato OpenAPI em [`docs/openapi/bloudia-api-v1.yaml`](docs/openapi/bloudia-api-v1.yaml). A v1 publica apenas o alias `bloudia`; não anuncie modelos upstream como seleções públicas. O registro interno e o estado real das integrações estão em [`docs/BLOUDIA_MODEL_REGISTRY.md`](docs/BLOUDIA_MODEL_REGISTRY.md).

## Preparação de datasets para treinamento

O validador local SFT/DPO e as limitações do estágio de treinamento estão descritos em [`training/README.md`](training/README.md). Nenhum modelo próprio ou treinamento é declarado neste repositório.

## Testes

```bash
npm test
python3 -m unittest discover -s training -p 'test_*.py' -v
```

## Dados e interface

O histórico de conversas e as preferências ficam neste dispositivo. Configurações incluem instruções, criatividade, tema e limpeza do histórico. Anexos de texto e código têm limite de 80 KB por arquivo e cinco arquivos por mensagem.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:13498c046e6b069313dda4527e5711a3f37462b36fab6f65b59e8788494c32e2 -->

Nos modos Agente e Site, a mensagem e os anexos somam até 20.000 caracteres. Se ultrapassarem o limite, reduza o conteúdo ou use o Chat. Em conversas longas, o app avisa quando envia apenas o histórico recente.

<!-- /coderabbit-ai-generated:v1 -->
