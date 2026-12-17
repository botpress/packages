import type { SchemaObject } from 'openapi3-ts'
import { KEYS_HOLDING_SCHEMA_MAPS, KEYS_HOLDING_SCHEMAS } from './jsonschema'

type Models = Record<string, { schema: SchemaObject }>
type SearchedSchema = {
  schema: unknown
  rootSchema: SchemaObject | undefined
  modelName: string | undefined
}

const MODEL_REF_PREFIX = '#/components/schemas/'
const DEFINITION_REF_PREFIX = '#/definitions/'

/**
 * Finds every array without `maxItems` and every record without
 * `maxProperties` in a request schema and in the models it references. Each one
 * has its path in the request data, such as `orders[].tags` or `filters.*.ids`,
 * where `*` stands for any key of a record, and the name of the model that
 * contains it, if any. The path is empty when the request data is itself the
 * array or the record. A model referenced several times is searched once.
 */
export const findUncappedArraysAndRecords = ({ schema, models }: { schema: SchemaObject; models: Models }) =>
  _searchSchema({
    searchedSchema: { schema, rootSchema: schema, modelName: undefined },
    models,
    dataPath: '',
    visitedReferencedSchemas: new Set(),
  })

const _searchSchema = ({
  searchedSchema,
  models,
  dataPath,
  visitedReferencedSchemas,
}: {
  searchedSchema: SearchedSchema
  models: Models
  dataPath: string
  visitedReferencedSchemas: Set<unknown>
}): { dataPath: string; modelName: string | undefined }[] => {
  const { schema, modelName } = searchedSchema

  const searchChild = ({ childSchema, childDataPath }: { childSchema: unknown; childDataPath: string }) =>
    _searchSchema({
      searchedSchema: { ...searchedSchema, schema: childSchema },
      models,
      dataPath: childDataPath,
      visitedReferencedSchemas,
    })

  if (Array.isArray(schema)) {
    return schema.flatMap((childSchema) => searchChild({ childSchema, childDataPath: dataPath }))
  }

  if (typeof schema !== 'object' || schema === null) {
    return []
  }

  const node: SchemaObject = schema

  if (typeof node.$ref === 'string') {
    const referencedSchema = _resolveRef({ ref: node.$ref, searchedSchema, models })

    if (visitedReferencedSchemas.has(referencedSchema.schema)) {
      return []
    }

    visitedReferencedSchemas.add(referencedSchema.schema)

    return _searchSchema({ searchedSchema: referencedSchema, models, dataPath, visitedReferencedSchemas })
  }

  const isRecord = typeof node.additionalProperties === 'object' || 'patternProperties' in node
  const isUncappedRecord = isRecord && node.maxProperties === undefined
  const isUncappedArray = node.type === 'array' && node.maxItems === undefined

  const uncappedChildren = Object.entries(node).flatMap(([keyword, value]) => {
    // A definition is searched where it is referenced, which gives its place in
    // the request data:
    if (keyword === 'definitions') {
      return []
    }

    if (KEYS_HOLDING_SCHEMA_MAPS.has(keyword)) {
      return Object.entries(value).flatMap(([name, childSchema]) =>
        searchChild({
          childSchema,
          childDataPath: _appendKey({ dataPath, key: keyword === 'properties' ? name : '*' }),
        }),
      )
    }

    return KEYS_HOLDING_SCHEMAS.has(keyword)
      ? searchChild({ childSchema: value, childDataPath: _resolveKeywordDataPath({ dataPath, keyword }) })
      : []
  })

  return isUncappedArray || isUncappedRecord ? [{ dataPath, modelName }, ...uncappedChildren] : uncappedChildren
}

const _resolveRef = ({
  ref,
  searchedSchema: { rootSchema, modelName },
  models,
}: {
  ref: string
  searchedSchema: SearchedSchema
  models: Models
}): SearchedSchema => {
  if (ref.startsWith(MODEL_REF_PREFIX)) {
    const referencedModelName = ref.slice(MODEL_REF_PREFIX.length)
    const model = models[referencedModelName]?.schema

    return { schema: model, rootSchema: model, modelName: referencedModelName }
  }

  const definitionName = ref.startsWith(DEFINITION_REF_PREFIX) ? ref.slice(DEFINITION_REF_PREFIX.length) : undefined

  return {
    schema: definitionName === undefined ? undefined : rootSchema?.definitions?.[definitionName],
    rootSchema,
    modelName,
  }
}

const _appendKey = ({ dataPath, key }: { dataPath: string; key: string }) =>
  dataPath === '' ? key : `${dataPath}.${key}`

const _resolveKeywordDataPath = ({ dataPath, keyword }: { dataPath: string; keyword: string }) => {
  switch (keyword) {
    case 'items':
    case 'prefixItems':
    case 'additionalItems':
    case 'contains':
      return `${dataPath}[]`

    case 'additionalProperties':
      return _appendKey({ dataPath, key: '*' })

    default:
      return dataPath
  }
}
