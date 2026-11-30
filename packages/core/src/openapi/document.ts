import { errorStatusesOf, type ErrorContract } from '../routing/error-contract.ts'
import { paramKeysOf } from '../routing/path-params.ts'
import { SEGMENT_SEPARATOR, WILDCARD_PARAM_NAME, WILDCARD_SEGMENT } from '../routing/path.ts'
import { isEmptyBody } from '../routing/response-contract.ts'
import type { RouteListing } from '../routing/route-table.ts'
import { carriesFileMarker } from '../support/schema/file-schema.ts'
import { SchemaChild } from '../support/schema/schema-keyword.ts'
import { HttpHeader } from '../support/http/http-header.ts'
import { MediaType } from '../support/http/media-type.ts'
import { reasonPhrase } from '../support/http/status.ts'

export const OPENAPI_VERSION = '3.1.0'

export const OpenApiKey = {
  Path: 'path',
  Query: 'query',
  Hidden: 'hidden',
  OperationId: 'operationId',
  Summary: 'summary',
  Description: 'description',
  Tags: 'tags',
  Params: 'params',
  QueryParams: 'query',
  Body: 'body',
  Response: 'response',
  Required: 'required',
  Properties: SchemaChild.Properties,
  Type: 'type',
  Items: SchemaChild.Items,
  Auth: 'auth',
  Header: 'header',
  Cookie: HttpHeader.Cookie
} as const

export const OpenApiMessage = {
  defaultResponse: 'Default response',
  responseStatus: (status: string) => `Response ${status}`,
  duplicateOperationId: (id: string, first: string, second: string) => `Duplicate operationId "${id}" on ${first} and ${second}`
} as const

const PATH_PARAM_PATTERN = /:([A-Za-z0-9_]+)/g
const PATH_TEMPLATE = '{$1}'
const WILDCARD_TEMPLATE = `{${WILDCARD_PARAM_NAME}}`
const UNDECLARED_PARAM_SCHEMA: JsonSchema = { type: 'string' }
const DEFAULT_RESPONSE_KEY = 'default'
const PARAMETER_SEPARATOR = ';'
const ARRAY_TYPE = 'array'
const BINARY_FILE_SCHEMA: JsonSchema = { type: 'string', format: 'binary' }
const ERROR_SCHEMA_NAME = 'Error'
const SCHEMA_REF_PREFIX = '#/components/schemas/'
const ERROR_SCHEMA_REFERENCE: OpenApiReference = { $ref: `${SCHEMA_REF_PREFIX}${ERROR_SCHEMA_NAME}` }

export type ParameterLocation = typeof OpenApiKey.Path | typeof OpenApiKey.Query

// A JSON Schema object as the caller wrote it. Carried through untouched; the document never reads inside it.
export type JsonSchema = Readonly<Record<string, unknown>>

export interface OpenApiInfo {
  title: string
  version: string
  description?: string
}

export interface OpenApiParameter {
  name: string
  in: ParameterLocation
  required: boolean
  schema: JsonSchema
}

/** A pointer to a schema kept once under `components.schemas`. */
export interface OpenApiReference {
  $ref: string
}

export interface OpenApiMediaContent {
  schema: JsonSchema | OpenApiReference
}

export interface OpenApiResponse {
  description: string
  content?: Readonly<Record<string, OpenApiMediaContent>>
}

/** Where an API key travels. */
export const ApiKeyLocation = { Header: OpenApiKey.Header, Cookie: OpenApiKey.Cookie } as const
export type ApiKeyLocation = (typeof ApiKeyLocation)[keyof typeof ApiKeyLocation]

/** How a caller presents a credential, in OpenAPI's terms. */
export type OpenApiSecurityScheme =
  | { type: 'http'; scheme: 'bearer'; bearerFormat?: string }
  | { type: 'apiKey'; in: ApiKeyLocation; name: string }

/** Security schemes by the name operations refer to them with. */
export type OpenApiSecuritySchemes = Readonly<Record<string, OpenApiSecurityScheme>>

// One way to satisfy an operation: the scheme name, and the scopes it needs (none for these schemes).
export type OpenApiSecurityRequirement = Readonly<Record<string, readonly string[]>>

export interface OpenApiOperation {
  summary?: string
  description?: string
  tags?: readonly string[]
  operationId?: string
  parameters?: readonly OpenApiParameter[]
  requestBody?: { content: Readonly<Record<string, OpenApiMediaContent>> }
  responses: Readonly<Record<string, OpenApiResponse>>
  security?: readonly OpenApiSecurityRequirement[]
}

export interface OpenApiDocument {
  openapi: typeof OPENAPI_VERSION
  info: OpenApiInfo
  paths: Readonly<Record<string, Readonly<Record<string, OpenApiOperation>>>>
  components?: OpenApiComponents
}

export interface OpenApiComponents {
  securitySchemes?: OpenApiSecuritySchemes
  schemas?: Readonly<Record<string, JsonSchema>>
}

