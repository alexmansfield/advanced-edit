/**
 * A problem the person using the app can fix, worded for them: "The end must
 * come after the start." The IPC layer passes its message to the screen as
 * is; any other error is a bug and is logged instead.
 */
export class UserError extends Error {
  override name = 'UserError'
}

const LONGEST_TITLE = 255

/** A title trimmed of surrounding space, or a UserError if there's nothing left. */
export function requireTitle(value: unknown): string {
  const title = typeof value === 'string' ? value.trim() : ''

  if (title === '') {
    throw new UserError('Give it a title.')
  }

  if (title.length > LONGEST_TITLE) {
    throw new UserError(`Keep the title under ${LONGEST_TITLE} characters.`)
  }

  return title
}

/** Optional text such as notes or a description: trimmed, and null when empty. */
export function optionalText(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''

  return text === '' ? null : text
}
