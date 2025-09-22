# LAN Chat Hybrid (Electron + Browser)


A local network chat app that can run in two ways:


1. **Server + Browser Clients**
- Run `npm install` then `npm start`.
- Host serves chat at `http://<host-ip>:3000`.
- Other computers join via browser.


2. **Electron App (with UDP discovery)**
- Navigate to `electron/` and run `npm install && npm start`.
- One computer runs in **server mode** (`node ../server.js`).
- Other Electron apps auto-discover the host and connect.


---


## Features
- Real-time LAN chat.
- Works in browser or Electron app.
- UDP auto-discovery for Electron clients.
- Simple UI for messaging.


---


## Roadmap
- Add private rooms.
- Add user presence indicators.
- Persist chat history (SQLite).