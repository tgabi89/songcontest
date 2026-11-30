# 🎵 Gbor's Song Contest

A multiplayer song recognition party game in the style of SongPop Party. The host puts the game on a TV or laptop.
Up to **35 players** join from their phones by scanning a **QR code** or typing a **4-letter code**. Everyone hears a
clip, taps the right answer, and the fastest correct answers win.

- **Many games at once.** Every room is independent, so several groups can play at the same time.
- **Up to 25 minutes per game by default.** Number of songs, seconds per song and the time limit (up to 90 min, or none)
  can all be changed. **Play again** keeps the same players and shows an overall ranking across games.
- **Music from Deezer.** Free 30-second previews with no API key or account. New games default to the **Ages 35–50 mix**:
  big US hits from the 90s and 2000s (35% each) plus the 80s and 2010s (15% each), the songs people born around
  1976–1991 grew up with. You can also pick genre, decade and theme packs, Top USA/UK charts, search Deezer, or paste
  any Deezer playlist, album or artist link. Packs can be mixed.
- **English songs only** (on by default). Deezer doesn't record a song's language, so this uses English-focused sources
  plus a title check that drops songs in other languages or scripts. A few famous foreign-language hits are listed by
  name, and well-known English songs with foreign words (*Viva La Vida*, *C'est La Vie*) are kept.
- **Easy and harder songs mixed.** Songs are rated easy, medium or hard by how popular they are within their pack.
  *Mixed* (the default) plays about 45% easy, 35% medium and 20% hard songs. It opens with an easy one and never puts two
  hard songs in a row. *Easy* and *Hard* shift the blend. The big screen shows each song's level.
- **Music plays where you choose:** on the big screen (party in one room), on every phone (remote play), or both. Screens
  are clock-synced, so phones start the clip together.
- **Multiple choice** with 4 options. Players guess the song title, the artist, both, or a random mix.
- **Timer sounds:** three countdown beeps and a "go" as the clip starts, ticks over the last 5 seconds, and a game-show
  buzzer when time runs out (or a chime if everyone answered early). They are synthesized in the browser, play on the
  same screens as the music, and can be switched off per device with the 🔔 button.
- **Built for phones:** large tap targets, vibration feedback, the screen stays awake during a game, and players who drop
  off (locked screen, Wi-Fi switch) reconnect automatically and keep their score. The host can refresh too.

## Screenshots

| Host lobby (TV or laptop) | Question on the big screen |
| --- | --- |
| ![Host lobby with QR code, game code and setup](docs/screenshots/host-lobby.png) | ![Question with four answer buttons](docs/screenshots/host-question.png) |
| **Answer reveal** | **Final podium** |
| ![Reveal with the right answer, answer counts and leaderboard](docs/screenshots/host-reveal.png) | ![Final podium and scores](docs/screenshots/host-final.png) |

<p>
  <img src="docs/screenshots/phone-question.png" alt="Answer buttons on a phone" width="240" />
  <img src="docs/screenshots/phone-reveal.png" alt="Result on a phone after the answer is revealed" width="240" />
</p>

## Quick start

Requires Node.js 20+.

```bash
npm install
npm run dev          # server on :3000 + Vite on :5173 → open http://localhost:5173
npm run dev:mock     # same, with made-up songs and synthesized tunes (no internet needed)
```

Open **Host a game** on your computer. Phones on the same Wi-Fi can scan the QR code. When you host from
`localhost`, the QR code automatically uses your computer's network address.

Production:

```bash
npm run build
npm start            # serves the app and API on PORT (default 3000)
```

## How a game works

1. **Host** opens `/host`. A room is created right away with a QR code and code, so players can join while the host
   picks the music and settings.
2. **Players** scan the QR code (or go to the site and type the code), choose a name and an avatar, and wait in the lobby.
3. Each round: a 3-second countdown (the clip preloads), then the clip plays and 4 options appear. Answers close after
   the chosen time, or as soon as everyone has answered.
4. **Reveal:** the right answer with cover art, how many picked each option, the fastest player and the leaderboard.
   The game moves on automatically, or the host presses *Next* if "Show answer for" is set to *Manual*.
5. **Final:** podium, scores, highlights (fastest answer, longest streak) and the list of songs played with Deezer
   links. *Play again* returns to the lobby with the same players.

**Scoring:** a correct answer earns 500–1000 points depending on speed, plus a streak bonus of +50 per consecutive
correct answer (up to +250). Wrong or missing answers earn 0 and reset the streak. Answer times are corrected for each
phone's network delay.

## Host settings

| Setting | Options |
| --- | --- |
| Music | Any mix of up to 10 packs, searches or pasted Deezer links (default: Ages 35–50 mix) |
| English songs only | On or off (default: on) |
| Difficulty | Easy, Mixed or Hard (default: Mixed) |
| Length | Presets *Quick* (10 songs), *Classic* (20), *Marathon* (25 min), or 3–60 songs |
| Seconds per song | 10, 15, 20, 25, 30 |
| Show answer for | 5, 8, 12 seconds, or *Manual* |
| Time limit | None, or 5–90 minutes. The game ends after the round in progress once the limit is reached |
| Players guess the | Song title, artist, title + artist, or mixed |
| Music plays on | This screen, every phone, or both |
| Max players | 2–35 |

The host can also remove players, skip the current song (*Stop & reveal*) or end the game early.

## Configuration

Environment variables (all optional):

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Interface to bind |
| `MUSIC_PROVIDER` | `deezer` | `deezer`, or `mock` for offline demo songs |
| `PUBLIC_URL` | (none) | Base URL used in QR codes, e.g. `https://songs.example.com`. If unset, the browser's address is used |
| `MAX_ROOMS` | `500` | Maximum simultaneous rooms |
| `ROOM_IDLE_MINUTES` | `20` | Delete a room after nobody has been connected for this long |
| `ROOM_MAX_AGE_HOURS` | `12` | Delete any room after this long |

## Deploying

The app is a single Node process (Express + Socket.IO) that also serves the built frontend. It needs a host that
supports **WebSockets** and a long-running process. Serverless platforms such as Vercel or Netlify functions won't work.

- **Render:** *New → Blueprint* and select this repo. `render.yaml` is included.
- **Docker** (Fly.io, Railway, any VPS): `docker build -t songcontest . && docker run -p 3000:3000 songcontest`
- **Plain Node:** `npm ci && npm run build && npm start`

Game state is kept in memory, so run **one instance**. A single small instance handles many rooms of 35 players
easily. Audio streams from Deezer's CDN straight to each device, not through the server.

## Project layout

```
shared/types.ts          Types, settings limits, pack presets and Socket.IO event contracts shared by both sides
server/src/
  app.ts                 Express routes + Socket.IO handlers (validation, rate limits, per-player state)
  room.ts                The game state machine: lobby → loading → countdown → question → reveal → final
  rooms.ts               Room codes, room registry and cleanup
  questions.ts           Picks songs and builds the 4 options (plausible wrong answers from the same packs)
  scoring.ts             Points for speed and streaks
  music/deezer.ts        Deezer API: charts, playlist search, playlists/albums/artists, links, fresh preview URLs
  music/mock.ts          Offline provider with synthesized clips (dev, demos, tests)
server/test/             Unit tests, room engine tests, Deezer API tests and a 35-player Socket.IO test
client/src/
  pages/Home.tsx         Join form (code, name, avatar) and the host entry point
  pages/HostLobby.tsx    QR code, players and game setup
  pages/HostGame.tsx     Big-screen countdown, question, reveal and final podium
  pages/Player.tsx       Phone screens
  lib/audio.ts           Unlocks audio on the first tap and plays clips at server-synced times
  lib/socket.ts          Socket.IO client and clock sync
```

## Testing

```bash
npm test             # unit, game-engine, Deezer-shaped API and 35-player socket tests
npm run typecheck
```

## Notes

- Deezer preview links expire after a while, so the server fetches a fresh link for each song just before its round. If
  a clip can't be played, it is replaced with a spare song.
- Playback heals itself. Each screen checks twice a second that the clip is really playing: it resumes a clip that
  got paused, reloads one that failed to load, and asks the server for a fresh Deezer link if the link is broken. The
  next song also starts downloading while the answer is shown. Screens report playback problems to the server log as
  lines starting with `[audio]` (for example `round=3 fix-1 (broken; network …) | iPhone Safari`).
- Browsers only allow audio after a tap. Joining (on phones) and *Start game* (on the host) count as that tap. If a
  browser still blocks sound, for example after a page refresh, a **Tap to turn on sound** button appears.
- The server calls Deezer's API, so deploy it in a region where Deezer is available. If a pack comes back empty, the
  host sees a message and can pick other packs.
- Song previews are provided by Deezer. Check [Deezer's API terms](https://developers.deezer.com/termsofuse) before
  any commercial use.
