import test from "node:test";
import assert from "node:assert/strict";
import { BLOU_STYLE_MIN_SAMPLES, BlouStyleProfile } from "../services/blouStyleProfile.js";

const shortCasual = [
  "Oi, vc tá por aí? 😊",
  "Tô sim, valeu!",
  "Pode resumir pra mim?",
];

test("personalization is based only on broad writing signals after enough messages", () => {
  const profile = new BlouStyleProfile();
  assert.equal(profile.getPrompt(), "");
  for (const message of shortCasual.slice(0, BLOU_STYLE_MIN_SAMPLES - 1)) profile.recordMessage(message);
  assert.match(profile.getSummary(), /Em formação/);
  profile.recordMessage(shortCasual[2]);
  assert.match(profile.getSummary(), /Direto/);
  assert.match(profile.getSummary(), /Tom informal/);
  assert.match(profile.getSummary(), /Emojis ocasionais/);
  assert.match(profile.getPrompt(), /respostas concisas e diretas/);
  assert.match(profile.getPrompt(), /Não copie frases/);
});

test("formal and detailed writing signals produce restrained guidance", () => {
  const profile = new BlouStyleProfile();
  for (const message of [
    "Por favor, poderia explicar detalhadamente cada etapa, apresentar o contexto completo da proposta, comparar as alternativas disponíveis e indicar os critérios usados para chegar à conclusão final? Agradeço também exemplos que ajudem a entender cada escolha com clareza.",
    "Agradeço. Gostaria de compreender as premissas, os possíveis impactos, os limites conhecidos e as opções consideradas. Poderia organizar a resposta por etapas e explicar como cada critério influencia a decisão, incluindo exemplos práticos e uma breve síntese final?",
    "Prezado, poderia incluir os antecedentes relevantes, as opções avaliadas, as vantagens e desvantagens de cada abordagem, as incertezas ainda presentes e uma recomendação fundamentada para orientar os próximos passos?",
  ]) profile.recordMessage(message);
  assert.match(profile.getSummary(), /Detalhado/);
  assert.match(profile.getSummary(), /Tom formal/);
  assert.match(profile.getPrompt(), /tom mais formal/);
  assert.match(profile.getPrompt(), /explicações mais completas/);
});

test("style profile stores no raw message text and can be cleared or restored", () => {
  const profile = new BlouStyleProfile();
  profile.recordMessage("Minha frase pessoal com informação privada e um emoji 😊");
  const saved = profile.exportState();
  assert.equal(JSON.stringify(saved).includes("informação privada"), false);
  assert.deepEqual(new BlouStyleProfile(saved).exportState(), saved);
  assert.equal(profile.reset().samples, 0);
  assert.equal(profile.getPrompt(), "");
});

test("empty, non-text, and non-writing inputs are ignored", () => {
  const profile = new BlouStyleProfile();
  assert.equal(profile.recordMessage("   "), false);
  assert.equal(profile.recordMessage(null), false);
  assert.equal(profile.recordMessage("😊"), false);
  assert.equal(profile.exportState().samples, 0);
});
