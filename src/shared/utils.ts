/**
 * Environment Flag: Is Platform
 * Indicates if the app is running in Platform mode (hosted) or OSS mode (self-hosted)
 */
export const IS_PLATFORM = import.meta.env.VITE_IS_PLATFORM === 'true';

/**
 * Public ingress deployments can opt into the HTTP/SSE realtime bridge.
 * This is an explicit build-time choice, never a runtime probe or fallback.
 */
export const USE_HTTP_STREAM_TRANSPORT =
  import.meta.env.VITE_REALTIME_TRANSPORT === 'http-stream';
