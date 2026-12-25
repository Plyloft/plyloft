// Counts the buffer rows xterm turns into text (`translateToString`), on the
// real line class, for the load measures.
import { Terminal } from "@xterm/xterm";

type LineProto = { translateToString: (...args: unknown[]) => string };

function lineProto(): LineProto {
  const term = new Terminal({ allowProposedApi: true, cols: 10, rows: 2 });
  const view = term.buffer.active.getLine(0) as unknown as object;
  const proto = Object.getPrototypeOf(view) as LineProto;
  term.dispose();
  return proto;
}

export const BufferLineProbe = {
  start(): { stop(): number } {
    const proto = lineProto();
    const real = proto.translateToString;
    let reads = 0;
    proto.translateToString = function (this: unknown, ...args: unknown[]) {
      reads += 1;
      return real.apply(this, args);
    };
    return {
      stop() {
        proto.translateToString = real;
        return reads;
      },
    };
  },
};
