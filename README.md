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

## Modelo e cota

O app oferece **Gemini 3.5 Flash-Lite pela API Gemini** como modelo padrão e **GPT-OSS 20B pela Groq** como alternativa. Muse/OpenRouter continua oculto enquanto a falha nas respostas é investigada. Falhas liberam a reserva e não consomem a cota.

A cota interna compartilhada é de **5 horas por usuário/dia**, renovada à meia-noite UTC. O saldo é descontado pelo tempo real de geração de cada resposta concluída; respostas interrompidas ou com falha liberam a reserva e não consomem cota. Durante a geração, o app mostra um cronômetro ao vivo; o saldo é exibido em horas. O Google e a Groq aplicam limites próprios; a disponibilidade da faixa gratuita do Gemini depende das cotas e regras atuais da conta e não representa uso ilimitado.

Para habilitar a Gemini, configure `GEMINI_API_KEY` nas secrets da Edge Function do projeto Supabase (Dashboard → Edge Functions → Secrets). Para a Groq, configure `GROQ_API_KEY`; secrets antigas `GROQ_API_KEY_1` a `GROQ_API_KEY_10` também são aceitas, usando apenas a primeira chave disponível. A chave Gemini para a API é separada do OAuth Google usado no login. As credenciais ficam no servidor; nunca as inclua no navegador, no `.env` versionado, no `localStorage` ou no Git.

## Apps conectados e modo Agente

O modo **Agente** pode pesquisar informações públicas na web pela ferramenta Google Search do Gemini sem depender de uma conexão Gmail/GitHub; as fontes retornadas pela busca aparecem junto à resposta. A pesquisa usa a mesma `GEMINI_API_KEY` já configurada no servidor. Não inclua informações privadas, dados pessoais ou credenciais em consultas públicas.

Quando conectados, o agente também consulta Gmail, issues e pull requests dos repositórios autorizados. Ele pode preparar um e-mail, uma nova issue ou um comentário, mas nenhuma escrita é executada automaticamente: a conversa mostra o destinatário/repositório, o assunto/título e o conteúdo; é preciso selecionar **Aprovar e executar** e confirmar no navegador. Pedidos pendentes expiram em 10 minutos e só podem ser usados pela conta que os criou.

Para habilitar as conexões na implantação:

1. Aplique as migrations do projeto (`supabase db push`) e publique as Edge Functions `bloudia-ai-proxy`, `bloudia-integrations`, `bloudia-oauth-callback` e `bloudia-agent`. O proxy encaminha o modo Agente para uma função com JWT obrigatório; o callback OAuth é público apenas para consumir estado de uso único.
2. Cadastre nas secrets do Supabase, somente no servidor: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GITHUB_APP_SLUG`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` e `BLOUDIA_INTEGRATION_ENCRYPTION_KEY`. Configure também `BLOUDIA_ALLOWED_ORIGINS` com as origens exatas permitidas, separadas por vírgula. `SUPABASE_SERVICE_ROLE_KEY` e `GEMINI_API_KEY` precisam estar disponíveis às Edge Functions. Nunca coloque esses valores no navegador, em `.env` versionado, no `localStorage`, no Git ou no chat.
3. No Google Cloud, use um OAuth Client Web e adicione `https://xzvuihlchawfpskumukw.supabase.co/functions/v1/bloudia-oauth-callback` como URI de redirecionamento. O Client OAuth precisa permitir os escopos Gmail de leitura e envio solicitados pelo fluxo; grants que não incluam ambos não são armazenados. A chave de integração deve ser uma chave aleatória de 32 bytes codificada em Base64 (por exemplo, gerada com `openssl rand -base64 32`).
4. Crie uma GitHub App e configure o **Setup URL** para o mesmo callback do Supabase. Conceda `Metadata: read`, `Issues: write` e `Pull requests: read`; publique o slug, ID e chave privada correspondente nas secrets do Supabase. A instalação permite escolher quais repositórios a App pode acessar.
5. No Bloudia, entre em **Configurações → Apps conectados**, conecte as contas e ative **Agente** no compositor para fazer consultas. O histórico e a prévia da aprovação ficam salvos localmente no dispositivo; tokens OAuth permanecem cifrados no servidor.

## Modo de voz

O botão de microfone abre uma **tela dedicada de conversa por voz**, com animação de ondas e estados de escuta, resposta e fala. A conversa segue por turnos: o que você disser é transcrito e enviado automaticamente; a resposta aparece no histórico escrito e é narrada; em seguida, o microfone volta a ouvir. Toque em **Encerrar conversa** para voltar ao chat. A conversa continua salva no histórico local do dispositivo.

O botão **Voz IA** é uma opção separada para narrar respostas de mensagens digitadas. A narração usa Gemini 2.5 Flash TTS com a voz `Aoede` e funciona com respostas de qualquer modelo de chat. Na conversa por voz, a narração é ativada para a sessão mesmo que a opção persistente Voz IA esteja desligada. Para sintetizar o áudio, o texto da resposta é enviado ao Gemini; o Bloudia não salva o arquivo de áudio. A geração depende da configuração `GEMINI_API_KEY` e está sujeita aos limites e às condições de cobrança da conta Google. Se a voz IA estiver temporariamente indisponível, o app tenta usar a voz de leitura do navegador como alternativa.

O reconhecimento de fala usa a API do navegador, reconhece em português brasileiro e requer permissão para o microfone; o suporte varia entre navegadores e dispositivos. O Bloudia salva no histórico o texto reconhecido, não grava nem armazena a fala original. O processamento do áudio pelo reconhecimento pode seguir as práticas do navegador.

## Testes

```bash
npm test
```

## Dados e interface

O histórico de conversas e as preferências ficam neste dispositivo. Configurações incluem instruções, criatividade, tema e limpeza do histórico. Anexos de texto e código têm limite de 80 KB por arquivo e cinco arquivos por mensagem.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:13498c046e6b069313dda4527e5711a3f37462b36fab6f65b59e8788494c32e2 -->

Nos modos Agente e Site, a mensagem e os anexos somam até 20.000 caracteres. Se ultrapassarem o limite, reduza o conteúdo ou use o Chat. Em conversas longas, o app avisa quando envia apenas o histórico recente.

<!-- /coderabbit-ai-generated:v1 -->
