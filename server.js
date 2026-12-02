// Letter Rush: multiplayer word game server. No dependencies, Node 18 or newer.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

// ---- Game settings (change these to adjust the rules) ----------------------
const MAX_PLAYERS = 10;
const TOTAL_ROUNDS = 10;
const ROUND_SECONDS = Number(process.env.ROUND_SECONDS) || 60;
const COUNTDOWN_SECONDS = Number(process.env.COUNTDOWN_SECONDS) || 3;
const POINTS_PER_FIELD = 2;
const MIN_WORD_LETTERS = 2; // typing only the given letter does not score
const LETTERS = "ABCDEFGHIJKLMNOPRSTUVWY"; // Q, X and Z are left out
// Each category lists the word files (in the "words" folder) that count for it.
const CATEGORY_LIST = [
  { label: "Human name", files: ["names.txt"], plurals: false },
  { label: "Animal name", files: ["animals.txt"], plurals: true },
  { label: "Vegetable or fruit", files: ["plants.txt"], plurals: true },
  { label: "Object", files: ["objects.txt"], plurals: true },
  { label: "City or country", files: ["cities.txt", "countries.txt"], plurals: false,
    extraWords: / +(city|country)$/i }, // "Beirut city" counts as "Beirut"
];
const CATEGORIES = CATEGORY_LIST.map((c) => c.label);
// ---------------------------------------------------------------------------

const GRACE_MS = 2000; // time for last answers to arrive after the timer ends
const ONLINE_MS = 8000;
const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;
const MAX_ROOMS = 500;
const rooms = new Map();

class GameError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const cleanText = (value, max) =>
  String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function newCode() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 5 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function pickLetters() {
  const pool = LETTERS.split("");
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, TOTAL_ROUNDS);
}

