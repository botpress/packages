import { JSONSchema7, JSONSchema7Definition } from 'json-schema'
import type { SchemaObject } from 'openapi3-ts'
import { z } from 'zod'
import { capRecordSize } from './cap-record-size'
import { countAllowedRecordKeys } from './count-allowed-record-keys'
import { removeFromArray } from './util'
import _ from 'lodash'
import VError from 'verror'

export type GenerateSchemaFromZodOpts = {
  useOutput?: boolean
  allowUnions?: boolean
}

export type JsonSchema = JSONSchema7
export type NullableJsonSchema = JSONSchema7 & { nullable?: boolean }

export const KEYS_HOLDING_SCHEMA_MAPS = new Set([
  'properties',
  'patternProperties',
  'definitions',
  '$defs',
  'dependentSchemas',
])
export const KEYS_HOLDING_SCHEMAS = new Set([
  'items',
  'prefixItems',
  'additionalItems',
  'additionalProperties',
  'propertyNames',
  'contains',
  'not',
  'if',
  'then',
  'else',
  'allOf',
  'anyOf',
  'oneOf',
])

export const generateSchemaFromZod = (zodSchema: z.ZodType, opts?: GenerateSchemaFromZodOpts) => {
  _throwIfZodBreaksCapRecordSize()

  return _convertZodSchema({ zodSchema, opts })
}

/**
 * Throws an error when the installed zod breaks `capRecordSize`, which relies
 * on a part of zod that its maintainers may change in any release. Without this
 * check, the spec would describe a capped record as accepting any value.
 */
const _throwIfZodBreaksCapRecordSize = () => {
  if (_doesCapRecordSizeWork()) {
    return
  }

  const { major, minor, patch } = z.core.version

  throw new VError(
    `\`capRecordSize\` does not work with the installed zod ${major}.${minor}.${patch}, so opapi generates no spec. Install a zod version that this version of opapi supports.`,
  )
}

const _doesCapRecordSizeWork = () => {
  try {
    const cappedRecord = capRecordSize({ schema: z.record(z.string(), z.number()), maxKeys: 1 })
    const jsonSchema = _convertZodSchema({ zodSchema: cappedRecord })
    const issues = cappedRecord.safeParse({ a: 'x', b: 'y' }).error?.issues
    const describesRecord = _.isMatch(jsonSchema, {
      type: 'object',
      additionalProperties: { type: 'number' },
      maxProperties: 1,
    })
    const countsEntriesBeforeReadingThem = issues?.length === 1 && issues[0]?.code === 'custom'

    return describesRecord && countsEntriesBeforeReadingThem
  } catch {
    return false
  }
}

const _convertZodSchema = ({ zodSchema, opts }: { zodSchema: z.ZodType; opts?: GenerateSchemaFromZodOpts }) => {
  const jsonSchema = z.toJSONSchema(zodSchema, {
    target: 'openapi-3.0',
    io: opts?.useOutput ? 'output' : 'input',
    unrepresentable: 'any',
    override: ({ zodSchema: zodNode, jsonSchema: jsonNode, path }) =>
      _overrideJsonSchema({
        zodSchema: zodNode,
        jsonSchema: jsonNode,
        isOutputSchema: opts?.useOutput === true,
        isIntersectionMember: path[path.length - 2] === 'allOf',
      }),
  }) as SchemaObject
  const unwrappedSchema = _unwrapSingleAllOf(jsonSchema) as SchemaObject
  formatJsonSchema(unwrappedSchema, opts?.allowUnions ?? false)
  return unwrappedSchema
}

/**
 * Returns a copy of `schema` in which `mapNode` has replaced every node:
 * `schema` itself and every schema nested in it, parents before children. Only
 * the keys that hold schemas are visited, so a default, an example or an enum
 * value is kept as its author wrote it, whatever its shape.
 */
