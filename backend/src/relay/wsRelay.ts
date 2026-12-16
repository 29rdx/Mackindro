import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import type { AppConfig } from '../config.js';
import type { AuthClaims } from '../middleware/security.js';

const envelopeSchema = z.object({
  targetDeviceId: z.string().uuid(),
  channel: z.enum([
    'clipboard',
    'notification',
    'file_chunk',
    'screen_frame',
    'input_event',
    'unlock_request',
    'media_control',
    'call_state',
    'av_stream',
    'ping'
  ]),
  ciphertextB64: z.string().min(1).max(32 * 1024 * 1024),
  ivB64: z.string().min(12).max(64),
  nonce: z.string().min(8).max(128)
});

interface ConnectedSocket {
  ws: WebSocket;
  userId: string;
  deviceId: string;
  msgCount: number;
  windowStart: number;
}

const clientsByDevice = new Map<string, ConnectedSocket>();

export function notifyDeviceEvent(deviceId: string, event: Record<string, unknown>): void {
  const client = clientsByDevice.get(deviceId);
  if (client && client.ws.readyState === WebSocket.OPEN) {
    client.ws.send(JSON.stringify(event));
  }
}

export function attachRelayWebSocket(server: Server, db: DatabaseSync, config: AppConfig): WebSocketServer {
  const wss = new WebSocketServer({
    server,
    path: '/ws/relay',
    maxPayload: 32 * 1024 * 1024
  });

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url ?? '', 'http://localhost');
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : url.searchParams.get('token');
      const deviceId = url.searchParams.get('deviceId');

      if (!token || !deviceId || !z.string().uuid().safeParse(deviceId).success) {
        ws.close(4001, 'Missing or invalid authentication');
        return;
      }

      const claims = jwt.verify(token, config.jwtAccessSecret, {
        algorithms: ['HS256'],
        issuer: 'mackindro-api',
        audience: 'mackindro-client'
      }) as AuthClaims;

      const device = db
        .prepare(`SELECT id, user_id FROM devices WHERE id = ? AND user_id = ?`)
        .get(deviceId, claims.sub) as { id: string; user_id: string } | undefined;

      if (!device) {
        ws.close(4003, 'Device ownership verification failed');
        return;
      }

      const client: ConnectedSocket = {
        ws,
        userId: claims.sub,
        deviceId,
        msgCount: 0,
        windowStart: Date.now()
      };
      clientsByDevice.set(deviceId, client);

      ws.on('message', (raw) => {
        const now = Date.now();
        if (now - client.windowStart > 10_000) {
          client.windowStart = now;
          client.msgCount = 0;
        }
        client.msgCount += 1;
        if (client.msgCount > 600) {
          ws.close(4029, 'WebSocket rate limit exceeded');
          return;
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(raw.toString('utf8'));
        } catch {
          ws.send(JSON.stringify({ error: 'Malformed JSON envelope' }));
          return;
        }

        const parsed = envelopeSchema.safeParse(parsedJson);
        if (!parsed.success) {
          ws.send(JSON.stringify({ error: 'Invalid E2EE envelope' }));
          return;
        }

        const { targetDeviceId } = parsed.data;
        // Verify devices are linked under the same authenticated user
        const link = db
          .prepare(
            `SELECT id FROM device_links
             WHERE user_id = ?
               AND ((mac_device_id = ? AND android_device_id = ?) OR (mac_device_id = ? AND android_device_id = ?))`
          )
          .get(client.userId, client.deviceId, targetDeviceId, targetDeviceId, client.deviceId);

        if (!link) {
          ws.send(JSON.stringify({ error: 'Target device is not paired with this device' }));
          return;
        }

        const target = clientsByDevice.get(targetDeviceId);
        if (target && target.ws.readyState === WebSocket.OPEN) {
          target.ws.send(
            JSON.stringify({
              fromDeviceId: client.deviceId,
              channel: parsed.data.channel,
              ciphertextB64: parsed.data.ciphertextB64,
              ivB64: parsed.data.ivB64,
              nonce: parsed.data.nonce,
              relayedAt: now
            })
          );
        } else {
          ws.send(JSON.stringify({ status: 'queued_offline', targetDeviceId }));
        }
      });

      ws.on('close', () => {
        if (clientsByDevice.get(deviceId)?.ws === ws) {
          clientsByDevice.delete(deviceId);
        }
      });
    } catch {
      ws.close(4001, 'Unauthorized');
    }
  });

  return wss;
}
