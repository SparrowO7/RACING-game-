// Online 1v1 multiplayer over WebRTC (PeerJS cloud signalling).
const PEER_SRC = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'nsr-';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let loading = null;
function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (loading) return loading;
  loading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = PEER_SRC;
    s.async = true;
    s.onload = () => (window.Peer ? res(window.Peer) : rej(new Error('PeerJS missing')));
    s.onerror = () => { loading = null; rej(new Error('Could not load PeerJS (offline?)')); };
    document.head.appendChild(s);
  });
  return loading;
}

function randomCode() {
  let c = '';
  for (let i = 0; i < 5; i++) c += ALPHA[(Math.random() * ALPHA.length) | 0];
  return c;
}

export class Net {
  constructor() {
    this.peer = null;
    this.conn = null;
    this.role = null;      // 'host' | 'guest'
    this.code = '';
    this.connected = false;
    this._h = {};
  }

  on(type, fn) { (this._h[type] ||= []).push(fn); return this; }
  _emit(type, data) { for (const fn of this._h[type] || []) { try { fn(data); } catch (e) { console.error(e); } } }

  get active() { return !!this.peer; }

  async host() {
    this.close();
    const Peer = await loadPeer();
    this.role = 'host';
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = randomCode();
      try {
        await this._open(Peer, PREFIX + code);
        this.code = code;
        this.peer.on('connection', (conn) => {
          if (this.conn && this.connected) { conn.on('open', () => conn.close()); return; }
          this._bind(conn);
        });
        return code;
      } catch (e) {
        if (String(e && e.type) !== 'unavailable-id') throw e;
      }
    }
    throw new Error('Could not get a room code');
  }

  async join(code) {
    this.close();
    code = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(code)) throw new Error('Enter the 5-letter room code');
    const Peer = await loadPeer();
    this.role = 'guest';
    this.code = code;
    try {
      // The signalling server can briefly miss a host that is reconnecting
      // (phone screen off, tab in background), so a missing room gets one retry.
      // It reports a missing peer only once per client, so the retry uses a fresh peer.
      for (let attempt = 0; ; attempt++) {
        await this._open(Peer);
        try { await this._connect(code); return; } catch (e) {
          if (e.code !== 'missing' || attempt >= 1) throw e;
          try { this.peer && this.peer.destroy(); } catch (_) { /* ignore */ }
          this.peer = null;
          await new Promise((r) => setTimeout(r, 2500));
          if (this.role !== 'guest' || this.code !== code) throw e;   // LEAVE pressed meanwhile
        }
      }
    } catch (e) {
      this.close();   // a failed join must not leave a half-open peer behind (it locks HOST/JOIN)
      throw e;
    }
  }

  _connect(code) {
    return new Promise((res, rej) => {
      const peer = this.peer;
      const conn = peer.connect(PREFIX + code, { reliable: true });
      let done = false;
      const finish = (err) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        peer.off('error', onErr);
        if (err) { if (this.conn === conn) this.conn = null; try { conn.close(); } catch (_) { /* ignore */ } rej(err); } else res();
      };
      const fail = (msg, kind) => { const e = new Error(msg); e.code = kind; finish(e); };
      const onErr = (e) => {
        if (e.type === 'peer-unavailable') fail(`Room ${code} not found — check the code, and the host must keep the game open on the menu`, 'missing');
        else fail('Connection error: ' + (e.type || e.message || e), 'net');
      };
      const t = setTimeout(() => fail('Found the room but could not connect — your networks block it. Try both on Wi-Fi, or turn mobile data off/on', 'timeout'), 15000);
      this._bind(conn, () => finish());
      peer.on('error', onErr);
    });
  }

  _open(Peer, id) {
    return new Promise((res, rej) => {
      const p = id ? new Peer(id, { debug: 0 }) : new Peer({ debug: 0 });
      this.peer = p;
      const fail = (e) => { p.destroy(); if (this.peer === p) this.peer = null; rej(e); };
      p.once('open', () => { p.off('error', fail); res(); p.on('error', (e) => this._emit('error', e)); });
      p.once('error', fail);
      p.on('disconnected', () => { if (this.peer === p && !p.destroyed) p.reconnect(); });
    });
  }

  _bind(conn, onOpen) {
    this.conn = conn;
    conn.on('open', () => {
      this.connected = true;
      this._emit('connect', this.role);
      onOpen && onOpen();
    });
    conn.on('data', (msg) => { if (msg && msg.t) this._emit(msg.t, msg); });
    const lost = () => {
      if (this.conn !== conn) return;
      const was = this.connected;
      this.connected = false;
      this.conn = null;
      if (was) this._emit('disconnect');
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  send(msg) {
    if (this.conn && this.connected) { try { this.conn.send(msg); } catch (e) { /* ignore */ } }
  }

  close() {
    const c = this.conn;
    this.conn = null;
    this.connected = false;
    if (c) try { c.close(); } catch (e) { /* ignore */ }
    if (this.peer) try { this.peer.destroy(); } catch (e) { /* ignore */ }
    this.peer = null;
    this.role = null;
    this.code = '';
  }
}