export const mapJsonSchemaNodes = ({
  schema,
  mapNode,
}: {
  schema: unknown
  mapNode: (node: SchemaObject) => unknown
}): unknown => {
  if (Array.isArray(schema)) {
    return schema.map((item) => mapJsonSchemaNodes({ schema: item, mapNode }))
  }

  if (typeof schema !== 'object' || schema === null) {
    return schema
  }

  const mappedNode = mapNode(schema)

  if (typeof mappedNode !== 'object' || mappedNode === null) {
    return mappedNode
  }

  return _.mapValues(mappedNode, (value, key) => {
    if (KEYS_HOLDING_SCHEMA_MAPS.has(key)) {
      return _.mapValues(value, (childSchema) => mapJsonSchemaNodes({ schema: childSchema, mapNode }))
    }

    if (KEYS_HOLDING_SCHEMAS.has(key)) {
      return mapJsonSchemaNodes({ schema: value, mapNode })
    }

    return value
  })
}

/**
 * Omits `maxItems` and `maxProperties` from a copy of `schema`, except the
 * `maxItems` of an array of fixed length, such as a tuple, which states that
 * length.
 */
export const omitSizeCaps = (schema: SchemaObject) =>
  mapJsonSchemaNodes({
    schema,
    mapNode: (node) => {
      const hasFixedLength = node.minItems === node.maxItems

      return _.omit(node, hasFixedLength ? ['maxProperties'] : ['maxItems', 'maxProperties'])
    },
  }) as SchemaObject

/**
 * Rewrites, in place, the JSON schema zod generates for one zod schema:
 * - a schema returned by `getModelRef` carries a `$ref` in its metadata, and
 *   becomes that reference alone so the component is not inlined;
 * - a date has no JSON form, so it is documented as the ISO 8601 string it is
 *   sent as;
 * - a union is a `oneOf`;
 * - `z.any()` accepts `null`, so it is marked nullable unless the caller set
 *   `nullable` in its metadata;
 * - a property typed `z.any()` or `z.unknown()` is optional, as zod 3 inferred;
 * - `.int()` adds no bounds beyond the ones the caller set;
 * - an object that accepts unknown keys has `additionalProperties: true`;
 * - a record whose key schema lists its keys, such as an enum, has at most that
 *   many properties, unless it is a member of an intersection, whose other
 *   members can accept more keys;
 * - in an output schema, the default of a field with a `.prefault()` is the
 *   value the schema produces when the field is absent, which zod leaves out
 *   because a prefault value is an input.
 */
const _overrideJsonSchema = ({
  zodSchema,
  jsonSchema,
  isOutputSchema,
  isIntersectionMember,
}: {
  zodSchema: unknown
  jsonSchema: Record<string, unknown>
  isOutputSchema: boolean
  isIntersectionMember: boolean
}) => {
  const typedZodSchema = zodSchema as z.ZodType
  const metadata = z.globalRegistry.get(typedZodSchema)
  const ref = metadata?.$ref

  if (typeof ref === 'string') {
    for (const key of Object.keys(jsonSchema)) {
      delete jsonSchema[key]
    }

    jsonSchema.$ref = ref
    return
  }

  if (typedZodSchema._zod.def.type === 'union' && Array.isArray(jsonSchema.anyOf)) {
    jsonSchema.oneOf = jsonSchema.anyOf
    delete jsonSchema.anyOf
  }

  if (isOutputSchema && typedZodSchema._zod.def.type === 'prefault' && jsonSchema.default === undefined) {
    const absentFieldResult = typedZodSchema.safeParse(undefined)

    if (absentFieldResult.success) {
      jsonSchema.default = absentFieldResult.data
    }
  }

  if (typedZodSchema._zod.def.type === 'date') {
    jsonSchema.type = 'string'
    jsonSchema.format = 'date-time'
  }

  const nullableIsSetByCaller = metadata !== undefined && 'nullable' in metadata

  if (typedZodSchema._zod.def.type === 'any' && !nullableIsSetByCaller) {
    jsonSchema.nullable = true
  }

  if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) {
    delete jsonSchema.minimum
  }

  if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) {
    delete jsonSchema.maximum
  }

  if (typedZodSchema._zod.def.type === 'object' && Array.isArray(jsonSchema.required)) {
    const shape = (typedZodSchema as z.ZodObject).shape
    jsonSchema.required = jsonSchema.required.filter((key) => !_isAnyOrUnknown(shape[key]))
  }

  if (typedZodSchema._zod.def.type === 'record' && !isIntersectionMember) {
    const allowedKeyCount = countAllowedRecordKeys(typedZodSchema as z.ZodRecord)

    if (allowedKeyCount !== undefined) {
      jsonSchema.maxProperties ??= allowedKeyCount
    }
  }

  const { additionalProperties } = jsonSchema
  const acceptsAnyAdditionalProperty =
    typedZodSchema._zod.def.type === 'object' &&
    typeof additionalProperties === 'object' &&
    additionalProperties !== null &&
    Object.keys(additionalProperties).length === 0

  if (acceptsAnyAdditionalProperty) {
    jsonSchema.additionalProperties = true
  }
}

