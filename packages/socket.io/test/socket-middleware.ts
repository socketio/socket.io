import { Server } from "..";
import expect from "expect.js";
import { success, createClient } from "./support/util";

describe("socket middleware", () => {
  it("should call functions", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    clientSocket.emit("join", "woot");

    let run = 0;

    io.on("connection", (socket) => {
      socket.use((event, next) => {
        expect(event).to.eql(["join", "woot"]);
        event.unshift("wrap");
        run++;
        next();
      });
      socket.use((event, next) => {
        expect(event).to.eql(["wrap", "join", "woot"]);
        run++;
        next();
      });
      socket.on("wrap", (data1, data2) => {
        expect(data1).to.be("join");
        expect(data2).to.be("woot");
        expect(run).to.be(2);

        success(done, io, clientSocket);
      });
    });
  });

  it("should pass errors", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    clientSocket.emit("join", "woot");

    io.on("connection", (socket) => {
      socket.use((event, next) => {
        next(new Error("Authentication error"));
      });
      socket.use((event, next) => {
        done(new Error("should not happen"));
      });
      socket.on("join", () => {
        done(new Error("should not happen"));
      });
      socket.on("error", (err) => {
        expect(err).to.be.an(Error);
        expect(err.message).to.eql("Authentication error");

        success(done, io, clientSocket);
      });
    });
  });

  it("should pass errors thrown synchronously", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    clientSocket.emit("join", "woot");

    io.on("connection", (socket) => {
      socket.use((event, next) => {
        throw new Error("Authentication error");
      });
      socket.use((event, next) => {
        done(new Error("should not happen"));
      });
      socket.on("join", () => {
        done(new Error("should not happen"));
      });
      socket.on("error", (err) => {
        expect(err).to.be.an(Error);
        expect(err.message).to.eql("Authentication error");

        success(done, io, clientSocket);
      });
    });
  });

  it("should pass errors from a rejected promise", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    clientSocket.emit("join", "woot");

    io.on("connection", (socket) => {
      socket.use(async (event, next) => {
        throw new Error("Authentication error");
      });
      socket.use((event, next) => {
        done(new Error("should not happen"));
      });
      socket.on("join", () => {
        done(new Error("should not happen"));
      });
      socket.on("error", (err) => {
        expect(err).to.be.an(Error);
        expect(err.message).to.eql("Authentication error");

        success(done, io, clientSocket);
      });
    });
  });

  it("should work with an async middleware", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    clientSocket.emit("join", "woot");

    io.on("connection", (socket) => {
      socket.use(async (event, next) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        next();
      });
      socket.on("join", (arg) => {
        expect(arg).to.eql("woot");

        success(done, io, clientSocket);
      });
    });
  });

  it("should process the next packet after an error was thrown", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    clientSocket.emit("join", "first");
    clientSocket.emit("join", "second");

    io.on("connection", (socket) => {
      let errors = 0;
      socket.use(([event, arg], next) => {
        if (arg === "first") {
          throw new Error("Authentication error");
        }
        next();
      });
      socket.on("error", (err) => {
        expect(err.message).to.eql("Authentication error");
        errors++;
      });
      socket.on("join", (arg) => {
        expect(arg).to.eql("second");
        expect(errors).to.eql(1);

        success(done, io, clientSocket);
      });
    });
  });

  it("should not catch errors thrown by a listener", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    io.on("connection", (socket) => {
      socket.use((event, next) => {
        next();
      });
      socket.on("error", () => {
        done(new Error("should not happen"));
      });
      socket.on("foo", () => {
        throw new Error("listener error");
      });

      expect(() => socket["dispatch"](["foo"])).to.throwException(
        /listener error/,
      );

      success(done, io, clientSocket);
    });
  });

  it("should not catch errors thrown by a middleware after a listener error", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    io.on("connection", (socket) => {
      socket.use((event, next) => {
        try {
          next();
        } catch (e) {
          throw new Error("wrapped listener error");
        }
      });
      socket.on("error", () => {
        done(new Error("should not happen"));
      });
      socket.on("foo", () => {
        throw new Error("listener error");
      });

      expect(() => socket["dispatch"](["foo"])).to.throwException(
        /wrapped listener error/,
      );

      success(done, io, clientSocket);
    });
  });

  it("should not catch errors thrown by a listener after an async middleware", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/", { multiplex: false });

    io.on("connection", (socket) => {
      socket.use(async (event, next) => {
        next();
      });
      socket.on("error", () => {
        done(new Error("should not happen"));
      });
      socket.on("foo", () => {
        throw new Error("listener error");
      });

      // the error is not handled by the middleware, so it is still reported as an unhandled rejection
      process.once("unhandledRejection", (reason: Error) => {
        expect(reason.message).to.eql("listener error");

        success(done, io, clientSocket);
      });

      socket["dispatch"](["foo"]);
    });
  });
});
