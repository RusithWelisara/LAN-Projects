const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const WebSocket = require('ws');
const dgram = require('dgram');


let mainWindow;
let ws;


function createWindow() {
    mainWindow = new BrowserWindow({
        width: 600,
        height: 400,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: true,
            contextIsolation: false
        }
    });


    mainWindow.loadFile('renderer.html');
}


app.whenReady().then(() => {
    createWindow();


    app.on('activate', function () {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });


    // Discover server
    discoverServer().then(({ host, port }) => {
        ws = new WebSocket(`ws://${host}:${port}`);


        ws.on('message', (data) => {
            mainWindow.webContents.send('message', JSON.parse(data));
        });
    });
});


app.on('window-all-closed', function () {
    if (process.platform !== 'darwin') app.quit();
});


// IPC from renderer
ipcMain.on('send-message', (_, text) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ 
            type: 'chat',
            payload: { text }
        }));
    }
});

ipcMain.on('join-room', (_, data) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
            type: 'join',
            payload: {
                name: data.name,
                room: data.room,
                password: data.password || ''
            }
        }));
    }
});

ipcMain.on('typing', (_, isTyping) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
            type: 'typing',
            payload: { typing: isTyping }
        }));
    }
});


// UDP discovery
function discoverServer() {
    return new Promise((resolve) => {
        const client = dgram.createSocket('udp4');
        client.bind(() => {
            client.setBroadcast(true);
            // Fix: Send proper JSON format for discovery
            const discoverMsg = Buffer.from(JSON.stringify({ type: 'discover' }));
            client.send(discoverMsg, 0, discoverMsg.length, 41234, '255.255.255.255');
        });

        client.on('message', (msg, rinfo) => {
            try {
                const data = JSON.parse(msg.toString());
                if (data.type === 'host') {
                    client.close();
                    resolve({ host: data.host || rinfo.address, port: data.port });
                }
            } catch (e) {
                console.error('Error parsing discovery response:', e);
            }
        });

        // Add timeout for discovery
        setTimeout(() => {
            client.close();
            resolve({ host: 'localhost', port: 3000 }); // Fallback to default
        }, 5000);
    });
}