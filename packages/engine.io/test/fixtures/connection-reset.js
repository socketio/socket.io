const { listen } = require("../common");
const net = require("node:net");

const engine = listen((port) => {
  const socketWithInvalidPath = net.connect(port, () => {
    socketWithInvalidPath.write(
      "GET / HTTP/1.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    );
    setTimeout(() => socketWithInvalidPath.resetAndDestroy(), 10);
  });

  const socketWithValidPath = net.connect(port, () => {
    socketWithValidPath.write(
      "GET /engine.io/ HTTP/1.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    );
    setTimeout(() => socketWithValidPath.resetAndDestroy(), 10);
  });
});

engine.use((req, res, next) => {
  setTimeout(() => next(), 100);
});

setTimeout(() => {
  engine.httpServer.close();
  engine.close();
}, 200);
