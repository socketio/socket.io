const { PacketType, Decoder, Encoder, isPacketValid } = require("..");
const expect = require("expect.js");
const helpers = require("./helpers.js");

describe("socket.io-parser", () => {
  it("exposes types", () => {
    expect(PacketType.CONNECT).to.be.a("number");
    expect(PacketType.DISCONNECT).to.be.a("number");
    expect(PacketType.EVENT).to.be.a("number");
    expect(PacketType.ACK).to.be.a("number");
    expect(PacketType.CONNECT_ERROR).to.be.a("number");
    expect(PacketType.BINARY_EVENT).to.be.a("number");
    expect(PacketType.BINARY_ACK).to.be.a("number");
  });

  it("encodes connection", () => {
    return helpers.test({
      type: PacketType.CONNECT,
      nsp: "/woot",
      data: {
        token: "123",
      },
    });
  });

  it("encodes disconnection", () => {
    return helpers.test({
      type: PacketType.DISCONNECT,
      nsp: "/woot",
    });
  });

  it("encodes an event", () => {
    return helpers.test({
      type: PacketType.EVENT,
      data: ["a", 1, {}],
      nsp: "/",
    });
  });

  it("encodes an event (with an integer as event name)", () => {
    return helpers.test({
      type: PacketType.EVENT,
      data: [1, "a", {}],
      nsp: "/",
    });
  });

  it("encodes an event (with ack)", () => {
    return helpers.test({
      type: PacketType.EVENT,
      data: ["a", 1, {}],
      id: 1,
      nsp: "/test",
    });
  });

  it("encodes an ack", () => {
    return helpers.test({
      type: PacketType.ACK,
      data: ["a", 1, {}],
      id: 123,
      nsp: "/",
    });
  });

  it("encodes an connect error", () => {
    return helpers.test({
      type: PacketType.CONNECT_ERROR,
      data: "Unauthorized",
      nsp: "/",
    });
  });

  it("encodes an connect error (with object)", () => {
    return helpers.test({
      type: PacketType.CONNECT_ERROR,
      data: {
        message: "Unauthorized",
      },
      nsp: "/",
    });
  });

  it("throws an error when encoding circular objects", () => {
    const a = {};
    a.b = a;

    const data = {
      type: PacketType.EVENT,
      data: a,
      id: 1,
      nsp: "/",
    };

    const encoder = new Encoder();

    expect(() => encoder.encode(data)).to.throwException();
  });

  it("decodes a bad binary packet", () => {
    try {
      const decoder = new Decoder();
      decoder.add("5");
    } catch (e) {
      expect(e.message).to.match(/Illegal/);
    }
  });

  it("throws an error when receiving too many attachments", () => {
    const decoder = new Decoder({ maxAttachments: 2 });

    expect(() => {
      decoder.add(
        '53-["hello",{"_placeholder":true,"num":0},{"_placeholder":true,"num":1},{"_placeholder":true,"num":2}]',
      );
    }).to.throwException(/^too many attachments$/);
  });

  it("throws an error when receiving too many arguments in EVENT packet", () => {
    const decoder = new Decoder({ maxPayloadElements: 2 });

    expect(() => {
      decoder.add('2["event", "arg1", "arg2", "arg3"]');
    }).to.throwException(/^invalid payload$/);
  });

  it("throws an error when receiving too many arguments in ACK packet", () => {
    const decoder = new Decoder({ maxPayloadElements: 2 });

    expect(() => {
      decoder.add('31["arg1", "arg2", "arg3"]');
    }).to.throwException(/^invalid payload$/);
  });

  it("allows receiving arguments up to the maxPayloadElements limit", () => {
    const decoder = new Decoder({ maxPayloadElements: 3 });

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["event", "arg1", "arg2"]);
        resolve();
      });

      decoder.add('2["event", "arg1", "arg2"]');
    });
  });

  it("allows subclassing the decoder to raise the arguments limit", () => {
    class CustomDecoder extends Decoder {
      constructor() {
        super({ maxPayloadElements: 20 });
      }
    }

    const decoder = new CustomDecoder();

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["event", "arg1", "arg2", "arg3", "arg4"]);
        resolve();
      });

      decoder.add('2["event", "arg1", "arg2", "arg3", "arg4"]');
    });
  });

  it("allows overriding encodeAsString in a subclass", () => {
    class CustomEncoder extends Encoder {
      encodeAsString(obj) {
        return super.encodeAsString(obj).replace('"hello"', '"HELLO"');
      }
    }

    const encoder = new CustomEncoder();
    const encodedPackets = encoder.encode({
      type: PacketType.EVENT,
      nsp: "/",
      data: ["hello"],
    });

    expect(encodedPackets).to.eql(['2["HELLO"]']);
  });

  it("allows overriding decodeString in a subclass", () => {
    let maxAttachments;
    class CustomDecoder extends Decoder {
      decodeString(str) {
        maxAttachments = this.opts.maxAttachments;
        return super.decodeString(str.replace("HELLO", "hello"));
      }
    }

    const decoder = new CustomDecoder();

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["hello"]);
        expect(maxAttachments).to.eql(10);
        resolve();
      });

      decoder.add('2["HELLO"]');
    });
  });

  it("allows subclassing the decoder to raise the attachments limit", () => {
    class CustomDecoder extends Decoder {
      constructor() {
        super({ maxAttachments: 20 });
      }
    }

    const encoder = new Encoder();
    const decoder = new CustomDecoder();
    const buffers = [];
    for (let i = 0; i < 15; i++) {
      buffers.push(Buffer.from([i]));
    }
    const encodedPackets = encoder.encode({
      type: PacketType.EVENT,
      nsp: "/",
      data: ["hello", ...buffers],
    });

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["hello", ...buffers]);
        resolve();
      });

      encodedPackets.forEach((packet) => decoder.add(packet));
    });
  });

  it("decodes with a custom reviver", () => {
    const decoder = new Decoder((key, value) => {
      if (key === "a") {
        return value.toUpperCase();
      } else {
        return value;
      }
    });

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["b", { a: "VAL" }]);
        resolve();
      });

      decoder.add('2["b",{"a":"val"}]');
    });
  });

  it("decodes with a custom reviver (options object)", () => {
    const decoder = new Decoder({
      reviver: (key, value) => {
        if (key === "a") {
          return value.toUpperCase();
        } else {
          return value;
        }
      },
    });

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["b", { a: "VAL" }]);
        resolve();
      });

      decoder.add('2["b",{"a":"val"}]');
    });
  });

  it("throw an error upon parsing error", () => {
    const isInvalidPayload = (str) =>
      expect(() => new Decoder().add(str)).to.throwException(
        /^invalid payload$/,
      );

    isInvalidPayload('442["some","data"');
    isInvalidPayload('0/admin,"invalid"');
    isInvalidPayload("0[]");
    isInvalidPayload("1/admin,{}");
    isInvalidPayload('2/admin,"invalid');
    isInvalidPayload("2");
    isInvalidPayload("2/");
    isInvalidPayload("2 ");
    isInvalidPayload("2 []");
    isInvalidPayload("2[");
    isInvalidPayload('2,"');
    isInvalidPayload("2,123");
    isInvalidPayload("2/admin,{}");
    isInvalidPayload('2[{"toString":"foo"}]');
    isInvalidPayload('2[true,"foo"]');
    isInvalidPayload('2[null,"bar"]');
    isInvalidPayload('2["connect"]');
    isInvalidPayload('2["disconnect","123"]');
    isInvalidPayload("3");
    isInvalidPayload("3 ");

    const isInvalidAttachmentCount = (str) =>
      expect(() => new Decoder().add(str)).to.throwException(
        /^Illegal attachments$/,
      );

    isInvalidAttachmentCount("5");
    isInvalidAttachmentCount("51");
    isInvalidAttachmentCount("50-");
    isInvalidAttachmentCount("5a-");
    isInvalidAttachmentCount("51.23-");
    isInvalidAttachmentCount('5+1-["hello",{"_placeholder":true,"num":0}]');
    isInvalidAttachmentCount('5 1-["hello",{"_placeholder":true,"num":0}]');
    isInvalidAttachmentCount('51e0-["hello",{"_placeholder":true,"num":0}]');
    isInvalidAttachmentCount('50x1-["hello",{"_placeholder":true,"num":0}]');

    // an empty or whitespace packet is not a CONNECT packet, and whitespace
    // is not allowed before the JSON payload
    expect(() => new Decoder().add("")).to.throwException(
      /^unknown packet type $/,
    );
    expect(() => new Decoder().add(" ")).to.throwException(
      /^unknown packet type  $/,
    );
    isInvalidPayload('2 ["hello"]');
    isInvalidPayload('2\t["hello"]');
    isInvalidPayload('2\n["hello"]');
    isInvalidPayload('2\r["hello"]');

    expect(() => new Decoder().add("999")).to.throwException(
      /^unknown packet type 9$/,
    );

    expect(() => new Decoder().add(999)).to.throwException(
      /^Unknown type: 999$/,
    );
  });

  it("should resume decoding after calling destroy()", () => {
    return new Promise((resolve) => {
      const decoder = new Decoder();

      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["hello"]);
        resolve();
      });

      decoder.add('51-["hello"]');
      decoder.destroy();
      decoder.add('2["hello"]');
    });
  });

  it("should ensure that a packet is valid", () => {
    expect(
      isPacketValid({
        type: 0,
        nsp: "/",
      }),
    ).to.eql(true);

    expect(
      isPacketValid({
        type: 0,
        nsp: "/admin",
        data: "invalid",
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 0,
        nsp: "/",
        data: [],
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 1,
        nsp: "/admin",
        data: {},
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/admin",
        data: "invalid",
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/admin",
        data: {},
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: { toString: "foo" },
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: [true, "foo"],
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: [null, "bar"],
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: ["connect"],
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: ["disconnect", "123"],
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: [],
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 2,
        nsp: "/",
        data: undefined,
      }),
    ).to.eql(false);

    expect(
      isPacketValid({
        type: 3,
        nsp: "/",
        data: undefined,
      }),
    ).to.eql(false);
  });

  describe("maxBinaryDepth", () => {
    it("throws an error when receiving a packet with too deep nesting", () => {
      const encoder = new Encoder();
      const data = {
        a: { b: { c: { d: { e: { f: Buffer.from("test") } } } } },
      };

      const encodedPackets = encoder.encode({
        type: PacketType.EVENT,
        data: ["event", data],
        nsp: "/",
      });

      const decoder = new Decoder({ maxBinaryDepth: 5 });

      expect(() => {
        for (let i = 0; i < encodedPackets.length; i++) {
          decoder.add(encodedPackets[i]);
        }
      }).to.throwException(/^Maximum nesting depth exceeded$/);
    });

    it("allows receiving a packet within the maxBinaryDepth limit", () => {
      const encoder = new Encoder();
      const data = { a: { b: { c: { d: { e: Buffer.from("test") } } } } };

      const encodedPackets = encoder.encode({
        type: PacketType.EVENT,
        data: ["event", data],
        nsp: "/",
      });

      const decoder = new Decoder({ maxBinaryDepth: 10 });

      return new Promise((resolve) => {
        decoder.on("decoded", (packet) => {
          expect(packet.data[0]).to.eql("event");
          expect(packet.data[1].a.b.c.d.e).to.eql(Buffer.from("test"));
          resolve();
        });

        for (let i = 0; i < encodedPackets.length; i++) {
          decoder.add(encodedPackets[i]);
        }
      });
    });

    it("allows overriding maxBinaryDepth in a subclass", () => {
      class CustomDecoder extends Decoder {
        constructor() {
          super({ maxBinaryDepth: 20 });
        }
      }

      const encoder = new Encoder();
      const data = {
        a: { b: { c: { d: { e: { f: { g: Buffer.from("test") } } } } } },
      };

      const encodedPackets = encoder.encode({
        type: PacketType.EVENT,
        data: ["event", data],
        nsp: "/",
      });

      const decoder = new CustomDecoder();

      return new Promise((resolve) => {
        decoder.on("decoded", (packet) => {
          expect(packet.data[0]).to.eql("event");
          expect(packet.data[1].a.b.c.d.e.f.g).to.eql(Buffer.from("test"));
          resolve();
        });

        for (let i = 0; i < encodedPackets.length; i++) {
          decoder.add(encodedPackets[i]);
        }
      });
    });
  });
});
