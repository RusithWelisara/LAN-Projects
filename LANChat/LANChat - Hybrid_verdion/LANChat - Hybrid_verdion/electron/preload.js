const { contextBridge, ipcRenderer } = require('electron');

// Expose IPC methods to renderer process
contextBridge.exposeInMainWorld('chat', {
  sendMessage: (text) => ipcRenderer.send('send-message', text),
  onMessage: (callback) => ipcRenderer.on('message', (event, ...args) => callback(...args)),
  onUserJoined: (callback) => ipcRenderer.on('user-joined', (event, ...args) => callback(...args)),
  onUserLeft: (callback) => ipcRenderer.on('user-left', (event, ...args) => callback(...args)),
  onUserList: (callback) => ipcRenderer.on('user-list', (event, ...args) => callback(...args)),
  onTyping: (callback) => ipcRenderer.on('typing', (event, ...args) => callback(...args)),
  sendTyping: (isTyping) => ipcRenderer.send('typing', isTyping),
  joinRoom: (name, room, password) => ipcRenderer.send('join-room', name, room, password)
});