export interface OpenApiDocumentOptions {
  securitySchemes?: OpenApiSecuritySchemes
  /** Who declares error statuses and the one error body; with it, every operation lists the errors it can send. */
  errors?: ErrorContract
}

function convertSegment(segment: string): string {
  return segment === WILDCARD_SEGMENT ? WILDCARD_TEMPLATE : segment.replace(PATH_PARAM_PATTERN, PATH_TEMPLATE)
}

export function convertPath(pattern: string): string {
  return pattern.split(SEGMENT_SEPARATOR).map(convertSegment).join(SEGMENT_SEPARATOR)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asJsonSchema(value: unknown): JsonSchema {
  return isRecord(value) ? value : {}
}

function stringField(meta: Record<string, unknown>, key: string): string | undefined {
  const value = meta[key]
  return typeof value === 'string' ? value : undefined
}

function stringList(meta: Record<string, unknown>, key: string): string[] | undefined {
  const value: unknown = meta[key]
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined
}

// Path parameters are always required; query parameters are required only when the schema says so.
function parametersOf(schema: unknown, location: ParameterLocation): OpenApiParameter[] {
  if (!isRecord(schema)) return []
  const properties = schema[OpenApiKey.Properties]
  if (!isRecord(properties)) return []
  const requiredNames = new Set(stringList(schema, OpenApiKey.Required) ?? [])
  return Object.entries(properties).map(([name, property]) => ({
    name,
    in: location,
    required: location === OpenApiKey.Path || requiredNames.has(name),
    schema: asJsonSchema(property)
  }))
}

// Every name in the path is documented; a params schema only adds its schema to a name.
function pathParametersFor(pattern: string, schema: unknown): OpenApiParameter[] {
  const declared = new Map(parametersOf(schema, OpenApiKey.Path).map((parameter) => [parameter.name, parameter]))
  return paramKeysOf(pattern).map(
    (name): OpenApiParameter => declared.get(name) ?? { name, in: OpenApiKey.Path, required: true, schema: UNDECLARED_PARAM_SCHEMA }
  )
}

function parametersFor(pattern: string, meta: Record<string, unknown>): OpenApiParameter[] {
  return [
    ...pathParametersFor(pattern, meta[OpenApiKey.Params]),
    ...parametersOf(meta[OpenApiKey.QueryParams], OpenApiKey.Query)
  ]
}

function fileShapeOf(schema: unknown): JsonSchema | undefined {
  if (!isRecord(schema)) return undefined
  if (carriesFileMarker(schema)) return BINARY_FILE_SCHEMA
  if (schema[OpenApiKey.Type] !== ARRAY_TYPE) return undefined
  const items = fileShapeOf(schema[OpenApiKey.Items])
  return items === undefined ? undefined : { ...schema, [OpenApiKey.Items]: items }
}

// A body with a file among its properties is a form: the files are binary, and the rest of the schema stays as written.
function multipartSchemaFor(body: Record<string, unknown>): JsonSchema | undefined {
  const properties = body[OpenApiKey.Properties]
  if (!isRecord(properties)) return undefined
  const shapes = Object.entries(properties).map(([name, schema]) => [name, fileShapeOf(schema)] as const)
  if (shapes.every(([, shape]) => shape === undefined)) return undefined
  const documented = shapes.map(([name, shape]) => [name, shape ?? properties[name]])
  return { ...body, [OpenApiKey.Properties]: Object.fromEntries(documented) }
}

function requestBodyFor(body: unknown): OpenApiOperation['requestBody'] {
  if (!isRecord(body)) return undefined
  const multipart = multipartSchemaFor(body)
  if (multipart !== undefined) return { content: { [MediaType.Multipart]: { schema: multipart } } }
  return { content: { [MediaType.Json]: { schema: body } } }
}

function describedResponse(status: string, schema: unknown): OpenApiResponse {
  if (isEmptyBody(schema)) return { description: reasonPhrase(Number(status)) }
  const description = isRecord(schema) && typeof schema.description === 'string' ? schema.description : OpenApiMessage.responseStatus(status)
  return { description, content: { [MediaType.Json]: { schema: asJsonSchema(schema) } } }
}

function responsesFor(response: unknown): Record<string, OpenApiResponse> {
  if (!isRecord(response) || Object.keys(response).length === 0) {
    return { [DEFAULT_RESPONSE_KEY]: { description: OpenApiMessage.defaultResponse } }
  }
  return Object.fromEntries(Object.entries(response).map(([status, schema]) => [status, describedResponse(status, schema)]))
}

function operationFor(pattern: string, meta: Record<string, unknown>): OpenApiOperation {
  const operation: OpenApiOperation = { responses: responsesFor(meta[OpenApiKey.Response]) }
  const summary = stringField(meta, OpenApiKey.Summary)
  const description = stringField(meta, OpenApiKey.Description)
  const tags = stringList(meta, OpenApiKey.Tags)
  const operationId = stringField(meta, OpenApiKey.OperationId)
  const parameters = parametersFor(pattern, meta)
  const requestBody = requestBodyFor(meta[OpenApiKey.Body])
  if (summary !== undefined) operation.summary = summary
  if (description !== undefined) operation.description = description
  if (tags !== undefined) operation.tags = tags
  if (operationId !== undefined) operation.operationId = operationId
  if (parameters.length > 0) operation.parameters = parameters
  if (requestBody !== undefined) operation.requestBody = requestBody
  return operation
}

// Code-unit order is the same in every locale, so the document does not change with the machine's language settings.
function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

function orderRoutes(routes: readonly RouteListing[]): RouteListing[] {
  return [...routes].sort((a, b) => compareCodeUnits(a.pattern, b.pattern) || compareCodeUnits(a.method, b.method))
}

const routeLabel = (route: RouteListing): string => `${route.method} ${route.pattern}`

function claimOperationId(id: string, route: RouteListing, claimed: Map<string, string>): void {
  const first = claimed.get(id)
  if (first !== undefined) throw new Error(OpenApiMessage.duplicateOperationId(id, first, routeLabel(route)))
  claimed.set(id, routeLabel(route))
}

// Any one of the registered schemes admits the caller, so each is its own requirement.
function withSecurity(operation: OpenApiOperation, schemeNames: readonly string[]): OpenApiOperation {
  return { ...operation, security: schemeNames.map((name) => ({ [name]: [] })) }
}

type ErrorResponses = (route: RouteListing) => Record<string, OpenApiResponse>

const noErrorResponses: ErrorResponses = () => ({})

// The media type as a document names it: without parameters such as the charset.
function mediaTypeOf(contentType: string): string {
  const [mediaType = contentType] = contentType.split(PARAMETER_SEPARATOR)
  return mediaType.trim()
}

// Every error of an API has one body, so each error response refers to the one schema in components.
function errorResponsesFor(errors: ErrorContract): ErrorResponses {
  const content = { [mediaTypeOf(errors.body.contentType)]: { schema: ERROR_SCHEMA_REFERENCE } }
  return (route) =>
    Object.fromEntries(errorStatusesOf(route, errors).map(({ status, description }) => [String(status), { description, content }]))
}

interface OperationContext {
  readonly schemeNames: readonly string[]
  readonly errorResponsesOf: ErrorResponses
}

// An error status the route also declares in `response` is documented as the error reply, which is what the server sends.
function documentedOperation(route: RouteListing, meta: Record<string, unknown>, context: OperationContext): OpenApiOperation {
  const declared = operationFor(route.pattern, meta)
  const operation = { ...declared, responses: { ...declared.responses, ...context.errorResponsesOf(route) } }
  const isSecured = meta[OpenApiKey.Auth] === true && context.schemeNames.length > 0
  return isSecured ? withSecurity(operation, context.schemeNames) : operation
}

function pathsFor(routes: readonly RouteListing[], context: OperationContext): OpenApiDocument['paths'] {
  const paths: Record<string, Record<string, OpenApiOperation>> = {}
  const claimed = new Map<string, string>()
  for (const route of orderRoutes(routes)) {
    const meta = isRecord(route.meta) ? route.meta : {}
    if (meta[OpenApiKey.Hidden] === true) continue
    const operationId = stringField(meta, OpenApiKey.OperationId)
    if (operationId !== undefined) claimOperationId(operationId, route, claimed)
    const path = convertPath(route.pattern)
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: documentedOperation(route, meta, context) }
  }
  return paths
}

