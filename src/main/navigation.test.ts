import { describe, expect, it } from 'vitest'
import { isSafeExternalLink } from './navigation'

describe('isSafeExternalLink', () => {
  it.each([
    'https://github.com/alexmansfield/advanced-edit',
    'http://example.com',
    'mailto:someone@example.com'
  ])('opens %s in the browser', (url) => expect(isSafeExternalLink(url)).toBe(true))

  it.each([
    'file:///Applications/Calculator.app',
    'smb://server/share',
    'javascript:alert(1)',
    'media://file/1',
    'x-apple.systempreferences:com.apple.preference.security',
    'not a url',
    ''
  ])('refuses %s', (url) => expect(isSafeExternalLink(url)).toBe(false))
})
