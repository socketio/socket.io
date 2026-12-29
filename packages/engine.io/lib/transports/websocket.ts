import { EngineRequest, Transport, TransportOptions } from "../transport";
import debugModule from "debug";
import type { Packet, RawData } from "engine.io-parser";
import type { WebSocket as WsWebSocket } from "ws";

const debug = debugModule("engine:ws");

type CompressCallback = (err: Error | null, data?: Buffer) => void;

interface SharedCompression {
  data?: Buffer;
  waiting: Array<() => void>;
}

/**
 * The compressed payloads of the packets that are sent to several clients (broadcast), by window size.
 */
const sharedCompressions = new WeakMap<
  Buffer,
  Map<number | undefined, SharedCompression>
>();

/**
 * Compresses the payload of a broadcast only once, and not once per client.
 *
 * This is only possible when the server does not keep the compression context between two messages (see the
 * "serverNoContextTakeover" option), as the output does not depend on the previous messages of the client then. The
 * "ws" package is still in charge of the threshold, of the framing and of the order of the messages.
 *
 * @param socket
 * @return whether the client can share the compressed payloads
 */
function shareCompression(socket: WsWebSocket): boolean {
  // @ts-expect-error use of untyped member
  const extension = socket._extensions?.["permessage-deflate"];

  if (
    typeof extension?.compress !== "function" ||
    !extension.params?.server_no_context_takeover
  ) {
    return false;
  }

  const windowBits = extension.params.server_max_window_bits;
  const compress = extension.compress.bind(extension);

  extension.compress = (
    payload: Buffer | string,
    fin: boolean,
    callback: CompressCallback,
  ) => {
    const compressions =
      typeof payload === "string" ? undefined : sharedCompressions.get(payload);

    if (!compressions) {
      return compress(payload, fin, callback);
    }

    const compression = compressions.get(windowBits);

    if (compression?.data) {
      // not called synchronously, as the "ws" package would then process its queue recursively
      process.nextTick(callback, null, compression.data);
      return;
    }

    if (compression) {
      compression.waiting.push(() =>
        extension.compress(payload, fin, callback),
      );
      return;
    }

    const current: SharedCompression = { waiting: [] };
    compressions.set(windowBits, current);

    compress(payload, fin, (err: Error | null, data?: Buffer) => {
      if (err) {
        // this client was closed in the meantime, the next one will compress the payload
        compressions.delete(windowBits);
      } else {
        current.data = data;
      }
      callback(err, data);
      current.waiting.forEach((resume) => resume());
    });
  };

  return true;
}

export class WebSocket extends Transport {
  private socket: WsWebSocket;
  private readonly _sharesCompression: boolean;

  /**
   * WebSocket transport
   *
   * @param {EngineRequest} req
   * @param {TransportOptions} opts
   */
  constructor(req: EngineRequest, opts: TransportOptions) {
    super(req, opts);
    this.socket = req.websocket;
    this.socket.on("message", (data, isBinary) => {
      const message = isBinary ? data : data.toString();
      debug('received "%s"', message);
      super.onData(message);
    });
    this.socket.once("close", this.onClose.bind(this));
    this.socket.on("error", this.onError.bind(this));
    this.writable = true;
    this._sharesCompression =
      !!opts.perMessageDeflate && shareCompression(this.socket);
  }

  /**
   * Transport name
   */
  get name() {
    return "websocket";
  }

  /**
   * Advertise upgrade support.
   */
  get handlesUpgrades() {
    return true;
  }

  send(packets: Packet[]) {
    this.writable = false;

    for (let i = 0; i < packets.length; i++) {
      const packet = packets[i];
      const isLast = i + 1 === packets.length;

      if (this._canSendPreEncodedFrame(packet)) {
        // the WebSocket frame was computed with WebSocket.Sender.frame()
        // see https://github.com/websockets/ws/issues/617#issuecomment-283002469
        // @ts-expect-error use of untyped member
        this.socket._sender.sendFrame(
          packet.options.wsPreEncodedFrame,
          isLast ? this._onSentLast : this._onSent,
        );
      } else if (this._canShareCompression(packet)) {
        const payload = packet.options.wsPreEncodedFrame[1];
        if (!sharedCompressions.has(payload)) {
          sharedCompressions.set(payload, new Map());
        }
        this.socket.send(
          payload,
          { binary: false },
          isLast ? this._onSentLast : this._onSent,
        );
      } else {
        this.parser.encodePacket(
          packet,
          this.supportsBinary,
          isLast ? this._doSendLast : this._doSend,
        );
      }
    }
  }

  /**
   * Whether the encoding of the WebSocket frame can be skipped.
   * @param packet
   * @private
   */
  private _canSendPreEncodedFrame(packet: Packet) {
    return (
      !this.opts.perMessageDeflate &&
      // @ts-expect-error use of untyped member
      typeof this.socket?._sender?.sendFrame === "function" &&
      packet.options?.wsPreEncodedFrame !== undefined
    );
  }

  /**
   * Whether the compressed payload can be shared with the other clients.
   * @param packet
   * @private
   */
  private _canShareCompression(packet: Packet) {
    return (
      this._sharesCompression &&
      Buffer.isBuffer(packet.options?.wsPreEncodedFrame?.[1])
    );
  }

  private _doSend = (data: RawData) => {
    this.socket.send(data, this._onSent);
  };

  private _doSendLast = (data: RawData) => {
    this.socket.send(data, this._onSentLast);
  };

  private _onSent = (err?: Error) => {
    if (err) {
      this.onError("write error", err.stack);
    }
  };

  private _onSentLast = (err?: Error) => {
    if (err) {
      this.onError("write error", err.stack);
    } else {
      this.emit("drain");
      this.writable = true;
      this.emit("ready");
    }
  };

  doClose(fn?: () => void) {
    debug("closing");
    this.socket.close();
    fn && fn();
  }
}
