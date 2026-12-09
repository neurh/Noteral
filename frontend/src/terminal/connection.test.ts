import { describe, expect, it, vi } from "vitest";
import { ACK_BYTES, FRAME_CONTROL, FRAME_DATA, TerminalConnection, type ConnectionHandlers, type SocketLike } from "./connection";

vi.mock("@wailsio/runtime", () => ({ Stream: () => { throw new Error("no stream in tests"); } }));

class FakeSocket implements SocketLike {
  binaryType = "";
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  sent: Uint8Array[] = [];
  closed = false;
  send(data: ArrayBufferView | ArrayBuffer | string) {
    this.sent.push(typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer, (data as ArrayBufferView).byteOffset ?? 0, data.byteLength));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  receive(kind: number, payload: Uint8Array | object) {
    const body = payload instanceof Uint8Array ? payload : new TextEncoder().encode(JSON.stringify(payload));
    const frame = new Uint8Array(body.length + 1);
    frame[0] = kind;
    frame.set(body, 1);
    this.onmessage?.({ data: frame.buffer } as MessageEvent);
  }
  controls() {
    return this.sent.filter((f) => f[0] === FRAME_CONTROL).map((f) => JSON.parse(new TextDecoder().decode(f.subarray(1))));
  }
  inputs() {
    return this.sent.filter((f) => f[0] === FRAME_DATA).map((f) => new TextDecoder().decode(f.subarray(1)));
  }
}

function setup(overrides: Partial<ConnectionHandlers> = {}) {
  const sockets: FakeSocket[] = [];
  const handlers: ConnectionHandlers = { onData: vi.fn(), onReady: vi.fn(), onExit: vi.fn(), onError: vi.fn(), onDisconnect: vi.fn(), ...overrides };
  const connection = new TerminalConnection({ id: "term:a", cols: 80, rows: 24 }, handlers, () => {
    const socket = new FakeSocket();
    sockets.push(socket);
    return socket;
  });
  return { connection, handlers, sockets };
}

describe("TerminalConnection", () => {
  it("opens the session first, then sends input typed before the stream was up", () => {
    const { connection, sockets } = setup();
    connection.write("ls\r");
    const socket = sockets[0];
    expect(socket.binaryType).toBe("arraybuffer");
    socket.open();
    expect(socket.controls()[0]).toMatchObject({ t: "open", id: "term:a", cols: 80, rows: 24 });
    expect(socket.inputs()).toEqual(["ls\r"]);
    connection.write("pwd\r");
    expect(socket.inputs()).toEqual(["ls\r", "pwd\r"]);
  });

  it("hands output over as bytes and acknowledges what was rendered", () => {
    vi.useFakeTimers();
    const rendered: (() => void)[] = [];
    const { sockets, handlers } = setup({ onData: vi.fn((_b: Uint8Array, done: () => void) => rendered.push(done)) });
    const socket = sockets[0];
    socket.open();
    // "é" split across two frames reaches xterm untouched.
    socket.receive(FRAME_DATA, new Uint8Array([0xc3]));
    socket.receive(FRAME_DATA, new Uint8Array([0xa9]));
    expect((handlers.onData as ReturnType<typeof vi.fn>).mock.calls.map((c) => Array.from(c[0] as Uint8Array))).toEqual([[0xc3], [0xa9]]);
    rendered.forEach((done) => done());
    expect(socket.controls().filter((c) => c.t === "ack")).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(socket.controls().filter((c) => c.t === "ack")).toEqual([{ t: "ack", n: 2 }]);
    // A big burst acknowledges at once.
    socket.receive(FRAME_DATA, new Uint8Array(ACK_BYTES));
    rendered[rendered.length - 1]();
    expect(socket.controls().filter((c) => c.t === "ack").pop()).toEqual({ t: "ack", n: ACK_BYTES });
    vi.useRealTimers();
  });

  it("reports ready, exit and refusals", () => {
    const { sockets, handlers } = setup();
    const socket = sockets[0];
    socket.open();
    socket.receive(FRAME_CONTROL, { t: "ready", id: "term:a", shell: "zsh", cwd: "/home/ada", created: true, replay: 0 });
    expect(handlers.onReady).toHaveBeenCalledWith(expect.objectContaining({ shell: "zsh", cwd: "/home/ada" }));
    socket.receive(FRAME_CONTROL, { t: "exit", code: 3 });
    expect(handlers.onExit).toHaveBeenCalledWith(3);
    socket.receive(FRAME_CONTROL, { t: "error", message: "off" });
    expect(handlers.onError).toHaveBeenCalledWith("off");
    socket.onclose?.({} as CloseEvent);
    expect(sockets).toHaveLength(1); // refused: no reconnect
  });

  it("reconnects after a dropped stream and resends the current size", () => {
    vi.useFakeTimers();
    const { connection, sockets, handlers } = setup();
    sockets[0].open();
    connection.resize(120, 40);
    expect(sockets[0].controls().pop()).toEqual({ t: "resize", cols: 120, rows: 40 });
    sockets[0].onclose?.({} as CloseEvent);
    expect(handlers.onDisconnect).toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(sockets).toHaveLength(2);
    sockets[1].open();
    expect(sockets[1].controls()[0]).toMatchObject({ t: "open", id: "term:a", cols: 120, rows: 40 });
    connection.dispose();
    expect(sockets[1].closed).toBe(true);
    vi.useRealTimers();
  });
});
