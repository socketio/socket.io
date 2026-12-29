import { isBinary } from "./is-binary.js";
import { BinaryAttachment, Packet } from "./types.js";

/**
 * Replaces every Buffer | ArrayBuffer | Blob | File in packet with a numbered placeholder.
 *
 * @param {Object} packet - socket.io event packet
 * @return {Object} with deconstructed packet and list of buffers
 * @public
 */

export function deconstructPacket(packet: Packet) {
  const buffers: BinaryAttachment[] = [];
  const packetData = packet.data;
  const pack = packet;
  pack.data = _deconstructPacket(packetData, buffers);
  pack.attachments = buffers.length; // number of binary 'attachments'
  return { packet: pack, buffers: buffers };
}

function _deconstructPacket(
  data: any,
  buffers: BinaryAttachment[],
  key: string | number | null = "",
) {
  if (!data) return data;

  if (isBinary(data)) {
    const placeholder = { _placeholder: true, num: buffers.length };
    buffers.push(data);
    return placeholder;
  } else if (Array.isArray(data)) {
    const newData = new Array(data.length);
    for (let i = 0; i < data.length; i++) {
      newData[i] = _deconstructPacket(data[i], buffers, i);
    }
    return newData;
  } else if (typeof data === "object" && !(data instanceof Date)) {
    if (data.toJSON && typeof data.toJSON === "function" && key !== null) {
      return _deconstructPacket(data.toJSON(String(key)), buffers, null);
    }
    const newData: Record<string, unknown> = {};
    for (const key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        newData[key] = _deconstructPacket(data[key], buffers, key);
      }
    }
    return newData;
  }
  return data;
}

/**
 * Reconstructs a binary packet from its placeholder packet and buffers
 *
 * @param {Object} packet - event packet with placeholders
 * @param {Array} buffers - binary buffers to put in placeholder positions
 * @param {number} maxDepth - maximum depth for nested structures
 * @return {Object} reconstructed packet
 * @public
 */

export function reconstructPacket(
  packet: Packet,
  buffers: BinaryAttachment[],
  maxDepth: number,
) {
  packet.data = _reconstructPacket(packet.data, buffers, 0, maxDepth);
  delete packet.attachments; // no longer useful
  return packet;
}

function _reconstructPacket(
  data: any,
  buffers: BinaryAttachment[],
  depth: number,
  maxDepth: number,
) {
  if (!data) return data;

  if (depth > maxDepth) {
    throw new Error("Maximum nesting depth exceeded");
  }

  if (data && data._placeholder === true) {
    const isIndexValid =
      Number.isInteger(data.num) && data.num >= 0 && data.num < buffers.length;
    if (isIndexValid) {
      return buffers[data.num]; // appropriate buffer (should be natural order anyway)
    } else {
      throw new Error("illegal attachments");
    }
  } else if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      data[i] = _reconstructPacket(data[i], buffers, depth + 1, maxDepth);
    }
  } else if (typeof data === "object") {
    for (const key in data) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        data[key] = _reconstructPacket(data[key], buffers, depth + 1, maxDepth);
      }
    }
  }

  return data;
}
