// OrderHub: a single Durable Object acting as a WebSocket pub/sub hub,
// using the WebSocket Hibernation API so idle sockets cost nothing.
//
// - Owner dashboard connects:   /ws?role=owner            (tag: "owner")
// - Customer status page:      /ws?role=customer&orderId= (tag: "order:<id>")
// - The Worker POSTs events to /broadcast on this DO; we fan out by tag.

export class OrderHub implements DurableObject {
  private ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      const role = url.searchParams.get("role");
      const orderId = url.searchParams.get("orderId");
      let tag: string;
      if (role === "owner") {
        tag = "owner";
      } else if (role === "customer" && orderId) {
        tag = `order:${orderId}`;
      } else {
        return new Response("Bad websocket params", { status: 400 });
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      // Hibernation API: the runtime holds the socket; we get woken on events.
      this.ctx.acceptWebSocket(server, [tag]);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST" && url.pathname === "/broadcast") {
      const event = (await request.json()) as { orderId?: string; [k: string]: unknown };
      const msg = JSON.stringify(event);
      // Every event goes to all connected owner dashboards.
      for (const ws of this.ctx.getWebSockets("owner")) {
        try {
          ws.send(msg);
        } catch {
          /* socket already gone */
        }
      }
      // And to the customer(s) watching this specific order.
      if (event.orderId) {
        for (const ws of this.ctx.getWebSockets(`order:${event.orderId}`)) {
          try {
            ws.send(msg);
          } catch {
            /* socket already gone */
          }
        }
      }
      return Response.json({ ok: true });
    }

    return new Response("Not found", { status: 404 });
  }

  // Hibernation event handlers.
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Lightweight app-level keepalive: reply to pings so clients can detect
    // dead connections and reconnect.
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {
        /* ignore */
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }

  async webSocketError(): Promise<void> {
    /* nothing to clean up; hibernation API tracks sockets for us */
  }
}
