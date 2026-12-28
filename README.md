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

## How to play

- **Mind Reader rounds:** one player is the Mind Reader and secretly answers a prompt ("A pizza topping"). Everyone else guesses what they wrote.
  Each matching guess earns that player **3 points**, and the Mind Reader gets **1 point per match**.
  The Mind Reader confirms matches on their phone. Close answers like "pizzas" and "Pizza" are pre-ticked.
- **Hive Mind rounds:** everyone answers, and you get a point for every other player who said the same thing.
- **Finale:** the last round is a double-points Hive Mind.

Phones can lock or refresh mid-game. They rejoin automatically.

## Customize

- Prompts live in `prompts.js`. Add your family's in-jokes.
- Timers and points are at the top of `server.js`.

## Test

```
set PORT=3999 && node server.js
# in another terminal
set PORT=3999 && node test/simulate.js
```
