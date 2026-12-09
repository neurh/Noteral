// The view's side of the terminal stream (internal/terminal/serve.go).
//
// One binary stream per view. Every frame starts with a kind byte: 0x00 is
// raw terminal bytes (keystrokes in, shell output out), 0x01 is a small JSON
// control. Output is handed over as bytes and xterm decodes the UTF-8, so a
// character split across frames is never mangled. The view acknowledges what
// it has rendered; the shell is paused once 512 KB is in flight, so a flood
// never piles up a backlog and Ctrl+C takes effect at once.

import { Stream } from "@wailsio/runtime";

export const TERMINAL_STREAM = "noteral.terminal";
export const FRAME_DATA = 0;
export const FRAME_CONTROL = 1;
/** Acknowledge rendered output in steps of this many bytes… */
export const ACK_BYTES = 64 * 1024;
/** …or after this long without more output. */
const ACK_IDLE_MS = 40;

export interface ReadyInfo {
  id: string;
  shell: string;
  path: string;
  cwd: string;
  pid: number;
  /** A new shell was started (rather than an existing one rejoined). */
  created: boolean;
  /** Bytes of earlier output that follow, for a redraw. */
  replay: number;
}

export interface ConnectionHandlers {
  /** Output to render; call `rendered` once it is on screen. */
  onData(bytes: Uint8Array, rendered: () => void): void;
  onReady(info: ReadyInfo): void;
  onExit(code: number): void;
  onError(message: string): void;
  /** The stream dropped; it reconnects by itself. */
  onDisconnect?(): void;
}

export interface OpenRequest {
  id: string;
  cwd?: string;
  shell?: string;
  cols: number;
  rows: number;
}

/** The parts of WebSocket / WailsSocket used here. */
export interface SocketLike {
  binaryType: string;
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  send(data: ArrayBufferView | ArrayBuffer | string): void;
  close(): void;
}

export type SocketFactory = (name: string) => SocketLike;

const encoder = new TextEncoder();

function controlFrame(value: unknown): Uint8Array {
  const json = encoder.encode(JSON.stringify(value));
  const frame = new Uint8Array(json.length + 1);
  frame[0] = FRAME_CONTROL;
  frame.set(json, 1);
  return frame;
}

/** Input as one data frame. */
export function inputFrame(data: string | Uint8Array): Uint8Array {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  const frame = new Uint8Array(bytes.length + 1);
  frame[0] = FRAME_DATA;
  frame.set(bytes, 1);
  return frame;
}

export class TerminalConnection {
  private socket: SocketLike | null = null;
  private disposed = false;
  private failed = false;
  private open = false;
  private unacked = 0;
  private ackTimer: ReturnType<typeof setTimeout> | undefined;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Input typed while (re)connecting, sent once open. */
  private pending: Uint8Array[] = [];
  private size: { cols: number; rows: number };
  private readonly decoder = new TextDecoder();

  constructor(
    private readonly request: OpenRequest,
    private readonly handlers: ConnectionHandlers,
    private readonly factory: SocketFactory = (name) => Stream(name) as unknown as SocketLike,
  ) {
    this.size = { cols: request.cols, rows: request.rows };
    this.connect();
  }

  get connected(): boolean {
    return this.open;
  }

  /** Keystrokes or pasted text for the shell. */
  write(data: string | Uint8Array): void {
    if (this.disposed) return;
    const frame = inputFrame(data);
    if (this.open && this.socket) this.socket.send(frame);
    else this.pending.push(frame);
  }

  resize(cols: number, rows: number): void {
    if (cols === this.size.cols && rows === this.size.rows) return;
    this.size = { cols, rows };
    this.sendControl({ t: "resize", cols, rows });
  }

  /** Replace an exited (or stuck) shell with a fresh one in the same folder. */
  restart(): void {
    this.sendControl({ t: "restart", cols: this.size.cols, rows: this.size.rows });
  }

  dispose(): void {
    this.disposed = true;
    this.open = false;
    clearTimeout(this.ackTimer);
    clearTimeout(this.retryTimer);
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
  }

  private sendControl(value: unknown) {
    if (this.open && this.socket) this.socket.send(controlFrame(value));
  }

  private connect() {
    if (this.disposed) return;
    const socket = this.factory(TERMINAL_STREAM);
    this.socket = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.open = true;
      this.unacked = 0;
      socket.send(controlFrame({ t: "open", id: this.request.id, cwd: this.request.cwd, shell: this.request.shell, cols: this.size.cols, rows: this.size.rows }));
      for (const frame of this.pending) socket.send(frame);
      this.pending = [];
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      const data = event.data;
      if (!(data instanceof ArrayBuffer) || data.byteLength === 0) return;
      const bytes = new Uint8Array(data);
      if (bytes[0] === FRAME_DATA) {
        const payload = bytes.subarray(1);
        this.handlers.onData(payload, () => this.rendered(payload.length));
        return;
      }
      if (bytes[0] !== FRAME_CONTROL) return;
      let message: { t?: string; code?: number; message?: string } & Partial<ReadyInfo>;
      try {
        message = JSON.parse(this.decoder.decode(bytes.subarray(1)));
      } catch {
        return;
      }
      if (message.t === "ready") {
        this.retry = 0;
        this.handlers.onReady(message as ReadyInfo);
      } else if (message.t === "exit") this.handlers.onExit(message.code ?? 0);
      else if (message.t === "error") {
        // The app refused the session; reconnecting would only repeat it.
        this.failed = true;
        this.handlers.onError(message.message ?? "The terminal stopped.");
      }
    };
    socket.onerror = () => undefined;
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.open = false;
      this.socket = null;
      if (this.disposed || this.failed) return;
      this.handlers.onDisconnect?.();
      // Reconnect: the session keeps running in the app, and rejoining it
      // replays the screen.
      const delay = Math.min(2000, 100 * 2 ** this.retry);
      this.retry += 1;
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
  }

  private rendered(bytes: number) {
    this.unacked += bytes;
    if (this.unacked >= ACK_BYTES) {
      this.flushAck();
      return;
    }
    clearTimeout(this.ackTimer);
    this.ackTimer = setTimeout(() => this.flushAck(), ACK_IDLE_MS);
  }

  private flushAck() {
    clearTimeout(this.ackTimer);
    this.ackTimer = undefined;
    if (!this.unacked) return;
    const n = this.unacked;
    this.unacked = 0;
    this.sendControl({ t: "ack", n });
  }
}
