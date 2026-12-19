import { PacketType, Packet, BinaryAttachment } from "./types.js";
import { Emitter } from "@socket.io/component-emitter";
import { deconstructPacket, reconstructPacket } from "./binary.js";
import { isBinary, hasBinary } from "./is-binary.js";
import debugModule from "debug"; // debug()

const debug = debugModule("socket.io-parser"); // debug()

/**
 * Maximum number of elements in EVENT and ACK packet payloads.
 */
const MAX_PAYLOAD_ELEMENTS = 100;

/**
 * Maximum depth for nested structures during binary packet reconstruction.
 */
const MAX_BINARY_DEPTH = 100;

/**
 * These strings must not be used as event names, as they have a special meaning.
 */
const RESERVED_EVENTS = [
  "connect", // used on the client side
  "connect_error", // used on the client side
  "disconnect", // used on both sides
  "disconnecting", // used on the server side
  "newListener", // used by the Node.js EventEmitter
  "removeListener", // used by the Node.js EventEmitter
];

/**
 * Protocol version.
 *
 * @public
 */

export const protocol: number = 5;

export { PacketType, Packet };

/**
 * A socket.io Encoder instance
 */

export class Encoder {
  /**
   * Encoder constructor
   *
   * @param {function} replacer - custom replacer to pass down to JSON.stringify()
   */
  constructor(
    protected replacer?: (this: any, key: string, value: any) => any,
  ) {}
  /**
   * Encode a packet as a single string if non-binary, or as a
   * buffer sequence, depending on packet type.
   *
   * @param {Object} obj - packet object
   */
  public encode(obj: Packet) {
    debug("encoding packet %j", obj);

    if (obj.type === PacketType.EVENT || obj.type === PacketType.ACK) {
      if (hasBinary(obj)) {
        return this.encodeAsBinary({
          type:
            obj.type === PacketType.EVENT
              ? PacketType.BINARY_EVENT
              : PacketType.BINARY_ACK,
          nsp: obj.nsp,
          data: obj.data,
          id: obj.id,
        });
      }
    }
    return [this.encodeAsString(obj)];
  }

  /**
   * Encode packet as string.
   */

  protected encodeAsString(obj: Packet) {
    // first is type
    let str = "" + obj.type;

    // attachments if we have them
    if (
      obj.type === PacketType.BINARY_EVENT ||
      obj.type === PacketType.BINARY_ACK
    ) {
      str += obj.attachments + "-";
    }

    // if we have a namespace other than `/`
    // we append it followed by a comma `,`
    if (obj.nsp && "/" !== obj.nsp) {
      str += obj.nsp + ",";
    }

    // immediately followed by the id
    if (null != obj.id) {
      str += obj.id;
    }

    // json data
    if (null != obj.data) {
      str += JSON.stringify(obj.data, this.replacer);
    }

    debug("encoded %j as %s", obj, str);
    return str;
  }

  /**
   * Encode packet as 'buffer sequence' by removing blobs, and
   * deconstructing packet into object with placeholders and
   * a list of buffers.
   */

  protected encodeAsBinary(obj: Packet) {
    const deconstruction = deconstructPacket(obj);
    const pack = this.encodeAsString(deconstruction.packet);
    const buffers = deconstruction.buffers;

    buffers.unshift(pack); // add packet info to beginning of data list
    return buffers; // write all the buffers
  }
}

interface DecoderReservedEvents {
  decoded: (packet: Packet) => void;
}

type JSONReviver = (this: any, key: string, value: any) => any;

export interface DecoderOptions {
  /**
   * Custom reviver to pass down to JSON.parse()
   */
  reviver?: JSONReviver;
  /**
   * Maximum number of binary attachments per packet
   * @default 10
   */
  maxAttachments?: number;
  /**
   * Maximum number of elements in EVENT and ACK packet payloads
   * @default 100
   */
  maxPayloadElements?: number;
  /**
   * Maximum depth of nested structures in binary packets
   * @default 100
   */
  maxBinaryDepth?: number;
}

/**
 * A socket.io Decoder instance
 *
 * @return {Object} decoder
 */
