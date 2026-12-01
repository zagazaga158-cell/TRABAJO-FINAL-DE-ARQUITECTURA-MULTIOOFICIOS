import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import type { SendChatMessageUseCase } from '../../application/chatUseCases';
import type { ChatEventPublisher } from '../../domain/ports';

/**
 * Capa de Presentación — Controlador WebSocket (/ws/chat) — Patrón Observer / Pub-Sub
 */
export class ChatSocketServer implements ChatEventPublisher {
  public readonly wss: WebSocketServer;

  constructor(
    server: http.Server,
    private readonly getSendChatMessageUseCase: () => SendChatMessageUseCase
  ) {
    
    this.wss = new WebSocketServer({
      server,
      path: '/ws/chat',
      verifyClient: (info, callback) => {
        const allowedOrigins = new Set([
          'https://trabajaya-ya.bid',
          'https://www.trabajaya-ya.bid',
          'https://api.trabajaya-ya.bid'
        ]);
        const localOriginRegex = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
        const origin = info.origin;

        // Clientes no-navegador (pruebas de integración/healthchecks) no envían cabecera Origin.
        // En navegadores, se valida estrictamente contra dominios oficiales y localhost en dev/test.
        if (
          !origin ||
          allowedOrigins.has(origin) ||
          (process.env.NODE_ENV !== 'production' && localOriginRegex.test(origin))
        ) {
          callback(true);
        } else {
          callback(false, 403, 'Origen no permitido');
        }
      }
    });


    this.wss.on('connection', ws => {
      ws.send(JSON.stringify({ type: 'chat:connected', timestamp: Date.now() }));

      ws.on('error', err => {
        console.error('[WS /ws/chat] Error en conexión:', err.message);
      });

      ws.on('message', async data => {
        try {
          const parsed = JSON.parse(data.toString());
          if (parsed?.type === 'chat:send' && parsed.conversationId && parsed.text) {
            const result = await this.getSendChatMessageUseCase().execute(parsed, {
              allowUnregistered: true
            });
            if ('error' in result && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'chat:error',
                  statusCode: result.statusCode,
                  error: result.error
                })
              );
            }
          }
        } catch (err) {
          const errObj = err as Error & { statusCode?: number };
          const statusCode = errObj?.statusCode === 400 ? 400 : 500;
          const safeMsg = err instanceof Error ? err.message : 'Error procesando mensaje WS';
          console.error('[WS /ws/chat] Error procesando mensaje:', safeMsg);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'chat:error',
                statusCode,
                error:
                  statusCode === 400
                    ? safeMsg
                    : 'No se pudo procesar el mensaje en este momento.'
              })
            );
          }
        }
      });
    });
  }

  broadcast(event: unknown): void {
    const raw = JSON.stringify(event);
    this.wss.clients.forEach(client => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(raw);
      }
    });
  }
}
