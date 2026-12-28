import { VError } from 'verror'

/**
 * Throws an error when a size limit, such as the most entries a record may
 * hold, is not a whole number of 0 or more. `limitName` names the limit in the
 * error, such as "`maxKeys` of `capRecordSize`".
 */
export const throwIfInvalidSizeLimit = ({ limit, limitName }: { limit: number; limitName: string }) => {
  if (Number.isInteger(limit) && limit >= 0) {
    return
  }

  throw new VError(`${limitName} must be a whole number of 0 or more, but it is ${limit}.`)
}
