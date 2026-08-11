import { IS_PLATFORM } from '../../../constants/config';
import { REALTIME_SOCKET_OPEN, type RealtimeSocket } from '../../../lib/httpStreamSocket';
import { getStoredAuthToken } from '../../../utils/api';
import type { ShellIncomingMessage, ShellOutgoingMessage } from '../types/types';

export function getShellRealtimeToken(): string | null {
  if (IS_PLATFORM) {
    return null;
  }

  const token = getStoredAuthToken();
  if (!token) {
    console.error('No authentication token found for Shell realtime connection');
    return null;
  }

  return token;
}

export function parseShellMessage(payload: string): ShellIncomingMessage | null {
  try {
    return JSON.parse(payload) as ShellIncomingMessage;
  } catch {
    return null;
  }
}

export function sendSocketMessage(ws: RealtimeSocket | null, message: ShellOutgoingMessage): void {
  if (ws && ws.readyState === REALTIME_SOCKET_OPEN) {
    ws.send(JSON.stringify(message));
  }
}
