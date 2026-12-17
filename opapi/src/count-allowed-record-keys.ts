import type { z } from 'zod'

/**
 * Counts the keys a record can hold when its key schema lists them, such as an
 * enum. Returns `undefined` when the record can hold any number of keys, which
 * is also the case of a loose record: it keeps the keys outside the list.
 */
export const countAllowedRecordKeys = (record: z.core.$ZodRecord) => {
  const { keyType, mode } = record._zod.def

  return mode === 'loose' ? undefined : keyType._zod.values?.size
}
