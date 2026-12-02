import {
  ApiError,
  getStatementFilters,
  json,
  loanApplicationHash,
  readJson,
} from './shared.js'
import { getMemberBorrowingCapacity } from './member-dashboard.js'

function standardizeName(value) {
  return value.trim().toLocaleLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, boundary, letter) =>
    `${boundary}${letter.toLocaleUpperCase()}`)
}

async function applyForLoan(request, session, env) {
  const body = await readJson(request)
  const requestedAmount = Math.round(Number(body.requestedAmount) * 100) / 100
  const repaymentMonths = Number(body.repaymentMonths)
  const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : ''
  const payoutAccount = body.payoutAccount
  if (body.securityType !== undefined && body.securityType !== 'savings') {
    throw new ApiError('Savings is the only accepted loan security.')
  }
  if (!Number.isFinite(requestedAmount) || requestedAmount < 2000 || requestedAmount > 1_000_000_000) {
    throw new ApiError('Enter a loan amount of at least KES 2,000.')
  }
  if (!Number.isInteger(repaymentMonths) || repaymentMonths < 1 || repaymentMonths > 120) {
    throw new ApiError('Choose a repayment period from 1 to 120 months.')
  }
  if (purpose.length < 3 || purpose.length > 500) {
    throw new ApiError('Enter a loan purpose between 3 and 500 characters.')
  }
  if (!['primary', 'secondary'].includes(payoutAccount)) {
    throw new ApiError('Choose the bank account where loan funds should be deposited.')
  }
  if (body.electronicSignature !== true) {
    throw new ApiError('Confirm your electronic signature to submit the application.')
  }

  // Fetch member details and borrowing capacity concurrently in one roundtrip
  const [member, capacity] = await Promise.all([
    env.DB.prepare(`
      SELECT full_name AS fullName,
        CASE WHEN ? = 'primary' THEN bank_name ELSE bank_two_name END AS bankName,
        CASE WHEN ? = 'primary' THEN bank_branch ELSE bank_two_branch END AS bankBranch,
        CASE WHEN ? = 'primary' THEN bank_account_name ELSE bank_two_account_name END AS accountName,
        CASE WHEN ? = 'primary' THEN bank_account_number ELSE bank_two_account_number END AS accountNumber
      FROM members WHERE id = ?
    `).bind(payoutAccount, payoutAccount, payoutAccount, payoutAccount, session.memberId).first(),
    getMemberBorrowingCapacity(env, session.memberId),
  ])

  if (!member?.bankName || !member.accountNumber) {
    throw new ApiError('The selected bank account is incomplete. Update your member profile before applying.')
  }
  if (requestedAmount > capacity.availableBalance) {
    throw new ApiError(`Requested loan exceeds your available borrowing balance of ${Number(capacity.availableBalance).toFixed(2)}.`)
  }

  const signatureName = standardizeName(member.fullName)
  const effectivePurpose = purpose
  const signedAt = new Date().toISOString().replace('T', ' ').slice(0, 19)

  // Recheck borrowing capacity in the insert itself so concurrent applications
  // cannot both pass the earlier read and exceed the member's limit.
  const insertResult = await env.DB.prepare(`
    INSERT INTO loan_applications (
      member_id, requested_amount, repayment_months, purpose, security_type,
      payout_bank_name, payout_bank_branch, payout_account_name, payout_account_number,
      electronic_signature_name, electronically_signed_at
    )
    SELECT ?, ?, ?, ?, 'savings', ?, ?, ?, ?, ?, ?
    WHERE ? <= CAST(MAX(0,
      COALESCE((SELECT SUM(CASE WHEN entry_type = 'deposit' THEN amount ELSE -amount END)
        FROM savings_transactions WHERE member_id = ?), 0)
      - COALESCE((SELECT SUM(outstanding_balance)
        FROM member_loans WHERE member_id = ? AND outstanding_balance > 0), 0)
      - COALESCE((SELECT SUM(requested_amount * 1.1)
        FROM loan_applications WHERE member_id = ? AND status IN ('pending', 'approved')), 0)
    ) * 0.9 * 100 AS INTEGER) / 100.0
  `).bind(
    session.memberId,
    requestedAmount,
    repaymentMonths,
    effectivePurpose,
    member.bankName,
    member.bankBranch ?? '',
    member.accountName ?? '',
    member.accountNumber,
    signatureName,
    signedAt,
    requestedAmount,
    session.memberId,
    session.memberId,
    session.memberId,
  ).run()

  if (!insertResult.meta.changes) {
    const latestCapacity = await getMemberBorrowingCapacity(env, session.memberId)
    throw new ApiError(`Requested loan exceeds your available borrowing balance of ${Number(latestCapacity.availableBalance).toFixed(2)}.`)
  }

  const applicationId = insertResult.meta.last_row_id
  const securityHash = loanApplicationHash({
    id: applicationId,
    memberId: session.memberId,
    requestedAmount,
    repaymentMonths,
    purpose: effectivePurpose,
    payoutBankName: member.bankName,
    payoutBankBranch: member.bankBranch ?? '',
    payoutAccountName: member.accountName ?? '',
    payoutAccountNumber: member.accountNumber,
    electronicSignatureName: signatureName,
    electronicallySignedAt: signedAt,
  })

  await env.DB.prepare('UPDATE loan_applications SET security_hash = ? WHERE id = ?')
    .bind(securityHash, applicationId).run()

  const totalRepayable = Math.round(requestedAmount * 1.1 * 100) / 100
  const monthlyInstallment = Math.round(totalRepayable / repaymentMonths * 100) / 100
  return json({
    message: `Application submitted. At 10% interest, total repayment is ${totalRepayable.toFixed(2)} over ${repaymentMonths} months (about ${monthlyInstallment.toFixed(2)} per month).`,
    totalRepayable,
    monthlyInstallment,
  }, 201)
}