const _isAnyOrUnknown = (zodSchema: z.ZodType | undefined): boolean => {
  const type = zodSchema?._zod.def.type
  return type === 'any' || type === 'unknown'
}

/**
 * Replaces each node that holds nothing but an `allOf` of one schema with that
 * schema. zod writes a reference under a wrapper that adds nothing to it, such
 * as `.optional()`, as such an `allOf`; replacing it keeps the reference a
 * plain `$ref` in the spec.
 */
const _unwrapSingleAllOf = (schema: SchemaObject): unknown =>
  mapJsonSchemaNodes({
    schema,
    mapNode: (node) => {
      let unwrappedNode = node

      while (Object.keys(unwrappedNode).length === 1 && unwrappedNode.allOf?.length === 1) {
        unwrappedNode = unwrappedNode.allOf[0] as SchemaObject
      }

      return unwrappedNode
    },
  })

export const formatJsonSchema = (jsonSchema: SchemaObject, allowUnions: boolean) => {
  if (jsonSchema.type === 'object') {
    if (jsonSchema.additionalProperties === undefined) {
      jsonSchema.additionalProperties = false
    }

    if (jsonSchema.properties && Object.keys(jsonSchema.properties).length === 0) {
      delete jsonSchema.properties
    }

    if (jsonSchema.required && jsonSchema.required.length === 0) {
      delete jsonSchema.required
    }

    if (typeof jsonSchema.additionalProperties === 'object') {
      formatJsonSchema(jsonSchema.additionalProperties as SchemaObject, allowUnions)
    }

    Object.entries(jsonSchema.properties ?? {}).forEach(([_, value]) =>
      formatJsonSchema(value as SchemaObject, allowUnions),
    )
  }

  if (!allowUnions && (jsonSchema.allOf || jsonSchema.anyOf || jsonSchema.oneOf)) {
    throw new Error('allOf, anyOf and oneOf are not supported')
  }
}

export function schemaIsEmptyObject(schema: SchemaObject) {
  const keys = Object.keys(schema)

  removeFromArray(keys, 'title')
  removeFromArray(keys, 'description')

  if (keys.length === 0) {
    return true
  }

  if (
    keys.length === 2 &&
    keys.includes('type') &&
    schema.type === 'object' &&
    keys.includes('additionalProperties') &&
    schema.additionalProperties === false
  ) {
    return true
  }

  return false
}

const exploreJsonSchemaDef =
  (cb: (s: JsonSchema) => JsonSchema) =>
  (inputSchema: JSONSchema7Definition): JSONSchema7Definition => {
    if (typeof inputSchema === 'boolean') {
      return inputSchema
    }
    return exploreJsonSchema(cb)(inputSchema)
  }

