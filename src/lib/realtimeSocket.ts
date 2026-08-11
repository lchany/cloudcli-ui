import { USE_HTTP_STREAM_TRANSPORT } from '../constants/config';

import { HttpStreamSocket, type RealtimeSocket } from './httpStreamSocket';

type RealtimeChannel = 'ws' | 'shell';

class NativeRealtimeSocket implements RealtimeSocket {
  onopen: (() => void) | null = null;
  onmessage: RealtimeSocket['onmessage'] = null;
  onclose: (() => void) | null = null;
  onerror: RealtimeSocket['onerror'] = null;

  private readonly socket: WebSocket;

  constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.onopen = () => this.onopen?.();
    this.socket.onmessage = (event) => this.onmessage?.({ data: event.data });
    this.socket.onclose = () => this.onclose?.();
    this.socket.onerror = (event) => this.onerror?.(event);
  }

  get readyState(): number {
    return this.socket.readyState;
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    this.socket.send(data);
  }

  close(): void {
    this.socket.close();
  }
}

const nativeUrl = (channel: RealtimeChannel, token: string | null) => {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${protocol}//${window.location.host}/${channel}${query}`;
};

export const createRealtimeSocket = (channel: RealtimeChannel, token: string | null): RealtimeSocket => {
  if (USE_HTTP_STREAM_TRANSPORT) {
    return new HttpStreamSocket(`/${channel}-compat`, token);
  }
  return new NativeRealtimeSocket(nativeUrl(channel, token));
};
