# SLIPMATE

> Paste your games as plain text → get a **real SportyBet booking code**.

## What it does

1. You paste matches any way you like (`Aston Villa win`, `Villa vs Leeds over 2.5`, `Leeds or draw @1.40`)
2. The parser trims it into a structured slip and matches real fixtures + live odds
3. One tap mints an **anonymous SportyBet booking code** you can open on any device
4. You place the bet yourself on SportyBet — **this tool never logs in, never stakes, never touches money**

## Supported pick types

- Team wins (`Arsenal win`, `Arsenal vs Chelsea`, lone team names)
- Over/Under (`over 2.5`, `under 1.5`)
- Double chance (`1x`, `x2`, `12`, `Leeds win or draw`, `draw or Leeds`)
- Draw (`draw`) and Draw-no-bet (`dnb`)

## Run locally

```bash
npm start   # → http://localhost:3001
```

Zero dependencies — plain Node.js (>=18).

## Architecture

| File | Role |
|---|---|
| `server.js` | HTTP server: `/api/parse` (text→slip), `/api/book` (selections→code), fixtures cache with stale fallback |
| `parser.js` | Text → raw picks → resolved legs (event/market/outcome ids) |
| `sportybet.js` | The ONLY file that talks to SportyBet (undocumented public web endpoints, anonymous, non-staking) |
| `index.html` | Mobile-first UI (all CSS/JS inline) |

## Honest caveats

- SportyBet has **no official public API** — we use the same public endpoints their own site uses. They can change or rate-limit them anytime; the site degrades gracefully to "manual mode" (trimmed text you can enter yourself) when that happens.
- Booking codes expire at the first kickoff of the earliest selected match.
- Not affiliated with SportyBet. 18+. Gamble responsibly.

## Deploy

GitHub upload + Render (Frankfurt region recommended — SportyBet rate-limits some data-center regions). Same flow as the ALPHAS project.
