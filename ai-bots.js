// AI bots: Claude answers the card's questions (and judges close calls) the way a real player would.
// Needs ANTHROPIC_API_KEY in the environment. If it's missing, or a call fails or is slow, the
// game falls back to the word-list bots in bot-brains.js, so play never stops.
const Anthropic = require('@anthropic-ai/sdk');

const AnthropicClient = Anthropic.default || Anthropic;
const MODEL = process.env.BOT_MODEL || 'claude-haiku-5-5'; // the cheapest, fastest Claude model
const client = new AnthropicClient({ maxRetries: 1, timeout: 20000 });

const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// How each skill level plays.
const STYLE = {
  easy: 'You are a casual player who often goes with a slightly unusual pick. Give a plausible answer, but usually not the single most common one.',
  normal: 'Give a common answer that plenty of people would say, though not always the single most obvious one.',
  smart: 'Give the single most common, obvious answer that most people would write first. That is the answer your partner is most likely to write too.',
};

// One request with a JSON schema, so the reply is always parseable.
async function askJson(prompt, schema, maxTokens) {
  const response = await client.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: prompt }],
  });
  if (response.stop_reason === 'refusal') throw new Error('refused'); // falls back to word lists
  const text = response.content.find((b) => b.type === 'text');
  if (!text) throw new Error('no text in reply');
  return JSON.parse(text.text);
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 40);

// Returns three short answers, one per question.
async function aiAnswers(card, skill) {
  const prompt = [
    'You are playing Brainwaves, a family party game. You and your partner each answer the same 3 prompts',
    'in secret, and you score a point for every answer where you both wrote the same thing.',
    STYLE[skill] || STYLE.normal,
    'Answer each prompt in 1 to 3 words. Keep it family friendly. No explanations.',
    '',
    `Card theme: ${card.hint}`,
    ...card.questions.map((q, i) => `${i + 1}. ${q}`),
  ].join('\n');
  const schema = {
    type: 'object',
    properties: { answer1: { type: 'string' }, answer2: { type: 'string' }, answer3: { type: 'string' } },
    required: ['answer1', 'answer2', 'answer3'],
    additionalProperties: false,
  };
  const out = await askJson(prompt, schema, 1024);
  const answers = [out.answer1, out.answer2, out.answer3].map(clean);
  if (answers.some((a) => !a)) throw new Error('empty answer');
  return answers;
}

// Close call: did two players give the same answer?
async function aiJudge(question, a, b) {
  const prompt = [
    'In a party game, two players tried to give the same answer to a prompt.',
    `Prompt: ${question}`,
    `Player 1 wrote: "${clean(a)}"`,
    `Player 2 wrote: "${clean(b)}"`,
    'Would most people agree they gave the same answer? Count spelling differences, plurals, synonyms',
    'and clearly the same thing as the same. Related but different things (for example "cat" and "dog") do not count.',
  ].join('\n');
  const schema = {
    type: 'object',
    properties: { same: { type: 'boolean' } },
    required: ['same'],
    additionalProperties: false,
  };
  const out = await askJson(prompt, schema, 512);
  return out.same === true;
}

module.exports = { aiEnabled, aiAnswers, aiJudge, AI_MODEL: MODEL };
