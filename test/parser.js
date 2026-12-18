var parser = require('../index.js');
var expect = require('expect.js');
var helpers = require('./helpers.js');

describe('parser', function(){

  it('exposes types', function(){
    expect(parser.CONNECT).to.be.a('number');
    expect(parser.DISCONNECT).to.be.a('number');
    expect(parser.EVENT).to.be.a('number');
    expect(parser.ACK).to.be.a('number');
    expect(parser.ERROR).to.be.a('number');
    expect(parser.BINARY_EVENT).to.be.a('number');
    expect(parser.BINARY_ACK).to.be.a('number');
  });

  it('encodes connection', function(){
    helpers.test({
      type: parser.CONNECT,
      nsp: '/woot'
    });
  });

  it('encodes disconnection', function(){
    helpers.test({
      type: parser.DISCONNECT,
      nsp: '/woot'
    });
  });

  it('encodes an event', function(){
    helpers.test({
      type: parser.EVENT,
      data: ['a', 1, {}],
      nsp: '/'
    });
    helpers.test({
      type: parser.EVENT,
      data: ['a', 1, {}],
      id: 1,
      nsp: '/test'
    });
  });

  it('encodes an ack', function(){
    helpers.test({
      type: parser.ACK,
      data: ['a', 1, {}],
      id: 123,
      nsp: '/'
    });
  });

  it('encodes an error', function(){
    helpers.test({
      type: parser.ERROR,
      data: 'Unauthorized',
      nsp: '/'
    });
  });

  it('properly handles circular objects', function() {
    var a = {};
    a.b = a;

    var data = {
      type: parser.EVENT,
      data: a,
      id: 1,
      nsp: '/'
    }

    var encoder = new parser.Encoder();

    encoder.encode(data, function(encodedPackets) {
      expect(encodedPackets[0]).to.be('4"encode error"');
    });
  });

  it('decodes a bad binary packet', function(){
    try {
      var decoder = new parser.Decoder();
      decoder.add('5');
    } catch(e){
      expect(e.message).to.match(/Illegal/);
    }
  });

  it('returns an error packet on parsing error', function(){
    function isInvalidPayload (str) {
      expect(function () {
        new parser.Decoder().add(str)
      }).to.throwException(/^invalid payload$/);
    }

    isInvalidPayload('442["some","data"');
    isInvalidPayload('0/admin,"invalid"');
    isInvalidPayload("1/admin,{}");
    isInvalidPayload('2/admin,"invalid');
    isInvalidPayload("2/admin,{}");
    isInvalidPayload('2[{"toString":"foo"}]');
    isInvalidPayload('2[true,"foo"]');
    isInvalidPayload('2[null,"bar"]');
    isInvalidPayload("2");
    isInvalidPayload("2/");
    isInvalidPayload("2 ");
    isInvalidPayload("2 []");
    isInvalidPayload("2[");
    isInvalidPayload('2,"');
    isInvalidPayload("2,123");
    isInvalidPayload("3");
    isInvalidPayload("3 ");

    function isInvalidAttachmentCount (str) {
      expect(() => new parser.Decoder().add(str)).to.throwException(
          /^Illegal attachments$/,
      );
    }

    isInvalidAttachmentCount("5");
    isInvalidAttachmentCount("51");
    isInvalidAttachmentCount("50-");
    isInvalidAttachmentCount("5a-");
    isInvalidAttachmentCount("51.23-");
  });

  it("throws an error when receiving too many attachments", () => {
    const decoder = new parser.Decoder({ maxAttachments: 2 });

    expect(() => {
      decoder.add(
          '53-["hello",{"_placeholder":true,"num":0},{"_placeholder":true,"num":1},{"_placeholder":true,"num":2}]',
      );
    }).to.throwException(/^too many attachments$/);
  });

  it("throws an error when receiving too many arguments in EVENT packet", () => {
    const decoder = new parser.Decoder({ maxPayloadElements: 2 });

    expect(() => {
      decoder.add('2["event", "arg1", "arg2", "arg3"]');
    }).to.throwException(/^invalid payload$/);
  });

  it("throws an error when receiving too many arguments in ACK packet", () => {
    const decoder = new parser.Decoder({ maxPayloadElements: 2 });

    expect(() => {
      decoder.add('31["arg1", "arg2", "arg3"]');
    }).to.throwException(/^invalid payload$/);
  });

  it("allows receiving arguments up to the maxPayloadElements limit", () => {
    const decoder = new parser.Decoder({ maxPayloadElements: 3 });

    return new Promise((resolve) => {
      decoder.on("decoded", (packet) => {
        expect(packet.data).to.eql(["event", "arg1", "arg2"]);
        resolve();
      });

      decoder.add('2["event", "arg1", "arg2"]');
    });
  });

  it("allows subclassing the decoder to raise the arguments limit", () => {
    class CustomDecoder extends parser.Decoder {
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

  describe("maxBinaryDepth", () => {
    it("throws an error when receiving a packet with too deep nesting", function() {
      // Note: The JavaScript encoder doesn't auto-detect binary in EVENT packets,
      // so we use helper to create placeholders manually
      var decoder = new parser.Decoder({ maxBinaryDepth: 5 });

      // Manually create a deeply nested structure with a placeholder
      var data = {
        a: { b: { c: { d: { e: { f: { _placeholder: true, num: 0 } } } } } },
      };
      var buffers = [Buffer.from("test")];

      // Simulate binary packet: "51-" means BINARY_EVENT with 1 attachment
      var packetStr = '51-["event",' + JSON.stringify(data) + ']';

      expect(function() {
        decoder.add(packetStr);
        decoder.add(buffers[0]);
      }).to.throwException(/^Maximum nesting depth exceeded$/);
    });

    it("allows receiving a packet within the maxBinaryDepth limit", function() {
      var decoder = new parser.Decoder({ maxBinaryDepth: 10 });

      // Manually create a nested structure with a placeholder
      var data = {
        a: { b: { c: { d: { e: { _placeholder: true, num: 0 } } } } },
      };
      var buffers = [Buffer.from("test")];

      return new Promise(function(resolve) {
        decoder.on("decoded", function(packet) {
          expect(packet.data[0]).to.eql("event");
          expect(packet.data[1].a.b.c.d.e).to.eql(Buffer.from("test"));
          resolve();
        });

        // Simulate binary packet: "51-" means BINARY_EVENT with 1 attachment
        var packetStr = '51-["event",' + JSON.stringify(data) + ']';
        decoder.add(packetStr);
        decoder.add(buffers[0]);
      });
    });

    it("allows overriding maxBinaryDepth in a subclass", function() {
      var CustomDecoder = function() {
        parser.Decoder.call(this, { maxBinaryDepth: 20 });
      };
      require('util').inherits(CustomDecoder, parser.Decoder);

      var decoder = new CustomDecoder();

      // Manually create a deeply nested structure with a placeholder
      var data = {
        a: { b: { c: { d: { e: { f: { g: { _placeholder: true, num: 0 } } } } } } },
      };
      var buffers = [Buffer.from("test")];

      return new Promise(function(resolve) {
        decoder.on("decoded", function(packet) {
          expect(packet.data[0]).to.eql("event");
          expect(packet.data[1].a.b.c.d.e.f.g).to.eql(Buffer.from("test"));
          resolve();
        });

        // Simulate binary packet: "51-" means BINARY_EVENT with 1 attachment
        var packetStr = '51-["event",' + JSON.stringify(data) + ']';
        decoder.add(packetStr);
        decoder.add(buffers[0]);
      });
    });
  });

});
