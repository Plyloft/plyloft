// A client for the test bridge (src-tauri/src/test_bridge.rs): one JSON line
// each way over its Unix socket, one call at a time.
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";

/** A scenario found something wrong with Plyloft. Anything else thrown means
 *  the rehearsal itself couldn't go on. `knownDefect`: it is the very thing a
 *  scenario marked `expectedToFail` waits for. */
export class CheckFailed extends Error {
  name = "CheckFailed";

  constructor(message, { knownDefect = false } = {}) {
    super(message);
    this.knownDefect = knownDefect;
  }
}

export class Bridge {
  constructor({ socket, token }) {
    this.path = socket;
    this.tokenFile = token;
    this.next = 0;
    this.connection = null;
    this.waiting = new Map();
    this.held = "";
  }

  connect() {
    if (this.connection) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const token = readFileSync(this.tokenFile, "utf8").trim();
      // Windows: the loopback port the app wrote in place of a socket.
      const connection = this.path.endsWith(".port") ? createConnection(Number(readFileSync(this.path, "utf8")), "127.0.0.1") : createConnection(this.path);
      connection.setEncoding("utf8");
      connection.once("connect", () => {
        this.connection = connection;
        this.token = token;
        resolve();
      });
      connection.on("error", (error) => {
        this.drop(error);
        reject(error);
      });
      connection.on("close", () => this.drop(new Error("Plyloft Test closed the bridge")));
      connection.on("data", (chunk) => {
        const lines = (this.held + chunk).split("\n");
        this.held = lines.pop();
        for (const line of lines) {
          const reply = JSON.parse(line);
          const call = this.waiting.get(reply.id);
          if (!call) continue;
          this.waiting.delete(reply.id);
          if (reply.ok) call.resolve(reply.result);
          else call.reject(new Error(reply.error));
        }
      });
    });
  }

  drop(error) {
    this.connection?.destroy();
    this.connection = null;
    this.held = "";
    for (const call of this.waiting.values()) call.reject(error);
    this.waiting.clear();
  }

  close() {
    this.drop(new Error("closed"));
  }

  async call(method, params = {}, timeoutMs = 20_000) {
    await this.connect();
    const id = (this.next += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new CheckFailed(`Plyloft Test didn't answer ${method} within ${timeoutMs / 1000} s`));
      }, timeoutMs);
      this.waiting.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.connection.write(`${JSON.stringify({ id, token: this.token, method, params })}\n`);
    });
  }
}
