const expect = require("expect.js");
const { Socket } = require("../");
const { Transport } = require("../build/cjs/transport.js");

/**
 * MockTransport - A custom transport implementation for testing
 * that allows us to control transport events without needing a server
 */
class MockTransport extends Transport {
  constructor(opts) {
    super(opts);
    this._packets = [];
    // Store socket reference for convenience
    this._socket = opts.socket;
  }

  get name() {
    return "mock";
  }

  doOpen() {
    // Will be triggered by simulateFullOpen()
  }

  doClose() {
    // Write close packet
    this._packets.push({ type: "close" });
  }

  write(packets) {
    this._packets.push(...packets);
  }

  // Simulate the full open flow: transport opens, receives open packet from server
  simulateFullOpen() {
    // Transport is now open
    this.readyState = "open";
    this.writable = true;

    // Simulate receiving an open packet from server (which triggers socket.onOpen())
    const handshakeData = {
      sid: "test-sid",
      upgrades: [],
      pingInterval: 25000,
      pingTimeout: 5000,
      maxPayload: 1000,
    };
    const packet = { type: "open", data: JSON.stringify(handshakeData) };

    // Emit packet event to trigger socket's _onPacket
    this.emitReserved("packet", packet);
  }

  simulateClose() {
    this.onClose();
  }

  simulateError(errorMessage = "connection failed") {
    this.onError("test error", errorMessage);
  }

  getPackets() {
    return this._packets;
  }

  clearPackets() {
    this._packets = [];
  }
}

