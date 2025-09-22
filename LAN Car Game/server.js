// LAN Car Game - Single-file starter (Node.js + Express + socket.io)
// Save this as `server.js`. Requires Node 16+.
// Run:
// 1) npm init -y
// 2) npm install express socket.io
// 3) node server.js
// Then open http://<server-ip>:3000 on other machines in the same LAN

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve a single-page client from the string below
const clientHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>LAN Car Game - Starter</title>
  <style>
    html,body{height:100%;margin:0;background:#111;color:#fff;font-family:sans-serif}
    #game{display:block;margin:0 auto;background:#223;width:800px;height:600px}
    #hud{width:800px;margin:8px auto;text-align:center}
  </style>
</head>
<body>
  <canvas id="game" width="800" height="600"></canvas>
  <div id="hud">Use arrow keys / WASD to move. Open this page on multiple LAN machines.</div>

  <script src="/socket.io/socket.io.js"></script>
  <script>
    const socket = io();
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    const localId = Math.random().toString(36).slice(2,9);

    // Simple car entity
    function createCar(id, color){
      return { id, x: Math.random()*700+50, y: Math.random()*500+50, vx:0, vy:0, angle:0, color };
    }

    const cars = {}; // id -> car
    let myCar = createCar(localId, '#64c8ff');
    cars[localId] = myCar;

    // Input
    const keys = {};
    window.addEventListener('keydown', e=>{ keys[e.key] = true; });
    window.addEventListener('keyup', e=>{ keys[e.key] = false; });

    // Send periodic updates to server (throttle)
    setInterval(()=>{
      // simple arcade controls
      const acc = 0.15;
      const max = 4;
      if (keys['ArrowUp'] || keys['w']) { myCar.vy -= acc; }
      if (keys['ArrowDown'] || keys['s']) { myCar.vy += acc; }
      if (keys['ArrowLeft'] || keys['a']) { myCar.vx -= acc; }
      if (keys['ArrowRight'] || keys['d']) { myCar.vx += acc; }

      // clamp
      myCar.vx = Math.max(-max, Math.min(max, myCar.vx));
      myCar.vy = Math.max(-max, Math.min(max, myCar.vy));

      myCar.x += myCar.vx;
      myCar.y += myCar.vy;

      // simple friction
      myCar.vx *= 0.98;
      myCar.vy *= 0.98;

      // keep inside
      myCar.x = Math.max(16, Math.min(canvas.width-16, myCar.x));
      myCar.y = Math.max(16, Math.min(canvas.height-16, myCar.y));

      socket.emit('player:update', { id: myCar.id, x: myCar.x, y: myCar.y, vx: myCar.vx, vy: myCar.vy });
    }, 50); // 20 updates/sec

    // Receive state from server
    socket.on('connect', ()=>{
      socket.emit('player:join', { id: myCar.id, color: myCar.color });
    });

    socket.on('state:all', (all)=>{
      // Merge server state (authoritative-ish for other players)
      for (const p of all){
        if (p.id === localId) continue;
        if (!cars[p.id]) cars[p.id] = createCar(p.id, p.color || '#ffb86b');
        // simple assignment (could interpolate)
        cars[p.id].x = p.x;
        cars[p.id].y = p.y;
        cars[p.id].vx = p.vx;
        cars[p.id].vy = p.vy;
      }
      // remove missing players
      const ids = new Set(all.map(a=>a.id));
      Object.keys(cars).forEach(id=>{ if (!ids.has(id) && id !== localId) delete cars[id]; });
    });

    function draw(){
      ctx.clearRect(0,0,canvas.width,canvas.height);
      // background grid
      ctx.fillStyle = '#132';
      ctx.fillRect(0,0,canvas.width,canvas.height);

      for (const id in cars){
        const c = cars[id];
        // draw car as rectangle
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.fillStyle = c.color || '#fff';
        ctx.fillRect(-12, -8, 24, 16);
        ctx.restore();
        // label
        ctx.fillStyle = '#fff';
        ctx.font = '12px monospace';
        ctx.fillText(id === localId ? 'You' : c.id.slice(0,5), c.x-16, c.y-16);
      }

      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  </script>
</body>
</html>`;

app.get('/', (req, res) => {
  res.type('html').send(clientHtml);
});

// Simple in-memory players state
const players = new Map();

io.on('connection', (socket) => {
  console.log('conn', socket.id);

  socket.on('player:join', (p) => {
    players.set(p.id, { id: p.id, x: 400, y: 300, vx:0, vy:0, color: p.color });
    // attach mapping from socket to player id
    socket.data.pid = p.id;
    // broadcast updated state immediately
    broadcastState();
  });

  socket.on('player:update', (p) => {
    const obj = players.get(p.id);
    if (obj){
      obj.x = p.x; obj.y = p.y; obj.vx = p.vx; obj.vy = p.vy;
    }
  });

  socket.on('disconnect', ()=>{
    const pid = socket.data.pid;
    if (pid) players.delete(pid);
    broadcastState();
  });
});

function broadcastState(){
  const arr = Array.from(players.values());
  io.emit('state:all', arr);
}

// Broadcast 20 times per second
setInterval(broadcastState, 50);

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=>console.log('Server listening on', PORT));