export const exploreJsonSchema =
  (cb: (s: JsonSchema) => JsonSchema) =>
  (inputSchema: JsonSchema): JsonSchema => {
    const mappedSchema = cb(inputSchema)

    if (mappedSchema.type === 'object') {
      const properties = mappedSchema.properties
        ? _.mapValues(mappedSchema.properties, exploreJsonSchema(cb))
        : mappedSchema.properties
      const additionalProperties =
        typeof mappedSchema.additionalProperties === 'object'
          ? exploreJsonSchema(cb)(mappedSchema.additionalProperties)
          : mappedSchema.additionalProperties
      return { ...mappedSchema, properties, additionalProperties }
    }

    if (mappedSchema.type === 'array') {
      if (mappedSchema.items === undefined) {
        return mappedSchema
      }
      if (Array.isArray(mappedSchema.items)) {
        return {
          ...mappedSchema,
          items: mappedSchema.items.map(exploreJsonSchemaDef(cb)),
        }
      }
      return { ...mappedSchema, items: exploreJsonSchemaDef(cb)(mappedSchema.items) }
    }

    if (mappedSchema.anyOf) {
      return {
        ...mappedSchema,
        anyOf: mappedSchema.anyOf.map(exploreJsonSchemaDef(cb)),
      }
    }

    if (mappedSchema.allOf) {
      return {
        ...mappedSchema,
        allOf: mappedSchema.allOf.map(exploreJsonSchemaDef(cb)),
      }
    }

    if (mappedSchema.oneOf) {
      return {
        ...mappedSchema,
        oneOf: mappedSchema.oneOf.map(exploreJsonSchemaDef(cb)),
      }
    }

    return mappedSchema
  }

/**
 * zod transforms schemas to OpenAPI 3.0 using the nullable property.
 * This property is not officially supported by json-schema, but supported by ajv (see: https://ajv.js.org/json-schema.html#nullable)
 * Since it's not officially supported, some tools like "json-schema-to-typescript" don't support it.
 * This function replaces all occurrences of { type: T, nullable: true } with { anyOf: [{ type: T }, { type: 'null' }] }
 */
export const replaceNullableWithUnion = (schema: NullableJsonSchema): JSONSchema7 => {
  const mapper = exploreJsonSchema((s) => {
    const { nullable, ...schema } = s as NullableJsonSchema
    if (nullable) {
      const { title, description, ...rest } = schema
      return { title, description, anyOf: [rest, { type: 'null' }] }
    }
    return schema
  })
  return mapper(schema)
}

/**
 * `generateSchemaFromZod` writes zod unions as json-schema oneOf.
 * This is a mistake as a union does not enforce that only one of the types is present.
 * This function replaces all occurrences of { oneOf: [{ type: T1 }, { type: T2 }] } with { anyOf: [{ type: T1 }, { type: T2 }] }
 */
export const replaceOneOfWithAnyOf = (oneOfSchema: JsonSchema): JSONSchema7 => {
  const mapper = exploreJsonSchema((schema) => {
    if (schema.oneOf) {
      const { oneOf, ...rest } = schema
      return { anyOf: oneOf, ...rest }
    }
    return schema
  })
  return mapper(oneOfSchema)
}

const _setDefaultAdditionalPropertiesInPlace = (schema: JsonSchema, additionalProperties: boolean): void => {
  if (schema.type === 'object') {
    schema.additionalProperties ??= additionalProperties

    Object.values(schema.properties ?? {}).forEach(
      (s) => typeof s === 'object' && _setDefaultAdditionalPropertiesInPlace(s, additionalProperties),
    )

    if (typeof schema.additionalProperties === 'object') {
      _setDefaultAdditionalPropertiesInPlace(schema.additionalProperties, additionalProperties)
    }

    return
  }

  if (schema.type === 'array') {
    if (schema.items === undefined) {
      return
    }

    if (Array.isArray(schema.items)) {
      schema.items.forEach(
        (s) => typeof s === 'object' && _setDefaultAdditionalPropertiesInPlace(s, additionalProperties),
      )
      return
    }

    if (typeof schema.items === 'object') {
      _setDefaultAdditionalPropertiesInPlace(schema.items, additionalProperties)
    }

    return
  }

  return
}

export const setDefaultAdditionalProperties = (schema: JsonSchema, additionalProperties: boolean): JsonSchema => {
  const copy = _.cloneDeep(schema)
  _setDefaultAdditionalPropertiesInPlace(copy, additionalProperties)
  return copy
}
