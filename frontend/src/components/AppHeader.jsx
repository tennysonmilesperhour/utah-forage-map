import SupporterSprout from './SupporterSprout'
import { useState } from 'react'
import { ChevronDown, LogIn, LogOut, NotebookPen, UserPlus, Users } from 'lucide-react'
import MyceliumMark from './MyceliumMark'
import CollectionNavigation, { CollectionSwitch } from './CollectionNavigation'
import { FUNGI_HOME } from '../lib/navigation'

export default function AppHeader({
  user,
  authLoading,
  activeView,
  onCreateAccount,
  onSignIn,
  onSubmitFind,
  onNavigate,
  onOpenAccount,
  onLogout,
}) {
  const [accountOpen, setAccountOpen] = useState(false)

  return (
    <header className="app-header collection-header">
      <a className="brand-lockup" href={FUNGI_HOME} aria-label="Mushroom Forage Map home">
        <div className="brand-mark"><MyceliumMark /></div>
        <div className="brand-copy">
          <strong><span className="brand-name-full">The Living Fungi Library</span><span className="brand-name-short">Fungi Library</span></strong>
          <p>Mushroom Forage Map</p>
        </div>
      </a>

      <CollectionSwitch collection="fungi" />
      <CollectionNavigation collection="fungi" active={activeView} onNavigate={onNavigate} className="primary-nav" />

      <div className="header-actions">
        {activeView !== 'supporters' && <SupporterSprout supporter={user?.is_supporter} clearOf=".map-toolbar" />}
        <button className="icon-button mobile-filter-button" type="button" onClick={() => onNavigate('community')} aria-label="Open community field desk" title="Community">
          <Users size={20} aria-hidden="true" />
        </button>

        {!authLoading && !user && activeView === 'supporters' && (
          <button className="button button-ghost" type="button" onClick={onSignIn}>Sign in</button>
        )}

        {!authLoading && !user && activeView !== 'supporters' && (
          <>
            <button className="button button-ghost sign-in-button" type="button" onClick={onSignIn} aria-label="Sign in" title="Sign in">
              <LogIn size={17} aria-hidden="true" />
              <span>Sign in</span>
            </button>
            <button className="button button-primary" type="button" onClick={onCreateAccount} aria-label="Create account" title="Create account">
              <UserPlus size={17} aria-hidden="true" />
              <span className="create-label-full">Create account</span>
              <span className="create-label-short">Join</span>
            </button>
          </>
        )}

        {!authLoading && user && (
          <>
            <button className="button button-primary submit-header-button" type="button" onClick={onSubmitFind} aria-label="Add a find" title="Add a find">
              <NotebookPen size={17} aria-hidden="true" />
              <span>Record a find</span>
            </button>
            <div className="account-menu-wrap">
              <button
                className="account-trigger"
                type="button"
                onClick={() => setAccountOpen(!accountOpen)}
                aria-expanded={accountOpen}
                aria-haspopup="menu"
                aria-label={`Account menu for ${user.username}`}
                title="Account menu"
              >
                <span className={`avatar${user.is_supporter ? ' supporter-gilded' : ''}`} aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</span>
                <span className="account-name">{user.username}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              {accountOpen && (
                <div className="account-menu" role="menu">
                  <div className="account-summary">
                    <strong>{user.username}</strong>
                    <span>{user.email}</span>
                  </div>
                  <a href="/supporters" role="menuitem">{user.is_supporter ? 'Supporter membership · Manage billing' : 'Support the guide'}</a>
                  <div className="account-stat">
                    <NotebookPen size={17} aria-hidden="true" />
                    <span><strong>{user.total_finds}</strong> logbook {user.total_finds === 1 ? 'find' : 'finds'}</span>
                  </div>
                  <button type="button" role="menuitem" onClick={() => { setAccountOpen(false); onOpenAccount() }}>
                    <NotebookPen size={17} aria-hidden="true" /> Open field desk
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setAccountOpen(false); onLogout() }}>
                    <LogOut size={17} aria-hidden="true" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </header>
  )
}
