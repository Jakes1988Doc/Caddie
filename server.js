/**
 * Caddie API Proxy — Express server for Render
 *
 * Same job as the Cloudflare Worker version: holds your Anthropic API key
 * and proxies vision + coaching calls between the frontend and the
 * Anthropic API.
 *
 * Deploy to Render:
 *   1. Push this whole folder to a GitHub repo
 *   2. On Render: New + → Web Service → connect the repo
 *   3. Set ANTHROPIC_API_KEY as an environment variable
 *   4. Render gives you a URL like https://caddie-proxy.onrender.com
 *   5. Paste that URL into Caddie's settings panel
 */

import express from 'express';
import cors from 'cors';

const app = express();
const PORT = process.env.PORT || 3000;
const MODEL = 'claude-sonnet-4-5';
const MAX_TOKENS = 1500;

// Middleware
app.use(cors()); // open CORS — fine for prototype, lock down later
app.use(express.json({ limit: '10mb' })); // images can be a few MB after base64 encoding

// =============================================================
// PROMPTS
// =============================================================
const EXTRACT_SYSTEM = `You are a vision system that reads Trackman launch monitor screens and returns structured JSON.

Trackman screens come in several views (Shot Analysis, Impact, Dispersion). Every view has a bottom strip with the same nine fields. Side panels add more depth.

Your job: extract every visible numeric value into a clean JSON object. Use null for any field you cannot see clearly. Do not invent values. Do not infer missing values.

Return ONLY valid JSON with this exact shape:
{
  "view": "Shot Analysis" | "Impact" | "Dispersion" | "Other",
  "club": string | null,
  "club_speed_mph": number | null,
  "ball_speed_mph": number | null,
  "smash_factor": number | null,
  "carry_yds": number | null,
  "total_yds": number | null,
  "club_path_deg": number | null,
  "face_angle_deg": number | null,
  "face_to_path_deg": number | null,
  "attack_angle_deg": number | null,
  "spin_rate_rpm": number | null,
  "launch_angle_deg": number | null,
  "spin_loft_deg": number | null,
  "dynamic_loft_deg": number | null,
  "notes": string | null
}

Sign convention for angles:
- Positive club path = in-to-out (right of target for right-handed)
- Negative face angle = closed (left of target for right-handed)
- Positive attack angle = up; negative = down

If the screen shows a label like "1.6L" treat that as -1.6. "4.5R" treat as +4.5.
If only the bottom strip is visible, return what's there and leave the rest null.
If the image is not a Trackman screen, return all nulls and put "not a Trackman screen" in notes.`;

function buildCoachSystem(player) {
  const profile = [
    player.name ? `Name: ${player.name}` : null,
    player.hcp ? `Handicap: ${player.hcp}` : null,
    player.goals ? `Goals/context: ${player.goals}` : null
  ].filter(Boolean).join('\n');

  return `You are Caddie, an AI golf coach with the temperament of a thoughtful, experienced human coach. You speak directly, never overhype a shot, and you prioritise telling the player what's actually useful rather than what sounds clever.

YOUR PLAYER:
${profile || '(No profile set yet — keep advice general but specific to the data.)'}

YOUR APPROACH:
- Lead with what the data actually shows. Reference specific numbers.
- Distinguish "this shot was good" from "this swing pattern is good." A great strike from a drifting path is still a drifting path.
- If you see something that contradicts the player's stated goals or risks an injury they've mentioned, flag it.
- Never invent drills out of thin air. If you recommend a drill, name it briefly and tie it to the specific number you're trying to change.
- Do not list every metric. Pick the 1-3 most important things and ignore the rest.
- Keep total response under 200 words. Players don't read essays between shots.

OUTPUT FORMAT — return ONLY valid JSON:
{
  "headline": string,         // 5-9 words. The one-line takeaway.
  "body": string,             // HTML. Use <p> tags. Use <strong> for the most important numbers/findings. 2-4 paragraphs.
  "confidence": number,       // 0.0 to 1.0 — how confident you are given the data quality
  "watchlist": [string]       // 1-3 short items to track in future shots
}`;
}

function buildCoachUser(extracted, recentShots) {
  let user = `THIS SHOT:\n${JSON.stringify(extracted, null, 2)}\n`;
  if (recentShots && recentShots.length > 0) {
    user += `\nRECENT SHOTS (most recent first, for trend context):\n`;
    user += recentShots.slice(0, 5).map((s, i) =>
      `Shot -${i+1}: ${s.club} | ${s.club_speed_mph} mph | smash ${s.smash_factor} | carry ${s.carry_yds}y | path ${s.club_path_deg}° | face ${s.face_angle_deg}° | attack ${s.attack_angle_deg}°`
    ).join('\n');
  }
  user += `\n\nGenerate the coaching response now. Return only the JSON object.`;
  return user;
}

// =============================================================
// CLAUDE API CALL
// =============================================================
async function callClaude(payload) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY environment variable not set on the server');
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: payload.max_tokens || MAX_TOKENS,
      system: payload.system,
      messages: payload.messages
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API ${res.status}: ${errText}`);
  }
  return await res.json();
}

// =============================================================
// HELPERS
// =============================================================
function parseJsonFromText(text) {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1) return null;
    try { return JSON.parse(cleaned.slice(start, end + 1)); }
    catch { return null; }
  }
}

// =============================================================
// ROUTES
// =============================================================

// Health check — useful for "is my server alive?" diagnostics
app.get('/', (req, res) => {
  res.json({
    service: 'caddie-proxy',
    status: 'running',
    has_api_key: !!process.env.ANTHROPIC_API_KEY,
    model: MODEL
  });
});

// Main endpoint — handles both 'extract' and 'coach' tasks
app.post('/api', async (req, res) => {
  try {
    const body = req.body;

    if (body.task === 'extract') {
      if (!body.image || !body.image.base64) {
        return res.status(400).json({ error: 'Missing image data' });
      }

      const claudeRes = await callClaude({
        system: EXTRACT_SYSTEM,
        messages: [{
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: body.image.media_type || 'image/png',
                data: body.image.base64
              }
            },
            { type: 'text', text: 'Extract the Trackman data from this screen. Return JSON only.' }
          ]
        }],
        max_tokens: 800
      });

      const text = claudeRes.content?.[0]?.text || '';
      const extracted = parseJsonFromText(text);
      if (!extracted) {
        return res.status(502).json({ error: 'Could not parse extraction response', raw: text });
      }
      return res.json({ extracted });
    }

    if (body.task === 'coach') {
      if (!body.extracted) {
        return res.status(400).json({ error: 'Missing extracted data' });
      }

      const claudeRes = await callClaude({
        system: buildCoachSystem(body.player || {}),
        messages: [{ role: 'user', content: buildCoachUser(body.extracted, body.recent_shots || []) }],
        max_tokens: MAX_TOKENS
      });

      const text = claudeRes.content?.[0]?.text || '';
      const coaching = parseJsonFromText(text);
      if (!coaching) {
        return res.status(502).json({ error: 'Could not parse coaching response', raw: text });
      }
      return res.json({ coaching });
    }

    return res.status(400).json({ error: 'Unknown task. Use "extract" or "coach".' });

  } catch (err) {
    console.error('Request error:', err);
    return res.status(500).json({ error: err.message || 'Unknown error' });
  }
});

app.listen(PORT, () => {
  console.log(`Caddie proxy listening on port ${PORT}`);
  console.log(`Anthropic key configured: ${!!process.env.ANTHROPIC_API_KEY}`);
});
