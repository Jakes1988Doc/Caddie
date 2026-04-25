# Caddie — Render deployment

AI golf coaching for Trackman users. This version of the deployment runs the backend on **Render** (free tier) and the frontend on **GitHub Pages** (free).

---

## What you'll deploy

```
┌──────────────────┐         ┌──────────────────┐         ┌────────────────┐
│  Browser (you)   │  HTTPS  │  Render          │  HTTPS  │   Anthropic    │
│  index.html      ├────────►│  server.js       ├────────►│   Claude API   │
│  GitHub Pages    │◄────────┤  (Express)       │◄────────┤   (Sonnet 4.5) │
└──────────────────┘         └──────────────────┘         └────────────────┘
```

**Frontend** is `index.html` — single self-contained file, lives on GitHub Pages.

**Backend** is `server.js` + `package.json` — small Node.js server, lives on Render. Holds your Anthropic API key as an environment variable so it never reaches the browser.

---

## Costs

- **GitHub Pages**: free, no limits that you'll hit
- **Render free tier**: free, but the service sleeps after 15 minutes of inactivity. First request after waking takes 30-60 seconds. Subsequent requests are fast.
- **Anthropic API**: ~1-2¢ per shot analysed. $5 of credit covers 250-500 shots.

**Total to get running: $5 of Anthropic credit.** Hosting and infrastructure are free.

Set a $5 spending cap on your Anthropic console and you have a hard ceiling — even if something goes wrong, the worst case is you spend $5 and the API stops responding.

---

## Deploy in 30 minutes

### Phase A — Anthropic API key (10 mins)

1. Go to https://console.anthropic.com and sign up / sign in.
2. **Settings → Billing**: add a payment method.
3. **Settings → Limits** (or "Plans & Billing" depending on the UI version): set a spending cap of **$5**. This is your hard stop.
4. Buy $5 of credits.
5. **API Keys → Create Key**: name it `caddie-prototype`. Copy the key (starts with `sk-ant-`) into a text file. **You won't see it again.**

### Phase B — Deploy backend on Render (10 mins)

You'll deploy by pushing this code to GitHub first, then telling Render to pull from there.

#### Step 1 — Push to GitHub

Open a terminal in this folder (the one with `server.js`, `package.json`, `index.html`).

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
```

Create a new public repo on GitHub called `caddie` (or anything you like). On the new repo page, copy the two commands GitHub shows you for "push an existing repository". They look like:

```bash
git remote add origin https://github.com/YOUR-USERNAME/caddie.git
git push -u origin main
```

Run those. You may be asked to authenticate — follow GitHub's prompt.

#### Step 2 — Create the Render service

1. Go to https://render.com and sign in.
2. Click **New +** (top right) → **Web Service**.
3. Connect your GitHub account if prompted, then select your `caddie` repo.
4. Fill in the form:
   - **Name**: `caddie-proxy` (or anything — this becomes your URL)
   - **Region**: pick the one closest to you (Frankfurt is good for South Africa)
   - **Branch**: `main`
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: **Free**
5. Scroll down to **Environment Variables**. Click **Add Environment Variable**:
   - **Key**: `ANTHROPIC_API_KEY`
   - **Value**: paste the key from Phase A
6. Click **Create Web Service**.

Render now builds and deploys your backend. Watch the log — when it says `Caddie proxy listening on port 10000` (or similar) and `==> Your service is live 🎉`, you're done. This takes 2-3 minutes.

#### Step 3 — Verify the backend is alive

Render gives you a URL like `https://caddie-proxy.onrender.com`. Open it in your browser. You should see:

```json
{"service":"caddie-proxy","status":"running","has_api_key":true,"model":"claude-sonnet-4-5"}
```

If `has_api_key` is `true`, the environment variable is set correctly. ✅

If you see "service not found" or a long wait, the service is still spinning up. Give it another minute.

**Copy this URL.** You'll paste it into the app in Phase D.

### Phase C — Deploy frontend on GitHub Pages (5 mins)

Your code is already on GitHub from Phase B. Now turn on Pages:

1. In your GitHub repo, click **Settings** (top tab).
2. Click **Pages** (left sidebar).
3. Under **Source**: select "Deploy from a branch".
4. **Branch**: `main`. **Folder**: `/ (root)`.
5. Click **Save**.

GitHub says "Your site will be at https://YOUR-USERNAME.github.io/caddie/". Wait 1-2 minutes for the first deploy, then visit the URL. The Caddie app should load. ✅

### Phase D — Connect them (2 mins)

