# Campus Live Radio — Browser-Only Deployment Guide (Render + MongoDB Atlas)

No terminal or local installs required on your laptop.

## What Was Changed for Render Free Tier
- **Uploaded songs & artwork stored in MongoDB GridFS** (`/api/media/:id` with HTTP `206` byte-range seeking) — nothing is lost when Render restarts or sleeps.
- **Automatic admin creation at startup** from `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` env vars (no shell access needed).
- **Render-ready server**: binds to `0.0.0.0:$PORT`, auto-detects `RENDER_EXTERNAL_URL` for `APP_URL` and `CORS_ORIGIN`, trusts HTTPS proxy for `httpOnly; Secure` cookies, includes [`render.yaml`](render.yaml) Blueprint.
- **Secrets excluded**: `.env` and `node_modules/` are NOT in the zip or git repo.

---

## Step 1: Create a Free MongoDB Atlas Database (Browser)
1. Go to https://www.mongodb.com/cloud/atlas and sign in / create a free account.
2. Click **Create** -> choose **M0 Free** tier -> pick a region close to you -> **Create Deployment**.
3. Under **Security Quickstart** (or **Database Access**):
   - Create a database user (e.g. `radio_app`) with a strong password. Save that password!
   - Give it **Read and write to any database** (`atlasAdmin` or `readWriteAnyDatabase`).
4. Under **Network Access**:
   - Click **Add IP Address** -> click **Allow Access from Anywhere** (`0.0.0.0/0`) -> **Confirm**. *(Required because Render's outbound IPs change.)*
5. Click **Database** -> **Connect** -> **Drivers** -> copy your connection string:
   ```
   mongodb+srv://radio_app:<YOUR_PASSWORD>@cluster0.xxxxx.mongodb.net/campus_live_radio?retryWrites=true&w=majority
   ```
   Replace `<YOUR_PASSWORD>` (URL-encode special characters like `@` -> `%40`, `#` -> `%23`) and make sure `/campus_live_radio` is before `?retryWrites`.

---

## Step 2: Upload the Code to a Private GitHub Repo (Browser Only)
1. Extract `campus-live-radio.zip` on your computer.
2. Go to https://github.com/new
   - Repository name: `campus-live-radio`
   - Choose **Private**
   - Do **not** check "Add a README" (keep it empty)
   - Click **Create repository**.
3. On the new empty repo page, click **"uploading an existing file"**.
4. Drag and drop **all contents** inside the extracted `campus-live-radio` folder (confirm `.env` and `node_modules` are NOT present).
   - GitHub web upload handles up to ~100 files per commit cleanly; this project is under 50 files!
5. Click **Commit changes**.

*(Tip: Double-check that `render.yaml`, `package.json`, `package-lock.json`, `server/`, and `public/` appear at the root of the GitHub repo, not nested inside an extra subfolder.)*

---

## Step 3: Deploy on Render Free Web Service (Browser Only)
1. Go to https://dashboard.render.com and sign in with GitHub.
2. **Option A — One-Click Blueprint (recommended):**
   - Click **New +** -> **Blueprint** -> select your private `campus-live-radio` repo -> **Connect**.
   - Render reads `render.yaml` automatically and prompts you for the secret values below (`SESSION_SECRET` is auto-generated!).
3. **Option B — Manual Web Service:**
   - Click **New +** -> **Web Service** -> select your private `campus-live-radio` repo.
   - **Runtime:** Node
   - **Plan:** Free
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
   - Add these **Environment Variables**:

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `ALLOWED_EMAIL_DOMAINS` | `tce.edu` |
| `EMAIL_MODE` | `brevo` *(or `console` for testing without email)* |
| `EMAIL_VERIFICATION_TTL_HOURS` | `24` |
| `BREVO_API_KEY` | Your Brevo API key (`xkeysib-...`) |
| `EMAIL_FROM` | `Campus Live Radio <your-verified-brevo-sender-email>` |
| `MONGODB_URI` | Your MongoDB Atlas connection string from Step 1 |
| `SESSION_SECRET` | Click **Generate** (or paste a random 64-char hex string) |
| `LIVEKIT_URL` | Your LiveKit Cloud URL (`wss://...livekit.cloud`) |
| `LIVEKIT_API_KEY` | Your LiveKit Cloud API Key |
| `LIVEKIT_API_SECRET` | Your LiveKit Cloud API Secret |
| `LIVEKIT_ROOM_NAME` | `campus-live-radio` |
| `ADMIN_NAME` | Your RJ display name |
| `ADMIN_EMAIL` | Your RJ admin login email |
| `ADMIN_PASSWORD` | Strong password (min 8 chars) |
| `MAX_AUDIO_UPLOAD_MB` | `25` |
| `MAX_ARTWORK_UPLOAD_MB` | `5` |

4. Click **Deploy Web Service** (takes ~2–3 minutes).

---

## Step 4: Verify & Go Live
1. Watch **Logs** in Render — you should see:
   - `Connected to MongoDB`
   - `Created admin account from env: <your-admin-email>`
   - `Campus Live Radio server listening on https://<your-app>.onrender.com`
2. Open `https://<your-app>.onrender.com/api/health` — confirm:
   - `"storage": "mongodb-gridfs"`
   - `"mongodbConfigured": true`
   - `"sessionSecretConfigured": true`
   - `"livekitConfigured": true`
   - `"emailMode": "brevo"`
   - `"brevoConfigured": true`
   - `"allowedEmailDomains": ["tce.edu"]`
3. Open `https://<your-app>.onrender.com/login.html?tab=admin` and log in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
4. Go to **Music Library**, upload an MP3/WAV track (stored safely in MongoDB GridFS!), add it to the queue.
5. Open **Live Broadcast** console, allow microphone permission (Render gives you HTTPS automatically so phones & laptops work!), click **Go Live**.
6. Register 2 student accounts using `@tce.edu` emails at `/register.html`.
   - With `EMAIL_MODE=brevo`, each student receives a real single-use verification email (valid for 24 hours). Logs never print the API key or verification links.
   - *(In `EMAIL_MODE=console` testing mode, copy the link from Render **Logs**.)*
7. Open `/radio.html` on **two separate phones/browsers**, click **Listen Live**, and confirm both hear your voice + music together.
8. Click **End Broadcast** and confirm both show `THE RADIO IS CURRENTLY OFF AIR`.

### Important Free-Tier Notes
- **Render free sleep:** The service sleeps after ~15 minutes of no traffic; the first request after sleep takes ~30–50 seconds to wake up. Keep the RJ/listener tab open during a broadcast.
- **MongoDB Atlas M0 free storage:** 512 MB total. That comfortably holds dozens of compressed MP3 tracks (~3–5 MB each) + artwork. Avoid uploading huge uncompressed WAVs.
- **Changing admin password later:** Update `ADMIN_PASSWORD` in Render Environment settings and trigger a manual redeploy — startup sync updates the admin account automatically.
