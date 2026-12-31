/** Asking a question: the empty question is refused, the answer shows its complaints, an error can be retried. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiService } from '@/services'
import AskComplaints from './AskComplaints'

vi.mock('@/services', () => ({ aiService: { ask: vi.fn() } }))
const auth = vi.hoisted(() => ({ user: { role: 'admin' } }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }))

const ANSWER = {
  question: 'Which area has the most garbage?',
  answer: 'Dilsukhnagar is first with 10 of 32 Garbage complaints.',
  evidence: 'enough',
  citations: [
    { id: 20, reference: 'CIV-2026-000020', category: 'Garbage', area: 'Dilsukhnagar', status: 'Closed', text: 'Garbage heap', found_by: ['tfidf'] },
  ],
  figures: [{ label: 'Dilsukhnagar', count: 10 }],
  links: [{ from: 'Garbage', to: 'Dilsukhnagar', kind: 'area', complaints: 10 }],
  groups: [],
  steps: [{ step: 1, tool: 'understand', action: 'Read the question', result: 'rank question' }],
  search_complete: true,
  complaints_searched: 171,
  processing_time_ms: 12,
}

const renderPage = () => render(<MemoryRouter><AskComplaints /></MemoryRouter>)
const submit = (text) => {
  fireEvent.change(screen.getByLabelText(/your question/i), { target: { value: text } })
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
}

beforeEach(() => {
  auth.user = { role: 'admin' }
  aiService.ask.mockReset()
})
afterEach(cleanup)

describe('<AskComplaints>', () => {
  it('asks for a question before sending anything', () => {
    renderPage()
    submit('  ')
    expect(screen.getByText('Type a question first.')).toBeTruthy()
    expect(aiService.ask).not.toHaveBeenCalled()
  })

  it('shows the answer with links to the complaints behind it', async () => {
    aiService.ask.mockResolvedValue(ANSWER)
    renderPage()
    submit(' Which area has the most garbage? ')
    expect(await screen.findByText(ANSWER.answer)).toBeTruthy()
    expect(aiService.ask).toHaveBeenCalledWith('Which area has the most garbage?')
    expect(screen.getByRole('link', { name: /CIV-2026-000020/ }).getAttribute('href')).toBe('/admin/complaints/20')
  })

  it('opens complaints in the officer workspace for officers', async () => {
    auth.user = { role: 'officer' }
    aiService.ask.mockResolvedValue(ANSWER)
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Which complaints are overdue?' }))
    expect((await screen.findByRole('link', { name: /CIV-2026-000020/ })).getAttribute('href')).toBe('/officer/complaints/20')
  })

  it('reports a failure and can try again', async () => {
    aiService.ask.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ANSWER)
    renderPage()
    submit('Which area has the most garbage?')
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }))
    expect(await screen.findByText(ANSWER.answer)).toBeTruthy()
    expect(aiService.ask).toHaveBeenCalledTimes(2)
  })
})
