import { spawn } from 'node:child_process';
import { gate } from './util.mjs';

const RATE = 24000, line = gate(3); // 0.5 CPU 也能即時轉換，但同時太多會拖慢其他請求
function ffmpeg(args, input) {
  return line(() => new Promise((ok, no) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], { stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: process.env.PATH } }), out = []; // 金鑰在環境變數裏，不傳給子程序
    const t = setTimeout(() => p.kill('SIGKILL'), 60000);
    p.on('error', e => { clearTimeout(t); no(new Error('ffmpeg is not available: ' + e.code)); });
    p.stdout.on('data', b => out.push(b)); p.stdin.on('error', () => {});
    p.on('close', code => { clearTimeout(t); code === 0 ? ok(Buffer.concat(out)) : no(new Error('ffmpeg failed')); }); p.stdin.end(input);
  }));
}
/** 16 位元單聲道 PCM（24 kHz）→ 160 kbps mp3（24 kHz 的 mp3 最高就是 160）。輸出到管道時寫不回檔頭的長度，所以不寫 Xing；固定位元率下 Safari 一樣算得準 */
export const toMp3 = pcm => ffmpeg(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '160k', '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', 'pipe:1'], pcm);
export const toPcm = any => ffmpeg(['-i', 'pipe:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], any);
export const pcmMs = pcm => Math.round(pcm.length / 2 / RATE * 1000);
