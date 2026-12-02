import { describe, expect, it } from 'vitest'
import { finite, flag, list, text } from './read'

describe('reading stored data', () => {
  it('keeps what has the right type, and falls back otherwise', () => {
    expect(text('hello', 3)).toBe('hel')
    expect(text(5, 3, 'x')).toBe('x')
    expect(text('a long one')).toBe('a long one')
    expect(finite(2.5)).toBe(2.5)
    expect(finite(Number.NaN, 7)).toBe(7)
    expect(finite('3')).toBe(0)
    expect(list('x')).toEqual([])
    expect(list([1])).toEqual([1])
    expect(flag('true')).toBe(false)
    expect(flag(true)).toBe(true)
  })
})
