import { describe, expect, it } from 'vitest'
import { formatCurrency, formatDate, formatDateInput, formatDateTime, formatNumber, toIST } from './format'

describe('Indian number formatting', () => {
  it('groups digits in lakhs and crores', () => {
    expect(formatNumber(120000)).toBe('1,20,000')
    expect(formatNumber(12345678)).toBe('1,23,45,678')
  })

  it('formats rupees with the ₹ sign and Indian grouping', () => {
    expect(formatCurrency(120000)).toBe('₹1,20,000')
    expect(formatCurrency(999)).toBe('₹999')
  })

  it('writes large amounts in lakh and crore words when compact', () => {
    expect(formatCurrency(150000, { compact: true })).toBe('₹1.5 lakh')
    expect(formatCurrency(25_000_000, { compact: true })).toBe('₹2.5 crore')
    expect(formatCurrency(50000, { compact: true })).toBe('₹50,000')
  })

  it('shows an em dash for missing values', () => {
    expect(formatCurrency(null)).toBe('—')
    expect(formatNumber('')).toBe('—')
  })
})

describe('dates in IST, DD-MM-YYYY', () => {
  // 20:00 UTC on 18 December is 01:30 IST on 19 December, whatever time zone runs the test.
  const lateUtc = '2026-12-18T20:00:00Z'

  it('shows the Indian calendar day', () => {
    expect(formatDate(lateUtc)).toBe('19-12-2026')
    expect(formatDateInput(lateUtc)).toBe('2026-12-19')
  })

  it('shows the Indian wall-clock time', () => {
    expect(formatDateTime(lateUtc)).toBe('19-12-2026, 1:30 AM')
    expect(toIST('2026-01-01T00:00:00Z').getHours()).toBe(5)
    expect(toIST('2026-01-01T00:00:00Z').getMinutes()).toBe(30)
  })

  it('accepts other patterns and invalid input', () => {
    expect(formatDate(lateUtc, 'MMM yyyy')).toBe('Dec 2026')
    expect(formatDate('not a date')).toBe('—')
  })
})
