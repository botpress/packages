import type { SchemaObject } from 'openapi3-ts'
import { VError } from 'verror'
import { z } from 'zod'
import { schema } from './opapi'
import type { PathParams } from './path-params'
import { isAlphanumeric, isCapitalAlphabetical, uniqueBy } from './util'
import { generateSchemaFromZod, omitSizeCaps } from './jsonschema'
import { objects } from './objects'
import { throwIfInvalidSizeLimit } from './throw-if-invalid-size-limit'

type SchemaType = 'zod-schema' | 'json-schema'
type SchemaOfType<T extends SchemaType> = T extends 'zod-schema' ? z.ZodType : SchemaObject

export type Options = {
  allowUnions: boolean
  /**
   * Opt-out, for every operation, from the rule that arrays of a request body
   * have `maxItems` and its records have `maxProperties`.
   */
  allowUncappedRequestArraysAndRecords?: boolean
}
const DEFAULT_OPTIONS: Options = { allowUnions: false }

export type State<SchemaName extends string, DefaultParameterName extends string, SectionName extends string> = {
  metadata: Metadata
  refs: RefMap
  defaultParameters?: { [name in DefaultParameterName]: Parameter<'json-schema'> }
  sections: {
    name: SectionName
    title: string
    description: string
    schema?: string
    operations: string[]
  }[]
  schemas: Record<SchemaName, { schema: SchemaObject; section: SectionName }>
  errors?: ApiError[]
  operations: { [name: string]: Operation<DefaultParameterName, SectionName, string, 'json-schema'> }
  options?: Options
  security?: Security[]
}

const unknownError: ApiError = {
  status: 500,
  type: 'Unknown',
  description: 'An unknown error occurred',
}

const internalError: ApiError = {
  status: 500,
  type: 'Internal',
  description: 'An internal error occurred',
}

export type Security = 'BearerAuth' | 'BasicAuth'

export type ApiError = {
  status: 400 | 401 | 402 | 403 | 404 | 405 | 408 | 409 | 410 | 413 | 415 | 424 | 429 | 500 | 501 | 502 | 503 | 504
  type: string
  description: string
}

export type Metadata = {
  // Server url endpoint of the api
  server: string
  // Title of the api
  title: string
  // Version of the api
  version: string
  // Description of the api
  description: string
  // Prefix of the api
  prefix?: string
}

type RefMap = { [name in ComponentType]: { [name: string]: boolean } }

type BaseParameter = {
  description: string
}

export type PathParameter = BaseParameter & {
  type: 'string'
  in: 'path'
  enum?: string[]
}

export type StandardParameter = BaseParameter & {
  type: 'string'
  required?: boolean
  enum?: string[] | readonly string[]
  in: 'query' | 'header' | 'cookie'
}

export type BooleanParameter = BaseParameter & {
  type: 'boolean'
  required?: boolean
  in: 'query' | 'header' | 'cookie'
}

export type IntegerParameter = BaseParameter & {
  type: 'integer'
  required?: boolean
  in: 'query' | 'header' | 'cookie'
}

export type NumberParameter = BaseParameter & {
  type: 'number'
  required?: boolean
  in: 'query' | 'header' | 'cookie'
}

export type QueryParameterStringArray = BaseParameter & {
  type: 'string[]'
  required?: boolean
  enum?: string[]
  maxItems?: number
  in: 'query'
}

export type QueryParameterObject<S extends SchemaType = 'zod-schema'> = BaseParameter & {
  type: 'object'
  in: 'query'
  required?: boolean
  schema: SchemaOfType<S>
}

export type Parameter<S extends SchemaType = 'zod-schema'> =
  | StandardParameter
  | BooleanParameter
  | IntegerParameter
  | NumberParameter
  | PathParameter
  | QueryParameterStringArray
  | QueryParameterObject<S>

export const operationsWithBodyMethod = ['post', 'put', 'patch'] as const
type OperationsWithBodyMethod = (typeof operationsWithBodyMethod)[number]

export type OperationWithBodyProps<
  DefaultParameterName extends string,
  SectionName extends string,
  Path extends string = string,
  S extends SchemaType = 'zod-schema',
> = {
  // Method of the operation
  method: OperationsWithBodyMethod

  // Request body of the operation
  requestBody: {
    description: string
    schema: SchemaOfType<S>
    format?: 'binary'
  }
  contentType?: 'application/json' | '*/*'
} & BaseOperationProps<DefaultParameterName, SectionName, Path, S>

export const operationsWithoutBodyMethod = ['get', 'delete', 'options', 'head', 'trace'] as const
export type OperationWithoutBodyMethod = (typeof operationsWithoutBodyMethod)[number]
export type OperationWithoutBodyProps<
  DefaultParameterName extends string,
  SectionName extends string,
  Path extends string = string,
  S extends SchemaType = 'zod-schema',
> = {
  // Method of the operation
  method: OperationWithoutBodyMethod
} & BaseOperationProps<DefaultParameterName, SectionName, Path, S>

export type Operation<
  DefaultParameterName extends string,
  SectionName extends string,
  Path extends string = string,
  S extends SchemaType = 'zod-schema',
> =
  | OperationWithBodyProps<DefaultParameterName, SectionName, Path, S>
  | OperationWithoutBodyProps<DefaultParameterName, SectionName, Path, S>

export function isOperationWithBodyProps<
  DefaultParameterName extends string,
  SectionName extends string,
  Path extends string,
  TypeOfSchema extends SchemaType = 'json-schema',