async function memberLoanApplications(request, session, env) {
  const url = new URL(request.url)
  const page = Number(url.searchParams.get('page') ?? '1')
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000) {
    throw new ApiError('Choose a valid application page.')
  }
  const filters = getStatementFilters(url, { status: true })
  if (filters.status && !['pending', 'approved', 'rejected', 'disbursed', 'decision'].includes(filters.status)) {
    throw new ApiError('Choose a valid loan application status filter.')
  }
  const where = ['member_id = ?']
  const params = [session.memberId]
  if (filters.from) {
    where.push('applied_at >= ?')
    params.push(`${filters.from} 00:00:00`)
  }
  if (filters.to) {
    where.push('applied_at <= ?')
    params.push(`${filters.to} 23:59:59`)
  }
  if (filters.search) {
    where.push('(purpose LIKE ? OR status LIKE ?)')
    params.push(`%${filters.search}%`, `%${filters.search}%`)
  }
  if (filters.status) {
    if (filters.status === 'decision') {
      where.push("status IN ('approved', 'rejected')")
    } else {
      where.push('status = ?')
      params.push(filters.status)
    }
  }
  const whereSql = `WHERE ${where.join(' AND ')}`
  const pageSize = 10
  const offset = (page - 1) * pageSize
  const [count, items] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM loan_applications ${whereSql}`).bind(...params).first(),
    env.DB.prepare(`
      SELECT id, requested_amount AS requestedAmount, repayment_months AS repaymentMonths,
        purpose, status, security_type AS securityType, applied_at AS appliedAt,
        payout_bank_name AS payoutBankName, payout_bank_branch AS payoutBankBranch,
        payout_account_name AS payoutAccountName, payout_account_number AS payoutAccountNumber,
        disbursed_at AS disbursedAt, disbursed_loan_reference AS disbursedLoanReference,
    disbursement_message AS disbursementMessage, security_hash AS securityHash
      FROM loan_applications ${whereSql}
      ORDER BY applied_at DESC, id DESC LIMIT ? OFFSET ?
    `).bind(...params, pageSize, offset).all(),
  ])
  return json({ items: items.results, total: count.total, page, pageSize })
}

async function requireSignatory(session, env) {
  const member = await env.DB.prepare(`
    SELECT full_name AS fullName, member_role AS memberRole, account_status AS accountStatus
    FROM members WHERE id = ?
  `).bind(session.memberId).first()
  if (!member || member.accountStatus !== 'approved' || member.memberRole !== 'signatory') {
    throw new ApiError('This function is only available to approved SACCO signatories.', 403)
  }
  return member
}

async function signatoryLoanApplications(session, env) {
  await requireSignatory(session, env)
  const applications = await env.DB.prepare(`
    SELECT a.id, a.requested_amount AS requestedAmount,
      a.repayment_months AS repaymentMonths, a.purpose, a.applied_at AS appliedAt,
      m.full_name AS memberName, approval.signature_name AS signatureName,
      approval.signed_at AS signedAt
    FROM loan_applications a
    JOIN members m ON m.id = a.member_id
    LEFT JOIN loan_application_signatory_approvals approval
      ON approval.application_id = a.id AND approval.signatory_member_id = ?
    WHERE a.status = 'approved'
    ORDER BY a.applied_at ASC, a.id ASC
  `).bind(session.memberId).all()
  return json({ applications: applications.results })
}

async function authorizeLoanApplication(request, session, env, applicationId) {
  const member = await requireSignatory(session, env)
  const body = await readJson(request)
  if (body.electronicSignature !== true) {
    throw new ApiError('Confirm your electronic signature to authorize this loan.')
  }

  const signatureName = standardizeName(member.fullName)
  const result = await env.DB.prepare(`
    INSERT INTO loan_application_signatory_approvals (
      application_id, signatory_member_id, signature_name
    )
    SELECT a.id, m.id, ?
    FROM loan_applications a JOIN members m ON m.id = ?
    WHERE a.id = ? AND a.status = 'approved'
      AND m.member_role = 'signatory' AND m.account_status = 'approved'
    ON CONFLICT(application_id, signatory_member_id) DO NOTHING
  `).bind(signatureName, session.memberId, applicationId).run()
  if (!result.meta.changes) {
    const application = await env.DB.prepare(`
      SELECT a.status, m.member_role AS memberRole, m.account_status AS accountStatus,
        EXISTS (
          SELECT 1 FROM loan_application_signatory_approvals approval
          WHERE approval.application_id = a.id AND approval.signatory_member_id = m.id
        ) AS alreadyAuthorized
      FROM loan_applications a JOIN members m ON m.id = ?
      WHERE a.id = ?
    `).bind(session.memberId, applicationId).first()
    if (!application) throw new ApiError('Loan application was not found.', 404)
    if (application.memberRole !== 'signatory' || application.accountStatus !== 'approved') {
      throw new ApiError('This function is only available to approved SACCO signatories.', 403)
    }
    if (application.status !== 'approved') {
      throw new ApiError('Only loans approved by the SACCO administrator can be authorized.', 409)
    }
    if (application.alreadyAuthorized) {
      throw new ApiError('You have already authorized this loan application.', 409)
    }
    throw new ApiError('Could not authorize this loan application. Please try again.', 409)
  }
  return json({
    message: 'Loan application authorized and electronically signed.',
    signatureName,
  }, 201)
}

export async function handleMemberLoans(path, request, session, env) {
  if (path === '/member/signatory/loan-applications' && request.method === 'GET') {
    return signatoryLoanApplications(session, env)
  }
  const signatoryApproval = path.match(/^\/member\/signatory\/loan-applications\/(\d+)\/authorize$/)
  if (signatoryApproval && request.method === 'POST') {
    return authorizeLoanApplication(request, session, env, Number(signatoryApproval[1]))
  }
  if (path === '/member/loan-applications' && request.method === 'GET') {
    return memberLoanApplications(request, session, env)
  }
  if (path === '/member/loan-applications' && request.method === 'POST') {
    return applyForLoan(request, session, env)
  }
  return null
}
