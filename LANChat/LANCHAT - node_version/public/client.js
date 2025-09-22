// client.js
const statusEl = document.getElementById('status');
const nameInput = document.getElementById('nameInput');
const joinBtn = document.getElementById('joinBtn');
const messagesEl = document.getElementById('messages');
const msgInput = document.getElementById('msgInput');
const sendBtn = document.getElementById('sendBtn');
const usersEl = document.getElementById('users');
const typingLine = document.getElementById('typingLine');

let ws;
let myId = null;
let myName = null;
let typingTimer = null;

function connect() {
  // connect back to same host that served the page
  const protocol = (location.protocol === 'https:') ? 'wss' : 'ws';
  const url = `${protocol}://${location.hostname}:${location.port}`;
  ws = new WebSocket(url);
  ws.addEventListener('open', () => { statusEl.textContent = 'Connected (not joined)'; });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    handleMessage(msg);
  });
  ws.addEventListener('close', () => {
    statusEl.textContent = 'Disconnected';
    msgInput.disabled = true;
    sendBtn.disabled = true;
  });
}

function handleMessage(msg) {
  if (msg.type === 'connected') {
    myId = msg.payload.id;
    statusEl.textContent = 'Connected — enter name & press Join';
    // render history
    (msg.payload.history || []).forEach(h => renderChat(h, false));
    renderUsers(msg.payload.users || []);
  } else if (msg.type === 'chat') {
    renderChat(msg.payload, msg.payload.from.id === myId);
  } else if (msg.type === 'user-joined') {
    addSystem(`${msg.payload.name} joined`);
  } else if (msg.type === 'user-left') {
    addSystem(`${msg.payload.name} left`);
  } else if (msg.type === 'userlist') {
    renderUsers(msg.payload);
  } else if (msg.type === 'typing') {
    showTyping(msg.payload);
  } else if (msg.type === 'error') {
    addSystem('Error: ' + msg.payload);
  }
}

function renderChat(message, isMine) {
  const el = document.createElement('div');
  el.className = 'msg ' + (isMine ? 'mine' : 'other');
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = `${message.from.name} • ${new Date(message.time).toLocaleTimeString()}`;
  const text = document.createElement('div');
  text.textContent = message.text;
  el.appendChild(meta);
  el.appendChild(text);
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function addSystem(text) {
  const el = document.createElement('div');
  el.style.textAlign = 'center';
  el.style.fontSize = '13px';
  el.style.color = '#666';
  el.style.margin = '6px 0';
  el.textContent = text;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderUsers(users) {
  usersEl.innerHTML = '';
  users.forEach(u => {
    const el = document.createElement('div');
    el.className = 'user';
    el.textContent = u.name || 'Anonymous';
    usersEl.appendChild(el);
  });
}

joinBtn.addEventListener('click', () => {
  if (!ws || ws.readyState !== WebSocket.OPEN) return alert('Not connected to server');
  const name = (nameInput.value || '').trim();
  if (!name) return alert('Enter a name first');
  myName = name;
  ws.send(JSON.stringify({ type: 'join', payload: { name } }));
  statusEl.textContent = `Joined as ${name}`;
  msgInput.disabled = false;
  sendBtn.disabled = false;
  nameInput.disabled = true;
  joinBtn.disabled = true;
  msgInput.focus();
});

sendBtn.addEventListener('click', sendMessage);
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { sendMessage(); }
  else { notifyTyping(true); startTypingTimeout(); }
});

function sendMessage() {
  const text = (msgInput.value || '').trim();
  if (!text || !ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: 'chat', payload: { text } }));
  msgInput.value = '';
  notifyTyping(false);
}

function notifyTyping(typing) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: 'typing', payload: { typing } }));
}

function startTypingTimeout() {
  if (typingTimer) clearTimeout(typingTimer);
  typingTimer = setTimeout(() => { notifyTyping(false); }, 1500);
}

function showTyping(payload) {
  if (!payload || !payload.typing) { typingLine.textContent = ''; return; }
  typingLine.textContent = `${payload.name} is typing...`;
  setTimeout(() => { typingLine.textContent = ''; }, 2000);
}

// start
connect();
