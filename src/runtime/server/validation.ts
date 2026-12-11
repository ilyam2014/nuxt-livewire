import type { StandardSchemaV1 } from '@standard-schema/spec'
import type { ValidationErrors } from '../action-state.js'

export class FormValidationError extends Error {
  constructor(readonly errors: ValidationErrors) {
    super('Form validation failed')
    this.name = 'FormValidationError'
  }
}

export async function validate<Output>(schema: StandardSchemaV1<unknown, Output>, input: unknown): Promise<Output> {
  const result = await schema['~standard'].validate(input)
  if (!result.issues) return result.value

  const errors = Object.create(null) as ValidationErrors
  for (const issue of result.issues) {
    const path = issue.path?.map(segment => String(typeof segment === 'object' ? segment.key : segment)).join('.') ?? ''
    const messages = errors[path] ??= []
    messages.push(issue.message)
  }
  throw new FormValidationError(errors)
}
