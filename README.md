# Bloudia — chat público multi-modelo de IA

Aplicação mobile-first em JavaScript nativo, preparada para navegador, Android WebView e instalação como PWA. Qualquer pessoa pode criar uma conta Supabase; o proxy exige uma sessão JWT válida e mantém as chaves dos provedores exclusivamente no servidor.

## Estrutura do projeto

```text
.
├── index.html                  # ponto de entrada e metadados mobile
├── app.js                       # estado da aplicação, eventos e persistência
├── package.json                 # scripts locais, sem dependências de runtime
├── manifest.webmanifest         # instalação como PWA
├── service-worker.js            # cache do app shell offline
├── supabase/
│   ├── config.toml             # verify_jwt habilitado para a Edge Function
│   └── functions/bloudia-ai/
│       └── index.ts             # proxy autenticado e failover Groq
├── assets/                      # ícone do aplicativo
├── styles/                      # temas dark/light e layout responsivo
├── services/                    # Supabase, armazenamento, catálogo e adapters
├── components/                  # autenticação, chat, histórico e configurações
├── utils/                       # DOM seguro e renderização Markdown
└── tests/                       # testes do proxy, cadastro e failover
```

## Executar

Requer Python 3 para servir os módulos ES no navegador:

```bash
npm start
```

Abra `http://localhost:4173`. O cadastro é aberto: use **Criar conta**, confirme o e-mail e entre. **Continuar em modo demonstração** continua disponível para experimentar a interface sem chamar provedores. Os testes locais:

```bash
npm test
```

O app shell pode ser instalado como PWA e aberto em Android WebView com uma origem HTTPS. O histórico permanece no dispositivo; chamadas aos provedores exigem internet.

## Autenticação e publicação

O cadastro de e-mail está aberto no Supabase, mas a confirmação de e-mail continua habilitada. A Edge Function `bloudia-ai` mantém `verify_jwt=true`: qualquer pessoa pode criar uma conta e usar o proxy depois de confirmar e entrar. **Não é necessário configurar `BLOUDIA_ALLOWED_EMAILS`**; o proxy não usa lista privada de e-mails.

O app está publicado em `https://bloudia.vercel.app`. O `Site URL` do Supabase aponta para essa origem e a allowlist de redirects também aceita `http://localhost:4173` para desenvolvimento. O cadastro redireciona para a origem atual do app após a confirmação. A confirmação por e-mail permanece obrigatória; para uso público contínuo, configure um SMTP de envio confiável no Supabase.

O seletor do chat mostra somente modelos Gemini e Groq cujo secret esteja detectado pela Edge Function; modelos de outros provedores permanecem fora do chat. A seleção padrão é Gemini, e o catálogo alterna automaticamente para Groq se apenas a chave Groq estiver configurada.

## Secrets dos provedores

No painel Supabase, cadastre os valores diretamente em **Edge Functions → Secrets** — nunca no chat, no navegador ou no repositório:

- `GROQ_API_KEY_1` a `GROQ_API_KEY_10`: um secret para cada chave Groq. O `apiKeyRef` do modelo é o slot inicial; em HTTP 429 por limite/cota, o proxy tenta os outros slots configurados em ordem circular, no máximo uma vez cada. `GROQ_API_KEY` sem número é aceito como alias legado do slot 1; `GROQ_API_KEY_1` tem prioridade se ambos existirem.
- `GEMINI_API_KEY`.
- Opcionalmente, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` e `OPENROUTER_API_KEY`.

O failover só acontece em HTTP 429; erros de autenticação, modelo, servidor ou rede não provocam rotação. **Testar conexão** pode consumir tokens. Como o cadastro é público, configure limites e alertas de uso nos provedores e monitore a cota; contas abertas não tornam ilimitado o saldo das chaves.

## Dados e segurança

As chaves de provedor são lidas apenas pela Edge Function e não são enviadas pelo cliente. O navegador mantém a sessão Supabase em `sessionStorage`, o catálogo e preferências em `localStorage` e o histórico de conversa neste dispositivo. A migração elimina valores de chaves que tenham sido salvos em versões antigas.

Anexos aceitos são arquivos de texto/código de até 80 KB cada, limitados a cinco por mensagem.
