const { Server } = require("..");
const expect = require("expect.js");

const TEXT_ENCODER = new TextEncoder();

function createMockBidirectionalStream({ onStart } = {}) {
  const readable = new ReadableStream({
    start(controller) {
      if (onStart) {
        onStart(controller);
      }
    },
  });
  const writable = new WritableStream();
  return { readable, writable };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("WebTransport error handling", () => {
  let engine;

  afterEach(() => {
    if (engine) {
      engine.close();
      engine = null;
    }
  });

  it("should close the socket without an unhandled rejection when session.closed rejects", async () => {
    engine = new Server({
      transports: ["webtransport"],
      pingInterval: 60000,
      pingTimeout: 60000,
    });

    const closed = createDeferred();
    let closeCalls = 0;

    const stream = createMockBidirectionalStream({
      onStart(controller) {
        controller.enqueue(Uint8Array.of(1));
        controller.enqueue(TEXT_ENCODER.encode("0"));
      },
    });

    const mockSession = {
      incomingBidirectionalStreams: new ReadableStream({
        start(controller) {
          controller.enqueue(stream);
        },
      }),
      closed: closed.promise,
      close() {
        closeCalls++;
      },
    };

    const socketPromise = new Promise((resolve) => {
      engine.once("connection", resolve);
    });

    await engine.onWebTransportSession(mockSession);
    const socket = await socketPromise;

    expect(engine.clientsCount).to.be(1);

    let closeReason;
    socket.on("close", (reason) => {
      closeReason = reason;
    });

    const unhandledRejections = [];
    const onUnhandled = (err) => {
      unhandledRejections.push(err);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      closed.reject(new Error("connection lost"));
      await sleep(50);
    } finally {
      process.removeListener("unhandledRejection", onUnhandled);
    }

    expect(unhandledRejections).to.have.length(0);
    expect(closeReason).to.be("transport error");
    expect(socket.readyState).to.be("closed");
    expect(socket.transport.readyState).to.be("closed");
    expect(engine.clientsCount).to.be(0);
    expect(closeCalls).to.be.greaterThan(0);
  });

  it("should handle a rejection while reading incomingBidirectionalStreams and clear the timeout", async () => {
    engine = new Server({
      transports: ["webtransport"],
      upgradeTimeout: 50,
    });

    let releaseLockCalls = 0;
    let closeCalls = 0;

    const mockSession = {
      incomingBidirectionalStreams: {
        getReader() {
          return {
            read() {
              return Promise.reject(new Error("session aborted"));
            },
            releaseLock() {
              releaseLockCalls++;
            },
          };
        },
      },
      closed: new Promise(() => {}),
      close() {
        closeCalls++;
      },
    };

    let caughtError = null;
    try {
      await engine.onWebTransportSession(mockSession);
    } catch (err) {
      caughtError = err;
    }

    await sleep(100);

    expect(caughtError).to.be(null);
    expect(releaseLockCalls).to.be(1);
    expect(closeCalls).to.be(0);
    expect(engine.clientsCount).to.be(0);
  });

  it("should handle a rejection while reading the initial open packet and clear the timeout", async () => {
    engine = new Server({
      transports: ["webtransport"],
      upgradeTimeout: 50,
    });

    let closeCalls = 0;

    const stream = createMockBidirectionalStream({
      onStart(controller) {
        controller.error(new Error("stream reset"));
      },
    });

    const mockSession = {
      incomingBidirectionalStreams: new ReadableStream({
        start(controller) {
          controller.enqueue(stream);
        },
      }),
      closed: new Promise(() => {}),
      close() {
        closeCalls++;
      },
    };

    let caughtError = null;
    try {
      await engine.onWebTransportSession(mockSession);
    } catch (err) {
      caughtError = err;
    }

    await sleep(100);

    expect(caughtError).to.be(null);
    expect(closeCalls).to.be(1);
    expect(engine.clientsCount).to.be(0);
  });
});
