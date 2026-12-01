import { Transport } from "../transport.js";
import { randomString } from "../util.js";
import { encodePayload, decodePayload } from "engine.io-parser";
import debugModule from "debug"; // debug()

const debug = debugModule("engine.io-client:polling"); // debug()

export abstract class Polling extends Transport {
  private _polling: boolean = false;
  private _abortPause?: () => void;

  override get name() {
    return "polling";
  }

  /**
   * Opens the socket (triggers polling). We write a PING message to determine
   * when the transport is open.
   *
   * @protected
   */
  override doOpen() {
    this._poll();
  }

  /**
   * Pauses polling.
   *
   * @param {Function} onPause - callback upon buffers are flushed and transport is paused
   * @package
   */
  override pause(onPause) {
    this._abortPause?.();
    this._abortPause = undefined;
    this.readyState = "pausing";

    let aborted = false;

    const pause = () => {
      if (aborted || "pausing" !== this.readyState) return;
      debug("paused");
      this._abortPause = undefined;
      this.readyState = "paused";
      onPause();
    };

    if (this._polling || !this.writable) {
      let total = 0;
      let onPollComplete: (() => void) | undefined;
      let onDrain: (() => void) | undefined;

      if (this._polling) {
        debug("we are currently polling - waiting to pause");
        total++;
        onPollComplete = () => {
          if (aborted) return;
          debug("pre-pause polling complete");
          onPollComplete = undefined;
          --total || pause();
        };
        this.once("pollComplete", onPollComplete);
      }

      if (!this.writable) {
        debug("we are currently writing - waiting to pause");
        total++;
        onDrain = () => {
          if (aborted) return;
          debug("pre-pause writing complete");
          onDrain = undefined;
          --total || pause();
        };
        this.once("drain", onDrain);
      }

      this._abortPause = () => {
        aborted = true;
        if (onPollComplete) {
          this.off("pollComplete", onPollComplete);
          onPollComplete = undefined;
        }
        if (onDrain) {
          this.off("drain", onDrain);
          onDrain = undefined;
        }
      };
    } else {
      pause();
    }
  }

  /**
   * Resumes polling after an aborted pause.
   *
   * @package
   */
  override resume() {
    if ("pausing" !== this.readyState && "paused" !== this.readyState) {
      return;
    }

    debug("resuming polling");
    this._abortPause?.();
    this._abortPause = undefined;
    this.readyState = "open";

    if (
      !this._polling &&
      "closing" !== this.socket?.readyState &&
      "closed" !== this.socket?.readyState
    ) {
      this._poll();
    }
  }

  /**
   * Starts polling cycle.
   *
   * @private
   */
  private _poll() {
    debug("polling");
    this._polling = true;
    this.doPoll();
    this.emitReserved("poll");
  }

  /**
   * Overloads onData to detect payloads.
   *
   * @protected
   */
  override onData(data) {
    debug("polling got data %s", data);
    const callback = (packet) => {
      // if its the first message we consider the transport open
      if ("opening" === this.readyState && packet.type === "open") {
        this.onOpen();
      }

      // if its a close packet, we close the ongoing requests
      if ("close" === packet.type) {
        this.onClose({ description: "transport closed by the server" });
        return false;
      }

      // otherwise bypass onData and handle the message
      this.onPacket(packet);
    };

    // decode payload
    decodePayload(data, this.socket.binaryType).forEach(callback);

    // if an event did not trigger closing
    if ("closed" !== this.readyState) {
      // if we got data we're not polling
      this._polling = false;
      this.emitReserved("pollComplete");

      if ("open" === this.readyState && !this._polling) {
        this._poll();
      } else {
        debug('ignoring poll - transport state "%s"', this.readyState);
      }
    }
  }

  /**
   * For polling, send a close packet.
   *
   * @protected
   */
  override doClose() {
    const close = () => {
      debug("writing close packet");
      this.write([{ type: "close" }]);
    };

    if ("open" === this.readyState) {
      debug("transport open - closing");
      close();
    } else {
      // in case we're trying to close while
      // handshaking is in progress (GH-164)
      debug("transport not open - deferring close");
      this.once("open", close);
    }
  }

  /**
   * Writes a packets payload.
   *
   * @param {Array} packets - data packets
   * @protected
   */
  override write(packets) {
    this.writable = false;

    encodePayload(packets, (data) => {
      this.doWrite(data, () => {
        this.writable = true;
        this.emitReserved("drain");
      });
    });
  }

  /**
   * Generates uri for connection.
   *
   * @private
   */
  protected uri() {
    const schema = this.opts.secure ? "https" : "http";
    const query: { b64?: number; sid?: string } = this.query || {};

    // cache busting is forced
    if (false !== this.opts.timestampRequests) {
      query[this.opts.timestampParam] = randomString();
    }

    if (!this.supportsBinary && !query.sid) {
      query.b64 = 1;
    }

    return this.createUri(schema, query);
  }

  abstract doPoll();
  abstract doWrite(data: string, callback: () => void);
}
