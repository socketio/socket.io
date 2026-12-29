import debugModule from "debug";
import { STATUS_CODES } from "http";
import { EventEmitter } from "events";
import { AttachOptions, BaseServer, Server } from "./server";
import { HttpRequest, HttpResponse, TemplatedApp } from "uWebSockets.js";
import transports from "./transports-uws";
import { EngineRequest } from "./transport";
import { objectFromEntries } from "./utils/objectFromEntries";

const debug = debugModule("engine:uws");

export interface uOptions {
  /**
   * What permessage-deflate compression to use. uWS.DISABLED, uWS.SHARED_COMPRESSOR or any of the uWS.DEDICATED_COMPRESSOR_xxxKB.
   * @default uWS.DISABLED
   */
  compression?: number;
  /**
   * Maximum amount of seconds that may pass without sending or getting a message. Connection is closed if this timeout passes. Resolution (granularity) for timeouts are typically 4 seconds, rounded to closest. Disable by using 0.
   * @default 120
   */
  idleTimeout?: number;
  /**
   * Maximum length of allowed backpressure per socket when publishing or sending messages. Slow receivers with too high backpressure will be skipped until they catch up or timeout.
   * @default 1024 * 1024
   */
  maxBackpressure?: number;
}

/**
 * An Engine.IO server based on the `uWebSockets.js` package.
 */
// TODO export it into its own package
export class uServer extends BaseServer {
  protected init() {}
  protected cleanup() {}

  /**
   * Prepares a request by processing the query string.
   *
   * @private
   */
  private prepare(req: HttpRequest & EngineRequest, res: HttpResponse) {
    req.method = req.getMethod().toUpperCase();
    req.url = req.getUrl();

    const params = new URLSearchParams(req.getQuery());
    req._query = objectFromEntries(params.entries());

    req.headers = {};
    req.forEach((key, value) => {
      req.headers[key] = value;
    });

    // @ts-expect-error
    req.connection = {
      remoteAddress: Buffer.from(res.getRemoteAddressAsText()).toString(),
    };

    res.onAborted(() => {
      debug("response has been aborted");
    });
  }

  protected createTransport(transportName: string, req: EngineRequest) {
    return new transports[transportName](req, {
      perMessageDeflate: this.opts.perMessageDeflate,
      maxHttpBufferSize: this.opts.maxHttpBufferSize,
      maxBufferedChunks: this.opts.maxBufferedChunks,
      httpCompression: this.opts.httpCompression,
      httpRequestBodyTimeout: this.opts.httpRequestBodyTimeout,
    });
  }

  /**
   * Attach the engine to a µWebSockets.js server
   * @param app
   * @param options
   */
  public attach(
    app /* : TemplatedApp */,
    options: AttachOptions & uOptions = {},
  ) {
    const path = this._computePath(options);
    (app as TemplatedApp)
      .any(path, this.handleRequest.bind(this))
      //
      .ws<{ transport: any; response?: ResponseWrapper }>(path, {
        compression: options.compression,
        idleTimeout: options.idleTimeout,
        maxBackpressure: options.maxBackpressure,
        maxPayloadLength: this.opts.maxHttpBufferSize,
        upgrade: this.handleUpgrade.bind(this),
        open: (ws) => {
          const transport = ws.getUserData().transport;
          transport.socket = ws;
          transport.writable = true;
          transport.emit("ready");
        },
        message: (ws, message, isBinary) => {
          ws.getUserData().transport.onData(
            isBinary ? message.slice() : Buffer.from(message).toString(),
          );
        },
        close: (ws, code, message) => {
          const { transport, response } = ws.getUserData();
          transport.onClose(code, message);
          response?.emit("close");
        },
      });
  }

  override _applyMiddlewares(
    req: any,
    res: any,
    callback: (err?: any) => void,
  ): void {
    if (this.middlewares.length === 0) {
      return callback();
    }

    // needed to buffer headers until the status is computed
    req.res = new ResponseWrapper(res);

    super._applyMiddlewares(req, req.res, (err) => {
      // some middlewares (like express-session) wait for the writeHead() call to flush their headers
      // see https://github.com/expressjs/session/blob/1010fadc2f071ddf2add94235d72224cf65159c6/index.js#L220-L244
      req.res.writeHead();

      callback(err);
    });
  }

