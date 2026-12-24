# Campus Live Radio

One-to-many live campus radio web app where a single RJ (admin) mixes live microphone audio and music in the browser and streams it over **LiveKit SFU** to many students in real time.

- **Audio SFU:** LiveKit Cloud (handles WebRTC signaling & fan-out)
- **App State & Real-Time Events:** Node.js, Express, Socket.IO
- **Mixing:** Web Audio API (`micGain` + `musicGain` -> `masterGain` -> single `MediaStreamDestination` track)
- **Database & Media Storage:** MongoDB (Mongoose + GridFS for uploaded songs & artwork)
- **Email Verification:** Brevo HTTPS API (`EMAIL_MODE=brevo`) or local console logs (`EMAIL_MODE=console`)
- **Frontend:** Pure HTML, CSS, vanilla JavaScript (no build step)

---

## 1. Set Up on a New Laptop

### Prerequisites
- **Git**
- **Node.js 20+** (tested on Node 22)
- **MongoDB** — either a local Docker container (`docker-compose.yml`) or a **MongoDB Atlas** free M0 cluster
- **LiveKit Cloud** account (https://cloud.livekit.io)
- **Brevo** account (https://www.brevo.com) if testing real email delivery

### Steps
```bash
# 1. Clone the repository
git clone https://github.com/NishaleeR/campus-live-radio.git
cd campus-live-radio

# 2. Install dependencies
npm install

# 3. Create your local environment file (NEVER commit .env)
cp .env.example .env

# 4. Generate a SESSION_SECRET and paste it into .env
openssl rand -hex 32
```

Fill in `.env` with your `MONGODB_URI`, `SESSION_SECRET`, `ALLOWED_EMAIL_DOMAINS`, `LIVEKIT_*`, `ADMIN_*`, and (for real emails) `EMAIL_MODE=brevo`, `BREVO_API_KEY`, and `EMAIL_FROM`.

Start local MongoDB (optional if using MongoDB Atlas):
```bash
docker compose up -d mongo
docker compose ps
```

Run tests (requires MongoDB reachable at `127.0.0.1:27017`):
```bash
npm test
```

Start the app:
```bash
npm start
# or with auto-reload during development:
npm run dev
```

Open:
- Landing Page: `http://localhost:3000/`
- Student Registration: `http://localhost:3000/register.html`
- Student Login: `http://localhost:3000/login.html`
- RJ Admin Login: `http://localhost:3000/login.html?tab=admin`
- Email Verification / Resend: `http://localhost:3000/verify-email.html`
- Student Radio Player: `http://localhost:3000/radio.html`
- Health Check: `http://localhost:3000/api/health`

*(The admin account is synced automatically at startup from `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. You can also run `npm run seed:admin` manually.)*

---

## 2. Edit Using Only the Browser (No Laptop Installs)

You can maintain and redeploy this entire project from a browser:
1. **Quick single-file edits:** Open https://github.com/NishaleeR/campus-live-radio → click any file → click the **pencil icon (Edit this file)** → **Commit changes** to `main`.
2. **Full VS Code editor in browser (`github.dev`):** Open the repo on GitHub and press `.` (period key) on your keyboard (or visit `https://github.dev/NishaleeR/campus-live-radio`). Edit multiple files, then commit straight to `main` from the Source Control panel.
3. **Run tests/commands in browser (optional):** Click **Code → Codespaces → Create codespace on main** on GitHub.
4. Every commit pushed to `main` triggers **automatic redeploy on Render** (if auto-deploy is enabled).

---

## 3. Deploy to Render (Free Web Service + MongoDB Atlas)

See [DEPLOY_RENDER.md](DEPLOY_RENDER.md) for the full MongoDB Atlas setup walkthrough.

### Render Commands
- **Runtime:** Node
- **Plan:** Free
- **Build Command:** `npm install`
- **Start Command:** `npm run seed:admin; npm start`
  - *(Current Render service start command is `npm run seed:admin; npm start`. Note that `npm start` also runs `ensureAdminFromEnv()` automatically at startup, so both approaches are safe and idempotent on shell-less free tiers.)*
- **Health Check Path:** `/api/health`
- **Auto-Deploy:** Enabled on branch `main`

### Required Render Environment Variables
| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `ALLOWED_EMAIL_DOMAINS` | e.g. `student.tce.edu` (comma-separated) |
| `MONGODB_URI` | Your MongoDB Atlas connection string (`mongodb+srv://...`) |
| `SESSION_SECRET` | Random 64-char hex string (click **Generate** in Render) |
| `LIVEKIT_URL` | Your LiveKit Cloud URL (`wss://...livekit.cloud`) |
| `LIVEKIT_API_KEY` | Your LiveKit Cloud API Key |
| `LIVEKIT_API_SECRET` | Your LiveKit Cloud API Secret |
| `LIVEKIT_ROOM_NAME` | `campus-live-radio` |
| `EMAIL_MODE` | `brevo` *(or `console` for testing without email)* |
| `EMAIL_VERIFICATION_TTL_HOURS` | `24` |
| `BREVO_API_KEY` | Your Brevo API key (`xkeysib-...`) |
| `EMAIL_FROM` | `Campus Live Radio <your-verified-brevo-sender-email>` |
| `ADMIN_NAME` | Your RJ display name |
| `ADMIN_EMAIL` | Your RJ admin login email (any domain is accepted) |
| `ADMIN_PASSWORD` | Strong password (min 8 chars) |
| `MAX_AUDIO_UPLOAD_MB` | `25` |
| `MAX_ARTWORK_UPLOAD_MB` | `5` |

*(Render sets `PORT` and `RENDER_EXTERNAL_URL` automatically; `APP_URL` and `CORS_ORIGIN` fall back to `RENDER_EXTERNAL_URL` when unset.)*

### Verify Deployment
1. Open `https://<your-service>.onrender.com/api/health` and confirm:
   - `"storage": "mongodb-gridfs"`
   - `"mongodbConfigured": true`
   - `"sessionSecretConfigured": true`
   - `"livekitConfigured": true`
   - `"emailMode": "brevo"`
   - `"brevoConfigured": true`
2. Open `/login.html?tab=admin` and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

---

## 4. Setting up Brevo Email Verification (No SMTP)
Render's free plan blocks outbound SMTP ports, so production uses Brevo's HTTPS API (`https://api.brevo.com/v3/smtp/email`):
1. Create a free account at https://www.brevo.com.
2. Go to **Senders, Domains & Dedicated IPs → Senders → Add a sender**. Enter `Campus Live Radio` and a real email you can open, then verify it via the email Brevo sends.
3. Go to **SMTP & API → API Keys → Generate a new API key**. Copy the `xkeysib-...` key immediately.
4. Set `EMAIL_MODE=brevo`, `BREVO_API_KEY`, and `EMAIL_FROM` in Render **Environment** (or local `.env`) and redeploy.
5. Verification links expire after **24 hours**, are SHA-256 hashed, work **once**, and only activate after the student taps **"Confirm my email"** (so mail scanners cannot consume them). Neither the API key nor links are logged in `brevo` mode.

*(Note: On Brevo's free plan, Brevo may wrap clickable links in tracking redirects. Emails always include the plain copyable URL beneath the button with instructions to paste it into a browser if Gmail's in-app viewer stalls.)*

---

## 5. Automated Tests
Make sure MongoDB is running at `127.0.0.1:27017`, then run:
```bash
npm test
```
Test suites:
- `tests/phase1.test.js` — folder structure, `.env.example` secret safety, `/api/health`, security headers, local `/vendor/livekit-client.umd.js`, unauthenticated Socket.IO rejection
- `tests/phase2.test.js` — role-scoped LiveKit JWT verification (admin audio-only publish vs student subscribe-only) & Web Audio mixer invariants
- `tests/backend.test.js` — registration domain allowlist, anti-scanner `GET` + `POST` verification, `httpOnly` cookie login, separate admin login (`USE_ADMIN_LOGIN` & bad-hash repair), magic-byte upload rejection, GridFS `200`/`206` Range streaming, delete cleanup, single active broadcast lock, unique listener counts, announcements, and `OFF AIR` transition
- `tests/email.test.js` — Brevo HTTPS API payload, zero secret/link logging, rollback on failure, all 4 tightened resend verification cases (`studentId` + `email`), token isolation, expiry, reuse, 60 s cooldown, IP rate limit, and configurable TTL
- `tests/validation.test.js` — empty/whitespace validation on every registration field, all 5 password complexity rules, mismatch error, `Registration Number` wording, and legacy weak-password login compatibility

---

## 6. HTTPS for Local Multi-Device Testing
Browsers block `getUserMedia()` (microphone capture) on plain `http://` except on `localhost`. On Render, HTTPS is automatic (`https://*.onrender.com`). For local testing across phones:
- Use **Cloudflare Tunnel** (`cloudflared tunnel --url http://localhost:3000`) or **ngrok** (`ngrok http 3000`), and set `APP_URL`, `CORS_ORIGIN`, and `COOKIE_SECURE=true` in `.env` to match the HTTPS tunnel URL.

---

## 7. Testing a Live Broadcast by Ear (Two Devices + Late Joiner)
1. Confirm `/api/health` shows `livekitConfigured: true`.
2. Sign in at `/login.html?tab=admin`, go to **Music Library**, upload an MP3/WAV track (stored in MongoDB GridFS), and click **+ Queue**.
3. Open **Live Broadcast** console, allow microphone permission (use headphones to avoid feedback), and click **Go Live**. Confirm `ON AIR` glows.
4. Open `/radio.html` on **Device A** (Student 1) and **Device B** (Student 2), click **Listen Live**. Play the track, switch mode to **Mic + Music**, and speak — both students should hear voice + music together, see **RJ speaking**, and listener count should read `2`.
5. Join mid-song on **Device C** (Student 3) — audio plays immediately with current song metadata and announcements.
6. Open a second tab as Student 1 — listener count stays `3` (unique users, not tabs).
7. Click **End Broadcast** — all student browsers immediately show `THE RADIO IS CURRENTLY OFF AIR`.
