const ws = new WebSocket(`ws://${location.host}`);

const messagesDiv = document.getElementById('messages');
const form = document.getElementById('chatInterface') || document.querySelector('form');
const input = document.getElementById('messageInput');
const roomInput = document.getElementById('roomInput') || { value: 'general' };
const nameInput = document.getElementById('nameInput') || { value: 'Anonymous' };
const sendBtn = document.getElementById('sendBtn');
let myId = null;

// Handle connection
ws.onopen = () => {
    console.log('Connected to server');
    // Join a room when connected
    joinRoom();
};

// Handle incoming messages
ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    console.log('Received:', data);
    
    switch(data.type) {
        case 'connected':
            myId = data.payload.id;
            joinRoom();
            break;
        case 'chat':
            displayMessage(data.payload);
            break;
        case 'dm':
            displayMessage(data.payload, true);
            break;
        case 'history':
            data.payload.forEach(msg => displayMessage(msg));
            break;
        case 'typing':
            handleTypingIndicator(data.payload);
            break;
        case 'userlist':
            updateUserList(data.payload);
            break;
    }
};

// Display a message in the chat
function displayMessage(msg, isDM = false) {
    const el = document.createElement('div');
    el.className = `msg ${msg.from.id === myId ? 'mine' : 'other'}`;
    
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${isDM ? '(DM) ' : ''}${msg.from.name} • ${new Date(msg.time).toLocaleTimeString()}`;
    
    const text = document.createElement('div');
    text.textContent = msg.text;
    
    el.appendChild(meta);
    el.appendChild(text);
    messagesDiv.appendChild(el);
    
    // Scroll to bottom
    messagesDiv.scrollTop = messagesDiv.scrollHeight;
    
    // Show notification if window is not focused and message is not from current user
    if (document.hidden && msg.from.id !== myId) {
        showNotification(msg.from.name, msg.text);
    }
}

// Show notification
function showNotification(sender, message) {
    // Browser notification if supported
    if ("Notification" in window) {
        if (Notification.permission === "granted") {
            new Notification(`New message from ${sender}`, { body: message });
        } else if (Notification.permission !== "denied") {
            Notification.requestPermission().then(permission => {
                if (permission === "granted") {
                    new Notification(`New message from ${sender}`, { body: message });
                }
            });
        }
    }
    
    // In-app notification
    const notification = document.createElement('div');
    notification.className = 'notification';
    notification.textContent = `New message from ${sender}`;
    document.body.appendChild(notification);
    
    // Remove after 3 seconds
    setTimeout(() => {
        notification.remove();
    }, 3000);
}

// Join a room
function joinRoom() {
    const name = nameInput.value.trim() || 'Anonymous';
    const room = roomInput.value.trim() || 'general';
    const password = document.getElementById('passwordInput')?.value || '';
    
    ws.send(JSON.stringify({
        type: 'join',
        payload: {
            name,
            room,
            password
        }
    }));
    
    // Show chat interface, hide setup form
    const setupForm = document.getElementById('setupForm');
    const chatInterface = document.getElementById('chatInterface');
    
    if (setupForm && chatInterface) {
        setupForm.style.display = 'none';
        chatInterface.style.display = 'flex';
    }
}

// Handle typing indicator
function handleTypingIndicator(data) {
    const typingIndicator = document.getElementById('typingIndicator');
    if (!typingIndicator) return;
    
    if (data.typing) {
        typingIndicator.textContent = `${data.name} is typing...`;
        typingIndicator.style.display = 'block';
        
        // Update user list if available
        const userEl = document.querySelector(`.user[data-id="${data.id}"]`);
        if (userEl) userEl.classList.add('typing');
    } else {
        typingIndicator.style.display = 'none';
        
        // Update user list if available
        const userEl = document.querySelector(`.user[data-id="${data.id}"]`);
        if (userEl) userEl.classList.remove('typing');
    }
}

// Update user list
function updateUserList(users) {
    const userListEl = document.getElementById('userList');
    if (userListEl) {
        userListEl.innerHTML = '';
        users.forEach(user => {
            const userEl = document.createElement('div');
            userEl.className = 'user';
            userEl.textContent = user.name;
            userListEl.appendChild(userEl);
        });
    }
}

// Send message
form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value) {
        ws.send(JSON.stringify({
            type: 'chat',
            payload: {
                text: input.value
            }
        }));
        input.value = '';
    }
});

// Send typing indicator
function sendTyping(isTyping) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    
    ws.send(JSON.stringify({
        type: 'typing',
        payload: {
            typing: isTyping
        }
    }));
}

// Typing indicator
let typingTimeout;
input.addEventListener('input', () => {
    sendTyping(true);
    
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        sendTyping(false);
    }, 1000);
});