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

function sanitizeText(text) {
    return String(text || '').replace(/[<>]/g, '&lt;&gt;').trim();
}

function sanitizeInput(input) {
    if (typeof input === 'string') {
        return sanitizeText(input);
    } else if (typeof input === 'object' && input !== null) {
        const sanitized = {};
        for (const key in input) {
            sanitized[key] = sanitizeInput(input[key]);
        }
        return sanitized;
    }
    return input;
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
                const room = sanitizeText(msg.payload?.room || 'general');
                const password = msg.payload?.password || '';
                
                // Simple room password protection
                const roomPasswords = {
                    'private': 'secret123',  // Example: private room with password
                };
                
                if (roomPasswords[room] && roomPasswords[room] !== password) {
                    ws.send(JSON.stringify({ 
                        type: 'error', 
                        payload: { message: 'Invalid password for this room' } 
                    }));
                    return;
                }
                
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
                const text = sanitizeText(msg.payload?.text || '');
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
                const text = sanitizeText(msg.payload?.text || '');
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
            try { wss.close(); server.close(); udp.close(); if (broadcasterInterval) clearInterval(broadcasterInterval); } catch (e) { }
        }
    };
}

// allow running directly
if (require.main === module) {
    startServer(DEFAULT_PORT, { enableBroadcast: true });
}

module.exports = { startServer };