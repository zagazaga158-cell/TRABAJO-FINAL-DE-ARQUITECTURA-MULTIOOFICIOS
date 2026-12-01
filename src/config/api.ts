/**
 * Configuración centralizada de endpoints HTTP y WebSocket para TrabajaYa Perú.
 *
 * - En producción (Render / trabajaya-ya.bid): usa `VITE_API_URL` (por defecto `https://api.trabajaya-ya.bid`).
 * - En desarrollo local (`localhost` / `127.0.0.1` sin `VITE_API_URL` definida): conserva rutas relativas
 *   contra el mismo origen local para no romper `npm run dev` ni pruebas E2E.
 */

const DEFAULT_PRODUCTION_API_URL = 'https://api.trabajaya-ya.bid';

function isLocalBrowserHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

function resolveApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  if (isLocalBrowserHost()) {
    return '';
  }
  return DEFAULT_PRODUCTION_API_URL;
}

export const API_BASE_URL: string = resolveApiBaseUrl();

/**
 * Construye la URL completa para cualquier ruta del backend (`/api/...`, `/api-docs`, etc.).
 */
export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

/**
 * Construye la URL WebSocket correspondiente (`/ws/chat`).
 * - Producción: `wss://api.trabajaya-ya.bid/ws/chat`
 * - Local sin `VITE_API_URL`: `ws(s)://<window.location.host>/ws/chat`
 */
export function getChatWebSocketUrl(): string {
  if (API_BASE_URL) {
    const wsBase = API_BASE_URL.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return `${wsBase}/ws/chat`;
  }
  const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = typeof window !== 'undefined' ? window.location.host : 'localhost:3000';
  return `${protocol}//${host}/ws/chat`;
}