  private handleRequest(
    res: HttpResponse,
    req: HttpRequest & { res: any; _query: any },
  ) {
    debug('handling "%s" http request "%s"', req.getMethod(), req.getUrl());
    this.prepare(req as unknown as HttpRequest & EngineRequest, res);

    req.res = res;

    const callback = (errorCode, errorContext) => {
      if (errorCode !== undefined) {
        this.emit("connection_error", {
          req,
          code: errorCode,
          message: Server.errorMessages[errorCode],
          context: errorContext,
        });
        this.abortRequest(req.res, errorCode, errorContext);
        return;
      }

      if (req._query.sid) {
        debug("setting new request for existing client");
        // @ts-ignore
        this.clients[req._query.sid].transport.onRequest(req);
      } else {
        const closeConnection = (errorCode, errorContext) =>
          this.abortRequest(res, errorCode, errorContext);
        this.handshake(
          req._query.transport,
          req as unknown as EngineRequest,
          closeConnection,
        );
      }
    };

    this._applyMiddlewares(req, res, (err) => {
      if (err) {
        callback(Server.errors.BAD_REQUEST, { name: "MIDDLEWARE_FAILURE" });
      } else {
        this.verify(
          req as unknown as HttpRequest & EngineRequest,
          false,
          callback,
        );
      }
    });
  }

  private handleUpgrade(
    res: HttpResponse,
    req: HttpRequest & { res: any; _query: any },
    context,
  ) {
    debug("on upgrade");

    this.prepare(req as unknown as HttpRequest & EngineRequest, res);

    req.res = res;

    // the uWS.HttpRequest object cannot be accessed once the handler has returned (e.g. with an asynchronous middleware or allowRequest() function)
    const secWebSocketKey = req.getHeader("sec-websocket-key");
    const secWebSocketProtocol = req.getHeader("sec-websocket-protocol");
    const secWebSocketExtensions = req.getHeader("sec-websocket-extensions");

    const callback = async (errorCode, errorContext) => {
      if (errorCode !== undefined) {
        this.emit("connection_error", {
          req,
          code: errorCode,
          message: Server.errorMessages[errorCode],
          context: errorContext,
        });
        this.abortRequest(res, errorCode, errorContext);
        return;
      }

      const id = req._query.sid;
      let transport;

      if (id) {
        const client = this.clients[id];
        if (!client) {
          debug("upgrade attempt for closed client");
          return res.close();
        } else if (client.upgrading) {
          debug("transport has already been trying to upgrade");
          return res.close();
        } else if (client.upgraded) {
          debug("transport had already been upgraded");
          return res.close();
        } else {
          debug("upgrading existing transport");
          transport = this.createTransport(
            req._query.transport,
            req as unknown as EngineRequest,
          );
          client._maybeUpgrade(transport);
        }
      } else {
        transport = await this.handshake(
          req._query.transport,
          req as unknown as EngineRequest,
          (errorCode, errorContext) =>
            this.abortRequest(res, errorCode, errorContext),
        );
        if (!transport) {
          return;
        }
      }

      // emit headers events for WebSocket upgrades
      const additionalHeaders = {};
      const isInitialRequest = !id;

      if (isInitialRequest) {
        this.emit("initial_headers", additionalHeaders, req);
      }

      this.emit("headers", additionalHeaders, req);

      try {
        res.cork(() => {
          // calling writeStatus() triggers the flushing of any header added in a middleware
          req.res.writeStatus("101 Switching Protocols");

          Object.keys(additionalHeaders).forEach((key) => {
            req.res.writeHeader(key, additionalHeaders[key]);
          });

          res.upgrade(
            {
              transport,
              // only set when middlewares are registered (see _applyMiddlewares); used to emit "close" on the
              // response object once the WebSocket connection actually closes (see the `close` handler below) —
              // unlike the plain Node.js HTTP server, UWS does not expose a persistent socket to listen on here
              response:
                req.res instanceof ResponseWrapper ? req.res : undefined,
            },
            secWebSocketKey,
            secWebSocketProtocol,
            secWebSocketExtensions,
            context,
          );
        });
      } catch (err) {
        // the client may have gone away while the request was handled asynchronously (e.g. by a middleware), in
        // which case uWS throws when accessing the response
        debug("upgrade failed: %s", err);
        this.emit("connection_error", {
          req,
          code: Server.errors.BAD_REQUEST,
          message: Server.errorMessages[Server.errors.BAD_REQUEST],
          context: {
            name: "UPGRADE_FAILURE",
            error: err,
          },
        });
        // discard the transport, so that the session (if any) is properly cleaned up
        transport.close();
      }
    };

    // the response might also be accessed after the client went away when the request is rejected, so the returned
    // promise must not be left unhandled
    const safeCallback = (errorCode, errorContext) => {
      callback(errorCode, errorContext).catch((err) => {
        debug("error while handling the upgrade request: %s", err);
      });
    };

    this._applyMiddlewares(req, res, (err) => {
      if (err) {
        safeCallback(Server.errors.BAD_REQUEST, { name: "MIDDLEWARE_FAILURE" });
      } else {
        this.verify(req as unknown as EngineRequest, true, safeCallback);
      }
    });
  }

