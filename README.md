# Bloudia — assistente de IA integrado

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
│       └── index.ts             # proxy autenticado e roteamento Gemini/Groq
├── assets/                      # ícone do aplicativo
├── styles/                      # temas dark/light e layout responsivo
├── services/                    # Supabase, armazenamento e fluxo de conversa
├── components/                  # autenticação, chat, histórico e preferências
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

O chat oferece um único assistente, sem seletor de API ou modelo. O navegador envia apenas a conversa e as preferências; a Edge Function escolhe Gemini como rota principal e tenta Groq automaticamente se houver uma falha recuperável antes do início da resposta. Se só Groq estiver configurado, ele assume a rota. Depois que o streaming começa, a geração não é repetida em outro provedor.

## Secrets e modelos do servidor

Cadastre os valores das chaves diretamente em **Supabase → Edge Functions → Secrets** — nunca no chat, no navegador ou no repositório:

- `GEMINI_API_KEY` para Gemini.
- `GROQ_API_KEY_1` a `GROQ_API_KEY_10`, um secret por chave Groq. `GROQ_API_KEY` sem número continua aceito como alias legado do slot 1; `GROQ_API_KEY_1` tem prioridade se ambos existirem.

A rotação de chaves Groq acontece **somente** em HTTP 429: o servidor começa em `BLOUDIA_GROQ_START_SLOT` (padrão `1`), percorre os slots configurados em ordem circular e tenta cada chave no máximo uma vez. Essa rotação é diferente do failover entre Gemini e Groq.

Os IDs de modelo também são definidos no servidor. Os padrões são `gemini-3.5-flash-lite` e `openai/gpt-oss-120b`, modelos atualmente disponíveis nos respectivos endpoints. Se necessário, podem ser substituídos por `BLOUDIA_GEMINI_MODEL` e `BLOUDIA_GROQ_MODEL` nos secrets da Edge Function. Usuários não precisam fornecer chaves nem escolher provedores ou modelos.

As chamadas consomem tokens. Como o cadastro é público, configure limites e alertas de uso nos provedores e monitore a cota.

## Dados e segurança

As chaves de provedor são lidas apenas pela Edge Function e nunca são enviadas pelo cliente. O navegador mantém a sessão Supabase em `sessionStorage`, as preferências em `localStorage` e o histórico de conversa neste dispositivo. A inicialização remove o catálogo local antigo, incluindo quaisquer valores de chaves que tenham sido salvos por versões anteriores.

Anexos aceitos são arquivos de texto/código de até 80 KB cada, limitados a cinco por mensagem.
