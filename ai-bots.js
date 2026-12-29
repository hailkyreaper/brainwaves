// AI bots: Claude answers the card's questions (and judges close calls) the way a real player would.
// Needs ANTHROPIC_API_KEY in the environment. If it's missing, or a call fails or is slow, the
// game falls back to the word-list bots in bot-brains.js, so play never stops.
const Anthropic = require('@anthropic-ai/sdk');

const AnthropicClient = Anthropic.default || Anthropic;
const MODEL = process.env.BOT_MODEL || 'claude-haiku-5-5'; // the cheapest, fastest Claude model
const client = new AnthropicClient({ maxRetries: 1, timeout: 20000 });

const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

// How likely each skill level is to pick the 1st, 2nd, ... 5th most common answer.
// Bots pick independently, so two bots no longer always agree (two Smart bots match about half the time).
const WEIGHTS = {
  easy: [0.1, 0.15, 0.25, 0.25, 0.25],
  normal: [0.3, 0.3, 0.2, 0.15, 0.05],
  smart: [0.6, 0.25, 0.1, 0.05, 0],
};

function pick(list, skill) {
  const w = (WEIGHTS[skill] || WEIGHTS.normal).slice(0, list.length);
  const total = w.reduce((a, b) => a + b, 0) || 1;
  let r = Math.random() * total;
  for (let i = 0; i < w.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
  return list[0];
}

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

// The 5 most common answers for each question on a card, most popular first.
// Cached per card (cards are fixed), so every bot shares one call and repeats are free.
const candidateCache = new Map();
function aiCandidates(card) {
  if (candidateCache.has(card.id)) return candidateCache.get(card.id);
  const prompt = [
    'For a family party game where players try to give the same answer as their partner,',
    'list the 5 most common answers people would give to each prompt, most common first.',
    'Each answer is 1 to 3 words, family friendly, and different from the others in its list.',
    '',
    `Card theme: ${card.hint}`,
    ...card.questions.map((q, i) => `${i + 1}. ${q}`),
  ].join('\n');
  const list = { type: 'array', items: { type: 'string' } };
  const schema = {
    type: 'object',
    properties: { answers1: list, answers2: list, answers3: list },
    required: ['answers1', 'answers2', 'answers3'],
    additionalProperties: false,
  };
  const promise = askJson(prompt, schema, 1024).then((out) => {
    const lists = [out.answers1, out.answers2, out.answers3]
      .map((l) => (Array.isArray(l) ? l.map(clean).filter(Boolean).slice(0, 5) : []));
    if (lists.some((l) => !l.length)) throw new Error('empty answer list');
    return lists;
  });
  candidateCache.set(card.id, promise);
  promise.catch(() => candidateCache.delete(card.id)); // retry next time if it failed
  return promise;
}

// Returns three short answers, one per question, picked to suit the bot's skill.
async function aiAnswers(card, skill) {
  const lists = await aiCandidates(card);
  return lists.map((l) => pick(l, skill));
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
