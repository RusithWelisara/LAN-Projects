// server.js
// Run: npm init -y && npm i express ws
// Then: node server.js

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = 3001;

// Serve static client files (index.html + client.js)
app.use(express.static(path.join(__dirname, 'public')));

let clients = new Map(); // ws -> {id, name}
let messageHistory = []; // keep last N messages
const MAX_HISTORY = 200;

function broadcast(obj, exceptWs = null) {
  const data = JSON.stringify(obj);
  for (const [ws] of clients) {
    if (ws.readyState === WebSocket.OPEN && ws !== exceptWs) {
      ws.send(data);
    }
  }
}

wss.on('connection', (ws, req) => {
  // assign temporary id until they send 'join'
  const id = cryptoRandomId();
  clients.set(ws, { id, name: null });

  // when connected send current history + user list
  ws.send(JSON.stringify({
    type: 'connected',
    payload: { id, history: messageHistory, users: [...clients.values()].map(u => ({ id: u.id, name: u.name })) }
  }));

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }

    if (msg.type === 'join') {
      const name = sanitizeName(msg.payload?.name || 'Anonymous');
      clients.set(ws, { id, name });
      // notify others
      broadcast({ type: 'user-joined', payload: { id, name } });
      // update userlist to all
      broadcast({ type: 'userlist', payload: [...clients.values()].map(u => ({ id: u.id, name: u.name })) });
    }

    else if (msg.type === 'chat') {
      const client = clients.get(ws);
      if (!client || !client.name) {
        ws.send(JSON.stringify({ type: 'error', payload: 'You must join with a name first.' }));
        return;
      }
      const text = String(msg.payload?.text || '').trim();
      if (!text) return;
      const now = new Date().toISOString();
      const message = { id: cryptoRandomId(), from: { id: client.id, name: client.name }, text, time: now };
      messageHistory.push(message);
      if (messageHistory.length > MAX_HISTORY) messageHistory.shift();
      broadcast({ type: 'chat', payload: message });
    }

    else if (msg.type === 'typing') {
      const client = clients.get(ws);
      if (!client) return;
      broadcast({ type: 'typing', payload: { id: client.id, name: client.name, typing: !!msg.payload?.typing } }, ws);
    }
  });

  ws.on('close', () => {
    const client = clients.get(ws);
    clients.delete(ws);
    if (client && client.name) {
      broadcast({ type: 'user-left', payload: { id: client.id, name: client.name } });
      broadcast({ type: 'userlist', payload: [...clients.values()].map(u => ({ id: u.id, name: u.name })) });
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
});

// --- helpers ---
function cryptoRandomId(len = 8) {
  return require('crypto').randomBytes(len).toString('hex');
}
function sanitizeName(n) {
  return String(n).substring(0, 32).replace(/[<>]/g, '');
}
