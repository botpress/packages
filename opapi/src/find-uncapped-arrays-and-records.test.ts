import { describe, it } from 'vitest'
import { z } from 'zod'
import { capRecordSize } from './cap-record-size'
import { findUncappedArraysAndRecords } from './find-uncapped-arrays-and-records'
import { generateSchemaFromZod } from './jsonschema'
import { schema } from './opapi'

describe.concurrent(findUncappedArraysAndRecords, () => {
  const buildModelReference = (modelName: string) => schema(z.object({}), { $ref: `#/components/schemas/${modelName}` })

  for (const { case: caseName, requestBody, expected } of [
    {
      case: 'an array without a cap',
      requestBody: z.object({ lines: z.array(z.string()) }),
      expected: [{ dataPath: 'lines', modelName: undefined }],
    },
    {
      case: 'an array with a cap',
      requestBody: z.object({ lines: z.array(z.string()).max(10) }),
      expected: [],
    },
    {
      case: 'a record without a cap',
      requestBody: z.object({ tags: z.record(z.string(), z.string()) }),
      expected: [{ dataPath: 'tags', modelName: undefined }],
    },
    {
      case: 'a record of any value without a cap',
      requestBody: z.object({ tags: z.record(z.string(), z.unknown()) }),
      expected: [{ dataPath: 'tags', modelName: undefined }],
    },
    {
      case: 'a record with a cap',
      requestBody: z.object({ tags: capRecordSize({ schema: z.record(z.string(), z.string()), maxKeys: 10 }) }),
      expected: [],
    },
    {
      case: 'a record with enum keys',
      requestBody: z.object({ tags: z.record(z.enum(['colour', 'size']), z.string()) }),
      expected: [],
    },
    {
      case: 'a partial record with enum keys',
      requestBody: z.object({ tags: z.partialRecord(z.enum(['colour', 'size']), z.string()) }),
      expected: [],
    },
    {
      case: 'a record that only checks the keys matching a pattern, without a cap',
      requestBody: z.object({ headers: z.looseRecord(z.string().regex(/^x-/), z.array(z.string())) }),
      expected: [
        { dataPath: 'headers', modelName: undefined },
        { dataPath: 'headers.*', modelName: undefined },
      ],
    },
    {
      case: 'a record that only checks the keys matching a pattern, with a cap',
      requestBody: z.object({
        headers: capRecordSize({ schema: z.looseRecord(z.string().regex(/^x-/), z.string()), maxKeys: 10 }),
      }),
      expected: [],
    },
    { case: 'an object open to any key', requestBody: z.looseObject({}), expected: [] },
    { case: 'a tuple', requestBody: z.object({ destination: z.tuple([z.number(), z.number()]) }), expected: [] },
    {
      case: 'an array without a cap inside the items of a capped array',
      requestBody: z.object({ orders: z.array(z.object({ tags: z.array(z.string()) })).max(10) }),
      expected: [{ dataPath: 'orders[].tags', modelName: undefined }],
    },
    {
      case: 'an array without a cap inside the values of a capped record',
      requestBody: z.object({
        filters: capRecordSize({
          schema: z.record(z.string(), z.object({ ids: z.array(z.string()) })),
          maxKeys: 10,
        }),
      }),
      expected: [{ dataPath: 'filters.*.ids', modelName: undefined }],
    },
    {
      case: 'an array without a cap in one branch of a union',
      requestBody: z.object({ status: z.union([z.string(), z.array(z.string())]) }),
      expected: [{ dataPath: 'status', modelName: undefined }],
    },
    {
      case: 'a request body that is itself an array without a cap',
      requestBody: z.array(z.object({ tags: z.array(z.string()) })),
      expected: [
        { dataPath: '', modelName: undefined },
        { dataPath: '[].tags', modelName: undefined },
      ],
    },
  ] as const) {
    it(`finds the uncapped arrays and records of ${caseName}`, ({ expect }) => {
      // Arrange
      const requestSchema = generateSchemaFromZod(requestBody, { allowUnions: true })

      // Act
      const uncappedArraysAndRecords = findUncappedArraysAndRecords({ schema: requestSchema, models: {} })

      // Assert
      expect(uncappedArraysAndRecords).toStrictEqual(expected)
    })
  }

  it('finds an uncapped array once in a schema that contains itself', ({ expect }) => {
    // Arrange
    const category = z.object({
      get subcategories() {
        return z.array(category)
      },
    })
    const requestSchema = generateSchemaFromZod(z.object({ category }))

    // Act
    const uncappedArraysAndRecords = findUncappedArraysAndRecords({ schema: requestSchema, models: {} })

    // Assert
    expect(uncappedArraysAndRecords).toStrictEqual([{ dataPath: 'category.subcategories', modelName: undefined }])
  })

  it('names the model that contains an uncapped array', ({ expect }) => {
    // Arrange
    const requestSchema = generateSchemaFromZod(z.object({ order: buildModelReference('Order') }))
    const models = { Order: { schema: generateSchemaFromZod(z.object({ lines: z.array(z.string()) })) } }

    // Act
    const uncappedArraysAndRecords = findUncappedArraysAndRecords({ schema: requestSchema, models })

    // Assert
    expect(uncappedArraysAndRecords).toStrictEqual([{ dataPath: 'order.lines', modelName: 'Order' }])
  })

  it('searches each model once when two models reference each other', ({ expect }) => {
    // Arrange
    const requestSchema = generateSchemaFromZod(z.object({ order: buildModelReference('Order') }))
    const models = {
      Order: { schema: generateSchemaFromZod(z.object({ customer: buildModelReference('Customer') })) },
      Customer: { schema: generateSchemaFromZod(z.object({ orders: z.array(buildModelReference('Order')) })) },
    }

    // Act
    const uncappedArraysAndRecords = findUncappedArraysAndRecords({ schema: requestSchema, models })

    // Assert
    expect(uncappedArraysAndRecords).toStrictEqual([{ dataPath: 'order.customer.orders', modelName: 'Customer' }])
  })
})
