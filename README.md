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

## Modo de voz

No campo de mensagem, o botão **Voz IA** ativa a leitura das respostas com a voz natural do Gemini; o microfone dita uma mensagem. Com o modo ativo, a fala reconhecida é enviada automaticamente ao terminar. Com o modo desligado, a transcrição fica no campo para revisão antes do envio. A opção fica salva neste dispositivo.

A leitura usa Gemini 2.5 Flash TTS com a voz `Aoede`, e funciona com respostas de qualquer modelo de chat. Para sintetizar o áudio, o texto da resposta é enviado ao Gemini; o Bloudia não salva o arquivo de áudio. A geração depende da configuração `GEMINI_API_KEY` e está sujeita aos limites e às condições de cobrança da conta Google. Se a voz IA estiver temporariamente indisponível, o app tenta usar a voz de leitura do navegador como alternativa.

O reconhecimento de fala usa a API do navegador e requer permissão para o microfone; o suporte varia entre navegadores e dispositivos. O Bloudia envia ao chat o texto reconhecido e não grava nem armazena a fala original.

## Testes

```bash
npm test
```

## Dados e interface

O histórico de conversas e as preferências ficam neste dispositivo. Configurações incluem instruções, criatividade, tema e limpeza do histórico. Anexos de texto e código têm limite de 80 KB por arquivo e cinco arquivos por mensagem.
