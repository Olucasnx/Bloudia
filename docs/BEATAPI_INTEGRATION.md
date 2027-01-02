# Integração BeatAPI no Bloudia

## Escopo implementado

- **Chat de texto:** catálogo de `GET https://direct.beatapi.io/v1/models`, usando somente IDs retornados em `data[].id`. O seletor exibe a descoberta como `BeatAPI · …`; a seleção explícita é conferida novamente no backend antes de chamar `POST https://direct.beatapi.io/v1/chat/completions`.
- **Mídia:** tela independente **Mídia** para todos os modelos de imagem e vídeo retornados por `GET https://api.beatapi.io/v1/media/models?media_type=image|video`. A UI mostra as entradas e requisitos do schema e permite enviar os parâmetros JSON específicos do modelo, incluindo URLs de referências quando necessárias. Criar tarefa chama `POST /v1/images/tasks` ou `POST /v1/videos/tasks`; a UI consulta `GET /v1/tasks/{task_id}` usando `poll_after_seconds` e exibe os arquivos de resultado.
- As APIs de áudio, efeitos, workflows, busca, social, Ads, SEO, realtime e demais categorias não estão incluídas. Referências podem ser passadas como URLs nos parâmetros JSON do modelo; não há upload local integrado nem fluxos visuais dedicados para edição/variações. IDs de tarefa são exibidos para operações de acompanhamento que dependam deles.

## Credencial, autorização e custo

- A chave é lida apenas por uma Supabase Edge Function. O nome canônico é `BEAT_API_KEY`; o alias `BEATAPI_API_KEY` também é aceito para compatibilidade com o secret já configurado. Ela não é enviada ao navegador, retorno de catálogo, mensagens de erro ou logs.
- A chave compartilhada da conta pode gerar custos/créditos consumidos por todos os usuários autorizados do Bloudia. Não há cota ou contabilização isolada por usuário para mídia nesta versão; o saldo da conta BeatAPI é o limite compartilhado. Os detalhes de uso retornados pela BeatAPI são exibidos no cartão da tarefa quando disponíveis.
- No chat, a seleção **Automático** mantém a precedência dos provedores já existentes; a BeatAPI passa a ser fallback automático somente quando nenhum dos roteadores/provedores de chat já configurados oferece um modelo.
- A criação de imagem/vídeo fica disponível quando `BEAT_API_KEY` ou `BEATAPI_API_KEY` está configurada no servidor. A publicação para usuários deve considerar que não há cota ou contabilização isolada por pessoa e que qualquer usuário autenticado do app pode consumir o saldo compartilhado.
- No momento da implementação, o nome `BEAT_API_KEY` estava presente em Supabase **Bloudia** de produção e não constava no projeto **Bloudia Staging**. Nenhum secret foi copiado, editado ou exibido. A implantação em staging requer autorização e configuração própria; não se deve reutilizar automaticamente a credencial de produção.
- Os links de resultado da BeatAPI são temporários (a documentação informa pelo menos 72 horas). Salve os arquivos que quiser manter. A lista de tarefas da tela permanece apenas na memória da página; atualizar ou fechar a página limpa essa lista local, mas não cancela tarefas já aceitas.

## Arquitetura

- `supabase/functions/_shared/beatapi-adapter.js` concentra catálogo, chat, validação do schema de mídia, criação, polling e sanitização das URLs.
- `supabase/functions/bloudia-provider-chat/index.ts` executa as chamadas autenticadas e mantém a chave no servidor. A seleção de texto e de modelos de mídia é revalidada contra os catálogos da API.
- `supabase/functions/bloudia-ai-proxy/index.ts` encaminha as ações BeatAPI apenas à Edge Function que valida a sessão. A nova página chama o proxy autenticado Supabase; não envia chave no browser.
- `services/modelCatalog.js`, `services/aiProvider.js` e `components/MediaStudio.js` conectam o seletor de texto e a experiência separada de mídia.

## Implantação e validação

Os testes do adapter e dos handlers usam respostas simuladas e não gastam créditos nem comprovam o acesso real da chave. Para disponibilizar a alteração em preview, publique as Edge Functions correspondentes no Supabase de **staging**, configure `BEAT_API_KEY` separadamente e publique o frontend de preview. Antes de abrir a tela Mídia para usuários, defina controles adequados para o saldo compartilhado, pois não há quota individual nesta implementação. Nenhuma migration foi criada. A alteração de código não publica nem modifica produção por si só.
