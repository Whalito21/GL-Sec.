# Watch Rate

A small web app that tells you how accurate your watch is — how many seconds per day and per month it gains or loses — and lets you compare your watches.

**How it works:** add a watch, then measure it now and again a few days later. To measure, the app shows your device's clock ticking live; the moment your watch's seconds hit `:00`, tap. The app records the offset, and from two or more measurements it computes the drift rate with a least-squares fit. If you re-set the watch to the correct time, tick "I re-set this watch" on the next measurement so the math starts a fresh line.

- Reference time is your device's clock, which phones sync automatically (NTP) — accurate to a fraction of a second, plenty for quartz rates measured over days.
- Tap-to-sync assumes the watch is within ±30 s of true time; beyond that, use manual entry.
- Data lives in your browser (`localStorage`). Use **Export** for backups and **Import** to restore.

No frameworks, no build step, no tracking — three static files.

## Run it

Open `index.html` in a browser, or serve the folder with anything (`python3 -m http.server`). Pushes to `main` deploy to GitHub Pages via `.github/workflows/deploy.yml`.
