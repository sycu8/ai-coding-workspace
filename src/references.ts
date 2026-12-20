import { secretPattern } from './projects.ts'
export function references(rows: unknown, limit: number) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 5)
    throw Error('Choose one to five attachments.')
  const result: Record<string, string> = Object.create(null)
  const cap = Math.floor(limit / rows.length)
  for (const [i, row] of rows.entries()) {
    if (
      typeof row?.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 200 ||
      typeof row.text !== 'string' ||
      !row.text.trim() ||
      row.text.length > 16000 ||
      row.text.includes('\0') ||
      secretPattern.test(row.name + ' ' + row.text)
    )
      throw Error('Invalid or sensitive attachment.')
    const shortened = row.truncated || row.text.length > cap
    result[i + 1 + '. ' + row.name] = shortened
      ? row.text.slice(0, cap - 15) + '\n[… shortened]'
      : row.text
  }
  return result
}