>(
  operation: Operation<DefaultParameterName, SectionName, Path, TypeOfSchema>,
): operation is OperationWithBodyProps<DefaultParameterName, SectionName, Path, TypeOfSchema> {
  if ((operationsWithBodyMethod as any as string[]).includes(operation.method)) {
    return true
  } else return false
}

export enum ComponentType {
  SCHEMAS = 'schemas',
  RESPONSES = 'responses',
  REQUESTS = 'requestBodies',
  PARAMETERS = 'parameters',
}

export type ParametersMap<Path extends string = string, S extends SchemaType = 'zod-schema'> = Record<
  PathParams<Path>,
  PathParameter
> &
  Record<string, Parameter<S>> // flexible enough to allow bypassing type strictness

type BaseOperationProps<
  DefaultParameterName extends string,
  SectionName extends string,
  Path extends string = string,
  S extends SchemaType = 'zod-schema',
> = {
  // Name of the operation
  name: string
  // Path of the operation
  path: Path
  // Description of the operation
  description: string
  // additional parameters from the headers, cookies, query or path
  parameters?: ParametersMap<Path, S>
  disableDefaultParameters?: {
    [name in DefaultParameterName]?: boolean
  }
  section?: SectionName
  // Security of the operation
  security?: Security[]
  // Response body of the operation
  response: {
    // Status code of the response
    // Default is 200
    status?: 200 | 201 | 418 | 302
    description: string
    schema: SchemaOfType<S>
    format?: 'binary'
  }
  // Tags of the operation
  tags?: string[]
  // If an operation is deprecated
  deprecated?: boolean
  /**
   * Opt-out, for this operation, from the rule that arrays of its request body
   * have `maxItems` and its records have `maxProperties`.
   */
  allowUncappedRequestArraysAndRecords?: boolean
}

export type CreateStateProps<
  SchemaName extends string,
  DefaultParameterName extends string,
  SectionName extends string,
> = {
  metadata: Metadata
  defaultParameters?: Record<DefaultParameterName, Parameter<'zod-schema'>>
  schemas?: Record<SchemaName, { schema: z.ZodType; section: SectionName }>
  sections?: Record<SectionName, { title: string; description: string }>
  errors?: readonly ApiError[]
  security?: Security[]
}

export function createState<SchemaName extends string, DefaultParameterName extends string, SectionName extends string>(
  props: CreateStateProps<SchemaName, DefaultParameterName, SectionName>,
  opts: Partial<Options> = {},
): State<SchemaName, DefaultParameterName, SectionName> {
  const options = { ...DEFAULT_OPTIONS, ...opts }

  const schemaEntries = props.schemas
    ? Object.entries<(typeof props.schemas)[SchemaName]>(props.schemas).map(([name, data]) => ({
        name,
        schema: data.schema,
        section: data.section,
      }))
    : []

  const schemas: Record<string, { schema: SchemaObject; section: SectionName }> = {}

  const refs: State<SchemaName, DefaultParameterName, SectionName>['refs'] = {
    parameters: {},
    requestBodies: {},
    responses: {},
    schemas: {},
  }

  const toPairs = <K extends string, T>(obj: Record<K, T>): [K, T][] => Object.entries(obj) as [K, T][]

  const sections = props.sections
    ? toPairs(props.sections).map(([name, section]) => ({
        ...section,
        name,
        operations: [],
        schema: schemaEntries.find((schemaEntry) => schemaEntry.section === name)?.name,
      }))
    : []

  schemaEntries.forEach((schemaEntry) => {
    const name = schemaEntry.name

    if (!isAlphanumeric(name)) {
      throw new VError(`Invalid operation name ${name}. It must be alphanumeric and start with a letter`)
    }

    if (schemas[name]) {
      throw new VError(`Schema ${name} already exists`)
    }

    schemas[name] = {
      section: schemaEntry.section,
      schema: omitSizeCaps(generateSchemaFromZod(schemaEntry.schema, options)),
    }
    refs.schemas[name] = true
  })

  const userErrors = props.errors ?? []
  const defaultErrors = [unknownError, internalError]
  const errors = uniqueBy([...defaultErrors, ...userErrors], 'type')

  errors.forEach((error) => {
    if (!isCapitalAlphabetical(error.type)) {
      throw new VError(`Invalid error type ${error.type}. It must be alphabetical and start with a capital letter`)
    }

    if (error.description.includes('\n')) {
      throw new VError(`Error ${error.type} description must not contain new lines`)
    }

    if (error.description.includes("\\'")) {
      throw new VError(`Error ${error.type} description must not contain single quotes`)
    }
  })

  const defaultParameters = props.defaultParameters
    ? (objects.mapValues(props.defaultParameters, mapParameter) satisfies Record<
        DefaultParameterName,
        Parameter<'json-schema'>
      >)
    : undefined

  return {
    operations: {},
    metadata: props.metadata,
    defaultParameters,
    errors,
    refs,
    schemas,
    sections,
    options,
    security: props.security,
  }
}

export function getRef(state: State<string, string, string>, type: ComponentType, name: string): z.ZodType {
  if (!state.refs[type][name]) {
    throw new VError(`${type} ${name} does not exist`)
  }

  return schema(z.object({}), { $ref: `#/components/${type}/${name}` })
}

export const mapParameter = (param: Parameter<'zod-schema'>): Parameter<'json-schema'> => {
  if (param.type === 'string[]' && param.maxItems !== undefined) {
    throwIfInvalidSizeLimit({ limit: param.maxItems, limitName: 'The `maxItems` of a `string[]` query parameter' })
  }

  if ('schema' in param) {
    return {
      ...param,
      schema: generateSchemaFromZod(param.schema),
    }
  }
  return param
}
