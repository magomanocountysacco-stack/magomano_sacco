import { useCallback, useEffect, useState } from 'react'
import { BadgeCheck, CalendarDays, CheckCircle2, FileSignature, RefreshCw } from 'lucide-react'
import { formatDate, standardizeName, currency } from '../../../format'
import { readJsonResponse, requestErrorMessage } from '../../../networkErrors'
import type { SignatoryLoanApplication } from '../../../types'

interface MemberSignatoryLoansViewProps {
  fullName: string
}

export function MemberSignatoryLoansView({ fullName }: MemberSignatoryLoansViewProps) {
  const [applications, setApplications] = useState<SignatoryLoanApplication[]>([])
  const [confirmedIds, setConfirmedIds] = useState<Set<number>>(() => new Set())
  const [loading, setLoading] = useState(true)
  const [signingId, setSigningId] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const fetchApplications = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch('/api/member/signatory/loan-applications', { signal })
    const result = await readJsonResponse<{ applications: SignatoryLoanApplication[]; error?: string }>(response)
    if (!response.ok) throw new Error(result.error ?? 'Could not load approved loan applications.')
    return result.applications
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void fetchApplications(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setApplications(result)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (!controller.signal.aborted) setError(requestErrorMessage(cause, 'Could not load approved loan applications.'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [fetchApplications])

  async function authorize(applicationId: number) {
    setSigningId(applicationId)
    setError('')
    setMessage('')
    try {
      const response = await fetch(`/api/member/signatory/loan-applications/${applicationId}/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ electronicSignature: true }),
      })
      const result = await readJsonResponse<{ message?: string; error?: string }>(response)
      if (!response.ok) throw new Error(result.error ?? 'Could not authorize this loan application.')
      setMessage(result.message ?? 'Loan application authorized and electronically signed.')
      setConfirmedIds((current) => {
        const next = new Set(current)
        next.delete(applicationId)
        return next
      })
      await refreshApplications()
    } catch (cause) {
      setError(requestErrorMessage(cause, 'Could not authorize this loan application.'))
    } finally {
      setSigningId(null)
    }
  }

  async function refreshApplications() {
    setLoading(true)
    setError('')
    try {
      setApplications(await fetchApplications())
    } catch (cause) {
      setError(requestErrorMessage(cause, 'Could not load approved loan applications.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="dashboard-content application-content">
      <div className="dashboard-intro">
        <h1>Authorize approved loans</h1>
        <p>Review loan requests approved by the SACCO administrator and add your electronic signatory authorization.</p>
      </div>

      <section className="statement-section signatory-authorizations-section" aria-label="Approved loan requests for signatory authorization">
        <div className="statement-heading">
          <div>
            <h2>Admin-approved loan requests</h2>
            <span className="statement-total">
              {loading ? 'Loading…' : `${applications.length} awaiting or completed authorizations`}
            </span>
          </div>
          <div className="statement-heading-actions">
            <FileSignature size={19} aria-hidden="true" />
            <button type="button" className="statement-filter-trigger" onClick={() => void refreshApplications()} disabled={loading || signingId !== null}>
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
        </div>

        {error && <p className="statement-error" role="alert">{error}</p>}
        {message && <p className="form-message success" role="status">{message}</p>}

        {applications.length > 0 ? (
          <div className="loan-application-status-list">
            {applications.map((application) => {
              const isSigned = Boolean(application.signedAt)
              const isConfirmed = confirmedIds.has(application.id)
              return (
                <article className="loan-application-status-card signatory-authorization-card" key={application.id}>
                  <div className="loan-application-status-top">
                    <div>
                      <span className="application-date">
                        <CalendarDays size={14} /> Applied {formatDate(application.appliedAt)}
                      </span>
                      <h3>{currency.format(application.requestedAmount)}</h3>
                    </div>
                    <span className={`application-status-badge ${isSigned ? 'disbursed' : 'approved'}`}>
                      {isSigned ? <CheckCircle2 size={15} /> : <BadgeCheck size={15} />}
                      {isSigned ? 'Authorized by you' : 'Admin approved'}
                    </span>
                  </div>
                  <p><strong>Member:</strong> {application.memberName}</p>
                  <p><strong>Purpose:</strong> {application.purpose}</p>
                  <p><strong>Repayment term:</strong> {application.repaymentMonths} months</p>

                  {isSigned ? (
                    <small>
                      Electronically signed as {application.signatureName} on {formatDate(application.signedAt ?? '')}.
                    </small>
                  ) : (
                    <div className="signatory-authorization-action">
                      <label className="loan-electronic-consent">
                        <input
                          type="checkbox"
                          checked={isConfirmed}
                          onChange={(event) => setConfirmedIds((current) => {
                            const next = new Set(current)
                            if (event.target.checked) next.add(application.id)
                            else next.delete(application.id)
                            return next
                          })}
                          disabled={signingId !== null}
                        />
                        <span>
                          I agree to use my typed name, <strong>{standardizeName(fullName)}</strong>, as my electronic signature to authorize this loan.
                        </span>
                      </label>
                      <button
                        type="button"
                        className="submit-button"
                        onClick={() => void authorize(application.id)}
                        disabled={!isConfirmed || signingId !== null}
                      >
                        <span>{signingId === application.id ? 'Signing…' : 'Authorize & sign'}</span>
                        <FileSignature size={17} />
                      </button>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        ) : !loading && !error ? (
          <p className="empty-statement">There are no admin-approved loan requests awaiting signatory authorization.</p>
        ) : loading ? (
          <p className="empty-statement">Loading approved loan requests…</p>
        ) : null}
      </section>
    </section>
  )
}
