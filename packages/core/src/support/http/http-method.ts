/** HTTP methods by name: `HttpMethod.GET`. */
export const HttpMethod = {
  GET: 'GET',
  POST: 'POST',
  PUT: 'PUT',
  PATCH: 'PATCH',
  DELETE: 'DELETE',
  HEAD: 'HEAD',
  OPTIONS: 'OPTIONS'
} as const

export type HttpMethod = (typeof HttpMethod)[keyof typeof HttpMethod]

const KNOWN_METHODS: ReadonlySet<string> = new Set(Object.values(HttpMethod))

export function isHttpMethod(value: unknown): value is HttpMethod {
  return typeof value === 'string' && KNOWN_METHODS.has(value)
}

/** The methods a set of handlers answers: the GET handler also answers HEAD. */
export function withImplicitHead(methods: Iterable<string>): Set<string> {
  const answered = new Set(methods)
  if (answered.has(HttpMethod.GET)) answered.add(HttpMethod.HEAD)
  return answered
}
