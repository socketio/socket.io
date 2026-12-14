import { Server, Socket } from "..";
import expect from "expect.js";
import {
  success,
  createClient,
  successFn,
  createPartialDone,
} from "./support/util";

describe("middleware", () => {
  it("should call functions", (done) => {
    const io = new Server(0);

    let run = 0;
    io.use((socket, next) => {
      expect(socket).to.be.a(Socket);
      run++;
      next();
    });
    io.use((socket, next) => {
      expect(socket).to.be.a(Socket);
      run++;
      next();
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      expect(run).to.be(2);

      success(done, io, socket);
    });
  });

  it("should pass errors", (done) => {
    const io = new Server(0);

    io.use((socket, next) => {
      next(new Error("Authentication error"));
    });
    io.use((socket, next) => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err.message).to.be("Authentication error");

      success(done, io, socket);
    });
  });

  it("should pass errors thrown synchronously", (done) => {
    const io = new Server(0);

    io.use((socket, next) => {
      throw new Error("Authentication error");
    });
    io.use((socket, next) => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err.message).to.be("Authentication error");

      success(done, io, socket);
    });
  });

  it("should pass errors from a rejected promise", (done) => {
    const io = new Server(0);

    io.use(async (socket, next) => {
      throw new Error("Authentication error");
    });
    io.use((socket, next) => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err.message).to.be("Authentication error");

      success(done, io, socket);
    });
  });

  it("should fail when a promise is rejected without a reason", (done) => {
    const io = new Server(0);

    io.use(() => Promise.reject());
    io.use((socket, next) => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err.message).to.be("middleware failure");

      success(done, io, socket);
    });
  });

  it("should pass errors from a rejected thenable", (done) => {
    const io = new Server(0);

    io.use(() => ({
      then(_resolve: () => void, reject: (err: Error) => void) {
        const err = new Error("Authentication error");
        // @ts-ignore
        err.data = { a: "b", c: 3 };
        reject(err);
      },
    }));

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err.message).to.be("Authentication error");
      // @ts-ignore
      expect(err.data).to.eql({ a: "b", c: 3 });

      success(done, io, socket);
    });
  });

  it("should work with an async middleware", (done) => {
    const io = new Server(0);

    io.use(async (socket, next) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      next();
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      success(done, io, socket);
    });
  });

  it("should not call the next middleware when the promise resolves", (done) => {
    const io = new Server(0);

    io.use(async () => {});
    io.use((socket, next) => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });

    setTimeout(() => {
      success(done, io, socket);
    }, 100);
  });

  it("should ignore an error thrown after next()", (done) => {
    const io = new Server(0);
    const onUnhandledRejection = (reason) => done(reason);
    process.on("unhandledRejection", onUnhandledRejection);

    let run = 0;
    io.use((socket, next) => {
      next();
      throw new Error("after next()");
    });
    io.use((socket, next) => {
      run++;
      next();
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      process.off("unhandledRejection", onUnhandledRejection);
      expect(run).to.be(1);

      success(done, io, socket);
    });
  });

  it("should ignore an error thrown after next(err)", (done) => {
    const io = new Server(0);
    const onUnhandledRejection = (reason) => done(reason);
    process.on("unhandledRejection", onUnhandledRejection);

    io.use((socket, next) => {
      next(new Error("Authentication error"));
      throw new Error("after next(err)");
    });
    io.use((socket, next) => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      process.off("unhandledRejection", onUnhandledRejection);
      expect(err.message).to.be("Authentication error");

      success(done, io, socket);
    });
  });

  it("should ignore a rejection after next()", (done) => {
    const io = new Server(0);
    const onUnhandledRejection = (reason) => done(reason);
    process.on("unhandledRejection", onUnhandledRejection);

    io.use(async (socket, next) => {
      next();
      throw new Error("after next()");
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      process.off("unhandledRejection", onUnhandledRejection);

      success(done, io, socket);
    });
  });

  it("should ignore next() when it is called twice", (done) => {
    const io = new Server(0);

    let run = 0;
    let connections = 0;
    io.use((socket, next) => {
      next();
      next();
    });
    io.use((socket, next) => {
      run++;
      next();
    });
    io.on("connection", () => {
      connections++;
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      setTimeout(() => {
        expect(run).to.be(1);
        expect(connections).to.be(1);

        success(done, io, socket);
      }, 50);
    });
  });

  it("should ignore next() when it is called after an error was thrown", (done) => {
    const io = new Server(0);

    io.use((socket, next) => {
      setTimeout(() => next(), 10);
      throw new Error("Authentication error");
    });
    io.use((socket, next) => {
      done(new Error("nope"));
    });
    io.on("connection", () => {
      done(new Error("nope"));
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err.message).to.be("Authentication error");

      setTimeout(() => {
        success(done, io, socket);
      }, 50);
    });
  });

  it("should accept new connections after an error was thrown", (done) => {
    const io = new Server(0);

    let count = 0;
    io.use(async (socket, next) => {
      if (count++ === 0) {
        throw new Error("Authentication error");
      }
      next();
    });

    const socket1 = createClient(io, "/", { multiplex: false });
    socket1.on("connect", () => {
      done(new Error("nope"));
    });
    socket1.on("connect_error", (err) => {
      expect(err.message).to.be("Authentication error");

      const socket2 = createClient(io, "/", { multiplex: false });
      socket2.on("connect", () => {
        success(done, io, socket1, socket2);
      });
    });
  });

  it("should pass an object", (done) => {
    const io = new Server(0);

    io.use((socket, next) => {
      const err = new Error("Authentication error");
      // @ts-ignore
      err.data = { a: "b", c: 3 };
      next(err);
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      done(new Error("nope"));
    });
    socket.on("connect_error", (err) => {
      expect(err).to.be.an(Error);
      expect(err.message).to.eql("Authentication error");
      // @ts-ignore
      expect(err.data).to.eql({ a: "b", c: 3 });

      success(done, io, socket);
    });
  });

  it("should only call connection after fns", (done) => {
    const io = new Server(0);

    io.use((socket: any, next) => {
      socket.name = "guillermo";
      next();
    });

    const clientSocket = createClient(io);
    io.on("connection", (socket) => {
      expect((socket as any).name).to.be("guillermo");

      success(done, io, clientSocket);
    });
  });

  it("should only call connection after (lengthy) fns", (done) => {
    const io = new Server(0);

    let authenticated = false;

    io.use((socket, next) => {
      setTimeout(() => {
        authenticated = true;
        next();
      }, 300);
    });

    const socket = createClient(io);
    socket.on("connect", () => {
      expect(authenticated).to.be(true);

      success(done, io, socket);
    });
  });

  it("should be ignored if socket gets closed", (done) => {
    const io = new Server(0);

    let socket;
    io.use((s, next) => {
      socket.io.engine.close();
      s.client.conn.on("close", () => {
        process.nextTick(next);
        setTimeout(() => {
          success(done, io, socket);
        }, 50);
      });
    });

    socket = createClient(io);
    io.on("connection", (socket) => {
      done(new Error("should not fire"));
    });
  });

  it("should call functions in expected order", (done) => {
    const io = new Server(0);

    const result: number[] = [];

    io.use(() => {
      done(new Error("should not fire"));
    });
    io.of("/chat").use((socket, next) => {
      result.push(1);
      setTimeout(next, 50);
    });
    io.of("/chat").use((socket, next) => {
      result.push(2);
      setTimeout(next, 50);
    });
    io.of("/chat").use((socket, next) => {
      result.push(3);
      setTimeout(next, 50);
    });

    const chat = createClient(io, "/chat");
    chat.on("connect", () => {
      expect(result).to.eql([1, 2, 3]);

      success(done, io, chat);
    });
  });

  it("should disable the merge of handshake packets", (done) => {
    const io = new Server(0);

    io.use((socket, next) => {
      next();
    });

    const socket = createClient(io);
    socket.on("connect", successFn(done, io, socket));
  });

  it("should work with a custom namespace", (done) => {
    const io = new Server(0);
    const socket1 = createClient(io, "/");
    const socket2 = createClient(io, "/chat");

    const partialDone = createPartialDone(
      2,
      successFn(done, io, socket1, socket2),
    );

    io.of("/chat").use((socket, next) => {
      next();
    });

    socket1.on("connect", partialDone);
    socket2.on("connect", partialDone);
  });

  it("should only set `connected` to true after the middleware execution", (done) => {
    const io = new Server(0);
    const clientSocket = createClient(io, "/");

    io.use((socket, next) => {
      expect(socket.connected).to.be(false);
      expect(socket.disconnected).to.be(true);

      expect(io.of("/").sockets.size).to.eql(0);
      // @ts-expect-error
      expect(io.of("/")._preConnectSockets.size).to.eql(1);

      next();
    });

    io.on("connection", (socket) => {
      expect(socket.connected).to.be(true);
      expect(socket.disconnected).to.be(false);

      expect(io.of("/").sockets.size).to.eql(1);
      // @ts-expect-error
      expect(io.of("/")._preConnectSockets.size).to.eql(0);

      success(done, io, clientSocket);
    });
  });
});
