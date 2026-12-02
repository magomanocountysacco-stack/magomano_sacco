import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, Award, CheckCircle2, Lock, Plus, Trash2, Users, Vote, X } from 'lucide-react'
import { AnimatedFigure } from '../../AnimatedFigure'
import { formatDate } from '../../../format'
import { readJsonResponse, requestErrorMessage, requireOnline } from '../../../networkErrors'
import type { PollItem } from '../../../types'

interface AdminPollsViewProps {
  refreshKey?: number
  onRefresh?: () => Promise<void>
}

function formatDateTime(value: string | null) {
  if (!value) return 'No auto-close'
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const date = new Date(normalized)
  if (Number.isNaN(date.getTime())) return formatDate(value)
  return date.toLocaleString('en-KE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function describeOutcome(poll: PollItem) {
  if (poll.totalVotes === 0) return 'No votes cast yet.'
  const leaders = poll.options.filter((opt) => poll.topOptionIds.includes(opt.id))
  if (!leaders.length) return ''
  const names = leaders.map((opt) => opt.label).join(' & ')
  const leader = leaders[0]
  if (poll.status === 'closed') {
    return poll.isTie
      ? `Tied result: ${names} (${leader.voteCount} vote${leader.voteCount === 1 ? '' : 's'} each · ${leader.percentage}%)`
      : `Winner: ${names} (${leader.voteCount} vote${leader.voteCount === 1 ? '' : 's'} · ${leader.percentage}%)`
  }
  return poll.isTie
    ? `Currently tied at top: ${names} (${leader.voteCount} vote${leader.voteCount === 1 ? '' : 's'} each · ${leader.percentage}%)`
    : `Highest votes so far: ${names} (${leader.voteCount} vote${leader.voteCount === 1 ? '' : 's'} · ${leader.percentage}%)`
}

export function AdminPollsView({ refreshKey = 0, onRefresh }: AdminPollsViewProps) {
  const [polls, setPolls] = useState<PollItem[]>([])
  const [eligibleMembersCount, setEligibleMembersCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [options, setOptions] = useState<string[]>(['', ''])
  const [closesAt, setClosesAt] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [workingPollId, setWorkingPollId] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'open' | 'closed'>('all')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const fetchPolls = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch('/api/admin/polls', { signal })
    const result = await readJsonResponse<{ polls?: PollItem[]; eligibleMembersCount?: number; error?: string }>(response)
    if (!response.ok) throw new Error(result.error ?? 'Could not load polls.')
    return {
      polls: result.polls ?? [],
      eligibleMembersCount: Number(result.eligibleMembersCount ?? 0),
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchPolls(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setPolls(data.polls)
          setEligibleMembersCount(data.eligibleMembersCount)
          setHistoryError('')
        }
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (!controller.signal.aborted) {
          setHistoryError(requestErrorMessage(cause, 'Could not load polls.'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [fetchPolls, refreshKey])

  function updateOption(index: number, value: string) {
    setOptions((current) => current.map((item, idx) => (idx === index ? value : item)))
  }

  function addOption() {
    setOptions((current) => (current.length < 10 ? [...current, ''] : current))
  }

  function removeOption(index: number) {
    setOptions((current) => (current.length > 2 ? current.filter((_, idx) => idx !== index) : current))
  }

  async function createPoll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')

    const cleanTitle = title.trim()
    const cleanDescription = description.trim()
    const cleanOptions = options.map((opt) => opt.trim()).filter(Boolean)

    if (cleanTitle.length < 3) {
      setError('Enter a poll question of at least 3 characters.')
      return
    }
    if (cleanOptions.length < 2) {
      setError('Enter at least 2 poll options.')
      return
    }
    if (new Set(cleanOptions.map((opt) => opt.toLowerCase())).size !== cleanOptions.length) {
      setError('Poll options must be distinct.')
      return
    }

    let isoClosesAt: string | null = null
    if (closesAt.trim()) {
      const parsed = new Date(closesAt)
      if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
        setError('Closing date and time must be in the future.')
        return
      }
      isoClosesAt = parsed.toISOString()
    }

    if (!window.confirm(`Publish poll “${cleanTitle}” with ${cleanOptions.length} options? Members will be able to cast one final, anonymous vote each.`)) {
      return
    }

    setSubmitting(true)
    try {
      requireOnline()
      const response = await fetch('/api/admin/polls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: cleanTitle,
          description: cleanDescription,
          options: cleanOptions,
          closesAt: isoClosesAt,
        }),
      })
      const result = await readJsonResponse<{
        message?: string
        polls?: PollItem[]
        eligibleMembersCount?: number
        error?: string
      }>(response)
      if (!response.ok) throw new Error(result.error ?? 'Could not create poll.')
      setPolls(result.polls ?? [])
      if (typeof result.eligibleMembersCount === 'number') {
        setEligibleMembersCount(result.eligibleMembersCount)
      }
      setNotice(result.message ?? 'Poll published for member voting.')
      setTitle('')
      setDescription('')
      setOptions(['', ''])
      setClosesAt('')
      await onRefresh?.()
    } catch (cause) {
      setError(requestErrorMessage(cause, 'Could not publish poll.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function closePoll(poll: PollItem) {
    if (!window.confirm(`Close “${poll.title}” now? Members will no longer be able to vote and final results will lock.`)) {
      return
    }
    setWorkingPollId(poll.id)
    setError('')
    setNotice('')
    try {
      requireOnline()
      const response = await fetch(`/api/admin/polls/${poll.id}/close`, { method: 'POST' })
      const result = await readJsonResponse<{
        message?: string
        polls?: PollItem[]
        eligibleMembersCount?: number
        error?: string
      }>(response)
      if (!response.ok) throw new Error(result.error ?? 'Could not close poll.')
      setPolls(result.polls ?? [])
      if (typeof result.eligibleMembersCount === 'number') {
        setEligibleMembersCount(result.eligibleMembersCount)
      }
      setNotice(result.message ?? 'Poll closed.')
      await onRefresh?.()
    } catch (cause) {
      setError(requestErrorMessage(cause, 'Could not close poll.'))
    } finally {
      setWorkingPollId(null)
    }
  }

  async function deletePoll(poll: PollItem) {
    if (!window.confirm(`Permanently delete “${poll.title}” and its recorded totals? This cannot be undone.`)) {
      return
    }
    setWorkingPollId(poll.id)
    setError('')
    setNotice('')
    try {
      requireOnline()
      const response = await fetch(`/api/admin/polls/${poll.id}`, { method: 'DELETE' })
      const result = await readJsonResponse<{
        message?: string
        polls?: PollItem[]
        eligibleMembersCount?: number
        error?: string
      }>(response)
      if (!response.ok) throw new Error(result.error ?? 'Could not delete poll.')
      setPolls(result.polls ?? [])
      if (typeof result.eligibleMembersCount === 'number') {
        setEligibleMembersCount(result.eligibleMembersCount)
      }
      setNotice(result.message ?? 'Poll deleted.')
      await onRefresh?.()
    } catch (cause) {
      setError(requestErrorMessage(cause, 'Could not delete poll.'))
    } finally {
      setWorkingPollId(null)
    }
  }

  const openCount = useMemo(() => polls.filter((poll) => poll.status === 'open').length, [polls])
  const closedCount = polls.length - openCount
  const filteredPolls = useMemo(
    () => (filter === 'all' ? polls : polls.filter((poll) => poll.status === filter)),
    [polls, filter],
  )

  return (
    <div className="admin-view-panel admin-polls-view">
      <header className="view-intro-header">
        <div>
          <h1 className="view-page-title">Member Polls</h1>
          <p className="view-page-desc">
            Create secret-ballot polls for SACCO members. Individual choices are never recorded or shown — only anonymous option totals and winning results.
          </p>
        </div>
        <div className="view-intro-meta">
          <span className="count-pill">Open: <strong>{openCount}</strong></span>
          <span className="count-pill">Closed: <strong>{closedCount}</strong></span>
        </div>
      </header>

      {notice && (
        <div className="admin-banner-alert alert-success" role="status">
          <CheckCircle2 size={16} />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="admin-banner-alert alert-error" role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      <form className="admin-poll-form admin-section-card" onSubmit={(e) => void createPoll(e)}>
        <div className="admin-charge-form-heading">
          <span className="admin-charge-form-icon"><Vote size={20} /></span>
          <div>
            <h2>Publish a New Poll</h2>
            <p>Members can cast one vote per poll. Once submitted, votes cannot be changed and remain completely anonymous.</p>
          </div>
        </div>

        <div className="admin-poll-form-grid">
          <label className="admin-poll-span-full">
            Poll Question
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={160}
              minLength={3}
              required
              placeholder="e.g. Preferred AGM date for 2026 dividend review"
            />
          </label>

          <label className="admin-poll-span-full">
            Context / Details (optional)
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={600}
              rows={2}
              placeholder="Provide brief background information to help members decide..."
            />
          </label>

          <div className="admin-poll-options-editor admin-poll-span-full">
            <div className="admin-poll-options-header">
              <span>Voting Options ({options.length} / 10)</span>
              {options.length < 10 && (
                <button type="button" className="table-btn-view" onClick={addOption}>
                  <Plus size={14} /> Add Option
                </button>
              )}
            </div>
            <div className="admin-poll-option-inputs">
              {options.map((option, index) => (
                <div className="admin-poll-option-row" key={index}>
                  <input
                    type="text"
                    value={option}
                    onChange={(e) => updateOption(index, e.target.value)}
                    maxLength={120}
                    required
                    placeholder={`Option ${index + 1}`}
                    aria-label={`Option ${index + 1}`}
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      className="table-btn-view admin-poll-remove-option"
                      onClick={() => removeOption(index)}
                      aria-label={`Remove option ${index + 1}`}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <label>
            Auto-Close Date &amp; Time (optional)
            <input
              type="datetime-local"
              value={closesAt}
              onChange={(e) => setClosesAt(e.target.value)}
            />
          </label>
        </div>

        <div className="admin-poll-form-footer">
          <span className="terms-note">
            <Lock size={14} /> Secret ballot: only aggregate vote totals per option are stored.
          </span>
          <button type="submit" className="submit-button" disabled={submitting}>
            <span>{submitting ? 'Publishing Poll…' : 'Publish Poll'}</span>
          </button>
        </div>
      </form>

      <section className="admin-section-card admin-polls-list-section">
        <div className="table-controls-bar">
          <div>
            <h2>Published Polls</h2>
            <p className="admin-poll-subcopy">
              Approved members eligible to vote: <strong>{eligibleMembersCount}</strong>
            </p>
          </div>
          <div className="filter-chips" role="tablist" aria-label="Filter polls">
            {([
              { key: 'all', label: `All (${polls.length})` },
              { key: 'open', label: `Open (${openCount})` },
              { key: 'closed', label: `Closed (${closedCount})` },
            ] as const).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={filter === tab.key}
                className={`filter-chip ${filter === tab.key ? 'active' : ''}`}
                onClick={() => setFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {historyError && (
          <div className="admin-banner-alert alert-error" role="alert">
            <AlertCircle size={16} />
            <span>{historyError}</span>
          </div>
        )}

        {loading ? (
          <p className="terms-note">Loading polls…</p>
        ) : filteredPolls.length === 0 ? (
          <p className="terms-note">No polls match this view yet.</p>
        ) : (
          <div className="admin-poll-cards">
            {filteredPolls.map((poll) => {
              const busy = workingPollId === poll.id
              const turnoutPct = eligibleMembersCount > 0
                ? Math.min(100, Math.round((poll.totalVotes / eligibleMembersCount) * 1000) / 10)
                : 0
              return (
                <article className="admin-poll-card" key={poll.id}>
                  <div className="admin-poll-card-header">
                    <div>
                      <div className="admin-poll-badges">
                        <span className={`status-pill ${poll.status === 'open' ? 'status-approved' : 'status-pending'}`}>
                          {poll.status === 'open' ? 'OPEN' : 'CLOSED'}
                        </span>
                        <span className="badge-id">
                          <Users size={12} /> <AnimatedFigure value={poll.totalVotes} format="number" /> vote{poll.totalVotes === 1 ? '' : 's'} ({turnoutPct}% turnout)
                        </span>
                      </div>
                      <h3>{poll.title}</h3>
                      {poll.description && <p className="admin-poll-desc">{poll.description}</p>}
                    </div>
                    <div className="admin-poll-meta-times">
                      <span>Published {formatDate(poll.createdAt)}</span>
                      {poll.status === 'closed' && poll.closedAt
                        ? <span>Closed {formatDateTime(poll.closedAt)}</span>
                        : <span>{poll.closesAt ? `Closes ${formatDateTime(poll.closesAt)}` : 'Open until closed'}</span>}
                    </div>
                  </div>

                  <div className={`admin-poll-outcome-banner ${poll.totalVotes > 0 ? 'has-votes' : ''}`}>
                    <Award size={16} />
                    <span>{describeOutcome(poll)}</span>
                  </div>

                  <div className="admin-poll-results">
                    {poll.options.map((opt) => (
                      <div className={`admin-poll-result-row ${opt.isLeading ? 'is-leading' : ''}`} key={opt.id}>
                        <div className="admin-poll-result-label">
                          <span>{opt.label}</span>
                          <div className="admin-poll-result-stats">
                            {opt.isLeading && (
                              <span className="admin-poll-leader-tag">
                                {poll.status === 'closed' ? (poll.isTie ? 'Tied Winner' : 'Winner') : 'Highest Votes'}
                              </span>
                            )}
                            <strong>
                              <AnimatedFigure value={opt.voteCount} format="number" /> ({opt.percentage}%)
                            </strong>
                          </div>
                        </div>
                        <div className="loan-progress-track" aria-hidden="true">
                          <div
                            className={`loan-progress-fill ${opt.isLeading ? 'is-leading' : ''}`}
                            style={{ width: `${opt.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="admin-poll-card-actions">
                    {poll.status === 'open' && (
                      <button
                        type="button"
                        className="table-btn-view"
                        disabled={busy}
                        onClick={() => void closePoll(poll)}
                      >
                        <Lock size={14} /> {busy ? 'Closing…' : 'Close Poll'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="drawer-delete-btn"
                      disabled={busy}
                      onClick={() => void deletePoll(poll)}
                    >
                      <Trash2 size={14} /> Delete Poll
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
