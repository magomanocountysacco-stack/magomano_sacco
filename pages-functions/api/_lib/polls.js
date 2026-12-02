import { ApiError, json, readJson } from './shared.js'

const POLLS_SCHEMA_TABLES = [
  `CREATE TABLE IF NOT EXISTS polls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    closes_at TEXT,
    closed_at TEXT,
    created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS poll_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    option_text TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    vote_count INTEGER NOT NULL DEFAULT 0 CHECK (vote_count >= 0)
  )`,
  `CREATE TABLE IF NOT EXISTS poll_voters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    voted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (poll_id, member_id)
  )`,
  `CREATE INDEX IF NOT EXISTS poll_options_poll_order ON poll_options(poll_id, sort_order, id)`,
  `CREATE INDEX IF NOT EXISTS poll_voters_member_poll ON poll_voters(member_id, poll_id)`,
]

const POLLS_SCHEMA_TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS poll_voters_immutable_update
   BEFORE UPDATE ON poll_voters BEGIN
     SELECT RAISE(ABORT, 'Recorded poll votes cannot be modified.');
   END`,
  `CREATE TRIGGER IF NOT EXISTS poll_voters_immutable_delete
   BEFORE DELETE ON poll_voters
   WHEN EXISTS (SELECT 1 FROM polls WHERE id = OLD.poll_id)
     AND EXISTS (SELECT 1 FROM members WHERE id = OLD.member_id)
   BEGIN
     SELECT RAISE(ABORT, 'Recorded poll votes cannot be deleted.');
   END`,
  `CREATE TRIGGER IF NOT EXISTS poll_options_immutable_guard
   BEFORE UPDATE ON poll_options
   WHEN NEW.vote_count < OLD.vote_count OR NEW.option_text != OLD.option_text OR NEW.poll_id != OLD.poll_id
   BEGIN
     SELECT RAISE(ABORT, 'Poll options and recorded vote counts cannot be altered or reduced.');
   END`,
  `CREATE TRIGGER IF NOT EXISTS sync_polls_insert AFTER INSERT ON polls BEGIN
     UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
     UPDATE member_sync_revisions SET revision = revision + 1;
   END`,
  `CREATE TRIGGER IF NOT EXISTS sync_polls_update AFTER UPDATE ON polls BEGIN
     UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
     UPDATE member_sync_revisions SET revision = revision + 1;
   END`,
  `CREATE TRIGGER IF NOT EXISTS sync_polls_delete AFTER DELETE ON polls BEGIN
     UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
     UPDATE member_sync_revisions SET revision = revision + 1;
   END`,
  `CREATE TRIGGER IF NOT EXISTS sync_poll_votes_insert AFTER INSERT ON poll_voters BEGIN
     UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
     UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id = NEW.member_id;
   END`,
]

let schemaReady = null

export async function ensurePollsSchema(db) {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.batch(POLLS_SCHEMA_TABLES.map((sql) => db.prepare(sql)))
      for (const triggerSql of POLLS_SCHEMA_TRIGGERS) {
        await db.prepare(triggerSql).run()
      }
    })().catch((error) => {
      schemaReady = null
      throw error
    })
  }
  return schemaReady
}

function parseUtcTimestamp(value) {
  if (!value || typeof value !== 'string') return Number.NaN
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  return Date.parse(normalized)
}

function isPollClosed(row) {
  if (row.status === 'closed') return true
  if (!row.closesAt) return false
  const closesAtMs = parseUtcTimestamp(row.closesAt)
  return Number.isFinite(closesAtMs) && closesAtMs <= Date.now()
}

async function loadFormattedPolls(db, memberId = null) {
  const [pollsResult, eligibleRow, memberVotesResult] = await Promise.all([
    db.prepare(`
      SELECT id, title, description, status, closes_at AS closesAt,
        closed_at AS closedAt, created_at AS createdAt
      FROM polls
      ORDER BY CASE
        WHEN status = 'open' AND (closes_at IS NULL OR datetime(closes_at) > datetime('now')) THEN 0
        ELSE 1
      END, created_at DESC, id DESC
      LIMIT 100
    `).all(),
    db.prepare("SELECT COUNT(*) AS total FROM members WHERE account_status = 'approved'").first(),
    memberId !== null
      ? db.prepare('SELECT poll_id AS pollId, voted_at AS votedAt FROM poll_voters WHERE member_id = ?').bind(memberId).all()
      : Promise.resolve({ results: [] }),
  ])

  const pollRows = pollsResult.results ?? []
  const pollIds = pollRows.map((poll) => Number(poll.id))
  const optionsByPoll = new Map()
  if (pollIds.length > 0) {
    const optionsResult = await db.prepare(`
      SELECT id, poll_id AS pollId, option_text AS optionText, vote_count AS voteCount
      FROM poll_options
      WHERE poll_id IN (SELECT CAST(value AS INTEGER) FROM json_each(?))
      ORDER BY poll_id ASC, sort_order ASC, id ASC
    `).bind(JSON.stringify(pollIds)).all()

    for (const option of optionsResult.results ?? []) {
      const list = optionsByPoll.get(option.pollId) ?? []
      list.push(option)
      optionsByPoll.set(option.pollId, list)
    }
  }

  const votedMap = new Map()
  for (const row of memberVotesResult.results ?? []) {
    votedMap.set(Number(row.pollId), row.votedAt)
  }

  const eligibleMembersCount = Number(eligibleRow?.total ?? 0)
  const polls = pollRows.map((poll) => {
    const rawOptions = optionsByPoll.get(poll.id) ?? []
    const totalVotes = rawOptions.reduce((sum, opt) => sum + Number(opt.voteCount ?? 0), 0)
    const maxVotes = rawOptions.reduce((max, opt) => Math.max(max, Number(opt.voteCount ?? 0)), 0)
    const options = rawOptions.map((opt) => {
      const voteCount = Number(opt.voteCount ?? 0)
      return {
        id: Number(opt.id),
        label: opt.optionText,
        voteCount,
        percentage: totalVotes > 0 ? Math.round((voteCount / totalVotes) * 1000) / 10 : 0,
        isLeading: totalVotes > 0 && voteCount === maxVotes,
      }
    })
    const topOptionIds = options.filter((opt) => opt.isLeading).map((opt) => opt.id)
    const effectiveStatus = isPollClosed(poll) ? 'closed' : 'open'
    const votedAt = memberId !== null ? (votedMap.get(Number(poll.id)) ?? null) : null
    return {
      id: Number(poll.id),
      title: poll.title,
      description: poll.description ?? '',
      status: effectiveStatus,
      closesAt: poll.closesAt ?? null,
      closedAt: poll.closedAt ?? null,
      createdAt: poll.createdAt,
      totalVotes,
      eligibleMembersCount,
      topOptionIds,
      isTie: topOptionIds.length > 1,
      ...(memberId !== null ? { hasVoted: Boolean(votedAt), votedAt } : {}),
      options,
    }
  })

  return { polls, eligibleMembersCount }
}

export async function handleAdminPolls(path, request, session, db) {
  if (!path.startsWith('/admin/polls')) return null
  await ensurePollsSchema(db)

  if (path === '/admin/polls' && request.method === 'GET') {
    const data = await loadFormattedPolls(db)
    return json(data)
  }

  if (path === '/admin/polls' && request.method === 'POST') {
    const body = await readJson(request)
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    const rawOptions = Array.isArray(body.options) ? body.options : []
    const options = rawOptions
      .map((opt) => (typeof opt === 'string' ? opt.trim() : ''))
      .filter((opt) => opt.length > 0)

    if (title.length < 3 || title.length > 160) {
      throw new ApiError('Poll question must be 3 to 160 characters.')
    }
    if (description.length > 600) {
      throw new ApiError('Poll description must be 600 characters or fewer.')
    }
    if (options.length < 2 || options.length > 10) {
      throw new ApiError('Provide between 2 and 10 poll options.')
    }
    if (options.some((opt) => opt.length > 120)) {
      throw new ApiError('Each poll option must be 120 characters or fewer.')
    }
    if (new Set(options.map((opt) => opt.toLowerCase())).size !== options.length) {
      throw new ApiError('Poll options must be distinct.')
    }

    let normalizedClosesAt = null
    if (typeof body.closesAt === 'string' && body.closesAt.trim()) {
      const parsed = new Date(body.closesAt.trim())
      if (Number.isNaN(parsed.getTime())) {
        throw new ApiError('Enter a valid closing date and time.')
      }
      if (parsed.getTime() <= Date.now()) {
        throw new ApiError('Poll closing time must be in the future.')
      }
      normalizedClosesAt = parsed.toISOString().slice(0, 19).replace('T', ' ')
    }

    const insertPoll = await db.prepare(`
      INSERT INTO polls (title, description, status, closes_at, created_by)
      VALUES (?, ?, 'open', ?, ?)
    `).bind(title, description, normalizedClosesAt, session.adminId).run()
    const pollId = insertPoll.meta.last_row_id

    const statements = options.map((optionText, index) => db.prepare(`
      INSERT INTO poll_options (poll_id, option_text, sort_order, vote_count)
      VALUES (?, ?, ?, 0)
    `).bind(pollId, optionText, index))
    statements.push(
      db.prepare('UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1'),
      db.prepare('UPDATE member_sync_revisions SET revision = revision + 1'),
    )
    await db.batch(statements)

    const data = await loadFormattedPolls(db)
    return json({
      message: 'Poll published for member voting.',
      ...data,
    }, 201)
  }

  const closeMatch = path.match(/^\/admin\/polls\/(\d+)\/close$/)
  if (closeMatch && request.method === 'POST') {
    const pollId = Number(closeMatch[1])
    const existing = await db.prepare('SELECT id, status FROM polls WHERE id = ?').bind(pollId).first()
    if (!existing) throw new ApiError('Poll was not found.', 404)
    if (existing.status === 'closed') throw new ApiError('This poll is already closed.', 409)

    await db.batch([
      db.prepare("UPDATE polls SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'").bind(pollId),
      db.prepare('UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1'),
      db.prepare('UPDATE member_sync_revisions SET revision = revision + 1'),
    ])
    const data = await loadFormattedPolls(db)
    return json({ message: 'Poll closed. Final results are now locked.', ...data })
  }

  const deleteMatch = path.match(/^\/admin\/polls\/(\d+)$/)
  if (deleteMatch && request.method === 'DELETE') {
    const pollId = Number(deleteMatch[1])
    const existing = await db.prepare('SELECT id FROM polls WHERE id = ?').bind(pollId).first()
    if (!existing) throw new ApiError('Poll was not found.', 404)

    await db.batch([
      db.prepare('DELETE FROM polls WHERE id = ?').bind(pollId),
      db.prepare('UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1'),
      db.prepare('UPDATE member_sync_revisions SET revision = revision + 1'),
    ])
    const data = await loadFormattedPolls(db)
    return json({ message: 'Poll deleted.', ...data })
  }

  return null
}

export async function handleMemberPolls(path, request, session, env) {
  if (!path.startsWith('/member/polls')) return null
  await ensurePollsSchema(env.DB)

  if (path === '/member/polls' && request.method === 'GET') {
    const data = await loadFormattedPolls(env.DB, session.memberId)
    return json({ polls: data.polls })
  }

  const voteMatch = path.match(/^\/member\/polls\/(\d+)\/vote$/)
  if (voteMatch && request.method === 'POST') {
    const pollId = Number(voteMatch[1])
    const body = await readJson(request)
    const optionId = Number(body.optionId)
    if (!Number.isInteger(optionId) || optionId < 1) {
      throw new ApiError('Choose a valid option before submitting your vote.')
    }

    const [poll, option, priorVote] = await Promise.all([
      env.DB.prepare('SELECT id, status, closes_at AS closesAt FROM polls WHERE id = ?').bind(pollId).first(),
      env.DB.prepare('SELECT id FROM poll_options WHERE id = ? AND poll_id = ?').bind(optionId, pollId).first(),
      env.DB.prepare('SELECT id FROM poll_voters WHERE poll_id = ? AND member_id = ?').bind(pollId, session.memberId).first(),
    ])

    if (!poll) throw new ApiError('Poll was not found.', 404)
    if (isPollClosed(poll)) {
      throw new ApiError('This poll is closed and no longer accepting votes.', 409)
    }
    if (!option) throw new ApiError('Choose a valid option for this poll.')
    if (priorVote) {
      throw new ApiError('You have already voted in this poll. Votes are final and cannot be changed.', 409)
    }

    try {
      await env.DB.batch([
        env.DB.prepare(`
          INSERT INTO poll_voters (poll_id, member_id)
          SELECT
            CASE WHEN EXISTS (
              SELECT 1 FROM polls p
              JOIN poll_options o ON o.poll_id = p.id
              JOIN members m ON m.id = ?
              WHERE p.id = ?
                AND o.id = ?
                AND p.status = 'open'
                AND (p.closes_at IS NULL OR datetime(p.closes_at) > datetime('now'))
                AND m.account_status = 'approved'
            ) THEN ? ELSE NULL END,
            ?
        `).bind(session.memberId, pollId, optionId, pollId, session.memberId),
        env.DB.prepare('UPDATE poll_options SET vote_count = vote_count + 1 WHERE id = ? AND poll_id = ?')
          .bind(optionId, pollId),
        env.DB.prepare('UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1'),
        env.DB.prepare(`
          INSERT INTO member_sync_revisions (member_id, revision) VALUES (?, 1)
          ON CONFLICT(member_id) DO UPDATE SET revision = revision + 1
        `).bind(session.memberId),
      ])
    } catch (error) {
      if (String(error).includes('UNIQUE constraint failed')) {
        throw new ApiError('You have already voted in this poll. Votes are final and cannot be changed.', 409)
      }
      if (String(error).includes('NOT NULL constraint failed')) {
        throw new ApiError('This poll is no longer accepting votes.', 409)
      }
      throw error
    }

    const data = await loadFormattedPolls(env.DB, session.memberId)
    return json({
      message: 'Your anonymous vote has been recorded. Votes are final and cannot be changed.',
      polls: data.polls,
    }, 201)
  }

  return null
}
