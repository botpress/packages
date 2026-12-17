import { z } from 'zod'
import { countAllowedRecordKeys } from './count-allowed-record-keys'
import { throwIfInvalidSizeLimit } from './throw-if-invalid-size-limit'

/**
 * Returns a record schema that refuses more than `maxKeys` entries with a
 * single error, before reading any entry, and states that limit in the spec as
 * `maxProperties`. Throws an error when `maxKeys` is not a whole number of 0
 * or more.
 */
export const capRecordSize = <TKey extends z.core.$ZodRecordKey, TValue extends z.core.$ZodType>({
  schema,
  maxKeys,
}: {
  schema: z.ZodRecord<TKey, TValue>
  maxKeys: number
}) => {
  throwIfInvalidSizeLimit({ limit: maxKeys, limitName: '`maxKeys` of `capRecordSize`' })

  const entryCountCheck = z.custom<z.core.$InferZodRecordInput<TKey, TValue>>(
    (value) => typeof value !== 'object' || value === null || Object.keys(value).length <= maxKeys,
    `Expected at most ${maxKeys} entries`,
  )

  // zod writes the spec of a pipe from its first schema, and a custom check has
  // no JSON form, so the check is documented as the record it guards:
  entryCountCheck._zod.processJSONSchema = (ctx, _json, params) => {
    z.core.processSchema(schema, ctx, params)
    ctx.seen.get(entryCountCheck)!.ref = schema
  }

  const allowedKeyCount = countAllowedRecordKeys(schema) ?? maxKeys

  return entryCountCheck.pipe(schema).meta({ maxProperties: Math.min(maxKeys, allowedKeyCount) })
}
