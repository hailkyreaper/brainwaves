// Quick check that AI bots work. Makes 4 small Claude API calls (a tiny fraction of a cent in total).
//   PowerShell:  $env:ANTHROPIC_API_KEY="sk-ant-..."; node test/ai-check.js
const { aiEnabled, aiAnswers, aiJudge, AI_MODEL } = require('../ai-bots');
const CARDS = require('../cards');

(async () => {
  if (!aiEnabled()) {
    console.log('ANTHROPIC_API_KEY is not set, so AI bots are off.');
    process.exit(1);
  }
  console.log(`Model: ${AI_MODEL}`);
  const card = CARDS.find((c) => c.id === 'medium-hit-the-road') || CARDS[0];
  console.log(`Card: ${card.hint}`);
  for (const skill of ['easy', 'normal', 'smart']) {
    const t = Date.now();
    const answers = await aiAnswers(card, skill);
    console.log(`  ${skill.padEnd(6)} ${answers.join(' | ')}   (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  }
  const t = Date.now();
  const same = await aiJudge('Something you buy at a gas station', 'Coke', 'soda');
  console.log(`Close call "Coke" vs "soda": ${same ? 'counts' : "doesn't count"}   (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  console.log('AI bots are working.');
})().catch((err) => {
  console.error('AI check failed:', err.message);
  process.exit(1);
});
