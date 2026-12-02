import { useEffect, useMemo, useState } from 'react'
import { Award, CheckCircle2, Clock3, Lock, ShieldCheck, Vote } from 'lucide-react'
import { AnimatedFigure } from '../../AnimatedFigure'
import { formatDate } from '../../../format'
import { readJsonResponse, requestErrorMessage, requireOnline } from '../../../networkErrors'
import type { PollItem } from '../../../types'

interface MemberPollsViewProps {
  dataRefreshKey: number
}

function formatDateTime(value: string | null) {
  if (!value) return 'Open until closed by SACCO admin'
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

function outcomeSummary(poll: PollItem) {
  if (poll.totalVotes === 0) return 'No votes cast yet.'
  const leaders = poll.options.filter((opt) => poll.topOptionIds.includes(opt.id))
  if (!leaders.length) return ''
  const names = leaders.map((opt) => opt.label).join(' & ')
  const top = leaders[0]
  if (poll.status === 'closed') {
    return poll.isTie
      ? `Tied winner: ${names} (${top.voteCount} vote${top.voteCount === 1 ? '' : 's'} each · ${top.percentage}%)`
      : `Winning option: ${names} (${top.voteCount} vote${top.voteCount === 1 ? '' : 's'} · ${top.percentage}%)`
  }
  return poll.isTie
    ? `Highest votes (tied): ${names} (${top.voteCount} vote${top.voteCount === 1 ? '' : 's'} each · ${top.percentage}%)`
    : `Highest votes so far: ${names} (${top.voteCount} vote${top.voteCount === 1 ? '' : 's'} · ${top.percentage}%)`
}

export function MemberPollsView({ dataRefreshKey }: MemberPollsViewProps) {
  const [polls, setPolls] = useState<PollItem[]>([])
  const [selectedOptions, setSelectedOptions] = useState<Record<number, number>>({})
  const [loading, setLoading] = useState(true)
  const [votingPollId, setVotingPollId] = useState<number | null>(null)
  const [filter, setFilter] = useState<'all' | 'open' | 'closed'>('all')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/member/polls', { signal: controller.signal })
      .then(async (response) => {
        const result = await readJsonResponse<{ polls?: PollItem[]; error?: string }>(response)
        if (!response.ok) throw new Error(result.error ?? 'Could not load polls.')
        if (!controller.signal.aborted) {
          setPolls(result.polls ?? [])
          setError('')
        }
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (!controller.signal.aborted) {
          setError(requestErrorMessage(cause, 'Could not load polls.'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [dataRefreshKey])

  async function submitVote(poll: PollItem) {
    const optionId = selectedOptions[poll.id]
    if (!optionId) {
      setError('Select an option before submitting your vote.')
      return
    }
    const chosen = poll.options.find((opt) => opt.id === optionId)
    if (!window.confirm(`Submit your anonymous vote for “${chosen?.label ?? 'selected option'}”?\n\nOnce you vote, it is final and can never be changed.`)) {
      return
    }

    setVotingPollId(poll.id)
    setError('')
    setNotice('')
    try {
      requireOnline()
      const response = await fetch(`/api/member/polls/${poll.id}/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ optionId }),
      })
      const result = await readJsonResponse<{ message?: string; polls?: PollItem[]; error?: string }>(response)
      if (!response.ok) throw new Error(result.error ?? 'Could not record your vote.')
      setPolls(result.polls ?? [])
      setSelectedOptions((current) => {
        const next = { ...current }
        delete next[poll.id]
        return next
      })
      setNotice(result.message ?? 'Your anonymous vote has been recorded. Votes are final and cannot be changed.')
    } catch (cause) {
      setError(requestErrorMessage(cause, 'Could not record your vote.'))
    } finally {
      setVotingPollId(null)
    }
  }

  const openCount = useMemo(() => polls.filter((poll) => poll.status === 'open').length, [polls])
  const closedCount = polls.length - openCount
  const filteredPolls = useMemo(
    () => (filter === 'all' ? polls : polls.filter((poll) => poll.status === filter)),
    [polls, filter],
  )

  return (
    <section className="dashboard-content member-polls-page">
      <div className="dashboard-intro member-section-intro">
        <p className="dashboard-kicker">SACCO GOVERNANCE</p>
        <h1>Member Polls</h1>
        <p>
          Cast your vote on SACCO polls. Voting is completely anonymous — nobody can ever see who voted for which option — and once submitted, your vote cannot be changed.
        </p>
      </div>

      <div className="loan-progress-tabs" role="tablist" aria-label="Filter polls">
        {([
          { value: 'all', label: `All polls (${polls.length})` },
          { value: 'open', label: `Open (${openCount})` },
          { value: 'closed', label: `Closed results (${closedCount})` },
        ] as const).map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={filter === tab.value}
            className={filter === tab.value ? 'active' : ''}
            onClick={() => setFilter(tab.value)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className="member-form-inline-alert alert-success" role="status">
          <CheckCircle2 size={17} />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="member-form-inline-alert alert-error" role="alert">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <section className="statement-section">
          <p className="member-polls-empty">Loading SACCO polls…</p>
        </section>
      ) : filteredPolls.length === 0 ? (
        <section className="statement-section">
          <p className="member-polls-empty">No polls are available in this view yet.</p>
        </section>
      ) : (
        <div className="member-polls-list">
          {filteredPolls.map((poll) => {
            const canVote = poll.status === 'open' && !poll.hasVoted
            const chosenOptionId = selectedOptions[poll.id] ?? null
            const isVoting = votingPollId === poll.id

            return (
              <article className="statement-section member-poll-card" key={poll.id}>
                <div className="member-poll-header">
                  <div className="member-poll-badges">
                    <span className={`application-status-badge ${poll.status === 'open' ? 'approved' : 'disbursed'}`}>
                      {poll.status === 'open' ? <Vote size={14} /> : <Lock size={14} />}
                      {poll.status === 'open' ? 'Open for voting' : 'Closed'}
                    </span>
                    {poll.hasVoted && (
                      <span className="application-status-badge disbursed">
                        <CheckCircle2 size={14} /> Voted · Final
                      </span>
                    )}
                  </div>
                  <span className="member-poll-total">
                    <AnimatedFigure value={poll.totalVotes} format="number" /> total vote{poll.totalVotes === 1 ? '' : 's'}
                  </span>
                </div>

                <h2 className="member-poll-title">{poll.title}</h2>
                {poll.description && <p className="member-poll-desc">{poll.description}</p>}

                <div className="member-poll-meta-row">
                  <span><Clock3 size={14} /> Posted {formatDate(poll.createdAt)}</span>
                  <span>
                    {poll.status === 'closed' && poll.closedAt
                      ? `Closed ${formatDateTime(poll.closedAt)}`
                      : `Closing: ${formatDateTime(poll.closesAt)}`}
                  </span>
                </div>

                <div className={`member-poll-outcome ${poll.totalVotes > 0 ? 'has-votes' : ''}`}>
                  <Award size={16} />
                  <span>{outcomeSummary(poll)}</span>
                </div>

                <div className="member-poll-options">
                  {poll.options.map((opt) => {
                    const selected = chosenOptionId === opt.id
                    if (canVote) {
                      return (
                        <label
                          key={opt.id}
                          className={`loan-payout-account member-poll-option-card ${selected ? 'is-selected' : ''} ${opt.isLeading ? 'is-leading' : ''}`}
                        >
                          <div className="member-poll-option-top">
                            <span className="member-poll-radio-wrap">
                              <input
                                type="radio"
                                name={`poll-${poll.id}`}
                                value={opt.id}
                                checked={selected}
                                disabled={votingPollId !== null}
                                onChange={() => setSelectedOptions((current) => ({ ...current, [poll.id]: opt.id }))}
                              />
                              <strong>{opt.label}</strong>
                            </span>
                            <span className="member-poll-option-stats">
                              {opt.isLeading && <span className="member-poll-lead-pill">Highest votes</span>}
                              <span><AnimatedFigure value={opt.voteCount} format="number" /> ({opt.percentage}%)</span>
                            </span>
                          </div>
                          <div className="loan-progress-track" aria-hidden="true">
                            <div
                              className={`loan-progress-fill ${opt.isLeading ? 'is-leading' : ''}`}
                              style={{ width: `${opt.percentage}%` }}
                            />
                          </div>
                        </label>
                      )
                    }

                    return (
                      <div
                        key={opt.id}
                        className={`member-poll-result-card ${opt.isLeading ? 'is-leading' : ''}`}
                      >
                        <div className="member-poll-option-top">
                          <strong>{opt.label}</strong>
                          <span className="member-poll-option-stats">
                            {opt.isLeading && (
                              <span className="member-poll-lead-pill">
                                {poll.status === 'closed' ? (poll.isTie ? 'Tied winner' : 'Winner') : 'Highest votes'}
                              </span>
                            )}
                            <span><AnimatedFigure value={opt.voteCount} format="number" /> ({opt.percentage}%)</span>
                          </span>
                        </div>
                        <div className="loan-progress-track" aria-hidden="true">
                          <div
                            className={`loan-progress-fill ${opt.isLeading ? 'is-leading' : ''}`}
                            style={{ width: `${opt.percentage}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>

                {canVote ? (
                  <div className="member-poll-vote-footer">
                    <small className="member-poll-privacy-note">
                      <ShieldCheck size={14} /> Secret ballot: your vote is permanent and cannot be viewed or changed after submission.
                    </small>
                    <button
                      type="button"
                      className="submit-button"
                      disabled={!chosenOptionId || votingPollId !== null}
                      onClick={() => void submitVote(poll)}
                    >
                      <span>{isVoting ? 'Submitting Vote…' : 'Submit Final Vote'}</span>
                      <Vote size={17} />
                    </button>
                  </div>
                ) : (
                  <p className="member-poll-locked-note">
                    <Lock size={14} />
                    {poll.hasVoted
                      ? 'You voted in this poll. Individual choices are never stored, and votes cannot be changed.'
                      : 'This poll is closed. Showing final anonymous vote totals.'}
                  </p>
                )}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
