import _ from 'lodash'
import type { SchemaObject } from 'openapi3-ts'
import { VError } from 'verror'
import { findUncappedArraysAndRecords } from './find-uncapped-arrays-and-records'

/**
 * Throws an error when a request body contains an array without `maxItems` or a
 * record without `maxProperties`. The error opens with `errorIntroduction`,
 * followed by a line for each array and record.
 */
export const throwIfUncappedArraysOrRecords = ({
  errorIntroduction,
  requestBodySchema,
  models,
}: {
  errorIntroduction: string
  requestBodySchema: SchemaObject
  models: Record<string, { schema: SchemaObject }>
}) => {
  const descriptions = findUncappedArraysAndRecords({ schema: requestBodySchema, models }).map(
    ({ dataPath, modelName }) => {
      const location = dataPath === '' ? '- request body' : `- request body, \`${dataPath}\``

      return modelName === undefined
        ? location
        : `${location}: it is inside the model \`${modelName}\`, whose caps opapi leaves out; describe the request body without \`getModelRef\`, or opt out`
    },
  )

  if (descriptions.length === 0) {
    return
  }

  throw new VError('%s', [errorIntroduction, ..._.uniq(descriptions)].join('\n'))
}
