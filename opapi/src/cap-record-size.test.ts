import { describe, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { capRecordSize } from './cap-record-size'
import { generateSchemaFromZod } from './jsonschema'
import { schema } from './opapi'

describe.concurrent(capRecordSize, () => {
  const TAGS_SCHEMA = capRecordSize({ schema: z.record(z.string(), z.string()), maxKeys: 2 })

  it('refuses a record over the cap with one error, whatever its values', ({ expect }) => {
    // Arrange
    const tags = { colour: 1, size: 2, material: 3 }

    // Act
    const result = TAGS_SCHEMA.safeParse(tags)

    // Assert
    expect(result.error?.issues).toMatchObject([{ code: 'custom', path: [], message: 'Expected at most 2 entries' }])
  })

  it('refuses a wrong value in a record under the cap', ({ expect }) => {
    // Arrange
    const tags = { colour: 1 }

    // Act
    const result = TAGS_SCHEMA.safeParse(tags)

    // Assert
    expect(result.error?.issues).toMatchObject([{ code: 'invalid_type', path: ['colour'] }])
  })

  it('accepts a valid record that holds as many entries as the cap', ({ expect }) => {
    // Arrange
    const tags = { colour: 'red', size: 'large' }

    // Act
    const result = TAGS_SCHEMA.safeParse(tags)

    // Assert
    expect(result).toStrictEqual({ success: true, data: { colour: 'red', size: 'large' } })
  })

  it('states the cap in the JSON schema', ({ expect }) => {
    // Act
    const jsonSchema = generateSchemaFromZod(TAGS_SCHEMA)

    // Assert
    expect(jsonSchema).toStrictEqual({
      type: 'object',
      additionalProperties: { type: 'string' },
      maxProperties: 2,
    })
  })

  for (const { case: caseName, maxKeys, expectedMaxProperties } of [
    { case: 'the cap when it is lower than the number of enum keys', maxKeys: 1, expectedMaxProperties: 1 },
    { case: 'the number of enum keys when it is lower than the cap', maxKeys: 10, expectedMaxProperties: 2 },
  ] as const) {
    it(`states ${caseName}`, ({ expect }) => {
      // Arrange
      const tagsSchema = capRecordSize({ schema: z.partialRecord(z.enum(['colour', 'size']), z.string()), maxKeys })

      // Act
      const jsonSchema = generateSchemaFromZod(tagsSchema)

      // Assert
      expect(jsonSchema).toStrictEqual({
        type: 'object',
        additionalProperties: { type: 'string' },
        maxProperties: expectedMaxProperties,
      })
    })
  }

  it('keeps the input and output types of the record', () => {
    // Arrange
    const quantities = z.record(z.string(), z.string().transform(Number))

    // Act
    const cappedQuantities = capRecordSize({ schema: quantities, maxKeys: 2 })

    // Assert
    expectTypeOf<z.input<typeof cappedQuantities>>().toEqualTypeOf<Record<string, string>>()
    expectTypeOf<z.output<typeof cappedQuantities>>().toEqualTypeOf<Record<string, number>>()
  })

  it('keeps a nullable record required in the JSON schema', ({ expect }) => {
    // Arrange
    const order = z.object({ tags: TAGS_SCHEMA.nullable() })

    // Act
    const jsonSchema = generateSchemaFromZod(order)

    // Assert
    expect(jsonSchema).toStrictEqual({
      type: 'object',
      properties: {
        tags: { type: 'object', additionalProperties: { type: 'string' }, maxProperties: 2, nullable: true },
      },
      required: ['tags'],
      additionalProperties: false,
    })
  })

  it('leaves an optional record out of the required fields of the JSON schema', ({ expect }) => {
    // Arrange
    const order = z.object({ tags: TAGS_SCHEMA.optional() })

    // Act
    const jsonSchema = generateSchemaFromZod(order)

    // Assert
    expect(jsonSchema).toStrictEqual({
      type: 'object',
      properties: { tags: { type: 'object', additionalProperties: { type: 'string' }, maxProperties: 2 } },
      additionalProperties: false,
    })
  })

  it('keeps the reference to a model in the values of the record', ({ expect }) => {
    // Arrange
    const orderReference = schema(z.object({}), { $ref: '#/components/schemas/Order' })
    const ordersById = capRecordSize({ schema: z.record(z.string(), orderReference), maxKeys: 2 })

    // Act
    const jsonSchema = generateSchemaFromZod(ordersById)

    // Assert
    expect(jsonSchema).toStrictEqual({
      type: 'object',
      additionalProperties: { $ref: '#/components/schemas/Order' },
      maxProperties: 2,
    })
  })

  it('refuses a record over the cap that only checks the keys matching a pattern', ({ expect }) => {
    // Arrange
    const headersSchema = capRecordSize({ schema: z.looseRecord(z.string().regex(/^x-/), z.string()), maxKeys: 2 })
    const headers = { 'x-order': 'a', 'x-customer': 'b', accept: 'c' }

    // Act
    const result = headersSchema.safeParse(headers)

    // Assert
    expect(result.error?.issues).toMatchObject([{ code: 'custom', path: [], message: 'Expected at most 2 entries' }])
  })

  for (const { case: caseName, maxKeys } of [
    { case: 'a fraction', maxKeys: 2.5 },
    { case: 'a negative number', maxKeys: -1 },
    { case: 'infinity', maxKeys: Infinity },
    { case: 'not a number', maxKeys: NaN },
  ] as const) {
    it(`refuses a limit that is ${caseName}`, ({ expect }) => {
      // Act
      const act = () => capRecordSize({ schema: z.record(z.string(), z.string()), maxKeys })

      // Assert
      expect(act).toThrow(`\`maxKeys\` of \`capRecordSize\` must be a whole number of 0 or more, but it is ${maxKeys}.`)
    })
  }
})
