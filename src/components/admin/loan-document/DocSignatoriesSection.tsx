import { formatDate } from '../../../format'
import type { AdminMember, LoanSignatoryApproval } from '../../../types'

interface DocSignatoriesSectionProps {
  signatories: AdminMember[]
  approvals: LoanSignatoryApproval[]
}

export function DocSignatoriesSection({ signatories, approvals }: DocSignatoriesSectionProps) {
  const approvalsByMember = new Map(approvals.map((approval) => [approval.signatoryMemberId, approval]))
  const signedMembers = new Set(signatories.map((signatory) => signatory.id))
  const signers = [
    ...signatories.map((signatory) => ({
      key: `member-${signatory.id}`,
      ...signatory,
      approval: approvalsByMember.get(signatory.id),
    })),
    ...approvals
      .filter((approval) => approval.signatoryMemberId === null || !signedMembers.has(approval.signatoryMemberId))
      .map((approval) => ({
        key: `approval-${approval.id}`,
        fullName: approval.signatureName,
        jobTitle: 'Authorized Signatory',
        workBranch: '',
        approval,
      })),
  ]

  return (
    <section className="doc-section doc-section-signatories">
      <div className="doc-sec-header">
        <span className="sec-num">SECTION 04</span>
        <h3 className="sec-title">SaccoAuthorization</h3>
        <span className="sec-tag">Official Governance Sign-off</span>
      </div>

      <div className="doc-signatories-grid">
        {signers.map((signatory) => (
          <div className="signatory-block" key={signatory.key}>
            <div className="signatory-title-row">
              <strong>{signatory.approval?.signatureName ?? signatory.fullName}</strong>
              <span className="signatory-role">
                {[signatory.jobTitle || 'Authorized Signatory', signatory.workBranch].filter(Boolean).join(' · ')}
              </span>
            </div>
            <div className="signatory-signing-zone">
              {signatory.approval && <span className="dancing-signature">{signatory.approval.signatureName}</span>}
              <div className="sign-line" />
              <span className="sign-label">{signatory.approval ? 'Electronic signature' : 'Authorized Signature'}</span>
            </div>
            <div className="date-line-wrap">
              <span className="date-label">Date:</span>
              <span className="date-blank">
                {signatory.approval ? formatDate(signatory.approval.signedAt) : '____ / ____ / 2026'}
              </span>
            </div>
          </div>
        ))}

      </div>
    </section>
  )
}
