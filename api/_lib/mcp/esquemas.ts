import type { StandardSchemaWithJSON } from '@modelcontextprotocol/server'
import { z } from 'zod'

/**
 * Esquemas que aguantan una conversación abierta cuando se publica una versión.
 *
 * Los clientes (Claude) guardan la definición de cada herramienta al conectarse
 * y no la vuelven a pedir. Con la definición vieja:
 *   · validan la respuesta: si el servidor agregó un campo y el esquema decía
 *     `additionalProperties: false`, la rechazan aunque todo haya salido bien;
 *   · no conocen las opciones nuevas y mandan `true` como el texto "true".
 */

function sinCerrar(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sinCerrar)
  if (!v || typeof v !== 'object') return v
  const o = v as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(o)
      .filter(([k, x]) => !(k === 'additionalProperties' && x === false))
      .map(([k, x]) => [k, sinCerrar(x)]),
  )
}

/** El mismo esquema de salida, publicado sin prohibir campos de más. */
export function salidaAbierta<T extends z.ZodType>(esquema: T): T {
  const std = esquema['~standard'] as unknown as StandardSchemaWithJSON['~standard']
  const abierto: StandardSchemaWithJSON = {
    '~standard': {
      ...std,
      jsonSchema: {
        input: (o) => sinCerrar(std.jsonSchema.input(o)) as Record<string, unknown>,
        output: (o) => sinCerrar(std.jsonSchema.output(o)) as Record<string, unknown>,
      },
    },
  }
  return abierto as unknown as T
}

/** Una opción sí/no que también entiende "true" y "false". */
export const siNo = z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean())
