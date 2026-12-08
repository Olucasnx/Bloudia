# Bloudia

Bloudia é um app de conversas mobile-first para navegador, Android WebView e instalação como PWA.

## Executar

Requer Python 3 para servir os módulos ES no navegador:

```bash
npm start
```

Abra `http://localhost:4173`. Entre ou crie uma conta para usar o assistente. A demonstração local permite explorar a interface sem gerar respostas conectadas.

## Login com Google

A tela de acesso usa o fluxo OAuth PKCE do Supabase. Para habilitar o botão **Continuar com Google**:

1. No Google Cloud, crie um OAuth Client ID do tipo aplicação Web e adicione como URI de redirecionamento autorizado: `https://xzvuihlchawfpskumukw.supabase.co/auth/v1/callback`.
2. No Supabase, abra **Authentication → Providers → Google**, habilite o provedor e configure o Client ID e o Client Secret do Google.
3. Em **Authentication → URL Configuration**, mantenha `https://bloudia.vercel.app` na Site URL e permita também os domínios de preview que pretende testar (e `http://localhost:4173` para desenvolvimento local).
4. Se a tela de consentimento do Google estiver em modo de teste, adicione as contas Google que farão o teste como usuários de teste.

O Client Secret deve ser cadastrado somente no painel do Supabase; não o coloque no código, no Git nem no chat.

Execute os testes com:

```bash
npm test
```

## OpenRouter

O seletor de modelos inclui o slug `meta/muse-ember-1.1:free`, obtido do catálogo OpenRouter. O Bloudia envia as mensagens pela mesma Supabase Edge Function autenticada (`bloudia-ai`), usando o SDK oficial `@openrouter/sdk`; a chave fica somente no servidor. Todos os modelos permitidos compartilham um orçamento diário de **300 minutos por usuário**, renovado à meia-noite UTC. O débito fixo acontece somente após um fluxo completo com texto; falhas e fluxos vazios liberam a reserva.

Se ainda não tiver uma chave, crie uma em [openrouter.ai/keys](https://openrouter.ai/keys). Configure-a como secret `OPENROUTER_API_KEY` no projeto Supabase (Dashboard → Edge Functions → Secrets). Nunca coloque a chave no navegador, no `.env` versionado, no `localStorage` ou no Git. Depois, com o Supabase CLI autenticado e o projeto linkado, publique a função:

```bash
supabase functions deploy bloudia-ai
```

A configuração `supabase/functions/bloudia-ai/deno.json` fixa a versão do SDK utilizada pela Edge Function. Faça login no Bloudia, abra o seletor de modelos, escolha **OpenRouter → Muse Ember 1.1 · Free** e envie uma mensagem. Quando a consulta de status está saudável, o seletor só exibe slugs validados e configurados. Se nenhum provedor puder ser validado, a allowlist local permanece disponível para permitir uma tentativa; sem a secret, a resposta orienta a criar a chave.

Para testar uma chamada diretamente pelo terminal, o script abaixo também usa o SDK e lê a chave do ambiente. Ele não substitui a configuração da secret Supabase necessária para o chat web:

```bash
npm install
read -s -p "OpenRouter API key: " OPENROUTER_API_KEY; echo
export OPENROUTER_API_KEY
npm run openrouter:chat -- "Responda em português com uma saudação curta."
unset OPENROUTER_API_KEY
```

O teste CLI usa `meta/muse-ember-1.1:free` por padrão; `OPENROUTER_MODEL` pode ser definido para testar outro slug de modelo de texto do catálogo OpenRouter.

## Configuração

O chat oferece modelos Groq e OpenRouter, sempre por meio da Edge Function autenticada. A pré-consulta limita o seletor aos slugs ativos e permitidos no servidor; se ela falhar, o app usa a allowlist local para ainda permitir uma tentativa. Para habilitar Groq, defina `GROQ_API_KEY` entre as secrets Supabase. Secrets antigas `GROQ_API_KEY_1` a `GROQ_API_KEY_10` também são aceitas, usando apenas a primeira chave disponível. As credenciais dos provedores são validadas no servidor e nunca devem ser incluídas no cliente.

O orçamento compartilhado é de **300 minutos por usuário/dia**. O custo debitado por resposta completa é fixo:

| Modelo | Débito |
| --- | ---: |
| GPT‑OSS 120B | 60 min |
| GPT‑OSS 20B | 15 min |
| Qwen 3.8 27B | 30 min |
| Muse Ember Free | 15 min |

A validação, reserva, confirmação e devolução do saldo são feitas no servidor. Para publicar uma alteração que inclua a nova migração, aplique primeiro o schema do Supabase e depois publique a Edge Function `bloudia-ai`.

Como o cadastro é aberto, configure limites e alertas de uso nas contas Supabase, Groq e OpenRouter.

## Dados e interface

O histórico de conversas e as preferências ficam neste dispositivo. Configurações incluem instruções, criatividade, tema e limpeza do histórico. Anexos de texto e código têm limite de 80 KB por arquivo e cinco arquivos por mensagem.
