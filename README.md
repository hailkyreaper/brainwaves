# Brainwaves 🔮

A couch party game about reading each other's minds. The TV is the game board, and everyone plays from their phone's browser. Nobody needs to install an app.

## Start a game

1. On the computer connected to the TV (HDMI, or cast the browser tab):
   ```
   npm install      # first time only
   npm start
   ```
2. Open **http://localhost:3000** in a browser on that computer, go fullscreen (F11), and click **Start a party**.
3. Everyone scans the QR code on the TV, or types the address it shows, and enters the 4-letter room code.
   Phones must be on the **same Wi-Fi** as the computer.
4. The first player to join is the VIP 👑. They start the game from their phone. You can also press Start or Enter on the TV.

> **Windows firewall:** the first time you run it, Windows asks whether Node.js can use the network.
> Allow **Private networks**, or phones won't be able to connect.

## Fire TV app

`firetv/` is a small app that opens the hosted game full screen on a Firestick. The built app is `public/tv.apk`, so the site serves it at `/tv.apk` for the Downloader app. Game changes show up in it automatically; it only needs rebuilding (`firetv/build.sh`) if the site's address changes. Back up `firetv/signing.jks`, which isn't in git: updates need the same key.

## How to play

1. **Your turn:** three cards are dealt face down on the TV. Each one shows a hint and its **difficulty**.
2. **Pick the card _or_ pick the partner, but not both:**
   - Pick the card, and the **spinner** picks your partner.
   - Pick the partner, and **everyone else votes** on your card. Do they give you a hard one to stop you, or will that hand you big points?
3. **Back to back:** you and your partner answer the card's 3 questions on your phones, without talking.
4. **Score:** both partners get points for matching answers:

   | Matches | 🟢 Easy | 🔵 Medium | 🟣 Hard | 🔮 Telepathic |
   |---|---|---|---|---|
   | 1 | 1 | 1 | 2 | 3 |
   | 2 | 2 | 3 | 5 | 7 |
   | 3 | 4 | 6 | 9 | 12 |

   Answers like "pizzas" and "Pizza" match automatically. Answers that are close but not the same ("sun" and "Sunday") become a **close call** for the Audience to judge. After the reveal, the pair can tap **We meant the same thing** on any miss to send it to the Audience. With 2 players, that counts straight away.
5. **Mind Meld:** 3 out of 3 is a Mind Meld 🧠. Each Mind Meld in a row after the first earns **+2 bonus** points.
6. **Audience bets:** while the pair answers, everyone else bets how many they'll match (0–3). An exact guess earns **+1**.
7. **Win:** first to 13 wins (or 7, 21 or 30). End-of-game awards include Soulmates, Mind Melder, Telepathy Master, Fortune Teller and Lone Wolf.

**Game setup** (on the host's phone): points to win, time to answer (30, 50 or 75 seconds), card levels, audience bets, **New cards only**, and the **How to play** intro, which shows before turn 1 of the first game.
Fresh cards only means the TV's browser remembers every card you've played, so they don't come back on later game nights. Use **↺ Reset** on the TV to start over.

Everyone picks a drawn face when they join (change it any time from the ⋯ menu on your phone), and each player gets their own colour.

Plays best with 3 to 13 players, but 2 works. With only 2 players, the card is picked randomly and there's no audience. **Testing with fewer people?** Press **＋ Add bot** in the lobby (on the TV or the VIP's phone). Bots take turns, vote, bet, judge and answer, and they sometimes "read the mind" of a human partner so you can see matches. Phones can lock or refresh mid-game, and they rejoin automatically.

## AI bots (optional)

Bots can use Claude (Anthropic's AI) to read each question and answer like a real player, and to judge close calls. Without it they use simple word lists.

1. Get an API key at https://console.anthropic.com (API keys page). Usage is billed to that account.
2. **On Render:** open your service → **Environment** → add `ANTHROPIC_API_KEY` with your key → save. Render redeploys automatically.
3. **On your PC:** before `npm start`, run `$env:ANTHROPIC_API_KEY="your key"` in PowerShell.
4. Check it works: `node test/ai-check.js` (a few tiny calls, well under a cent each).

The host's **Bots** pop-up shows whether AI is on. Bots use `claude-haiku-5-5`, the cheapest Claude model (a whole game costs well under a cent); set `BOT_MODEL` to use a different Claude model. If a call fails or the key is missing, bots fall back to word lists, so the game keeps going.

## Customize

- Cards live in `cards.js` (200 cards, 600 questions), grouped by difficulty. Each card is a hint plus 3 questions. Add your own!
- Scoring, the streak bonus and bet points are at the top of `server.js`.
- Timers are at the top of `server.js` too.

## Test

```
$env:PORT=3999; node server.js
# in another terminal
$env:PORT=3999; node test/simulate.js
$env:PORT=3999; node test/bots.js     # bots + 2-player games
```
