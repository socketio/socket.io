const path = require("node:path");
const { execFile } = require("node:child_process");
const { Socket } = require("../");
const { repeat } = require("./util");
const expect = require("expect.js");
const { parse } = require("../build/cjs/globals.node.js");
const { CookieJar } = require("../build/cjs/globals.node.js");

describe("node.js", () => {
  describe("autoRef option", () => {
    const runFixture = (filename, done) =>
      execFile(
        process.execPath,
        [path.join(__dirname, "fixtures", filename)],
        done,
      );

    it("should stop once the timer is triggered", (done) => {
      runFixture("unref.js", done);
    });

    it("should stop once the timer is triggered (polling)", (done) => {
      runFixture("unref-polling-only.js", done);
    });

    it("should stop once the timer is triggered (websocket)", (done) => {
      runFixture("unref-websocket-only.js", done);
    });

    it("should not stop with autoUnref set to false", (done) => {
      let isComplete = false;

      const child = runFixture("no-unref.js", () => {
        if (!isComplete) {
          done(new Error("should not happen"));
        }
      });
      setTimeout(() => {
        isComplete = true;
        child.kill();
        done();
      }, 100);
    });
  });

  it("should merge binary packets according to maxPayload value", (done) => {
    const socket = new Socket({ transports: ["polling"] });
    socket.on("open", () => {
      socket.send(Buffer.allocUnsafe(72));
      socket.send(Buffer.allocUnsafe(20));
      socket.send(repeat("a", 20));
      socket.send(Buffer.allocUnsafe(20));
      socket.send(Buffer.allocUnsafe(72));

      let count = 0;
      socket.on("message", () => {
        count++;
        if (count === 5) {
          socket.close();
          done();
        }
      });
    });
  });

  it("should send cookies with withCredentials: true", (done) => {
    const socket = new Socket("http://localhost:3000", {
      transports: ["polling"],
      withCredentials: true,
    });

    socket.on("open", () => {
      setTimeout(() => {
        socket.send("sendHeaders");
      }, 10);
    });

    socket.on("message", (data) => {
      if (data === "hi") {
        return;
      }
      const headers = JSON.parse(data);
      expect(headers.cookie).to.eql("1=1; 2=2");

      socket.close();
      done();
    });
  });

  it("should not send cookies with withCredentials: false", (done) => {
    const socket = new Socket("http://localhost:3000", {
      transports: ["polling"],
      withCredentials: false,
    });

    socket.on("open", () => {
      socket.send("sendHeaders");
    });

    socket.on("message", (data) => {
      if (data === "hi") {
        return;
      }
      const headers = JSON.parse(data);
      expect(headers.cookie).to.eql(undefined);

      socket.close();
      done();
    });
  });

  it("should not modify the extraHeaders option with withCredentials: true", (done) => {
    const extraHeaders = { foo: "bar" };
    const socket = new Socket("http://localhost:3000", {
      withCredentials: true,
      extraHeaders,
    });

    socket.on("upgrade", () => {
      expect(extraHeaders).to.eql({ foo: "bar" });

      socket.close();
      done();
    });
  });

  describe("aborted upgrade probe", () => {
    const { createServer } = require("node:http");
    const { WebSocketServer } = require("ws");

    function createFakeUpgradeServer(options = {}) {
      let heldPoll = null;
      let heldPost = null;
      let pollCount = 0;
      let postBodies = [];
      let overlapError = null;
      let onPollCb = null;
      let onPostCb = null;

      const httpServer = createServer((req, res) => {
        if (req.method === "POST") {
          let body = "";
          req.on("data", (chunk) => (body += chunk));
          req.on("end", () => {
            postBodies.push(body);
            if (options.holdPost && !heldPost) {
              heldPost = () => {
                res.end("ok");
                heldPost = null;
              };
              onPostCb?.(body);
              return;
            }
            res.end("ok");
            onPostCb?.(body);
          });
          return;
        }

        const url = new URL(req.url, "http://localhost");
        if (!url.searchParams.has("sid")) {
          res.end(
            `0${JSON.stringify({
              sid: "test-sid",
              upgrades: ["websocket"],
              pingInterval: options.pingInterval ?? 300,
              pingTimeout: options.pingTimeout ?? 300,
              maxPayload: 1000000,
            })}`,
          );
          return;
        }

        if (heldPoll) {
          overlapError = new Error("overlapping polling GET requests");
          res.writeHead(400);
          res.end();
          return;
        }

        pollCount++;
        heldPoll = res;
        onPollCb?.(pollCount);
      });

      const wss = new WebSocketServer({ server: httpServer });
      wss.on("connection", (ws) => {
        ws.on("message", (data) => {
          if (data.toString() !== "2probe") return;
          ws.send("3probe");
          if (options.onProbePong) {
            options.onProbePong(ws);
          } else {
            setTimeout(() => {
              if (options.cleanClose) {
                ws.close(1000);
              } else {
                ws.terminate();
              }
            }, options.closeDelay ?? 20);
          }
        });
      });

      return {
        httpServer,
        wss,
        get pollCount() {
          return pollCount;
        },
        get postBodies() {
          return postBodies;
        },
        get overlapError() {
          return overlapError;
        },
        set onPoll(fn) {
          onPollCb = fn;
        },
        set onPost(fn) {
          onPostCb = fn;
        },
        flushPoll(payload) {
          if (heldPoll) {
            const res = heldPoll;
            heldPoll = null;
            res.end(payload);
          }
        },
        flushPost() {
          if (heldPost) {
            heldPost();
          }
        },
        close(cb) {
          if (heldPoll) {
            heldPoll.end("6");
            heldPoll = null;
          }
          if (heldPost) {
            heldPost();
          }
          for (const client of wss.clients) {
            client.terminate();
          }
          wss.close(() => {
            httpServer.close(cb);
            httpServer.closeAllConnections?.();
          });
        },
      };
    }

    it("should resume polling and flush when the probe terminates during pause", (done) => {
      const server = createFakeUpgradeServer();
      let finished = false;
      let socket;

      const finish = (err) => {
        if (finished) return;
        finished = true;
        socket?.close();
        server.close(() => done(err));
      };

      server.httpServer.listen(0, () => {
        const { port } = server.httpServer.address();
        socket = new Socket(`http://localhost:${port}`);

        socket.on("close", (reason) => {
          if (!finished) {
            finish(new Error(`unexpected socket close: ${reason}`));
          }
        });

        socket.on("upgradeError", () => {
          try {
            expect(socket.upgrading).to.be(false);
          } catch (err) {
            return finish(err);
          }
          socket.send("hello");
        });

        let gotHello = false;
        let gotPong = false;

        server.onPost = (body) => {
          if (server.overlapError) return finish(server.overlapError);

          if (body.includes("4hello")) {
            gotHello = true;
            // End the held poll with a ping to verify polling resumes and pong is sent
            server.flushPoll("2");
          } else if (body.includes("3")) {
            gotPong = true;
            if (gotHello && server.pollCount >= 2) {
              try {
                expect(socket.readyState).to.be("open");
                expect(socket.upgrading).to.be(false);
                expect(socket.transport.name).to.be("polling");
                finish();
              } catch (err) {
                finish(err);
              }
            }
          }
        };

        server.onPoll = (count) => {
          if (server.overlapError) return finish(server.overlapError);

          if (count >= 2 && gotHello && gotPong) {
            try {
              expect(socket.readyState).to.be("open");
              expect(socket.upgrading).to.be(false);
              expect(socket.transport.name).to.be("polling");
              finish();
            } catch (err) {
              finish(err);
            }
          }
        };
      });
    });

    it("should resume polling when the probe closes cleanly during pause", (done) => {
      const server = createFakeUpgradeServer({ cleanClose: true });
      let finished = false;
      let socket;

      const finish = (err) => {
        if (finished) return;
        finished = true;
        socket?.close();
        server.close(() => done(err));
      };

      server.httpServer.listen(0, () => {
        const { port } = server.httpServer.address();
        socket = new Socket(`http://localhost:${port}`);

        socket.on("close", (reason) => {
          if (!finished) {
            finish(new Error(`unexpected socket close: ${reason}`));
          }
        });

        socket.on("upgradeError", () => {
          socket.send("after-clean-close");
        });

        server.onPost = (body) => {
          if (server.overlapError) return finish(server.overlapError);
          if (body.includes("4after-clean-close")) {
            finish();
          }
        };
      });
    });

    it("should restart polling when the probe fails after pollComplete while write is still pending", (done) => {
      let probeWs = null;
      const server = createFakeUpgradeServer({
        holdPost: true,
        pingInterval: 1000,
        pingTimeout: 1000,
        onProbePong: (ws) => {
          probeWs = ws;
        },
      });
      let finished = false;
      let socket;

      const finish = (err) => {
        if (finished) return;
        finished = true;
        socket?.close();
        server.close(() => done(err));
      };

      server.httpServer.listen(0, () => {
        const { port } = server.httpServer.address();
        socket = new Socket(`http://localhost:${port}`);

        socket.on("open", () => {
          // Trigger an in-flight POST that the server holds open
          socket.send("in-flight");
        });

        socket.on("upgrading", () => {
          // Buffer a packet while upgrading
          socket.send("queued-during-upgrade");

          // Complete the held GET after transport.pause() is called, while the POST is still pending:
          // polling enters "pausing" waiting on both pollComplete and drain.
          // After pollComplete fires, _polling becomes false and readyState stays "pausing".
          setImmediate(() => {
            socket.transport.once("pollComplete", () => {
              probeWs.terminate();
            });
            server.flushPoll("6");
          });
        });

        let restartedPoll = false;
        let receivedQueued = false;

        server.onPoll = (count) => {
          if (server.overlapError) return finish(server.overlapError);
          if (count === 2) {
            restartedPoll = true;
            // Now let the held in-flight POST finish so the queued packet can flush
            server.flushPost();
          }
        };

        server.onPost = (body) => {
          if (server.overlapError) return finish(server.overlapError);
          if (body.includes("4queued-during-upgrade")) {
            receivedQueued = true;
            if (restartedPoll && receivedQueued) {
              finish();
            }
          }
        };
      });
    });

    it("should flush buffered packets and close when close() is deferred and probe fails", (done) => {
      const server = createFakeUpgradeServer({
        pingInterval: 1000,
        pingTimeout: 1000,
      });
      let finished = false;
      let socket;

      const finish = (err) => {
        if (finished) return;
        finished = true;
        server.close(() => done(err));
      };

      server.httpServer.listen(0, () => {
        const { port } = server.httpServer.address();
        socket = new Socket(`http://localhost:${port}`);

        socket.on("upgrading", () => {
          socket.send("final-msg");
          socket.close();
        });

        socket.on("close", (reason) => {
          try {
            expect(reason).to.be("forced close");
            expect(socket.upgrading).to.be(false);
            expect(socket.writeBuffer).to.have.length(0);
            expect(
              server.postBodies.some((body) => body.includes("4final-msg")),
            ).to.be(true);
            finish();
          } catch (err) {
            finish(err);
          }
        });
      });
    });

    it("should close cleanly when close() is deferred with empty buffer and probe fails", (done) => {
      const server = createFakeUpgradeServer({
        pingInterval: 1000,
        pingTimeout: 1000,
      });
      let finished = false;
      let socket;

      const finish = (err) => {
        if (finished) return;
        finished = true;
        server.close(() => done(err));
      };

      server.httpServer.listen(0, () => {
        const { port } = server.httpServer.address();
        socket = new Socket(`http://localhost:${port}`);

        socket.on("upgrading", () => {
          socket.close();
        });

        socket.on("close", (reason) => {
          try {
            expect(reason).to.be("forced close");
            expect(socket.upgrading).to.be(false);
            expect(server.overlapError).to.be(null);
            finish();
          } catch (err) {
            finish(err);
          }
        });
      });
    });

    it("should clear upgrading if the probe closes synchronously inside the upgrading listener", (done) => {
      const server = createFakeUpgradeServer({
        pingInterval: 1000,
        pingTimeout: 1000,
        onProbePong: () => {},
      });
      let finished = false;
      let socket;

      const finish = (err) => {
        if (finished) return;
        finished = true;
        socket?.close();
        server.close(() => done(err));
      };

      server.httpServer.listen(0, () => {
        const { port } = server.httpServer.address();
        socket = new Socket(`http://localhost:${port}`);

        socket.on("upgrading", (probeTransport) => {
          probeTransport.close();
        });

        socket.on("upgradeError", () => {
          try {
            expect(socket.upgrading).to.be(false);
          } catch (err) {
            return finish(err);
          }
          socket.send("after-sync-abort");
        });

        server.onPost = (body) => {
          if (server.overlapError) return finish(server.overlapError);
          if (body.includes("4after-sync-abort")) {
            finish();
          }
        };
      });
    });
  });
});