export class Decoder extends Emitter<never, never, DecoderReservedEvents> {
  private reconstructor: BinaryReconstructor | null = null;
  protected opts: Required<Omit<DecoderOptions, "reviver">> & {
    reviver?: JSONReviver;
  };
  /**
   * Decoder constructor
   */
  constructor(opts?: DecoderOptions | JSONReviver) {
    super();
    this.opts = Object.assign(
      {
        reviver: undefined,
        maxAttachments: 10,
        maxPayloadElements: MAX_PAYLOAD_ELEMENTS,
        maxBinaryDepth: MAX_BINARY_DEPTH,
      },
      typeof opts === "function" ? { reviver: opts } : opts,
    );
  }

  /**
   * Decodes an encoded packet string into packet JSON.
   *
   * @param {String} obj - encoded packet
   */

  public add(obj: any) {
    let packet;
    if (typeof obj === "string") {
      if (this.reconstructor) {
        throw new Error("got plaintext data when reconstructing a packet");
      }
      packet = this.decodeString(obj);
      const isBinaryEvent = packet.type === PacketType.BINARY_EVENT;
      if (isBinaryEvent || packet.type === PacketType.BINARY_ACK) {
        packet.type = isBinaryEvent ? PacketType.EVENT : PacketType.ACK;
        // binary packet's json
        this.reconstructor = new BinaryReconstructor(packet, this.opts);
      } else {
        // non-binary full packet
        super.emitReserved("decoded", packet);
      }
    } else if (isBinary(obj) || obj.base64) {
      // raw binary data
      if (!this.reconstructor) {
        throw new Error("got binary data when not reconstructing a packet");
      } else {
        packet = this.reconstructor.takeBinaryData(obj);
        if (packet) {
          // received final buffer
          this.reconstructor = null;
          super.emitReserved("decoded", packet);
        }
      }
    } else {
      throw new Error("Unknown type: " + obj);
    }
  }

  /**
   * Decode a packet String (JSON data)
   *
   * @param {String} str
   * @return {Object} packet
   */
  protected decodeString(str: string): Packet {
    let i = 0;
    // look up type
    const p: any = {
      type: Number(str.charAt(0)),
    };

    // Number("") and Number(" ") are 0, so an empty or whitespace packet
    // would otherwise decode as a CONNECT packet
    if (!isDigit(str.charAt(0)) || PacketType[p.type] === undefined) {
      throw new Error("unknown packet type " + str.charAt(0));
    }

    // look up attachments if type binary
    if (
      p.type === PacketType.BINARY_EVENT ||
      p.type === PacketType.BINARY_ACK
    ) {
      const start = i + 1;
      while (str.charAt(++i) !== "-" && i != str.length) {}
      const buf = str.substring(start, i);
      // only decimal digits are allowed, so that values like "+1", " 1",
      // "1e0" or "0x1" are not accepted as an attachment count
      if (!/^[0-9]+$/.test(buf) || str.charAt(i) !== "-") {
        throw new Error("Illegal attachments");
      }
      const n = Number(buf);
      if (!isInteger(n) || n < 1) {
        throw new Error("Illegal attachments");
      } else if (n > this.opts.maxAttachments) {
        throw new Error("too many attachments");
      }
      p.attachments = n;
    }

    // look up namespace (if any)
    if ("/" === str.charAt(i + 1)) {
      const start = i + 1;
      while (++i) {
        const c = str.charAt(i);
        if ("," === c) break;
        if (i === str.length) break;
      }
      p.nsp = str.substring(start, i);
    } else {
      p.nsp = "/";
    }

    // look up id
    const next = str.charAt(i + 1);
    if (isDigit(next)) {
      const start = i + 1;
      while (++i) {
        const c = str.charAt(i);
        if (!isDigit(c)) {
          --i;
          break;
        }
        if (i === str.length) break;
      }
      p.id = Number(str.substring(start, i + 1));
    }

    // look up json data
    if (++i < str.length) {
      const data = str.substring(i);
      // JSON.parse() skips leading whitespace, which the packet grammar
      // does not allow between the type/namespace/id and the payload
      if (
        data.charAt(0) === " " ||
        data.charAt(0) === "\t" ||
        data.charAt(0) === "\n" ||
        data.charAt(0) === "\r"
      ) {
        throw new Error("invalid payload");
      }
      p.data = this.tryParse(data);
    }

    if (!Decoder.isPayloadValid(p.type, p.data, this.opts.maxPayloadElements)) {
      throw new Error("invalid payload");
    }

    debug("decoded %s as %j", str, p);
    return p;
  }

