export const LogEvent = {
  Request: 'request',
  UnhandledError: 'unhandled error',
  HandlerFailed: 'handler failed',
  ErrorFormatFailed: 'error body format failed',
  ResponseInvalid: 'response does not match its declared schema',
  ShutdownListenerFailed: 'shutdown listener failed',
  AuthStrategyFailed: 'auth strategy failed',
  HealthCheckFailed: 'readiness check failed',
  ShuttingDown: 'shutting down',
  LoopbackInContainer: 'listening on loopback inside a container; the port is unreachable from outside, set HOST=0.0.0.0',
  CompressionAfterStatic: 'Compression is installed after Static, so static files are not compressed; install Compression first'
} as const

export const LogField = {
  Level: 'level',
  Time: 'time',
  Message: 'msg'
} as const