type SchemeEntries = readonly (readonly [string, OpenApiSecurityScheme])[]

function componentsFor(schemes: SchemeEntries, errors: ErrorContract | undefined): OpenApiComponents | undefined {
  if (schemes.length === 0 && errors === undefined) return undefined
  const components: OpenApiComponents = {}
  if (schemes.length > 0) components.securitySchemes = Object.fromEntries(schemes)
  if (errors !== undefined) components.schemas = { [ERROR_SCHEMA_NAME]: asJsonSchema(errors.body.schema) }
  return components
}

/** Without security schemes the document says nothing about security; without an error contract, nothing about errors. */
export function buildOpenApiDocument(routes: readonly RouteListing[], info: OpenApiInfo, options: OpenApiDocumentOptions = {}): OpenApiDocument {
  const schemes = Object.entries(options.securitySchemes ?? {}).sort(([a], [b]) => compareCodeUnits(a, b))
  const errorResponsesOf = options.errors === undefined ? noErrorResponses : errorResponsesFor(options.errors)
  const paths = pathsFor(routes, { schemeNames: schemes.map(([name]) => name), errorResponsesOf })
  const document: OpenApiDocument = { openapi: OPENAPI_VERSION, info, paths }
  const components = componentsFor(schemes, options.errors)
  return components === undefined ? document : { ...document, components }
}
