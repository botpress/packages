import { describe, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { capRecordSize } from './cap-record-size'
import { toRequestSchema } from './handler-generator/map-operation'
import { generateSchemaFromZod } from './jsonschema'
import { createOpenapi } from './openapi'
import { OpenApi, schema } from './opapi'
import { createState, type Options, type Parameter } from './state'

const ORDERS_API_PROPS = {
  metadata: {
    title: 'Orders API',
    description: 'API that manages orders',
    server: 'https://orders.botpress.invalid',
    version: '1.0.0',
  },
  sections: { orders: { title: 'Orders', description: 'Orders of a customer' } },
  schemas: {
    Order: {
      section: 'orders',
      schema: z.object({
        lines: z.array(z.string()).max(10),
        tags: capRecordSize({ schema: z.record(z.string(), z.string()), maxKeys: 5 }),
        labels: z.partialRecord(z.enum(['gift', 'fragile']), z.string()),
        destination: z.tuple([z.number(), z.number()]),
      }),
    },
  },
} as const

const buildCreateOrderOperation = ({
  bodySchema = z.object({}),
  ...operation
}: {
  bodySchema?: z.ZodType
  allowUncappedRequestArraysAndRecords?: boolean
}) => ({
  name: 'createOrder',
  description: 'Creates an order',
  method: 'post' as const,
  path: '/orders',
  requestBody: { description: 'Order to create', schema: bodySchema },
  response: { description: 'Created order', schema: z.object({}) },
  ...operation,
})

const buildListOrdersOperation = ({
  parameters,
  responseSchema = z.object({}),
}: {
  parameters?: Record<string, Parameter>
  responseSchema?: z.ZodType
}) => ({
  name: 'listOrders',
  description: 'Lists orders',
  method: 'get' as const,
  path: '/orders',
  parameters,
  response: { description: 'List of orders', schema: responseSchema },
})

describe.concurrent(schema, () => {
  it('merges the given OpenAPI properties over the ones the schema already carries', ({ expect }) => {
    // Arrange
    const botName = z.string().describe('Name of the bot')

    // Act
    const botNameWithExample = schema(botName, { example: 'Maple' })

    // Assert
    expect(generateSchemaFromZod(botNameWithExample)).toStrictEqual({
      type: 'string',
      description: 'Name of the bot',
      example: 'Maple',
    })
  })
})

describe.concurrent(OpenApi.prototype.addOperation, () => {
  it('refuses a request body with arrays and records of any size, and names each of them', ({ expect }) => {
    // Arrange
    const api = OpenApi.fromState(createState(ORDERS_API_PROPS))
    const operation = buildCreateOrderOperation({
      bodySchema: z.object({ lines: z.array(z.string()), tags: z.record(z.string(), z.string()) }),
    })

    // Act
    const act = () => api.addOperation(operation)

    // Assert
    expect(act).toThrow(
      expect.objectContaining({
        message: [
          'Operation createOrder accepts arrays or records of any size. Cap each array with `.max()` and each record with `capRecordSize`, or set `allowUncappedRequestArraysAndRecords` on the operation or in the options of the spec:',
          '- request body, `lines`',
          '- request body, `tags`',
        ].join('\n'),
      }),
    )
  })

  it('refuses a request body that references a model containing arrays and records, because models have no caps', ({
    expect,
  }) => {
    // Arrange
    const api = OpenApi.fromState(createState(ORDERS_API_PROPS))
    const operation = buildCreateOrderOperation({ bodySchema: api.getModelRef('Order') })

    // Act
    const act = () => api.addOperation(operation)

    // Assert
    expect(act).toThrow(
      '- request body, `lines`: it is inside the model `Order`, whose caps opapi leaves out; describe the request body without `getModelRef`, or opt out',
    )
  })

  it('names a request body that is itself an array of any size, once for all the branches of a union', ({ expect }) => {
    // Arrange
    const api = OpenApi.fromState(createState(ORDERS_API_PROPS, { allowUnions: true }))
    const operation = buildCreateOrderOperation({
      bodySchema: z.union([z.array(z.string()), z.array(z.number())]),
    })

    // Act
    const act = () => api.addOperation(operation)

    // Assert
    expect(act).toThrow(/in the options of the spec:\n- request body$/)
  })

  it('accepts a record with enum keys capped by capRecordSize inside an intersection', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS, { allowUnions: true })
    const api = OpenApi.fromState(state)
    const labels = capRecordSize({ schema: z.partialRecord(z.enum(['colour', 'size']), z.string()), maxKeys: 10 })
    const operation = buildCreateOrderOperation({
      bodySchema: z.object({ labels: z.intersection(labels, z.object({})) }),
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(createOpenapi(state).rootDoc.components?.requestBodies?.createOrderBody).toMatchObject({
      content: {
        'application/json': {
          schema: { properties: { labels: { allOf: [{ maxProperties: 2 }, { type: 'object' }] } } },
        },
      },
    })
  })

  it('accepts an object query parameter with an array of any size', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildListOrdersOperation({
      parameters: {
        filter: {
          type: 'object',
          in: 'query',
          description: 'Filter applied to the orders',
          schema: z.object({ statuses: z.array(z.string()) }),
        },
      },
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations[operation.name]?.parameters?.filter).toMatchObject({
      schema: { properties: { statuses: { type: 'array', items: { type: 'string' } } } },
    })
  })

  it('accepts a request body with an array of any size when the operation opts out', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildCreateOrderOperation({
      bodySchema: z.object({ lines: z.array(z.string()) }),
      allowUncappedRequestArraysAndRecords: true,
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.createOrder).toMatchObject({
      requestBody: { schema: { properties: { lines: { type: 'array', items: { type: 'string' } } } } },
    })
  })

  it('leaves the opt-out of an operation out of the state', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildCreateOrderOperation({ allowUncappedRequestArraysAndRecords: true })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.createOrder).not.toHaveProperty('allowUncappedRequestArraysAndRecords')
  })

  it('accepts a request body with an array of any size when the spec opts out', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS, { allowUncappedRequestArraysAndRecords: true })
    const api = OpenApi.fromState(state)
    const operation = buildCreateOrderOperation({
      bodySchema: z.object({ lines: z.array(z.string()) }),
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.createOrder).toMatchObject({
      requestBody: { schema: { properties: { lines: { type: 'array', items: { type: 'string' } } } } },
    })
  })

  it('keeps the caps of a request body', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildCreateOrderOperation({
      bodySchema: z.object({
        lines: z.array(z.string()).max(10),
        tags: capRecordSize({ schema: z.record(z.string(), z.string()), maxKeys: 5 }),
      }),
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.createOrder).toMatchObject({
      requestBody: { schema: { properties: { lines: { maxItems: 10 }, tags: { maxProperties: 5 } } } },
    })
  })

  it('leaves the caps out of a response', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildListOrdersOperation({
      responseSchema: z.object({
        orders: z.array(z.object({ lines: z.array(z.string()).max(10) })).max(20),
        tags: capRecordSize({ schema: z.record(z.string(), z.string()), maxKeys: 5 }),
        labels: z.partialRecord(z.enum(['gift', 'fragile']), z.string()),
      }),
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.listOrders?.response.schema.properties).toStrictEqual({
      orders: {
        type: 'array',
        items: {
          type: 'object',
          properties: { lines: { type: 'array', items: { type: 'string' } } },
          required: ['lines'],
        },
      },
      tags: { type: 'object', additionalProperties: { type: 'string' } },
      labels: { type: 'object', additionalProperties: { type: 'string' } },
    })
  })

  it('keeps the length of a fixed-length array in a response', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildListOrdersOperation({
      responseSchema: z.object({
        destination: z.tuple([z.number(), z.number()]),
        currencies: z.array(z.string()).length(3),
        lines: z.array(z.string()).min(1).max(10),
      }),
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.listOrders?.response.schema.properties).toStrictEqual({
      destination: {
        type: 'array',
        items: { anyOf: [{ type: 'number' }, { type: 'number' }] },
        minItems: 2,
        maxItems: 2,
      },
      currencies: { type: 'array', items: { type: 'string' }, minItems: 3, maxItems: 3 },
      lines: { type: 'array', items: { type: 'string' }, minItems: 1 },
    })
  })

  it('accepts a string[] query parameter without maxItems', ({ expect }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildListOrdersOperation({
      parameters: { statuses: { type: 'string[]', in: 'query', description: 'Statuses of the orders' } },
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(state.operations.listOrders?.parameters).toStrictEqual({
      statuses: { type: 'string[]', in: 'query', description: 'Statuses of the orders' },
    })
  })

  for (const { case: caseName, maxItems } of [
    { case: 'a fraction', maxItems: 2.5 },
    { case: 'a negative number', maxItems: -1 },
    { case: 'infinity', maxItems: Infinity },
    { case: 'not a number', maxItems: NaN },
  ] as const) {
    it(`refuses a string[] query parameter whose maxItems is ${caseName}`, ({ expect }) => {
      // Arrange
      const api = OpenApi.fromState(createState(ORDERS_API_PROPS))
      const operation = buildListOrdersOperation({
        parameters: { statuses: { type: 'string[]', in: 'query', description: 'Statuses of the orders', maxItems } },
      })

      // Act
      const act = () => api.addOperation(operation)

      // Assert
      expect(act).toThrow(
        `The \`maxItems\` of a \`string[]\` query parameter must be a whole number of 0 or more, but it is ${maxItems}.`,
      )
    })
  }

  it('leaves maxItems out of the spec and the request schema of the handler for a string[] query parameter without one', ({
    expect,
  }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildListOrdersOperation({
      parameters: { statuses: { type: 'string[]', in: 'query', description: 'Statuses of the orders' } },
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(createOpenapi(state).rootDoc.paths['/orders'].get.parameters[0].schema).toStrictEqual({
      type: 'array',
      items: { type: 'string', enum: undefined },
    })
    expect(toRequestSchema(state, state.operations.listOrders!).properties?.query).toStrictEqual({
      type: 'object',
      properties: { statuses: { type: 'array', items: { type: 'string' } } },
      required: [],
    })
  })

  it('writes the maxItems of a string[] query parameter into the spec and the request schema of the handler', ({
    expect,
  }) => {
    // Arrange
    const state = createState(ORDERS_API_PROPS)
    const api = OpenApi.fromState(state)
    const operation = buildListOrdersOperation({
      parameters: { statuses: { type: 'string[]', in: 'query', description: 'Statuses of the orders', maxItems: 3 } },
    })

    // Act
    api.addOperation(operation)

    // Assert
    expect(createOpenapi(state).rootDoc.paths['/orders'].get.parameters).toMatchObject([
      { name: 'statuses', schema: { type: 'array', items: { type: 'string' }, maxItems: 3 } },
    ])
    expect(toRequestSchema(state, state.operations.listOrders!)).toMatchObject({
      properties: { query: { properties: { statuses: { type: 'array', items: { type: 'string' }, maxItems: 3 } } } },
    })
  })
})

describe.concurrent(createState, () => {
  const PROPS_WITH_UNCAPPED_DEFAULT_PARAMETER = {
    ...ORDERS_API_PROPS,
    defaultParameters: {
      filter: {
        type: 'object',
        in: 'query',
        description: 'Filter applied to every list',
        schema: z.object({ tags: z.array(z.string()) }),
      },
    },
  } as const

  it('leaves the caps out of a model, except the length of a tuple', ({ expect }) => {
    // Act
    const state = createState(ORDERS_API_PROPS)

    // Assert
    expect(state.schemas.Order.schema.properties).toStrictEqual({
      lines: { type: 'array', items: { type: 'string' } },
      tags: { type: 'object', additionalProperties: { type: 'string' } },
      labels: { type: 'object', additionalProperties: { type: 'string' } },
      destination: {
        type: 'array',
        items: { anyOf: [{ type: 'number' }, { type: 'number' }] },
        minItems: 2,
        maxItems: 2,
      },
    })
  })

  it('accepts a default parameter with an array of any size', ({ expect }) => {
    // Act
    const state = createState(PROPS_WITH_UNCAPPED_DEFAULT_PARAMETER)

    // Assert
    expect(state.defaultParameters?.filter).toMatchObject({
      schema: { properties: { tags: { type: 'array', items: { type: 'string' } } } },
    })
  })

  it('accepts options that do not mention the cap of request arrays and records', () => {
    // Act
    const options = { allowUnions: true }

    // Assert
    expectTypeOf(options).toMatchTypeOf<Options>()
  })
})
