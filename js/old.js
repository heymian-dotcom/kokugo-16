// 補回舊瀏覽器（iOS 15 左右）沒有的功能。要在所有模組之前載入，新瀏覽器會全部略過。
if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', { value: (o, k) => Object.prototype.hasOwnProperty.call(o, k), configurable: true, writable: true });
for (const C of [Array, String]) if (!C.prototype.at) Object.defineProperty(C.prototype, 'at', { value(n) { n = Math.trunc(n) || 0; return this[n < 0 ? this.length + n : n]; }, configurable: true, writable: true });
if (!globalThis.structuredClone) globalThis.structuredClone = v => v === undefined ? v : JSON.parse(JSON.stringify(v)); // 這裏只用來複製學習記錄（純 JSON）
globalThis.__k16Dialog = d => {
  if (!d || d.showModal) return; // 沒有 <dialog> 的瀏覽器：用 open 屬性開關
  const open = () => d.setAttribute('open', '');
  Object.defineProperty(d, 'open', { get: () => d.hasAttribute('open'), configurable: true });
  Object.assign(d, { show: open, showModal: open, close() { d.removeAttribute('open'); d.dispatchEvent(new Event('close')); d.onclose?.(); } });
};
globalThis.__k16Dialog(document.querySelector('#sheet'));
