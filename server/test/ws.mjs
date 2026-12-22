import { createHash } from 'node:crypto';
// 最小的 WebSocket 伺服器端，只供假 OpenAI 用：文字訊息、分段、ping、關閉
export function accept(req, socket, onText, onClose = () => {}) {
  const key = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  let buf = Buffer.alloc(0), parts = [], shut = false;
  const frame = (op, b) => {
    const n = b.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
    if (n >= 65536) { h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); } if (!socket.destroyed) socket.write(Buffer.concat([h, b]));
  };
  const close = (code = 1000) => { if (shut) return; shut = true; const b = Buffer.alloc(2); b.writeUInt16BE(code); frame(8, b); socket.end(); };
  socket.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return; const op = buf[0] & 15, fin = buf[0] & 128; let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (!(buf[1] & 128)) return socket.destroy(); if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), b = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) b[i] ^= mask[i & 3]; buf = buf.subarray(at + 4 + n);
      if (op === 8) { close(); return; } if (op === 9) { frame(10, b); continue; } if (op > 2) continue;
      parts.push(b); if (fin) { const t = Buffer.concat(parts).toString('utf8'); parts = []; onText(t); }
    }
  });
  socket.on('close', onClose); socket.on('error', () => {});
  return { send: o => frame(1, Buffer.from(typeof o === 'string' ? o : JSON.stringify(o))), close, kill: () => socket.destroy() };
}
