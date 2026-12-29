const expect = require("expect.js");
const parser = require("../build/parser-v3/index.js");

describe("parser", () => {
  it("properly encodes a mixed payload", (done) => {
    parser.encodePayload(
      [
        { type: "message", data: "€€€€" },
        { type: "message", data: Buffer.from([1, 2, 3]) },
      ],
      true,
      (encoded) => {
        expect(encoded).to.be.a(Buffer);

        parser.decodePayload(encoded, (decoded) => {
          expect(decoded.data).to.eql("€€€€");
          done();
        });
      },
    );
  });

  it("encodes the text packets of a mixed payload as UTF-8", () => {
    const encode = (data) => {
      let result;
      parser.encodePayload(
        [
          { type: "message", data },
          { type: "message", data: Buffer.from([1, 2, 3]) },
        ],
        true,
        (encoded) => {
          result = encoded;
        },
      );
      return result;
    };
    const binaryPacket = [1, 4, 255, 4, 1, 2, 3];

    // the length is the number of bytes, including the packet type
    expect([...encode("a€")]).to.eql(
      [0, 5, 255, 0x34, 0x61, 0xe2, 0x82, 0xac].concat(binaryPacket),
    );
    expect([...encode("😀")]).to.eql(
      [0, 5, 255, 0x34, 0xf0, 0x9f, 0x98, 0x80].concat(binaryPacket),
    );
    // lone surrogate
    expect([...encode("\ud83d")]).to.eql(
      [0, 4, 255, 0x34, 0xef, 0xbf, 0xbd].concat(binaryPacket),
    );
    expect([...encode("a".repeat(99)).subarray(0, 6)]).to.eql([
      0, 1, 0, 0, 255, 0x34,
    ]);
    expect([...encode(undefined)]).to.eql(
      [0, 1, 255, 0x34].concat(binaryPacket),
    );
  });
});
