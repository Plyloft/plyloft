// What handing out PTY output costs in the engine the app runs in: every
// terminal turning every packet into bytes (the rule before `ptyDataHub`),
// and the app's hub. Only the handing out: no xterm, no React.
const PACKET = 4096;
const packet = JSON.stringify(Array.from({ length: PACKET }, (_, i) => 32 + (i % 90)));
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
let sink = 0;

async function main() {
  const out = [];
  for (const terminals of [1, 5, 15, 30]) {
    const mine = Array.from({ length: terminals }, (_, i) => `pty-${i}`);
    const each = mine.map((id) => (got, bytes) => { if (got === id) sink += bytes[0]; });
    const before = (p) => { for (const read of each) read(p.id, new Uint8Array(p.data), p.offset); };
    let now = null;
    const hub = window.createPtyDataHub(async (on) => ((now = on), () => {}));
    for (const id of mine) await hub.subscribe((_id, bytes) => (sink += bytes[0]), (got) => got === id);
    // Parsed anew for each packet, as they arrive.
    const count = 600;
    const packets = Array.from({ length: count }, (_, i) => ({ id: mine[i % terminals], data: JSON.parse(packet), offset: 0 }));
    // The page's clock has whole milliseconds: enough passes to read it.
    const cost = (deliver) => {
      const rounds = [];
      for (let r = 0; r < 4; r++) {
        let passes = 0;
        const from = performance.now();
        do { for (const p of packets) deliver(p); passes += 1; } while (performance.now() - from < 200);
        rounds.push(((performance.now() - from) * 1000) / (passes * count));
      }
      return Math.round(median(rounds.slice(1)) * 100) / 100; // the first warms up
    };
    out.push({ terminals, everyTerminalUs: cost(before), hubUs: cost((p) => now(p)) });
  }
  const from = performance.now();
  for (let i = 0; i < 2000; i++) sink += JSON.parse(packet).length;
  const parseUs = Math.round(((performance.now() - from) * 1000) / 20) / 100;
  window.webkit.messageHandlers.perf.postMessage(JSON.stringify({ name: "delivery", packetBytes: PACKET, perPacket: out, parseUs, sink: sink > 0 }));
}
main().catch((e) => window.webkit.messageHandlers.perf.postMessage(JSON.stringify({ name: "delivery", error: String(e) })));
