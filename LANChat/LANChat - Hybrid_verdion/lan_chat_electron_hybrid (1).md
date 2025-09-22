# LAN Chat — Hybrid App (Server + Browser + Electron)

This repository contains a *hybrid* LAN chat system (Option C). One app can run as the **host/server** and serve a browser client at `http://<host-ip>:3000`. The same code can be packaged as an **Electron app**—clients may either run the Electron app (auto-discovery + native UI) or open the hosted web client in their browser.

---

## File tree

```
lan-chat/
├─ server.js                # start server standalone (or import as module)
├─ package.json             # for server-only run
├─ public/
│  ├─ index.html            # web UI
│  └─ client.js             # web client logic (rooms + DMs)
├─ electron/
│  ├─ package.json          # electron app (dev & build)
│  ├─ main.js               # electron main process
│  ├─ preload.js            # secure bridge
│  ├─ renderer.html         # copy of index.html (electron renderer)
│  └─ renderer.js           # renderer glue (discovery + UI hooks)
└─ README.md
```

---

## Overview & design choices

- `server.js` is a Node.js server that can be started directly (`node server.js`) or required by Electron's `main.js` to run the host inside the Electron process.
- The server exposes a WebSocket endpoint for chat and serves static files from `/public`.
- UDP discovery:
  - The **host** broadcasts periodic beacons to `255.255.255.255:41234` (optional) and also responds to **probe** broadcasts on the same port.
  - Clients (Electron apps) send a UDP probe broadcast; hosts reply with their IP and port.
- The web client supports rooms and private DMs.
- Electron app bundles the renderer UI and exposes `host-found` events to the renderer via IPC.

---

## 1) server.js

```js
// server.js
// Usage:
//  - Run standalone: node server.js
//  - Or import: const { startServer } = require('./server'); startServer(PORT);

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const crypto = require('crypto');
const dgram = require('dgram');

const DEFAULT_PORT = 3000;
const UDP_PORT = 41234; // discovery port
const BROADCAST_INTERVAL = 2500; // ms

function cryptoRandomId(len = 8) {
  return crypto.randomBytes(len).toString('hex');
}
function sanitizeName(n) {
  return String(n || '').substring(0, 32).replace(/[<>]/g, '');
}

function startServer(port = DEFAULT_PORT, { enableBroadcast = true } = {}) {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocket.Server({ server });

  app.use(express.static(path.join(__dirname, 'public')));

  let clients = new Map(); // ws -> {id,name,room}
  let messageHistory = {}; // room -> [messages]
  const MAX_HISTORY = 500;

  function broadcast(obj, room = null, exceptWs = null) {
    const data = JSON.stringify(obj);
    for (const [ws, info] of clients) {
      if (ws.readyState === WebSocket.OPEN && ws !== exceptWs && (room === null || info.room === room)) {
        ws.send(data);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const id = cryptoRandomId();
    clients.set(ws, { id, name: null, room: null });

    ws.send(JSON.stringify({ type: 'connected', payload: { id } }));

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw); } catch (e) { return; }

      if (msg.type === 'join') {
        const name = sanitizeName(msg.payload?.name || 'Anonymous');
        const room = msg.payload?.room || 'general';
        clients.set(ws, { id, name, room });

        if (!messageHistory[room]) messageHistory[room] = [];
        ws.send(JSON.stringify({ type: 'history', payload: messageHistory[room] }));

        broadcast({ type: 'user-joined', payload: { id, name } }, room, ws);

        // send userlist
        const users = [...clients.values()].filter(u => u.room === room).map(u => ({ id: u.id, name: u.name }));
        broadcast({ type: 'userlist', payload: users }, room);
      }

      else if (msg.type === 'chat') {
        const client = clients.get(ws);
        if (!client || !client.name) return;
        const text = String(msg.payload?.text || '').trim();
        if (!text) return;
        const now = new Date().toISOString();
        const message = { id: cryptoRandomId(), from: { id: client.id, name: client.name }, text, time: now };

        if (!messageHistory[client.room]) messageHistory[client.room] = [];
        messageHistory[client.room].push(message);
        if (messageHistory[client.room].length > MAX_HISTORY) messageHistory[client.room].shift();

        broadcast({ type: 'chat', payload: message }, client.room);
      }

      else if (msg.type === 'dm') {
        const client = clients.get(ws);
        if (!client || !client.name) return;
        const toId = msg.payload?.to;
        const text = String(msg.payload?.text || '').trim();
        if (!text) return;
        const now = new Date().toISOString();
        const message = { id: cryptoRandomId(), from: { id: client.id, name: client.name }, text, time: now, dm: true };

        for (const [otherWs, info] of clients) {
          if (info.id === toId || info.id === client.id) {
            if (otherWs.readyState === WebSocket.OPEN) otherWs.send(JSON.stringify({ type: 'dm', payload: message }));
          }
        }
      }

      else if (msg.type === 'typing') {
        const client = clients.get(ws);
        if (!client) return;
        broadcast({ type: 'typing', payload: { id: client.id, name: client.name, typing: !!msg.payload?.typing } }, client.room, ws);
      }

    }); // ws.on message

    ws.on('close', () => {
      const client = clients.get(ws);
      clients.delete(ws);
      if (client && client.name && client.room) {
        broadcast({ type: 'user-left', payload: { id: client.id, name: client.name } }, client.room);
        const users = [...clients.values()].filter(u => u.room === client.room).map(u => ({ id: u.id, name: u.name }));
        broadcast({ type: 'userlist', payload: users }, client.room);
      }
    });
  }); // wss.on connection

  server.listen(port, () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });

  // --- UDP discovery responder (and optional broadcaster) ---
  const udp = dgram.createSocket('udp4');

  udp.on('message', (msg, rinfo) => {
    try {
      const data = JSON.parse(msg.toString());
      // If client probes with { type: 'discover' }, respond with host info
      if (data && data.type === 'discover') {
        const reply = Buffer.from(JSON.stringify({ type: 'host', host: rinfo.address ? rinfo.address : undefined, port }));
        udp.send(reply, 0, reply.length, rinfo.port, rinfo.address);
      }
    } catch (e) { }
  });

  udp.bind(UDP_PORT, () => {
    console.log(`Discovery UDP listening on ${UDP_PORT}`);
    udp.setBroadcast(true);
  });

  // optional: periodic broadcast so clients that listen passively can detect host
  let broadcasterInterval = null;
  if (enableBroadcast) {
    broadcasterInterval = setInterval(() => {
      const payload = Buffer.from(JSON.stringify({ type: 'host-beacon', port }));
      udp.send(payload, 0, payload.length, UDP_PORT, '255.255.255.255');
    }, BROADCAST_INTERVAL);
  }

  return {
    stop: () => {
      try { wss.close(); server.close(); udp.close(); if (broadcasterInterval) clearInterval(broadcasterInterval); } catch (e) {}
    }
  };
}

// allow running directly
if (require.main === module) {
  startServer(DEFAULT_PORT, { enableBroadcast: true });
}

module.exports = { startServer };
```

