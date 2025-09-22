// Use the exposed chat API instead of direct ipcRenderer
const messagesDiv = document.getElementById('messages');
const form = document.getElementById('form');
const input = document.getElementById('input');
const nameInput = document.getElementById('name') || { value: 'Anonymous' };
const roomInput = document.getElementById('room') || { value: 'general' };

// Add password field support
document.addEventListener('DOMContentLoaded', () => {
    // Create password field if it doesn't exist
    const setupForm = document.querySelector('.setup') || document.querySelector('.topbar');
    const roomInput = document.getElementById('roomInput') || document.getElementById('room');
    
    if (setupForm && roomInput && !document.getElementById('passwordInput')) {
        const passwordInput = document.createElement('input');
        passwordInput.type = 'password';
        passwordInput.id = 'passwordInput';
        passwordInput.placeholder = 'Room password (optional)';
        
        // Insert after room input
        roomInput.parentNode.insertBefore(passwordInput, roomInput.nextSibling);
    }
    
    // Join room on load with default values
    const name = localStorage.getItem('username') || nameInput.value || 'Anonymous';
    
    // Auto-join after a short delay
    setTimeout(() => {
        window.chat.joinRoom(
            nameInput.value,
            roomInput.value,
            document.getElementById('passwordInput')?.value || ''
        );
    }, 500);
});

// Handle incoming messages
window.chat.onMessage((msg) => {
    displayMessage(msg);
});

// Display a message in the chat
function displayMessage(msg) {
    const el = document.createElement('div');
    el.className = 'msg';
    
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${msg.from.name} • ${new Date(msg.time).toLocaleTimeString()}`;
    
    const text = document.createElement('div');
    text.textContent = msg.text;
    
    el.appendChild(meta);
    el.appendChild(text);
    messagesDiv.appendChild(el);
    
    // Scroll to bottom
    messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

// Send message
form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value) {
        window.chat.sendMessage(input.value);
        input.value = '';
    }
});

// Typing indicator
let typingTimeout;
input.addEventListener('input', () => {
    window.chat.sendTyping(true);
    
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
        window.chat.sendTyping(false);
    }, 1000);
});