  protected tryParse(str: string) {
    try {
      return JSON.parse(str, this.opts.reviver);
    } catch (e) {
      return undefined;
    }
  }

  protected static isPayloadValid(
    type: PacketType,
    payload: any,
    maxPayloadElements = MAX_PAYLOAD_ELEMENTS,
  ): boolean {
    switch (type) {
      case PacketType.CONNECT:
        return payload === undefined || isObject(payload);
      case PacketType.DISCONNECT:
        return payload === undefined;
      case PacketType.CONNECT_ERROR:
        return typeof payload === "string" || isObject(payload);
      case PacketType.EVENT:
      case PacketType.BINARY_EVENT:
        return (
          Array.isArray(payload) &&
          (typeof payload[0] === "number" ||
            (typeof payload[0] === "string" &&
              RESERVED_EVENTS.indexOf(payload[0]) === -1)) &&
          payload.length <= maxPayloadElements
        );
      case PacketType.ACK:
      case PacketType.BINARY_ACK:
        return Array.isArray(payload) && payload.length <= maxPayloadElements;
    }
  }

  /**
   * Deallocates a parser's resources
   */
  public destroy() {
    if (this.reconstructor) {
      this.reconstructor.finishedReconstruction();
      this.reconstructor = null;
    }
  }
}

/**
 * A manager of a binary event's 'buffer sequence'. Should
 * be constructed whenever a packet of type BINARY_EVENT is
 * decoded.
 *
 * @param {Object} packet
 * @return {BinaryReconstructor} initialized reconstructor
 */

class BinaryReconstructor {
  private reconPack: Packet;
  private buffers: BinaryAttachment[] = [];
  private opts: { maxBinaryDepth: number };

  constructor(packet: Packet, opts: { maxBinaryDepth: number }) {
    this.reconPack = packet;
    this.opts = opts;
  }

  /**
   * Method to be called when binary data received from connection
   * after a BINARY_EVENT packet.
   *
   * @param {Buffer | ArrayBuffer} binData - the raw binary data received
   * @return {null | Object} returns null if more binary data is expected or
   *   a reconstructed packet object if all buffers have been received.
   */
  public takeBinaryData(binData: BinaryAttachment) {
    this.buffers.push(binData);
    if (this.buffers.length === this.reconPack.attachments) {
      // done with buffer list
      const packet = reconstructPacket(
        this.reconPack,
        this.buffers,
        this.opts.maxBinaryDepth,
      );
      this.finishedReconstruction();
      return packet;
    }
    return null;
  }

  /**
   * Cleans up binary packet reconstruction variables.
   */
  public finishedReconstruction() {
    this.reconPack = null as any;
    this.buffers = [];
  }
}

function isDigit(char: string) {
  return char >= "0" && char <= "9";
}

function isNamespaceValid(nsp: unknown) {
  return typeof nsp === "string";
}

// see https://caniuse.com/mdn-javascript_builtins_number_isinteger
const isInteger =
  Number.isInteger ||
  function (value) {
    return (
      typeof value === "number" &&
      isFinite(value) &&
      Math.floor(value) === value
    );
  };

function isAckIdValid(id: unknown) {
  return id === undefined || isInteger(id);
}

// see https://stackoverflow.com/questions/8511281/check-if-a-value-is-an-object-in-javascript
function isObject(value: any): boolean {
  return Object.prototype.toString.call(value) === "[object Object]";
}

function isDataValid(type: PacketType, payload: unknown) {
  switch (type) {
    case PacketType.CONNECT:
      return payload === undefined || isObject(payload);
    case PacketType.DISCONNECT:
      return payload === undefined;
    case PacketType.EVENT:
      return (
        Array.isArray(payload) &&
        (typeof payload[0] === "number" ||
          (typeof payload[0] === "string" &&
            RESERVED_EVENTS.indexOf(payload[0]) === -1)) &&
        payload.length <= MAX_PAYLOAD_ELEMENTS
      );
    case PacketType.ACK:
      return Array.isArray(payload) && payload.length <= MAX_PAYLOAD_ELEMENTS;
    case PacketType.CONNECT_ERROR:
      return typeof payload === "string" || isObject(payload);
    default:
      return false;
  }
}

export function isPacketValid(packet: Packet): boolean {
  return (
    isNamespaceValid(packet.nsp) &&
    isAckIdValid(packet.id) &&
    isDataValid(packet.type, packet.data)
  );
}
