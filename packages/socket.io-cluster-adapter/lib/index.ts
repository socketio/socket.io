import cluster from "node:cluster";
import {
  ClusterAdapterWithHeartbeat,
  ClusterAdapterOptions,
  ClusterMessage,
  ServerId,
  ClusterResponse,
  MessageType,
} from "socket.io-adapter";
import debugModule from "debug";

const debug = debugModule("socket.io-cluster-adapter");
const MESSAGE_SOURCE = "_sio_adapter";
const hasOwnProperty = Object.prototype.hasOwnProperty;

function ignoreError() {}

/**
 * Returns a function that will create a NodeClusterAdapter instance.
 *
 * @param opts - additional options
 *
 * @public
 * @see https://nodejs.org/api/cluster.html
 */
export function createAdapter(opts: Partial<ClusterAdapterOptions> = {}) {
  return function (nsp: any) {
    return new NodeClusterAdapter(nsp, opts);
  };
}

export class NodeClusterAdapter extends ClusterAdapterWithHeartbeat {
  private readonly onProcessMessage = (message: any) => {
    const isValidSource = message?.source === MESSAGE_SOURCE;
    if (!isValidSource) {
      return debug("[%s] ignore unknown source", this.uid);
    }

    // note: this check should be done in the onMessage() handler
    if (message.nsp !== this.nsp.name) {
      return debug("[%s] ignore other namespace", this.uid);
    }

    this.onMessage(message);
  };

  constructor(nsp: any, opts: ClusterAdapterOptions = {}) {
    super(nsp, opts);
    process.on("message", this.onProcessMessage);

    // until https://github.com/socketio/socket.io/commit/f3e1f5ebdf59158d0c8d1e20f8230275617fb355 is released
    this.init();
  }

  override close() {
    process.removeListener("message", this.onProcessMessage);
    super.close();
  }

  protected override doPublish(message: ClusterMessage & { source: string }) {
    message.source = MESSAGE_SOURCE;

    process.send(message, null, {}, ignoreError);

    return Promise.resolve(""); // connection state recovery is not supported
  }

  protected override doPublishResponse(
    requesterUid: ServerId,
    response: ClusterResponse & { source: string; requesterUid: string },
  ) {
    response.source = MESSAGE_SOURCE;
    response.requesterUid = requesterUid;

    process.send(response, null, {}, ignoreError);

    return Promise.resolve();
  }
}

const UIDS = Symbol("uids");

export function setupPrimary() {
  cluster.on("message", (worker, message) => {
    const isValidSource = message?.source === MESSAGE_SOURCE;
    if (!isValidSource) {
      return;
    }

    // store the requester's uids (one per namespace) so that the response can be sent specifically to them
    worker[UIDS] = worker[UIDS] || new Set();
    if (message.type === MessageType.ADAPTER_CLOSE) {
      worker[UIDS].delete(message.uid);
    } else if (message.requesterUid === undefined) {
      worker[UIDS].add(message.uid);
    } else if (!worker[UIDS].has(message.uid)) {
      // A late acknowledgement would make the other workers count a closed adapter again.
      return;
    }

    switch (message.type) {
      case MessageType.FETCH_SOCKETS_RESPONSE:
      case MessageType.SERVER_SIDE_EMIT_RESPONSE:
        const requesterUid = message.requesterUid;
        for (const workerId in cluster.workers) {
          if (
            hasOwnProperty.call(cluster.workers, workerId) &&
            cluster.workers[workerId][UIDS]?.has(requesterUid)
          ) {
            cluster.workers[workerId].send(message, null, ignoreError);
            break;
          }
        }
        break;
      default:
        const emitterIdAsString = String(worker.id);
        // emit to all workers but the requester
        for (const workerId in cluster.workers) {
          if (
            hasOwnProperty.call(cluster.workers, workerId) &&
            workerId !== emitterIdAsString
          ) {
            cluster.workers[workerId].send(message, null, ignoreError);
          }
        }
    }
  });
}
