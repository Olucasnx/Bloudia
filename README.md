# Bloudia — assistente de IA integrado

Bloudia é um app de chat mobile-first, preparado para navegador, Android WebView e instalação como PWA. O app usa uma sessão autenticada do Supabase e uma Edge Function como gateway; chaves de provedores e URLs de endpoints ficam exclusivamente no servidor.

## Executar

Requer Python 3 para servir os módulos ES no navegador:

```bash
npm start
```

Abra `http://localhost:4173`. O cadastro no Supabase é aberto; use **Criar conta**, confirme o e-mail e entre. **Continuar em modo demonstração** permite experimentar a interface sem chamar provedores. Para executar os testes locais:

```bash
npm test
```

O shell do app pode ser instalado como PWA e aberto em Android WebView usando uma origem HTTPS. O histórico de conversas e os perfis ficam neste dispositivo; chamadas ao gateway precisam de internet.

## Arquitetura e segurança

O navegador autentica com o Supabase e chama apenas a Edge Function `bloudia-ai`, com `verify_jwt=true`. A função valida a presença do bearer token, limita o tamanho das solicitações e conserva as chaves no ambiente do servidor. O cliente envia mensagens, preferências de geração e um **ID de rota permitido**; ele não escolhe um URL, não fornece uma chave e não pode substituir o ID de modelo configurado no servidor.

O cadastro de e-mail é aberto, com confirmação de e-mail habilitada. Não é necessário configurar `BLOUDIA_ALLOWED_EMAILS`: o proxy não usa uma lista privada de usuários. Configure limites e alertas nos provedores para controlar o consumo de um serviço com cadastro público.

O app está publicado em `https://bloudia.vercel.app`; a interface desta branch deve ser publicada separadamente para chegar a essa origem. O `Site URL` do Supabase aponta para essa origem e a allowlist de redirects também aceita `http://localhost:4173`. Para uso público contínuo, configure um SMTP de envio confiável no Supabase.

## Gateway Bloudia e modelos

“Ter uma API própria” pode significar ter o **gateway Bloudia**: um endpoint autenticado que recebe as conversas, aplica regras da aplicação e encaminha as solicitações a provedores LLM. Isso não exige treinar um modelo gigante do zero. O gateway Bloudia já preserva a validação da sessão, o streaming, o cancelamento e o failover entre provedores.

Em **Configurações → Seu gateway. Suas rotas**, o app mostra os modelos e endpoints que o servidor registrou. É possível criar perfis locais com um nome, uma rota registrada, instruções, criatividade e limite de resposta. O seletor rápido de perfis fica no cabeçalho. Perfis e preferências não armazenam URLs ou segredos.

O perfil **Bloudia Auto** conserva o failover: tenta Gemini e depois Groq quando há uma falha recuperável antes do início do streaming; se somente um estiver configurado, usa essa rota. Depois que o streaming começa, a resposta não é repetida em outro provedor. Um perfil fixo usa apenas a rota selecionada — e ainda passa pela Edge Function e pela sessão Supabase.

### Rotas existentes

Defina estas secrets em **Supabase → Edge Functions → Secrets**:

- `GEMINI_API_KEY` — habilita Gemini.
- `GROQ_API_KEY_1` a `GROQ_API_KEY_10` — um secret por chave Groq. `GROQ_API_KEY` continua aceito como alias legado do slot 1; `GROQ_API_KEY_1` tem prioridade se ambos existirem.
- `BLOUDIA_GEMINI_MODEL` e `BLOUDIA_GROQ_MODEL` — opcionais; substituem os IDs de modelo padrão `gemini-3.5-flash-lite` e `openai/gpt-oss-120b`.

A rotação das chaves Groq acontece somente em HTTP 429: o servidor começa em `BLOUDIA_GROQ_START_SLOT` (padrão `1`), percorre os slots configurados em ordem circular e tenta cada chave no máximo uma vez. Essa rotação é diferente do failover automático entre Gemini e Groq.

### Registrar um endpoint OpenAI-compatible

Endpoints adicionais são registrados **por um administrador no servidor**, em `BLOUDIA_CUSTOM_ROUTES`, uma secret JSON de até 20 rotas. Por exemplo:

```json
[
  {
    "id": "qwen-openrouter",
    "name": "Qwen 3 via OpenRouter",
    "modelId": "qwen/qwen3-32b",
    "endpoint": "https://openrouter.ai/api/v1/chat/completions",
    "endpointLabel": "OpenRouter",
    "apiKeyEnv": "OPENROUTER_API_KEY",
    "maxTokensField": "max_tokens"
  }
]
```

Cadastre também a secret `OPENROUTER_API_KEY` no ambiente da Edge Function. O campo `apiKeyEnv` é somente o **nome** dessa secret; nunca coloque o valor da chave no JSON. `endpoint` precisa ser um URL HTTPS remoto sem usuário, senha, query string ou fragmento. Endereços locais e URLs com IP literal são rejeitados. `endpointLabel` é um rótulo seguro exibido nas configurações; o endereço completo permanece no servidor.

Publique a versão atualizada de `bloudia-ai` e cadastre as secrets correspondentes; depois disso, o endpoint aparece na lista do app. O usuário pode criar um perfil com esse ID e escolher o modelo/endpoint registrado. O cliente não pode registrar um URL próprio nem mudar o endpoint de uma rota; isso evita expor credenciais e impede que uma solicitação do navegador vire acesso a um host arbitrário.

## Experiência e dados

A interface usa tema escuro como padrão, ações em lima (`#d7ff45`), alvos de toque grandes, safe areas e altura dinâmica para o teclado virtual. O compositor mantém sugestões rápidas, anexos de texto, streaming e botão explícito para interromper a geração. Respostas Markdown incluem blocos de código com rolagem horizontal e ação de copiar.

A sessão Supabase permanece no armazenamento de sessão; preferências e perfis ficam em `localStorage`; conversas ficam neste dispositivo. A inicialização remove o catálogo local antigo de provedores, incluindo quaisquer valores de chaves que tenham sido salvos por versões anteriores. Anexos aceitos são arquivos de texto/código de até 80 KB cada, limitados a cinco por mensagem.
