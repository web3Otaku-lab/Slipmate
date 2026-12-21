// ============================================================
//  SLIPMATE — server
//  Paste text of games → structured slip → real SportyBet
//  booking code. Zero dependencies. Run: npm start
// ============================================================
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { fetchFixtures, createBooking, REGIONS } = require('./sportybet');
const { resolveSlip } = require('./parser');

const PORT = process.env.PORT || 3001;
const PAGE_FILE = path.join(__dirname, 'index.html');
const FIXTURES_TTL = 300_000; // re-fetch fixtures every 5 min (be nice to upstream)
const MIN_BOOKING_GAP_MS = 1500; // be polite to upstream

// ---------- fixtures cache (with in-flight dedup + stale fallback) ----------
const cache = { region: null, ts: 0, events: null, inflight: null };

async function getEvents(region) {
  if (cache.region === region && cache.events && Date.now() - cache.ts < FIXTURES_TTL) {
    return cache.events;
  }
  if (cache.inflight && cache.region === region) return cache.inflight;
  cache.region = region;
  cache.inflight = fetchFixtures({ region })
    .then((events) => {
      cache.events = events;
      cache.ts = Date.now();
      cache.inflight = null;
      return events;
    })
    .catch((err) => {
      cache.inflight = null;
      // If upstream rate-limits us or blips, serve the last-known-good
      // fixtures instead of failing — odds stay fresh enough because the
      // booking call itself always gets current prices from SportyBet.
      if (cache.events && cache.region === region) {
        console.error('fixtures: serving stale cache:', err.message);
        return cache.events;
      }
      throw err;
    });
  return cache.inflight;
}

// ---------- tiny helpers ----------
function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function cleanRegion(r) {
  const region = String(r || 'ng').toLowerCase();
  return REGIONS.includes(region) ? region : 'ng';
}

let lastBookingAt = 0;

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    // ---- parse text -> slip ----
    if (req.method === 'POST' && url.pathname === '/api/parse') {
      let payload;
      try {
        payload = JSON.parse((await readBody(req)) || '{}');
      } catch {
        return sendJSON(res, 400, { error: 'Invalid request.' });
      }
      const text = String(payload.text || '').trim();
      const region = cleanRegion(payload.region);
      if (text.length < 3) return sendJSON(res, 400, { error: 'Paste your games first.' });
      if (text.length > 4000) return sendJSON(res, 400, { error: 'That\'s too long — max 4000 characters.' });

      try {
        const events = await getEvents(region);
        const slip = resolveSlip(text, events);
        return sendJSON(res, 200, slip);
      } catch (err) {
        // Graceful degradation: still trim/structure the text without live data
        console.error('fixtures unavailable:', err.message);
        const slip = resolveSlip(text, null);
        slip.upstreamError = err.friendly || 'Live data unavailable right now.';
        return sendJSON(res, 200, slip);
      }
    }

    // ---- selections -> booking code ----
    if (req.method === 'POST' && url.pathname === '/api/book') {
      let payload;
      try {
        payload = JSON.parse((await readBody(req)) || '{}');
      } catch {
        return sendJSON(res, 400, { error: 'Invalid request.' });
      }
      const region = cleanRegion(payload.region);
      const selections = payload.selections;
      if (!Array.isArray(selections) || selections.length < 1) {
        return sendJSON(res, 400, { error: 'No selections to book.' });
      }
      if (selections.length > 50) {
        return sendJSON(res, 400, { error: 'Maximum 50 selections per booking code.' });
      }
      const clean = [];
      for (const s of selections) {
        if (!s || typeof s.eventId !== 'string' || !s.eventId) {
          return sendJSON(res, 400, { error: 'Malformed selection (eventId).' });
        }
        const marketId = Number(s.marketId);
        const outcomeId = Number(s.outcomeId);
        if (!Number.isFinite(marketId) || !Number.isFinite(outcomeId)) {
          return sendJSON(res, 400, { error: 'Malformed selection (market/outcome).' });
        }
        const entry = { eventId: s.eventId, marketId, outcomeId };
        if (s.specifier != null && String(s.specifier).length <= 12) entry.specifier = String(s.specifier);
        clean.push(entry);
      }

      // single-flight throttle (never auto-retry the booking POST)
      const now = Date.now();
      if (now - lastBookingAt < MIN_BOOKING_GAP_MS) {
        return sendJSON(res, 429, { error: 'One moment — waiting for the previous booking request.' });
      }
      lastBookingAt = now;

      try {
        const data = await createBooking(clean, { region });
        if (!data.shareCode) {
          return sendJSON(res, 502, { error: 'SportyBet did not return a booking code. Try again.' });
        }
        // upgrade http -> https on the share link
        if (typeof data.shareURL === 'string') data.shareURL = data.shareURL.replace(/^http:\/\//i, 'https://');
        return sendJSON(res, 200, data);
      } catch (err) {
        const status = err.bizCode || err.upstreamStatus === 403 || err.upstreamStatus === 429 ? 502 : 502;
        return sendJSON(res, status, { error: err.friendly || err.message || 'Booking failed.' });
      }
    }

    // ---- page ----
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.pathname === '/favicon.ico') {
        res.writeHead(204);
        return res.end();
      }
      if (url.pathname === '/') {
        const html = fs.readFileSync(PAGE_FILE, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html);
      }
      return sendJSON(res, 404, { error: 'Not found' });
    }

    sendJSON(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error('Unhandled:', err);
    sendJSON(res, 500, { error: 'Something went wrong on our side.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SLIPMATE is live → http://localhost:${PORT}`);
});
