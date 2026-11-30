const ROUTE_KEY_SEPARATOR = ' '

export function routeKey(method: string, pattern: string): string {
  return `${method.toUpperCase()}${ROUTE_KEY_SEPARATOR}${pattern}`
}