describe("Socket.close() - deferred close during opening state", () => {
  it("should wait for transport to open before closing when called during 'opening' state", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    expect(socket.readyState).to.be("opening");

    let transportCloseCalled = false;

    // Replace transport.close to track when it's called
    const originalTransportClose = socket.transport.close.bind(
      socket.transport,
    );
    socket.transport.close = () => {
      transportCloseCalled = true;
      return originalTransportClose();
    };

    socket.close();

    // Socket should be in closing state
    expect(socket.readyState).to.be("closing");

    // Transport close should NOT be called yet
    expect(transportCloseCalled).to.be(false);

    // Now simulate transport opening
    socket.transport.simulateFullOpen();

    // Give async a moment
    setImmediate(() => {
      // Now transport close should have been called
      expect(transportCloseCalled).to.be(true);

      // Check that close packet was sent
      const packets = socket.transport.getPackets();
      expect(packets.length).to.be.greaterThan(0);
      expect(packets.some((p) => p.type === "close")).to.be(true);

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should close immediately when already open", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    // Open the transport first
    socket.transport.simulateFullOpen();

    setImmediate(() => {
      expect(socket.readyState).to.be("open");

      let transportCloseCalled = false;
      const originalTransportClose = socket.transport.close.bind(
        socket.transport,
      );
      socket.transport.close = () => {
        transportCloseCalled = true;
        return originalTransportClose();
      };

      socket.close();

      // Transport close should be called immediately (synchronously)
      expect(transportCloseCalled).to.be(true);

      const packets = socket.transport.getPackets();
      expect(packets.some((p) => p.type === "close")).to.be(true);

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should wait for drain before closing when there are pending writes", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    // Open the transport
    socket.transport.simulateFullOpen();

    setImmediate(() => {
      expect(socket.readyState).to.be("open");

      // Add some data to write buffer
      socket.send("test message");

      expect(socket.writeBuffer.length).to.be(1);

      let transportCloseCalled = false;
      const originalTransportClose = socket.transport.close.bind(
        socket.transport,
      );
      socket.transport.close = () => {
        transportCloseCalled = true;
        return originalTransportClose();
      };

      socket.close();

      // Transport close should NOT be called yet
      expect(transportCloseCalled).to.be(false);

      // Now simulate drain
      socket.emitReserved("drain");

      // Transport close should now be called
      expect(transportCloseCalled).to.be(true);

      const packets = socket.transport.getPackets();
      expect(packets.some((p) => p.type === "close")).to.be(true);

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should handle close during opening state with write buffer", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    // Add data to write buffer before socket opens
    socket.write("pre-open message");

    let transportCloseCalled = false;
    const originalTransportClose = socket.transport.close.bind(
      socket.transport,
    );
    socket.transport.close = () => {
      transportCloseCalled = true;
      return originalTransportClose();
    };

    socket.close();

    expect(socket.readyState).to.be("closing");
    expect(transportCloseCalled).to.be(false);

    // Simulate transport opening
    socket.transport.simulateFullOpen();

    setImmediate(() => {
      // Should still wait for drain
      expect(transportCloseCalled).to.be(false);

      // Simulate drain
      socket.emitReserved("drain");

      // Now close should be called
      expect(transportCloseCalled).to.be(true);

      const packets = socket.transport.getPackets();
      expect(packets.some((p) => p.type === "close")).to.be(true);

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should close immediately if called when already closing", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    expect(socket.readyState).to.be("opening");

    let transportCloseCount = 0;
    const originalTransportDoClose = socket.transport.doClose.bind(
      socket.transport,
    );
    socket.transport.doClose = () => {
      transportCloseCount++;
      return originalTransportDoClose();
    };

    // First close call
    socket.close();
    expect(socket.readyState).to.be("closing");

    // Second close call should be ignored (socket already closing)
    socket.close();

    // Transport close should only be called once (after open)
    socket.transport.simulateFullOpen();

    setImmediate(() => {
      // Note: transport.close() is called twice (once from socket.close's inner close(),
      // once from _onClose()), but transport.doClose() should only be called once
      // because the transport's close() method has a guard
      expect(transportCloseCount).to.be(1);

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should close immediately if called when already closed", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    socket.transport.simulateFullOpen();

    setImmediate(() => {
      socket.close();

      // Now socket is closed, second close should be no-op
      socket.close();

      const packets = socket.transport.getPackets();
      const closePackets = packets.filter((p) => p.type === "close");
      expect(closePackets.length).to.be(1);

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should emit 'close' event when closing during opening state", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    let closeEventFired = false;
    let closeReason = null;

    socket.on("close", (reason) => {
      closeEventFired = true;
      closeReason = reason;
    });

    socket.close();

    socket.transport.simulateFullOpen();

    setImmediate(() => {
      expect(closeEventFired).to.be(true);
      expect(closeReason).to.be("forced close");

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should set readyState to 'closed' when closing during opening state", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    expect(socket.readyState).to.be("opening");

    socket.close();
    expect(socket.readyState).to.be("closing");

    socket.transport.simulateFullOpen();

    setImmediate(() => {
      expect(socket.readyState).to.be("closed");

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should transition through open state before closing when close is called during opening", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    let openFired = false;
    let closeFired = false;

    socket.on("open", () => {
      openFired = true;
    });

    socket.on("close", () => {
      closeFired = true;
    });

    socket.close();

    // Simulate open - socket opens, then immediately closes
    socket.transport.simulateFullOpen();

    setImmediate(() => {
      expect(openFired).to.be(false);
      expect(closeFired).to.be(true);
      expect(socket.readyState).to.be("closed");

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should handle transport error during opening when close is called", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    let errorFired = false;
    let closeFired = false;

    socket.on("error", (err) => {
      errorFired = true;
      expect(err).to.be.an(Error);
    });

    socket.on("close", () => {
      closeFired = true;
    });

    socket.close();
    expect(socket.readyState).to.be("closing");

    // Simulate transport error instead of successful open
    socket.transport.simulateError("connection refused");

    setImmediate(() => {
      // Close should still complete even though transport failed
      expect(closeFired).to.be(true);
      expect(socket.readyState).to.be("closed");

      socket.transport.removeAllListeners();
      done();
    });
  });

  it("should handle transport error during opening before close is called", (done) => {
    const socket = new Socket({
      transportImplementations: [MockTransport],
    });

    socket.on("error", (err) => {
      expect(err).to.be.an(Error);
    });

    socket.on("close", () => {
      // Socket should be closed after error during opening
      expect(socket.readyState).to.be("closed");

      socket.transport.removeAllListeners();
      done();
    });

    // Simulate transport error before close is called
    socket.transport.simulateError("connection timeout");
  });
});