---

## 2) Web client (public/index.html)

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>LAN Chat</title>
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    /* minimal styles (same as earlier) */
    body{font-family:system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;margin:0;height:100vh;display:flex}
    .app{margin:auto;width:100%;max-width:1000px;height:92vh;display:grid;grid-template-columns:1fr 300px;gap:12px;padding:12px;box-sizing:border-box}
    .panel{background:#f6f6f9;border-radius:10px;padding:12px;display:flex;flex-direction:column}
    .messages{flex:1;overflow:auto;padding:8px;gap:8px;display:flex;flex-direction:column}
    .msg{padding:8px;border-radius:8px;max-width:75%}
    .mine{align-self:flex-end;background:#dfeafe}
    .other{align-self:flex-start;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.05)}
    .meta{font-size:12px;color:#666;margin-bottom:6px}
    .inputRow{display:flex;gap:8px;margin-top:8px}
    input[type="text"]{flex:1;padding:8px;border-radius:8px;border:1px solid #ddd}
    button{padding:8px 12px;border-radius:8px;border:0;background:#2563eb;color:#fff;cursor:pointer}
    .users{display:flex;flex-direction:column;gap:8px}
    .user{padding:6px 8px;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,0.03);display:flex;justify-content:space-between}
    .topbar{display:flex;gap:8px;align-items:center;margin-bottom:8px}
    .typing{font-size:12px;color:#444;opacity:0.9}
  </style>
</head>
<body>
  <div class="app">
    <div class="panel" id="chatPanel">
      <div class="topbar">
        <div>
          <div class="hostname">LAN Chat</div>
          <div id="status" style="font-size:12px;color:#666">Not connected</div>
        </div>
        <div style="margin-left:auto;display:flex;gap:8px;align-items:center">
          <input id="nameInput" type="text" placeholder="Your name" style="padding:6px;border-radius:6px;border:1px solid #ddd" />
          <input id="roomInput" type="text" placeholder="Room (default: general)" style="padding:6px;border-radius:6px;border:1px solid #ddd" />
          <button id="joinBtn">Join</button>
        </div>
      </div>

      <div id="messages" class="messages"></div>
      <div class="typing" id="typingLine" style="height:18px"></div>
      <div class="inputRow">
        <input id="msgInput" type="text" placeholder="Type a message..." disabled />
        <button id="sendBtn" disabled>Send</button>
      </div>
    </div>

    <div class="panel">
      <div style="font-weight:600;margin-bottom:8px">Users</div>
      <div id="users" class="users"></div>
      <div style="margin-top:auto;font-size:12px;color:#666">Open <strong>http://HOST_IP:3000</strong> from a browser to join the web client</div>
    </div>
  </div>

  <script src="client.js"></script>
</body>
</html>
```

---

## 3) Web client logic (public/client.js)

```js
// public/client.js
const statusEl = document.getElementById('status');
const nameInput = document.getElementById('nameInput');
const joinBtn = document.getElementById('joinBtn');
const messagesEl = document.getElementById('messages');
const msgInput = document.getElementById('msgInput');
const sendBtn = document.getElementById('sendBtn');
const usersEl = document.getElementById('users');
const typingLine = document.getElementById('typingLine');
const roomInput = document.getElementById('roomInput');

let ws; let myId = null; let myName = null; let myRoom = 'general'; let typingTimer = null;

function connect(host = location.hostname, port = location.port || 3000) {
  const protocol = (location.protocol === 'https:') ? 'wss' : 'ws';
  const url = `${protocol}://${host}:${port}`;
  ws = new WebSocket(url);

  ws.addEventListener('open', () => { statusEl.textContent = `Connected to ${host}:${port}`; });
  ws.addEventListener('message', (ev) => handleMessage(JSON.parse(ev.data)));
  ws.addEventListener('close', () => { statusEl.textContent = 'Disconnected'; msgInput.disabled=true; sendBtn.disabled=true; });
}

function handleMessage(msg) {
  if (msg.type === 'connected') { myId = msg.payload.id; }
  else if (msg.type === 'history') { msg.payload.forEach(h => renderChat(h, h.from.id === myId)); }
  else if (msg.type === 'chat') { renderChat(msg.payload, msg.payload.from.id === myId); }
  else if (msg.type === 'dm') { renderDM(msg.payload, msg.payload.from.id === myId); }
  else if (msg.type === 'userlist') { renderUsers(msg.payload); }
  else if (msg.type === 'user-joined') { addSystem(`${msg.payload.name} joined`); }
  else if (msg.type === 'user-left') { addSystem(`${msg.payload.name} left`); }
  else if (msg.type === 'typing') { showTyping(msg.payload); }
}

function joinRoom(name, room) {
  myName = name; myRoom = room || 'general';
  ws.send(JSON.stringify({ type: 'join', payload: { name: myName, room: myRoom } }));
  statusEl.textContent = `Joined ${myRoom} as ${myName}`;
  msgInput.disabled = false; sendBtn.disabled = false; nameInput.disabled = true; roomInput.disabled = true; joinBtn.disabled = true;
}

function sendChat() {
  const text = (msgInput.value||'').trim(); if (!text) return; ws.send(JSON.stringify({ type: 'chat', payload: { text } })); msgInput.value=''; notifyTyping(false);
}

function sendDM(toId, text) { ws.send(JSON.stringify({ type: 'dm', payload: { to: toId, text } })); }

function renderChat(message, isMine) {
  const el = document.createElement('div'); el.className = 'msg ' + (isMine ? 'mine' : 'other');
  const meta = document.createElement('div'); meta.className='meta'; meta.textContent = `${message.from.name} • ${new Date(message.time).toLocaleTimeString()}`;
  const text = document.createElement('div'); text.textContent = message.text; el.appendChild(meta); el.appendChild(text); messagesEl.appendChild(el); messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderDM(message, isMine) {
  const el = document.createElement('div'); el.style.color = 'purple'; el.style.fontWeight='600'; el.textContent = `💌 [DM ${message.from.name}] ${message.text}`; messagesEl.appendChild(el); messagesEl.scrollTop = messagesEl.scrollHeight;
}

function addSystem(text) { const el=document.createElement('div'); el.style.textAlign='center'; el.style.fontSize='13px'; el.style.color='#666'; el.style.margin='6px 0'; el.textContent=text; messagesEl.appendChild(el); messagesEl.scrollTop=messagesEl.scrollHeight; }

function renderUsers(users) {
  usersEl.innerHTML=''; users.forEach(u => { const el=document.createElement('div'); el.className='user'; el.textContent=u.name||'Anonymous'; el.onclick = () => { const text = prompt(`Send DM to ${u.name}:`); if (text) sendDM(u.id, text); }; usersEl.appendChild(el); });
}

function notifyTyping(typing) { if (!ws || ws.readyState !== WebSocket.OPEN) return; ws.send(JSON.stringify({ type:'typing', payload:{ typing } })); }
function startTypingTimeout() { if (typingTimer) clearTimeout(typingTimer); typingTimer = setTimeout(()=>notifyTyping(false), 1500); }
function showTyping(payload) { if (!payload || !payload.typing) { typingLine.textContent=''; return; } typingLine.textContent = `${payload.name} is typing...`; setTimeout(()=>{ typingLine.textContent=''; }, 2000); }

// UI bindings
joinBtn.addEventListener('click', ()=>{ if (!ws || ws.readyState !== WebSocket.OPEN) return alert('Not connected to server'); const name = nameInput.value.trim(); if (!name) return alert('Enter a name'); const room = (roomInput.value||'').trim()||'general'; joinRoom(name, room); });
sendBtn.addEventListener('click', sendChat);
msgInput.addEventListener('keydown', (e)=>{ if (e.key==='Enter') sendChat(); else { notifyTyping(true); startTypingTimeout(); } });

// auto-connect to same host that served page
connect();
```

---

## 4) Electron app files (folder: `electron/`)

### electron/package.json

```json
{
  "name": "lan-chat-electron",
  "version": "0.1.0",
  "main": "main.js",
  "scripts": {
    "start": "electron .",
    "dev": "electron ."
  },
  "dependencies": {
    "electron": "^25.0.0"
  }
}
```

> Use a stable electron version appropriate for your environment. In dev you can `npm i` then `npm start`.

---

### electron/main.js

```js
// main.js (Electron)
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const dgram = require('dgram');
const { startServer } = require('../server');

const UDP_PORT = 41234;
let mainWindow;
let serverHandle = null;

function createWindow() {
  mainWindow = new BrowserWindow({ width: 1000, height: 720, webPreferences: { preload: path.join(__dirname, 'preload.js') } });
  mainWindow.loadFile(path.join(__dirname, 'renderer.html'));
}

app.whenReady().then(() => {
  createWindow();

  // Option: start server mode automatically if --host passed
  if (process.argv.includes('--host')) {
    serverHandle = startServer(3000, { enableBroadcast: true });
  }

  startDiscovery();

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// --- UDP discovery: listen for host beacons and forward to renderer ---
function startDiscovery() {
  const socket = dgram.createSocket('udp4');
  socket.on('error', (err) => { console.log('UDP error', err); socket.close(); });
  socket.on('message', (msg, rinfo) => {
    try {
      const data = JSON.parse(msg.toString());
      // host-beacon or host reply
      if (data.type === 'host-beacon') {
        mainWindow.webContents.send('host-found', { address: rinfo.address, port: data.port });
      }
      if (data.type === 'host') {
        // reply to discovery probe
        mainWindow.webContents.send('host-found', { address: rinfo.address, port: data.port });
      }
    } catch (e) { }
  });
  socket.bind(UDP_PORT, () => { socket.setBroadcast(true); });

  // Also expose an IPC handler to send a UDP probe (renderer triggers)
  ipcMain.handle('probe-hosts', async () => {
    return new Promise((resolve) => {
      const probeSocket = dgram.createSocket('udp4');
      const discovered = [];
      probeSocket.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString());
          if (data.type === 'host') {
            discovered.push({ address: rinfo.address, port: data.port });
            mainWindow.webContents.send('host-found', { address: rinfo.address, port: data.port });
          }
        } catch (e) {}
      });
      probeSocket.bind(() => {
        probeSocket.setBroadcast(true);
        const payload = Buffer.from(JSON.stringify({ type: 'discover' }));
        probeSocket.send(payload, 0, payload.length, UDP_PORT, '255.255.255.255');
        // wait 1.2s for replies
        setTimeout(() => { probeSocket.close(); resolve(discovered); }, 1200);
      });
    });
  });
}

// clean up on exit
app.on('before-quit', () => { if (serverHandle) serverHandle.stop(); });
```

---

### electron/preload.js

```js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  onHostFound: (cb) => ipcRenderer.on('host-found', (ev, data) => cb(data)),
  probeHosts: () => ipcRenderer.invoke('probe-hosts')
});
```

---

### electron/renderer.html

Copy `public/index.html` content but change the script inclusion to `renderer.js` and add a small status area for discovered hosts. Example (top of body insert):

```html
<div style="padding:8px;background:#eef;display:flex;gap:8px;align-items:center">
  <button id="scanBtn">Scan LAN</button>
  <div id="hostsList" style="font-size:13px;color:#333"></div>
</div>
<script src="renderer.js"></script>
```

Keep the rest identical to `public/index.html` but remove the `client.js` script tag; `renderer.js` will load or inject client logic.

---

### electron/renderer.js

```js
// renderer.js — this runs in the Electron renderer and bridges discovery -> client
const scanBtn = document.getElementById('scanBtn');
const hostsList = document.getElementById('hostsList');
let currentWsHost = null;

// load the web client logic into this page by dynamically injecting client.js from the server codebase
// (we assume electron project root is lan-chat/electron and server is ../server)

// instead of fetching from the web server, we'll copy client.js logic here — simplest approach: require a local copy.
// For simplicity in this draft, include same client.js code in this file (or copy public/client.js next to renderer.js in final project).

// --- simple discovery UI ---
window.electronAPI.onHostFound((data) => {
  const label = `${data.address}:${data.port}`;
  const el = document.createElement('div');
  el.textContent = label;
  el.style.cursor = 'pointer';
  el.onclick = () => connectToHost(data.address, data.port);
  hostsList.appendChild(el);
});

scanBtn.addEventListener('click', async () => {
  hostsList.textContent = 'Scanning...';
  const discovered = await window.electronAPI.probeHosts();
  hostsList.innerHTML = '';
  if (discovered.length === 0) { hostsList.textContent = 'No hosts found'; }
  else discovered.forEach(h => { const d = document.createElement('div'); d.textContent = `${h.address}:${h.port}`; d.style.cursor='pointer'; d.onclick = () => connectToHost(h.address,h.port); hostsList.appendChild(d); });
});

function connectToHost(host, port) {
  // call the same client connection code as web client but using explicit host
  // For brevity, we assume client.js functions are available in this page (copy them here in production).
  // Simple implementation: create a global connect(host,port) — if you copied client.js into this file it will work.
  if (typeof connect === 'function') {
    connect(host, port);
  } else {
    alert('Client code not loaded in this draft. Copy public/client.js into renderer context or import it here.');
  }
}

// Optionally auto-scan on load
scanBtn.click();
```

---

## 5) package.json (server root)

```json
{
  "name": "lan-chat-server",
  "version": "0.1.0",
  "main": "server.js",
  "scripts": {
    "start": "node server.js"
  },
  "dependencies": {
    "express": "^4.18.0",
    "ws": "^8.0.0"
  }
}
```

---

## 6) How to run (development)

### Run server-only (browser clients)
1. `cd lan-chat`
2. `npm install`
3. `node server.js`  → opens server on port `3000`
4. From any device on same LAN open `http://<host-ip>:3000`

### Run Electron app as client (auto-discovery)
1. `cd lan-chat/electron`
2. `npm install` (install electron)
3. `npm start` → opens Electron client. Use `Scan LAN` to find hosts; click a host to connect.

### Run Electron app as host/server
1. `cd lan-chat/electron`
2. `npm start -- --host`  (the `--host` arg tells main.js to start the server internally)
3. Electron app will also broadcast and respond to discovery probes.

> Note: For local development it’s often easier to run `node ../server.js` in the host machine and run electron client in other machines.

---

## 7) Next improvements & production notes

- **Security**: add optional password or token for private LANs. Use TLS if exposing to untrusted networks.
- **Persistence**: message history is in-memory; add SQLite or file-based store for persistence.
- **User/avatar/profile**: store user profiles and unique IDs.
- **File transfer**: implement chunked HTTP upload + in-chat file rendering.
- **Build**: package Electron with `electron-builder` or `electron-forge` and include the server binary if you want "single installer" for host machines.
- **Mobile**: for phones, use the browser client; later wrap UI in Capacitor to make mobile apps.

---

If you want, I can:
- Provide a ready-to-run `electron/renderer.js` that includes the full `client.js` logic (so Electron renderer works out-of-the-box).
- Add a simple persistence layer (SQLite) to the server.
- Create an `electron-builder` config to produce installers for Windows / macOS / Linux.

Tell me which of those you'd like next.

