import type { Dispatch, SetStateAction } from 'react'
import { Activity, BadgeCheck, Clock3, FileText, HandCoins, KeyRound, LogOut, Menu, PiggyBank, RefreshCw, UserRound, Vote, Wallet, X } from 'lucide-react'
import type { MemberView } from '../../types'
import countyLogo from '../../../Logo.webp'

interface MemberHeaderProps {
  firstName: string
  isSignatory: boolean
  view: MemberView
  setView: Dispatch<SetStateAction<MemberView>>
  menuOpen: boolean
  setMenuOpen: Dispatch<SetStateAction<boolean>>
  onLogout: () => void
  isSyncing?: boolean
  syncError?: string
  onSync?: () => void
}

export function MemberHeader({
  firstName,
  isSignatory,
  view,
  setView,
  menuOpen,
  setMenuOpen,
  onLogout,
  isSyncing = false,
  syncError = '',
  onSync,
}: MemberHeaderProps) {
  return (
    <header className="dashboard-header">
      <a
        className="dashboard-brand brand"
        href="#overview"
        aria-label="Magomano County Sacco dashboard"
        onClick={(event) => {
          event.preventDefault()
          setView('overview')
          setMenuOpen(false)
        }}
      >
        <img className="member-nav-logo" src={countyLogo} alt="County Supermarket" />
        <span className="brand-name">
          Magomano<span>County Sacco</span>
        </span>
      </a>

      <nav className="member-desktop-nav" aria-label="Member sections">
        <button
          type="button"
          aria-current={view === 'overview' ? 'page' : undefined}
          className={view === 'overview' ? 'active' : ''}
          onClick={() => setView('overview')}
        >
          <Wallet size={17} /> Overview
        </button>
        <button
          type="button"
          aria-current={view === 'apply-loan' ? 'page' : undefined}
          className={view === 'apply-loan' ? 'active' : ''}
          onClick={() => setView('apply-loan')}
        >
          <HandCoins size={17} /> Apply for a loan
        </button>
        <button
          type="button"
          aria-current={view === 'loan-status' ? 'page' : undefined}
          className={view === 'loan-status' ? 'active' : ''}
          onClick={() => setView('loan-status')}
        >
          <Clock3 size={17} /> Loan application status
        </button>
        {isSignatory && (
          <button
            type="button"
            aria-current={view === 'signatory-loans' ? 'page' : undefined}
            className={view === 'signatory-loans' ? 'active' : ''}
            onClick={() => setView('signatory-loans')}
          >
            <BadgeCheck size={17} /> Authorize loans
          </button>
        )}
        <button
          type="button"
          aria-current={view === 'savings' ? 'page' : undefined}
          className={view === 'savings' ? 'active' : ''}
          onClick={() => setView('savings')}
        >
          <PiggyBank size={17} /> Savings
        </button>
        <button
          type="button"
          aria-current={view === 'activity' ? 'page' : undefined}
          className={view === 'activity' ? 'active' : ''}
          onClick={() => setView('activity')}
        >
          <Activity size={17} /> Activity
        </button>
        <button
          type="button"
          aria-current={view === 'polls' ? 'page' : undefined}
          className={view === 'polls' ? 'active' : ''}
          onClick={() => setView('polls')}
        >
          <Vote size={17} /> Polls
        </button>
        <button
          type="button"
          aria-current={view === 'account-info' ? 'page' : undefined}
          className={view === 'account-info' ? 'active' : ''}
          onClick={() => setView('account-info')}
        >
          <UserRound size={17} /> Account info
        </button>
        <button
          type="button"
          aria-current={view === 'change-password' ? 'page' : undefined}
          className={view === 'change-password' ? 'active' : ''}
          onClick={() => setView('change-password')}
        >
          <KeyRound size={17} /> Change password
        </button>
        <button
          type="button"
          aria-current={view === 'terms' ? 'page' : undefined}
          className={view === 'terms' ? 'active' : ''}
          onClick={() => setView('terms')}
        >
          <FileText size={17} /> Terms
        </button>
      </nav>

      <div className="member-greeting">
        <span className="member-avatar">{firstName.slice(0, 1).toUpperCase()}</span>
        <span>{firstName}</span>
        <button type="button" className="admin-signout member-desktop-signout" onClick={onLogout}>
          <LogOut size={16} /> Sign out
        </button>
        <button
          type="button"
          className="menu-toggle"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X size={21} /> : <Menu size={21} />}
        </button>
      </div>

      {menuOpen && (
        <>
          <button
            type="button"
            className="member-menu-backdrop"
            aria-label="Close member menu"
            onClick={() => setMenuOpen(false)}
          />
          <nav className="dashboard-menu" aria-label="Member menu">
            <button type="button" aria-current={view === 'overview' ? 'page' : undefined} onClick={() => { setView('overview'); setMenuOpen(false) }}>
              <Wallet size={17} /> Overview
            </button>
            <button type="button" aria-current={view === 'apply-loan' ? 'page' : undefined} onClick={() => { setView('apply-loan'); setMenuOpen(false) }}>
              <HandCoins size={17} /> Apply loan
            </button>
            <button type="button" aria-current={view === 'loan-status' ? 'page' : undefined} onClick={() => { setView('loan-status'); setMenuOpen(false) }}>
              <Clock3 size={17} /> Loan application status
            </button>
            {isSignatory && (
              <button type="button" aria-current={view === 'signatory-loans' ? 'page' : undefined} onClick={() => { setView('signatory-loans'); setMenuOpen(false) }}>
                <BadgeCheck size={17} /> Authorize approved loans
              </button>
            )}
            <button type="button" aria-current={view === 'savings' ? 'page' : undefined} onClick={() => { setView('savings'); setMenuOpen(false) }}>
              <PiggyBank size={17} /> Savings
            </button>
            <button type="button" aria-current={view === 'activity' ? 'page' : undefined} onClick={() => { setView('activity'); setMenuOpen(false) }}>
              <Activity size={17} /> Activity and statements
            </button>
            <button type="button" aria-current={view === 'polls' ? 'page' : undefined} onClick={() => { setView('polls'); setMenuOpen(false) }}>
              <Vote size={17} /> Member polls
            </button>
            <button type="button" aria-current={view === 'account-info' ? 'page' : undefined} onClick={() => { setView('account-info'); setMenuOpen(false) }}>
              <UserRound size={17} /> Account info
            </button>
            <button type="button" aria-current={view === 'change-password' ? 'page' : undefined} onClick={() => { setView('change-password'); setMenuOpen(false) }}>
              <KeyRound size={17} /> Change password
            </button>
            <div className="dashboard-menu-divider" />
            <button type="button" aria-current={view === 'terms' ? 'page' : undefined} onClick={() => { setView('terms'); setMenuOpen(false) }}>
              <FileText size={17} /> Terms and conditions
            </button>
            <button
              type="button"
              className="member-menu-sync-btn"
              disabled={isSyncing}
              onClick={() => {
                if (onSync) onSync()
              }}
            >
              <RefreshCw size={17} className={isSyncing ? 'spin-icon' : ''} />
              <span>{isSyncing ? 'Syncing records…' : 'Sync SACCO records'}</span>
            </button>
            {syncError && (
              <div className="member-menu-sync-error" role="alert">
                {syncError}
              </div>
            )}
            <div className="dashboard-menu-divider" />
            <button type="button" onClick={onLogout}>
              <LogOut size={17} /> Sign out
            </button>
          </nav>
        </>
      )}
    </header>
  )
}