describe("cookie parsing", () => {
  it("should parse a simple set-cookie header", () => {
    const cookieStr = "foo=bar";

    expect(parse(cookieStr)).to.eql({
      name: "foo",
      value: "bar",
    });
  });

  it("should parse a complex set-cookie header", () => {
    const cookieStr =
      "foo=bar; Max-Age=1000; Domain=.example.com; Path=/; Expires=Tue, 01 Jul 2025 10:01:11 GMT; HttpOnly; Secure; SameSite=strict";

    const cookie = parse(cookieStr);
    const expected = Date.now() + 1000 * 1000;
    expect(cookie.name).to.eql("foo");
    expect(cookie.value).to.eql("bar");
    // Max-Age takes precedence over Expires (RFC 6265, section 5.3)
    expect(cookie.expires.getTime()).to.be.within(
      expected - 1000,
      expected + 1000,
    );
  });

  it("should give Max-Age precedence when it appears before Expires", () => {
    const cookie = parse(
      "foo=bar; Max-Age=1000; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
    const expected = Date.now() + 1000 * 1000;
    expect(cookie.name).to.eql("foo");
    expect(cookie.value).to.eql("bar");
    expect(cookie.expires.getTime()).to.be.within(
      expected - 1000,
      expected + 1000,
    );
  });

  it("should give Max-Age precedence when it appears after Expires", () => {
    const cookie = parse(
      "foo=bar; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=1000",
    );
    const expected = Date.now() + 1000 * 1000;
    expect(cookie.name).to.eql("foo");
    expect(cookie.value).to.eql("bar");
    expect(cookie.expires.getTime()).to.be.within(
      expected - 1000,
      expected + 1000,
    );
  });

  it("should honor Expires when Max-Age is absent", () => {
    const expires = "Fri, 01 Jan 2100 00:00:00 GMT";
    expect(parse(`foo=bar; Expires=${expires}`)).to.eql({
      name: "foo",
      value: "bar",
      expires: new Date(expires),
    });
  });

  it("should parse a weird but valid cookie", () => {
    const cookieStr =
      "foo=bar=bar&foo=foo&John=Doe&Doe=John; Domain=.example.com; Path=/; HttpOnly; Secure";

    expect(parse(cookieStr)).to.eql({
      name: "foo",
      value: "bar=bar&foo=foo&John=Doe&Doe=John",
    });
  });
});

describe("cookie expiry", () => {
  // RFC 6265, section 5.2.2: "If delta-seconds is less than or equal to zero (0), let expiry-time
  // be the earliest representable date and time."
  it("should treat Max-Age=0 as an expired cookie", () => {
    const jar = new CookieJar();
    jar.parseCookies(["foo=bar; Max-Age=0"]);

    expect([...jar.cookies]).to.eql([]);
  });

  it("should treat a negative Max-Age as an expired cookie", () => {
    const jar = new CookieJar();
    jar.parseCookies(["foo=bar; Max-Age=-1"]);

    expect([...jar.cookies]).to.eql([]);
  });

  it("should not keep a cookie whose Max-Age cannot be parsed", () => {
    // a malformed attribute must not turn a deletion request into a session cookie
    const jar = new CookieJar();
    jar.parseCookies(["foo=bar; Max-Age=abc"]);

    expect([...jar.cookies]).to.eql([]);
  });

  it("should not keep a cookie whose Expires date cannot be parsed", () => {
    const jar = new CookieJar();
    jar.parseCookies(["foo=bar; Expires=not-a-date"]);

    expect([...jar.cookies]).to.eql([]);
  });

  // RFC 6265, section 5.2: attribute names are matched case-insensitively
  it("should match the Expires and Max-Age attributes case-insensitively", () => {
    const jar = new CookieJar();
    jar.parseCookies([
      "foo=bar; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/",
      "bar=baz; max-age=0",
      "baz=qux; MAX-AGE=0",
    ]);

    expect([...jar.cookies]).to.eql([]);
  });

  it("should keep a cookie with a Max-Age in the future", () => {
    const jar = new CookieJar();
    jar.parseCookies(["foo=bar; Max-Age=1000"]);

    expect([...jar.cookies].map(([name]) => name)).to.eql(["foo"]);
  });

  it("should delete a cookie when Max-Age=0 even if Expires is in the future", () => {
    const jar = new CookieJar();
    jar.parseCookies([
      "foo=bar; Max-Age=0; Expires=Fri, 01 Jan 2100 00:00:00 GMT",
    ]);

    expect([...jar.cookies]).to.eql([]);
  });
});
