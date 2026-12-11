// Tiny MQTT 3.1.1 client over WebSocket (QoS 0 only), used as a relay when a
// direct WebRTC link is blocked (mobile data / CGNAT). Public brokers, no account.
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

const enc = new TextEncoder();
const dec = new TextDecoder();

function str(s) {
  const b = enc.encode(s);
  const out = new Uint8Array(b.length + 2);
  out[0] = b.length >> 8; out[1] = b.length & 255; out.set(b, 2);
  return out;
}

function packet(type, parts) {
  let len = 0;
  for (const p of parts) len += p.length;
  const head = [type];
  let n = len;
  do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; head.push(d); } while (n > 0);
  const out = new Uint8Array(head.length + len);
  out.set(head, 0);
  let o = head.length;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export class MqttClient {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.open = false;
    this.onmessage = null;   // (topic, obj) => void
    this.onclose = null;
    this._buf = new Uint8Array(0);
    this._pid = 1;
    this._ping = null;
  }

  // Resolves once the broker accepted us (CONNACK), rejects on error / timeout.
  connect({ clientId, will, timeout = 5000 } = {}) {
    return new Promise((res, rej) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true; clearTimeout(t);
        if (err) { this.close(true); rej(err); } else res(this);
      };
      const t = setTimeout(() => done(new Error('relay timeout')), timeout);
      let ws;
      try { ws = new WebSocket(this.url, 'mqtt'); } catch (e) { done(e); return; }
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        let flags = 0x02;   // clean session
        const parts = [str('MQTT'), new Uint8Array([4]), null, new Uint8Array([0, 30]), str(clientId)];
        if (will) { flags |= 0x04; parts.push(str(will.topic), str(JSON.stringify(will.msg))); }
        parts[2] = new Uint8Array([flags]);
        this._send(packet(0x10, parts));
      };
      ws.onmessage = (ev) => this._data(new Uint8Array(ev.data), done);
      ws.onerror = () => done(new Error('relay socket error'));
      ws.onclose = () => {
        const was = this.open;
        this.open = false;
        clearInterval(this._ping);
        done(new Error('relay closed'));
        if (was && this.onclose) this.onclose();
      };
    });
  }

  _send(bytes) {
    if (this.ws && this.ws.readyState === 1) { try { this.ws.send(bytes); } catch (_) { /* ignore */ } }
  }

  _data(chunk, done) {
    // WebSocket frames may carry several MQTT packets, or part of one.
    const b = new Uint8Array(this._buf.length + chunk.length);
    b.set(this._buf, 0); b.set(chunk, this._buf.length);
    let o = 0;
    for (;;) {
      if (b.length - o < 2) break;
      let len = 0, mul = 1, i = o + 1, byte;
      do {
        if (i >= b.length) { len = -1; break; }
        byte = b[i++]; len += (byte & 127) * mul; mul *= 128;
      } while (byte & 128);
      if (len < 0 || b.length - i < len) break;
      this._packet(b[o], b.subarray(i, i + len), done);
      o = i + len;
    }
    this._buf = b.slice(o);
  }

  _packet(type, body, done) {
    const kind = type >> 4;
    if (kind === 2) {            // CONNACK
      if (body[1] === 0) {
        this.open = true;
        this._ping = setInterval(() => this._send(new Uint8Array([0xc0, 0])), 20000);
        done();
      } else done(new Error('relay refused (' + body[1] + ')'));
    } else if (kind === 3) {     // PUBLISH (QoS 0: no packet id)
      const tl = (body[0] << 8) | body[1];
      const topic = dec.decode(body.subarray(2, 2 + tl));
      let qos = (type >> 1) & 3, p = 2 + tl;
      if (qos) p += 2;
      let msg;
      try { msg = JSON.parse(dec.decode(body.subarray(p))); } catch (_) { return; }
      if (this.onmessage) this.onmessage(topic, msg);
    }
    // SUBACK / PINGRESP need no handling
  }

  subscribe(topic) {
    const id = this._pid++ & 0xffff || 1;
    this._send(packet(0x82, [new Uint8Array([id >> 8, id & 255]), str(topic), new Uint8Array([0])]));
  }

  publish(topic, msg) {
    this._send(packet(0x30, [str(topic), enc.encode(JSON.stringify(msg))]));
  }

  close(silent) {
    const ws = this.ws;
    clearInterval(this._ping);
    this.ws = null;
    if (silent) this.onclose = null;
    this.open = false;
    if (ws) {
      try { if (ws.readyState === 1) ws.send(new Uint8Array([0xe0, 0])); } catch (_) { /* ignore */ }
      try { ws.close(); } catch (_) { /* ignore */ }
    }
  }
}