1. On your live Caddie site, click the **Configure** pill in the top right.
2. **API proxy URL**: paste your Render URL **with `/api` on the end**. For example: `https://caddie-proxy.onrender.com/api`
3. Fill in your name, handicap, and goals.
4. Click **Save**. The pill in the top right should now say **Live · settings** with a green dot.
5. Drop a Trackman screenshot to test. **First request takes 30-60 seconds because Render is waking up.** Subsequent requests are quick.

---

## Free tier cold-start: what to expect

Render's free tier puts your service to sleep after 15 minutes with no traffic. The first request after sleep takes 30-60 seconds while it wakes up. If you're testing and see a long delay on the first shot, that's why.

**Three ways to deal with it:**

1. **Just wait the first time.** Subsequent shots are fast. For solo testing this is fine.
2. **Hit your Render URL once before walking up to the bay.** That wakes it up, then you've got 15 minutes of fast responses.
3. **Pay $7/month to upgrade** to Render's "Starter" tier when you're ready — always-on, no cold starts. Easy to do later via the Render dashboard.

For prototype testing I'd just live with the cold start. It's mildly annoying, not a blocker.

---

## What to test first

Drop one of the **Brian Williams Trackman screenshots** onto the live app. Expected extraction values from screenshot 1:

- club_speed_mph: 113.1
- ball_speed_mph: 168.8
- smash_factor: 1.49
- carry_yds: 296.6
- club_path_deg: 4.5
- attack_angle_deg: 3.1
- spin_rate_rpm: 2260

If the live extraction matches these, the pipeline is genuinely working end-to-end. Then try one of your own Trackman sessions.

---

## Troubleshooting

**Render service shows "Failed" during build**
Check the build log. Most often it's because `package.json` didn't get committed. Run `git status`, make sure `package.json` is tracked, then `git add package.json && git commit -m "add package" && git push`. Render auto-redeploys on push.

**Site shows "Proxy returned 500" with `ANTHROPIC_API_KEY environment variable not set`**
The env var didn't save. In Render: dashboard → your service → **Environment** → verify `ANTHROPIC_API_KEY` is there. If you add or change it, you need to **Manual Deploy → Deploy latest commit** for the change to take effect.

**Site shows "Proxy returned 401" from Anthropic**
The API key is invalid. Make a new key in the Anthropic console and update the env var in Render. Manual deploy.

**Site shows a network error or "Failed to fetch"**
First, check the Render service is awake — visit the bare Render URL (without `/api`) and you should get the JSON status response. If that loads, the issue is the proxy URL setting in the Caddie app. Common mistake: putting `https://caddie-proxy.onrender.com` in settings instead of `https://caddie-proxy.onrender.com/api`. The `/api` matters.

**Site shows "Coaching response feels generic"**
You haven't filled in your handicap and goals in the settings panel. The coach has nothing to personalise against without them.

**GitHub Pages shows 404 even after waiting**
Settings → Pages might have reset. Set the source again to `main` branch / `/ (root)` and save.

---

## File structure

| File | Purpose | Where it lives |
|---|---|---|
| `index.html` | Frontend app | GitHub Pages |
| `server.js` | Express backend | Render |
| `package.json` | Node dependencies | Render |
| `README.md` | This file | GitHub repo |

---

## Privacy & data

Session logs and your player profile live in your browser's localStorage — never sent anywhere except in the prompt context for coaching calls. The Render service is stateless: it doesn't log or store anything between requests. Your Anthropic account has whatever data retention you've configured there.

To wipe local data: click **Clear session** in the app, or clear your browser's site data for the GitHub Pages domain.

---

## What's working in v0.1

- Drop / paste / camera-capture a Trackman screenshot
- Vision model extracts ~14 fields per shot
- Coaching model generates personalised response using your profile + last 5 shots
- Session log persists in browser localStorage
- Export session as JSON
- Demo mode (no API key needed) for showing the UI

## What's next (v0.2 backlog)

- Live phone-camera mode that auto-detects shot changes
- Multi-shot session analysis (cross-shot pattern detection)
- 12-week structured plan that adapts based on logged sessions
- Conversational follow-up
- CSV upload for full TPS export analysis
- Round score tracking

---

## Development notes

The whole pipeline is in two files. The two functions to look at are `runPipeline()` in `index.html` and the `/api` route handler in `server.js`. Everything else is plumbing and styling.

The prompt for extraction is `EXTRACT_SYSTEM` in `server.js`. The prompt for coaching is `buildCoachSystem()`. Tune those before tuning anything else — they're 80% of the product quality.
