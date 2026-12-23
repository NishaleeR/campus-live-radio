# Campus Live Radio

One-to-many live campus radio web app where a single RJ (admin) mixes live microphone audio and music in the browser and streams it over **LiveKit SFU** to many students in real time.

- **Audio SFU:** LiveKit Cloud (handles WebRTC signaling & fan-out)
- **App State & Real-Time Events:** Node.js, Express, Socket.IO
- **Mixing:** Web Audio API (`micGain` + `musicGain` -> `masterGain` -> single `MediaStreamDestination` track)
- **Database:** MongoDB 7 with Mongoose
- **Frontend:** Pure HTML, CSS, vanilla JavaScript (no build step)

---

## 1. Prerequisites
- **Node.js** 20+ (tested on Node 22)
- **Docker** (for the local MongoDB 7 container)
- **LiveKit Cloud** account (free tier works: https://cloud.livekit.io)

---

## 2. Installation
```bash
cd campus-live-radio
npm install
cp .env.example .env
```

---

## 3. Environment Configuration (`.env`)
Generate a strong session secret:
```bash
openssl rand -hex 32
```

Fill in `.env` (never commit `.env`):
```env
PORT=3000
NODE_ENV=development
APP_URL=http://localhost:3000
CORS_ORIGIN=http://localhost:3000

MONGODB_URI=mongodb://127.0.0.1:27017/campus_live_radio
SESSION_SECRET=<paste output of openssl rand -hex 32>
COOKIE_SECURE=false

ALLOWED_EMAIL_DOMAINS=yourcollege.edu

# LiveKit Cloud (https://cloud.livekit.io -> Project Settings -> Keys)
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=<your livekit api key>
LIVEKIT_API_SECRET=<your livekit api secret>
LIVEKIT_ROOM_NAME=campus-live-radio

# Email verification mode: "console" (local dev logs) or "brevo" (HTTPS API for Render free plan)
EMAIL_MODE=console
EMAIL_VERIFICATION_TTL_HOURS=24
BREVO_API_KEY=
EMAIL_FROM="Campus Live Radio <verified-sender@example.com>"

# Admin seed script only
ADMIN_NAME="Campus RJ"
ADMIN_EMAIL="rj@yourcollege.edu"
ADMIN_PASSWORD="<strong-admin-password>"
```

### Setting up Brevo (Recommended for Render Free Plan — No SMTP)
Render's free plan blocks outbound SMTP ports, so production uses Brevo's HTTPS API (`https://api.brevo.com/v3/smtp/email`):
1. Create a free account at https://www.brevo.com and complete email verification.
2. In Brevo, go to **Senders, Domains & Dedicated IPs → Senders** and click **Add a sender**.
3. Enter your sender **Name** (e.g. `Campus Live Radio`) and a sender **Email** you own (a real Gmail or college email you can open).
4. Open the confirmation email Brevo sends to that address and click the verification link until it shows **Verified**.
5. Go to **SMTP & API → API Keys** and click **Generate a new API key**. Name it `campus-live-radio`, copy the key (starts with `xkeysib-`) immediately—Brevo only shows it once.
6. Set in Render **Environment** (or your local `.env`):
   - `EMAIL_MODE=brevo`
   - `BREVO_API_KEY=<your copied Brevo API key>`
   - `EMAIL_FROM="Campus Live Radio <your-verified-sender-email>"`
7. Redeploy. Verification links expire after **24 hours**, work **once**, and are never logged in `brevo` mode. Admin accounts never require email verification.

---

## 4. Database Setup (Local Docker MongoDB)
Start MongoDB 7:
```bash
docker compose up -d mongo
docker compose ps
```
Wait until `campus-live-radio-mongo` reports `healthy`.

To stop MongoDB later:
```bash
docker compose down
```

---

## 5. Seed an Admin (RJ) Account
Admins cannot register through the web form. Create an admin using the CLI script:
```bash
npm run seed:admin
```
Or pass flags explicitly without saving the password in `.env`:
```bash
node server/scripts/seedAdmin.js --name "DJ Nova" --email "rj@yourcollege.edu" --password "YourStrongPassword!"
```

---

## 6. Running the App
```bash
npm start
# or for auto-reload during development:
npm run dev
```

Open:
- Landing Page: `http://localhost:3000/`
- Student Register: `http://localhost:3000/register.html`
- Student Login: `http://localhost:3000/login.html`
- RJ Admin Login: `http://localhost:3000/login.html?tab=admin`
- Student Radio Player: `http://localhost:3000/radio.html`
- Health Check: `http://localhost:3000/api/health`

In `EMAIL_MODE=console`, watch the server terminal after a student registers to copy the verification URL (`/verify-email.html?token=...`).

---

## 7. Running Automated Tests
Make sure the Docker MongoDB container is running, then run:
```bash
npm test
```
This runs:
- `tests/phase1.test.js` — folder structure, `.env.example` secret safety, `/api/health`, security headers, local `/vendor/livekit-client.umd.js`, Socket.IO auth rejection
- `tests/phase2.test.js` — role-scoped LiveKit JWT verification (admin audio-only publish vs student subscribe-only) & Web Audio mixer invariants
- `tests/backend.test.js` — full integration test against MongoDB covering registration domain allowlist, email verification, `httpOnly` cookie login, separate admin login, magic-byte upload rejection, real WAV duration extraction, playlist CRUD/reorder, single active broadcast lock (`409`), unique listener counting across tabs, live announcements, and `OFF AIR` state transition

---

## 8. HTTPS for Other Devices (Phones / Tablets / Laptops)
Browsers block `getUserMedia()` (microphone capture) on plain `http://` except on `localhost`. To broadcast from another device or test across phones on your network:

### Option A: Quick tunnel (recommended for testing across phones)
Using **ngrok** or **Cloudflare Tunnel**:
```bash
cloudflared tunnel --url http://localhost:3000
# or
ngrok http 3000
```
Set `APP_URL`, `CORS_ORIGIN`, and `COOKIE_SECURE=true` in `.env` to match the HTTPS tunnel URL, then restart the server.

### Option B: Local LAN HTTPS with Caddy + mkcert
1. Install `mkcert` and `caddy`, run `mkcert -install`.
2. Generate a cert for your LAN IP (e.g. `192.168.1.25`): `mkcert 192.168.1.25 localhost`.
3. Proxy HTTPS `:3443` to `http://127.0.0.1:3000` with Caddy.
4. Update `APP_URL`, `CORS_ORIGIN`, and `COOKIE_SECURE=true` in `.env`.

---

## 9. Testing a Live Broadcast by Ear (Two Devices + Late Joiner)
1. **Verify `.env`:** confirm `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and `SESSION_SECRET` are set. Check `GET /api/health` shows `livekitConfigured: true`.
2. **Start & seed:** `docker compose up -d mongo`, `npm run seed:admin`, `npm start`.
3. **Upload music:** Log in at `/login.html?tab=admin`, go to **Music Library**, upload an MP3/WAV track, click **+ Queue**.
4. **Go Live (RJ device):** Open **Live Broadcast** console, allow microphone permission (use headphones to avoid acoustic pickup from speakers), click **Go Live**. Confirm `ON AIR` glows and LiveKit status reads *Publishing live mixed audio*.
5. **Confirm 2 students hear mixed audio:**
   - Open `/radio.html` on **Device A** (logged in as Student 1) and click **Listen Live**.
   - Open `/radio.html` on **Device B** (logged in as Student 2) and click **Listen Live**.
   - On the RJ console, play the queued track, switch mode to **Mic + Music**, and speak. Both students should hear voice **and** music together, see the **RJ speaking** pill, and the RJ listener count should read `2`.
6. **Confirm late joiner:** Open `/radio.html` as **Student 3** mid-song, click **Listen Live** — audio plays immediately with the current song metadata, announcements, and elapsed timer.
7. **Confirm tab-count dedupe:** Open a second browser tab logged in as Student 1 — listener count stays `3` (unique users, not tabs).
8. **Confirm mode switching doesn't drop audio:** Toggle **Mic Only → Music Only → Mic + Music** while students listen — smooth crossfade with no reconnect glitch.
9. **Confirm End Broadcast:** Click **End Broadcast** — all student browsers disconnect and immediately show `THE RADIO IS CURRENTLY OFF AIR`.
10. **Confirm student isolation:** In DevTools on a student tab, attempting `POST /api/broadcast/start` returns `403`, and the student LiveKit JWT has `canPublish: false`, `canPublishData: false`.