  private abortRequest(
    res: HttpResponse | ResponseWrapper,
    errorCode: number,
    errorContext?: { message?: string },
  ) {
    // a middleware may have already committed the response before failing
    if (res instanceof ResponseWrapper && res.headersSent) {
      debug("response headers already sent, skipping error response");
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    const statusCode =
      errorCode === Server.errors.FORBIDDEN
        ? "403 Forbidden"
        : "400 Bad Request";
    const message =
      errorContext && errorContext.message
        ? errorContext.message
        : Server.errorMessages[errorCode];

    res.writeStatus(statusCode);
    res.writeHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        code: errorCode,
        message,
      }),
    );
  }
}

class ResponseWrapper extends EventEmitter {
  private statusWritten: boolean = false;
  private ended = false;
  private headers = [];
  private isAborted = false;

  constructor(readonly res: HttpResponse) {
    super();
    // some middlewares (like pino-http) rely on the "close" event to know when the response is done, which
    // uWebSockets.js does not expose directly — mirrors WebSocketResponse in server.ts
    res.onAborted(() => {
      // Any attempt to use the UWS response object after abort will throw!
      this.isAborted = true;
      this.emit("close");
    });
  }

  public get headersSent() {
    return this.statusWritten || this.ended;
  }

  public get writableEnded() {
    return this.ended;
  }

  public set statusCode(status: number) {
    if (!status) {
      return;
    }
    const reason = STATUS_CODES[status] || "Unknown";
    this.writeStatus(`${status} ${reason}`);
  }

  public writeHead(status?: number, headers?: any, maybeHeaders?: any) {
    if (typeof status === "number") {
      this.statusCode = status;
    }

    const headerFields =
      headers !== null && typeof headers === "object" ? headers : maybeHeaders;
    if (
      !headerFields ||
      typeof headerFields !== "object" ||
      Array.isArray(headerFields)
    ) {
      return;
    }
    Object.keys(headerFields).forEach((key) => {
      this.setHeader(key, headerFields[key]);
    });
  }

  public setHeader(key, value) {
    if (Array.isArray(value)) {
      value.forEach((val) => {
        this.writeHeader(key, val);
      });
    } else {
      this.writeHeader(key, value);
    }
  }

  public removeHeader() {
    // FIXME: not implemented
  }

  // needed by vary: https://github.com/jshttp/vary/blob/5d725d059b3871025cf753e9dfa08924d0bcfa8f/index.js#L134
  public getHeader() {}

  public writeStatus(status: string) {
    if (this.isAborted) return;

    this.res.writeStatus(status);
    this.statusWritten = true;
    this.writeBufferedHeaders();
    return this;
  }

  public writeHeader(key: string, value: string) {
    if (this.isAborted) return;

    if (key === "Content-Length") {
      // the content length is automatically added by uWebSockets.js
      return;
    }
    if (this.statusWritten) {
      this.res.writeHeader(key, value);
    } else {
      this.headers.push([key, value]);
    }
  }

  private writeBufferedHeaders() {
    this.headers.forEach(([key, value]) => {
      this.res.writeHeader(key, value);
    });
  }

  public end(data?) {
    if (this.isAborted || this.ended) return;

    this.ended = true;
    this.emit("finish");
    this.res.cork(() => {
      if (!this.statusWritten) {
        // status will be inferred as "200 OK"
        this.writeBufferedHeaders();
      }
      if (data === undefined) {
        this.res.end();
      } else {
        this.res.end(data);
      }
    });
  }

  public onData(fn) {
    if (this.isAborted) return;

    this.res.onData(fn);
  }

  public onAborted(fn) {
    // kept for backward compatibility; the actual UWS-level abort handler is registered once in the
    // constructor (UWS only supports a single onAborted() callback per response), so this now just
    // subscribes to the "close" event it emits
    this.on("close", fn);
  }

  public cork(fn) {
    if (this.isAborted) return;

    this.res.cork(fn);
  }
}