// Ignores capitals, accents, spaces, hyphens and apostrophes when comparing words.
const wordKey = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, "and").replace(/[\s\-'’.()_]/g, "");

const WORDS = CATEGORY_LIST.map(({ files }) => {
  const set = new Set();
  for (const file of files) {
    for (const line of fs.readFileSync(path.join(__dirname, "words", file), "utf8").split(/\r?\n/)) {
      if (line.startsWith("#")) continue;
      for (const word of line.split(",")) if (word.trim()) set.add(wordKey(word));
    }
  }
  return set;
});

function isKnownWord(text, category) {
  const { extraWords } = CATEGORY_LIST[category];
  // Try the answer as typed, and also without a describing word at the end.
  if (extraWords && extraWords.test(text) && isKnownWord(text.replace(extraWords, ""), category)) return true;
  const key = wordKey(text);
  const forms = [key];
  if (CATEGORY_LIST[category].plurals) {
    if (key.endsWith("s")) forms.push(key.slice(0, -1));
    if (/(ches|shes|sses|xes|oes)$/.test(key)) forms.push(key.slice(0, -2));
    if (key.endsWith("ies")) forms.push(key.slice(0, -3) + "y");
    if (key.endsWith("ves")) forms.push(key.slice(0, -3) + "f", key.slice(0, -3) + "fe");
  }
  return forms.some((form) => WORDS[category].has(form));
}

function judge(text, letter, category) {
  if (!text) return "empty";
  const letters = text.normalize("NFD").replace(/\p{M}/gu, "").match(/\p{L}/gu) || [];
  if (!letters.length || letters[0].toUpperCase() !== letter) return "wrong";
  if (letters.length < MIN_WORD_LETTERS) return "short";
  return isKnownWord(text, category) ? "ok" : "pending";
}

const activePlayers = (room) => [...room.players.values()].filter((p) => !p.left);

function addPlayer(room, rawName) {
  const name = cleanText(rawName, 20);
  if (!name) throw new GameError("Enter your name to join.");
  if (activePlayers(room).length >= MAX_PLAYERS) throw new GameError(`This game is full (${MAX_PLAYERS} players).`, 409);
  const same = [...room.players.values()].find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (same && !same.left) throw new GameError("Someone in this game already uses that name. Pick another.", 409);
  if (same) {
    // A player who left and joins again with the same name gets their points back.
    Object.assign(same, { left: false, token: crypto.randomBytes(18).toString("hex"), lastSeen: Date.now() });
    room.rev++;
    return same;
  }
  const player = {
    id: crypto.randomBytes(6).toString("hex"),
    token: crypto.randomBytes(18).toString("hex"),
    name, score: 0, lastSeen: Date.now(), left: false,
  };
  room.players.set(player.id, player);
  room.rev++;
  return player;
}

function startGame(room, now) {
  room.letters = pickLetters();
  room.round = 0;
  room.results = null;
  for (const p of room.players.values()) {
    if (p.left) room.players.delete(p.id);
    else p.score = 0;
  }
  startRound(room, now);
}

function startRound(room, now) {
  room.round++;
  room.phase = "countdown";
  room.phaseEnds = now + COUNTDOWN_SECONDS * 1000;
  room.answers = new Map();
  room.results = null;
  room.rev++;
}

function scoreRound(room) {
  const letter = room.letters[room.round - 1];
  room.results = activePlayers(room).map((p) => {
    const typed = room.answers.get(p.id)?.values || [];
    const answers = CATEGORIES.map((_, i) => {
      const text = typed[i] || "";
      const status = judge(text, letter, i);
      return { text, status, points: status === "ok" ? POINTS_PER_FIELD : 0 };
    });
    const points = answers.reduce((sum, a) => sum + a.points, 0);
    p.score += points;
    return { id: p.id, name: p.name, answers, points };
  });
  room.phase = "results";
  room.rev++;
}

// Moves a room forward according to the clock, and tidies up absent players.
function tick(room, now) {
  if (room.phase === "countdown" && now >= room.phaseEnds) {
    room.phase = "playing";
    room.phaseEnds += ROUND_SECONDS * 1000;
    room.rev++;
  }
  if (room.phase === "playing" && now >= room.phaseEnds + GRACE_MS) scoreRound(room);

  const waiting = room.phase === "lobby" || room.phase === "final";
  if (waiting) {
    for (const p of activePlayers(room)) {
      if (now - p.lastSeen > 5 * 60 * 1000) { room.players.delete(p.id); room.rev++; }
    }
  }
  // If the host has gone, hand the controls to someone who is still here.
  const host = room.players.get(room.hostId);
  const hostTimeout = waiting ? 90000 : 30000;
  if (!host || host.left || now - host.lastSeen > hostTimeout) {
    const next = activePlayers(room).find((p) => p.id !== room.hostId && now - p.lastSeen < ONLINE_MS);
    if (next) { room.hostId = next.id; room.rev++; }
  }
}

function view(room, player) {
  const now = Date.now();
  const showLetter = room.phase === "playing" || room.phase === "results";
  return {
    code: room.code,
    rev: room.rev,
    phase: room.phase,
    round: room.round,
    totalRounds: TOTAL_ROUNDS,
    maxPlayers: MAX_PLAYERS,
    roundSeconds: ROUND_SECONDS,
    categories: CATEGORIES,
    letter: showLetter ? room.letters[room.round - 1] : null,
    msLeft: room.phase === "countdown" || room.phase === "playing" ? Math.max(0, room.phaseEnds - now) : 0,
    you: player.id,
    hostId: room.hostId,
    players: [...room.players.values()].map((p) => ({
      id: p.id, name: p.name, score: p.score, left: p.left, online: !p.left && now - p.lastSeen < ONLINE_MS,
    })),
    myAnswers: room.phase === "playing" ? room.answers.get(player.id)?.values || null : null,
    results: room.phase === "results" ? room.results : null,
  };
}

function findRoom(code) {
  const room = rooms.get(cleanText(code, 10).toUpperCase());
  if (!room) throw new GameError("No game found with that code. Check the code or create a new game.", 404);
  return room;
}

function requireHost(room, player) {
  if (room.hostId !== player.id) throw new GameError("Only the host can do that.", 403);
}

function handle(action, body) {
  const now = Date.now();

  if (action === "create") {
    if (rooms.size >= MAX_ROOMS) throw new GameError("The server is busy. Try again later.", 503);
    const room = {
      code: newCode(), rev: 0, phase: "lobby", round: 0, letters: [], phaseEnds: 0,
      players: new Map(), answers: new Map(), results: null, hostId: null, touched: now,
    };
    const player = addPlayer(room, body.name);
    room.hostId = player.id;
    rooms.set(room.code, room);
    return { playerId: player.id, token: player.token, state: view(room, player) };
  }

  const room = findRoom(body.code);
  room.touched = now;

  if (action === "join") {
    tick(room, now);
    const player = addPlayer(room, body.name);
    tick(room, now);
    return { playerId: player.id, token: player.token, state: view(room, player) };
  }

  const player = room.players.get(String(body.playerId));
  if (!player || player.left || player.token !== body.token) throw new GameError("You are no longer in this game. Join again.", 401);
  player.lastSeen = now;
  tick(room, now);

  switch (action) {
    case "state":
      break;
    case "start":
      requireHost(room, player);
      // A repeated tap is ignored once the game is already running.
      if (room.phase === "lobby" || room.phase === "final") startGame(room, now);
      break;
    case "next":
      requireHost(room, player);
      // The round number guards against a double tap skipping a round.
      if (room.phase === "results" && body.round === room.round) {
        if (room.results.some((r) => r.answers.some((a) => a.status === "pending"))) {
          throw new GameError("Approve or reject the waiting answers first.", 409);
        }
        if (room.round >= TOTAL_ROUNDS) { room.phase = "final"; room.rev++; }
        else startRound(room, now);
      }
      break;
    case "answers": {
      if (room.phase !== "playing" || body.round !== room.round) break;
      const seq = Number(body.seq) || 0;
      const previous = room.answers.get(player.id);
      if (previous && seq <= previous.seq) break;
      const values = CATEGORIES.map((_, i) => cleanText(Array.isArray(body.answers) ? body.answers[i] : "", 30));
      room.answers.set(player.id, { seq, values });
      break;
    }
    case "judge": {
      // The host decides on words that did not match the lists (spelling, names, and so on).
      requireHost(room, player);
      if (room.phase !== "results" || body.round !== room.round) break;
      const row = room.results.find((r) => r.id === body.targetId);
      const answer = row?.answers[body.field];
      // Matched, empty and wrong-letter answers are settled and cannot be changed.
      if (!answer || !["pending", "approved", "rejected"].includes(answer.status)) break;
      const status = body.approve === true ? "approved" : "rejected";
      if (answer.status === status) break;
      const points = status === "approved" ? POINTS_PER_FIELD : 0;
      const delta = points - answer.points;
      answer.status = status;
      answer.points = points;
      row.points += delta;
      const target = room.players.get(row.id);
      if (target) target.score += delta;
      room.rev++;
      break;
    }
    case "leave":
      // Before the first game there are no points to keep, so the name is just removed.
      if (room.phase === "lobby") room.players.delete(player.id);
      else player.left = true;
      room.rev++;
      if (!activePlayers(room).length) rooms.delete(room.code);
      else tick(room, now);
      return { left: true };
    default:
      throw new GameError("Unknown action.", 404);
  }
  return { state: view(room, player) };
}

function send(res, status, type, data) {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(data);
}
const sendJson = (res, status, obj) => send(res, status, "application/json; charset=utf-8", JSON.stringify(obj));

const server = http.createServer((req, res) => {
  const pathname = req.url.split("?")[0];

  if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    fs.readFile(path.join(__dirname, "public", "index.html"), (err, data) => {
      if (err) return send(res, 500, "text/plain", "Game page is missing.");
      send(res, 200, "text/html; charset=utf-8", data);
    });
    return;
  }

  if (req.method === "POST" && pathname.startsWith("/api/")) {
    let raw = "";
    let tooBig = false;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      if (tooBig) return;
      raw += chunk;
      if (raw.length > 4000) { tooBig = true; raw = ""; }
    });
    req.on("end", () => {
      try {
        if (tooBig) throw new GameError("Request is too large.", 413);
        let body;
        try { body = JSON.parse(raw || "{}"); } catch { throw new GameError("Bad request."); }
        if (!body || typeof body !== "object") throw new GameError("Bad request.");
        sendJson(res, 200, handle(pathname.slice(5), body));
      } catch (err) {
        if (!(err instanceof GameError)) console.error(err);
        sendJson(res, err.status || 500, { error: err.status ? err.message : "Something went wrong on the server." });
      }
    });
    return;
  }

  send(res, 404, "text/plain", "Not found");
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.touched > ROOM_IDLE_MS) rooms.delete(code);
    else tick(room, now);
  }
}, 500).unref();

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Letter Rush is running.\n  On this computer:  http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === "IPv4" && !net.internal) console.log(`  Phones on the same Wi-Fi:  http://${net.address}:${PORT}`);
    }
  }
});
