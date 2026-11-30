import type { FastifyReply } from "fastify";
import type { SseEvent } from "@ivac/shared";

const subscribers = new Set<FastifyReply>();

export function subscribeSse(reply: FastifyReply) {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Access-Control-Allow-Origin": "*",
  });
  reply.raw.write(`data: ${JSON.stringify({ type: "clients_updated" })}\n\n`);
  subscribers.add(reply);

  const keepAlive = setInterval(() => {
    try {
      reply.raw.write(": ping\n\n");
    } catch {
      clearInterval(keepAlive);
      subscribers.delete(reply);
    }
  }, 20_000);

  reply.raw.on("close", () => {
    clearInterval(keepAlive);
    subscribers.delete(reply);
  });
}

export function broadcastSse(event: SseEvent) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const reply of subscribers) {
    try {
      reply.raw.write(payload);
    } catch {
      subscribers.delete(reply);
    }
  }
}
