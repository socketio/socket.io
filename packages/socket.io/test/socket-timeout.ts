import { Server } from "..";
import { createClient, success } from "./support/util";
import expect from "expect.js";

describe("timeout", () => {
  it("should timeout if the client does not acknowledge the event", (done) => {
    const io = new Server(0);
    const client = createClient(io, "/");

    io.on("connection", (socket) => {
      socket.timeout(50).emit("unknown", (err) => {
        expect(err).to.be.an(Error);
        success(done, io, client);
      });
    });
  });

  it("should timeout if the client does not acknowledge the event in time", (done) => {
    const io = new Server(0);
    const client = createClient(io, "/");

    client.on("echo", (arg, cb) => {
      cb(arg);
    });

    let count = 0;

    io.on("connection", (socket) => {
      socket.timeout(0).emit("echo", 42, (err) => {
        expect(err).to.be.an(Error);
        count++;
      });
    });

    setTimeout(() => {
      expect(count).to.eql(1);
      success(done, io, client);
    }, 200);
  });

  it("should not timeout if the client does acknowledge the event", (done) => {
    const io = new Server(0);
    const client = createClient(io, "/");

    client.on("echo", (arg, cb) => {
      cb(arg);
    });

    io.on("connection", (socket) => {
      socket.timeout(50).emit("echo", 42, (err, value) => {
        expect(err).to.be(null);
        expect(value).to.be(42);
        success(done, io, client);
      });
    });
  });

  it("should timeout if the client does not acknowledge the event (promise)", (done) => {
    const io = new Server(0);
    const client = createClient(io, "/");

    io.on("connection", async (socket) => {
      try {
        await socket.timeout(50).emitWithAck("unknown");
        expect().fail();
      } catch (err) {
        expect(err).to.be.an(Error);
        success(done, io, client);
      }
    });
  });

  it("should not timeout if the client does acknowledge the event (promise)", (done) => {
    const io = new Server(0);
    const client = createClient(io, "/");

    client.on("echo", (arg, cb) => {
      cb(arg);
    });

    io.on("connection", async (socket) => {
      const value = await socket.timeout(50).emitWithAck("echo", 42);
      expect(value).to.be(42);
      success(done, io, client);
    });
  });

  it("should only clean up acknowledgement callbacks of the targeted room on timeout", (done) => {
    const io = new Server(0);
    const clients = [
      createClient(io, "/"),
      createClient(io, "/"),
      createClient(io, "/"),
    ];

    clients[0].on("echo", (arg, cb) => {
      cb(arg);
    });

    let connected = 0;
    clients.forEach((client) => {
      client.on("connect", async () => {
        if (++connected < clients.length) {
          return;
        }

        const serverSockets = clients.map((c) =>
          io.sockets.sockets.get(c.id),
        );
        await serverSockets[0].join("room1");
        await serverSockets[1].join("room1");

        let ackDeletes = 0;
        const originalDelete = serverSockets[2].acks.delete.bind(
          serverSockets[2].acks,
        );
        (serverSockets[2].acks as any).delete = (...args: any[]) => {
          ackDeletes++;
          return originalDelete(...args);
        };

        io.to("room1")
          .timeout(50)
          .emit("echo", 42, (err, responses) => {
            expect(err).to.be.an(Error);
            expect(responses).to.eql([42]);
            expect(serverSockets[0].acks.size).to.eql(0);
            expect(serverSockets[1].acks.size).to.eql(0);
            expect(ackDeletes).to.eql(0);
            success(done, io, ...clients);
          });
      });
    });
  });
});
