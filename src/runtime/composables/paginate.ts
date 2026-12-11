function positiveInt(value: number, fallback: number) {
  return Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : fallback
}

export function paginate(total: number, requestedPage: number, perPage = 10) {
  const count = Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : 0
  const limit = positiveInt(perPage, 10)
  const pageCount = Math.max(1, Math.ceil(count / limit))
  const page = Math.min(positiveInt(requestedPage, 1), pageCount)
  return { page, pageCount, limit, offset: (page - 1) * limit, hasPrevious: page > 1, hasNext: page < pageCount }
}
