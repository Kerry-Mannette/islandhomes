import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './context/useAuth'
import { api, getErrorMessage } from './services/api'
import './App.css'

const createIcon = (iconName) => function FontAwesomeIcon({ size = 16, className = '' }) {
  return <i className={`fa-solid ${iconName} ${className}`} style={{ fontSize: `${size / 16}rem` }} aria-hidden="true" />
}

const ArrowRight = createIcon('fa-arrow-right')
const ArrowDownRight = createIcon('fa-arrow-down-right')
const ArrowUpRight = createIcon('fa-arrow-up-right')
const Bell = createIcon('fa-bell')
const Building2 = createIcon('fa-building')
const Bath = createIcon('fa-bath')
const CalendarDays = createIcon('fa-calendar-days')
const Check = createIcon('fa-check')
const ChevronDown = createIcon('fa-chevron-down')
const ChevronLeft = createIcon('fa-chevron-left')
const ChevronRight = createIcon('fa-chevron-right')
const ClipboardList = createIcon('fa-clipboard-list')
const Clock3 = createIcon('fa-clock')
const CreditCard = createIcon('fa-credit-card')
const Filter = createIcon('fa-filter')
const Heart = createIcon('fa-heart')
const Home = createIcon('fa-house')
const KeyRound = createIcon('fa-key')
const LayoutDashboard = createIcon('fa-table-columns')
const LogOut = createIcon('fa-right-from-bracket')
const MapPin = createIcon('fa-location-dot')
const Menu = createIcon('fa-bars')
const Plus = createIcon('fa-plus')
const Search = createIcon('fa-magnifying-glass')
const RulerCombined = createIcon('fa-ruler-combined')
const ShieldCheck = createIcon('fa-shield-halved')
const Sparkles = createIcon('fa-sparkles')
const Users = createIcon('fa-users')
const Wrench = createIcon('fa-wrench')
const X = createIcon('fa-xmark')

// Navigation keys map browser routes to their role-specific menu entries.
const navigation = [
  { label: 'Overview', icon: LayoutDashboard, key: 'overview' },
  { label: 'Find a home', icon: Search, key: 'listings' },
  { label: 'Saved homes', icon: Heart, key: 'favorites' },
  { label: 'Properties', icon: Building2, key: 'properties' },
  { label: 'Applications', icon: ClipboardList, key: 'applications' },
  { label: 'Leases', icon: KeyRound, key: 'leases' },
  { label: 'Payments', icon: CreditCard, key: 'payments' },
  { label: 'Maintenance', icon: Wrench, key: 'maintenance' },
  { label: 'Tenants', icon: Users, key: 'tenants' },
  { label: 'Users', icon: Users, key: 'users' },
]

const money = (value) => new Intl.NumberFormat('en-TT', { style: 'currency', currency: 'TTD', maximumFractionDigits: 0 }).format(value ?? 0)
const titleCase = (value = '') => value.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^\w/, (letter) => letter.toUpperCase())

// Limits used while preparing property-photo uploads.
const MAX_PROPERTY_IMAGE_LENGTH = 300_000
const MAX_PROPERTY_IMAGES = 4

// Compresses a selected property image to a bounded JPEG data URL.
// This keeps gallery image values small enough for the API and MongoDB documents.
function compressPropertyImage(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    const releaseUrl = () => URL.revokeObjectURL(objectUrl)

    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Your browser could not prepare this image.')
        const scale = Math.min(1, 1200 / image.width, 900 / image.height)
        let width = Math.max(1, Math.round(image.width * scale))
        let height = Math.max(1, Math.round(image.height * scale))
        while (true) {
          canvas.width = width
          canvas.height = height
          context.drawImage(image, 0, 0, width, height)
          for (const quality of [0.82, 0.72, 0.62, 0.52]) {
            const imageData = canvas.toDataURL('image/jpeg', quality)
            if (imageData.length <= MAX_PROPERTY_IMAGE_LENGTH) {
              releaseUrl()
              resolve(imageData)
              return
            }
          }
          if (Math.max(width, height) <= 320) break
          width = Math.round(width * 0.8)
          height = Math.round(height * 0.8)
        }
        throw new Error('This image is still too large after compression. Choose a smaller image.')
      } catch (cause) {
        releaseUrl()
        reject(cause)
      }
    }

    image.onerror = () => {
      releaseUrl()
      reject(new Error('This image could not be opened. Choose a different image file.'))
    }
    image.src = objectUrl
  })
}

// Root application shell: route state, role navigation, auth dialogs, and page layout.
function App() {
  const { user, loading: authLoading, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const routePage = location.pathname.replace(/^\/+/, '') || 'listings'
  const activePage = routePage === 'dashboard' ? 'overview' : routePage
  const goToPage = (page) => navigate(page === 'overview' ? '/dashboard' : `/${page}`)
  const isAdministrator = ['admin', 'administrator'].includes(user?.role?.toLowerCase())
  const isTenant = user?.role?.toLowerCase() === 'tenant'
  const visibleNavigation = navigation.filter(({ key }) => {
    if (key === 'favorites') return isTenant
    if (['tenants', 'properties'].includes(key)) return user?.role?.toLowerCase() !== 'tenant'
    if (key === 'users') return isAdministrator
    return true
  })
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [loginOpen, setLoginOpen] = useState(false)
  const [registerOpen, setRegisterOpen] = useState(false)
  const [toast, setToast] = useState('')
  const [workspaceSearch, setWorkspaceSearch] = useState('')

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(''), 3500)
    return () => window.clearTimeout(timer)
  }, [toast])

  const handleLogout = async () => {
    try {
      await signOut()
      navigate('/')
      setToast('You have been securely signed out.')
    } catch (cause) {
      setToast(getErrorMessage(cause))
    }
  }

  if (authLoading) return <div className="app-loading"><span className="spinner" /><span>Getting your workspace ready…</span></div>

  if (routePage === 'listings') {
    return (
      <>
        <PublicSite
          key={location.search}
          user={user}
          initialSearch={new URLSearchParams(location.search).get('search') || ''}
          onWorkspace={() => navigate('/dashboard')}
          onLogin={() => setLoginOpen(true)}
          onRegister={() => setRegisterOpen(true)}
          onToast={setToast}
        />
        {!user && loginOpen && <AuthDialog mode="login" onClose={() => setLoginOpen(false)} onSuccess={() => { setLoginOpen(false); navigate('/dashboard') }} onSwitch={() => { setLoginOpen(false); setRegisterOpen(true) }} />}
        {!user && registerOpen && <AuthDialog mode="register" onClose={() => setRegisterOpen(false)} onSuccess={() => { setRegisterOpen(false); navigate('/dashboard') }} onSwitch={() => { setRegisterOpen(false); setLoginOpen(true) }} />}
        <Toast message={toast} />
      </>
    )
  }
  if (!user) return <Navigate to="/" replace />
  const tenantOnly = user.role?.toLowerCase() === 'tenant'
  if ((tenantOnly && ['properties', 'tenants', 'users'].includes(routePage))
    || (!tenantOnly && routePage === 'favorites')
    || (routePage === 'users' && !isAdministrator)) {
    return <Navigate to="/dashboard" replace />
  }
  const submitWorkspaceSearch = (event) => {
    event.preventDefault()
    navigate(`/listings${workspaceSearch.trim() ? `?search=${encodeURIComponent(workspaceSearch.trim())}` : ''}`)
  }

  return (
    <div className="app-shell">
      {mobileNavOpen && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><Home size={17} strokeWidth={2.2} /></div>
          <span>Island Homes</span>
          <button className="mobile-close icon-button" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)}><X size={18} /></button>
        </div>
        <div className="workspace-switcher">
          <div className="workspace-avatar">IH</div>
          <div className="workspace-copy"><strong>Island Homes</strong><span>Property management</span></div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {visibleNavigation.map(({ label, icon: Icon, key }) => (
            <button key={key} className={`nav-link ${activePage === key ? 'active' : ''}`} onClick={() => { navigate(key === 'overview' ? '/dashboard' : `/${key}`); setMobileNavOpen(false) }}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile-card">
            <div className="user-avatar">{initials(user.name)}</div>
            <div className="profile-copy"><strong>{user.name}</strong><span>{roleLabel(user.role)}</span></div>
            <button className="icon-button profile-menu" aria-label="Sign out" title="Sign out" onClick={handleLogout}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left">
            <button className="mobile-menu icon-button" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}><Menu size={20} /></button>
            <div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14} /><strong>{titleCase(activePage)}</strong></div>
          </div>
          <div className="topbar-actions">
            <form className="searchbox" onSubmit={submitWorkspaceSearch}><Search size={16} /><input aria-label="Search rental listings" value={workspaceSearch} onChange={(event) => setWorkspaceSearch(event.target.value)} placeholder="Search rental listings" /><kbd>Enter</kbd><button className="searchbox-submit" aria-label="Search listings" type="submit"><ArrowRight size={15} /></button></form>
            <NotificationMenu onNavigate={(destination) => navigate(`/${destination}`)} />
            <div className="topbar-divider" />
            <button className="topbar-user" aria-label="Open profile settings" onClick={() => navigate('/profile')}><div className="user-avatar small">{initials(user.name)}</div><ChevronDown size={14} /></button>
          </div>
        </header>
        {activePage === 'overview'
          ? <Dashboard key={user.role} user={user} onNavigate={goToPage} />
          : activePage === 'profile'
            ? <ProfilePage user={user} onToast={setToast} />
            : activePage === 'favorites'
              ? <FavoritesPage user={user} onToast={setToast} />
            : <ResourcePage key={activePage} page={activePage} user={user} onToast={setToast} />}
      </main>
      <Toast message={toast} />
    </div>
  )
}

// In-app notification dropdown with unread count and mark-read actions.
function NotificationMenu({ onNavigate }) {
  const [notifications, setNotifications] = useState([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const menuRef = useRef(null)
  const unreadCount = notifications.filter(({ readAt }) => !readAt).length

  const loadNotifications = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true)
    try {
      const { data } = await api.get('/notifications')
      setNotifications(data.data ?? [])
      setError('')
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const initialLoad = window.setTimeout(() => loadNotifications(true), 0)
    const interval = window.setInterval(() => loadNotifications(), 30_000)
    return () => {
      window.clearTimeout(initialLoad)
      window.clearInterval(interval)
    }
  }, [loadNotifications])

  useEffect(() => {
    if (!open) return undefined
    const closeOnOutsideClick = (event) => {
      if (!menuRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [open])

  const markAllRead = async () => {
    try {
      await api.patch('/notifications/read-all')
      const readAt = new Date().toISOString()
      setNotifications((current) => current.map((notification) => ({ ...notification, readAt })))
      setError('')
    } catch (cause) {
      setError(getErrorMessage(cause))
    }
  }

  const openNotification = async (notification) => {
    if (!notification.readAt) {
      try {
        const { data } = await api.patch(`/notifications/${notification._id}/read`)
        setNotifications((current) => current.map((item) => item._id === notification._id ? data.notification : item))
        setError('')
      } catch (cause) {
        setError(getErrorMessage(cause))
        return
      }
    }
    setOpen(false)
    onNavigate(notification.destination)
  }

  return (
    <div className="notification-menu" ref={menuRef} onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false) }}>
      <button
        className="icon-button notification-button"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={open}
        onClick={() => {
          setOpen((current) => !current)
          loadNotifications(true)
        }}
      >
        <Bell size={18} />
        {unreadCount > 0 && <span className="notification-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>
      {open && <section className="notification-panel" aria-label="Notifications">
        <div className="notification-panel-heading">
          <div><h2>Notifications</h2><span>{unreadCount ? `${unreadCount} unread` : 'You’re all caught up'}</span></div>
          {unreadCount > 0 && <button className="text-link" onClick={markAllRead}>Mark all read</button>}
        </div>
        {error && <div className="notification-error" role="alert">{error}<button className="text-link" onClick={() => loadNotifications(true)}>Try again</button></div>}
        {loading ? <div className="notification-empty">Loading notifications…</div> : notifications.length === 0
          ? <div className="notification-empty">No notifications yet.</div>
          : <div className="notification-list">{notifications.map((notification) => (
            <button
              key={notification._id}
              className={`notification-item ${notification.readAt ? '' : 'notification-unread'}`}
              onClick={() => openNotification(notification)}
            >
              <span className="notification-item-dot" />
              <span className="notification-item-copy">
                <strong>{notification.title}</strong>
                <span>{notification.message}</span>
                <time dateTime={notification.createdAt}>{new Date(notification.createdAt).toLocaleString()}</time>
              </span>
            </button>
          ))}</div>}
      </section>}
    </div>
  )
}

// Tenant saved-homes page and application entry flow.
function FavoritesPage({ user, onToast }) {
  const [homes, setHomes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pendingIds, setPendingIds] = useState(() => new Set())
  const [detailHome, setDetailHome] = useState(null)
  const [selectedHome, setSelectedHome] = useState(null)
  const [applicationMessage, setApplicationMessage] = useState('')
  const [applicationMoveInDate, setApplicationMoveInDate] = useState('')
  const [applicationError, setApplicationError] = useState('')
  const [applying, setApplying] = useState(false)

  useEffect(() => {
    let active = true
    api.get('/favorites')
      .then(({ data }) => { if (active) setHomes(data.data ?? []) })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const removeFavorite = async (home) => {
    const unitId = String(home._id)
    setPendingIds((current) => new Set(current).add(unitId))
    try {
      await api.delete(`/favorites/${unitId}`)
      setHomes((current) => current.filter((item) => String(item._id) !== unitId))
      onToast('Removed from saved homes.')
    } catch (cause) {
      onToast(getErrorMessage(cause))
    } finally {
      setPendingIds((current) => {
        const next = new Set(current)
        next.delete(unitId)
        return next
      })
    }
  }

  const continueToApplication = () => {
    if (!detailHome) return
    if (user.role?.toLowerCase() !== 'tenant') {
      onToast('Only tenant accounts can apply for a home.')
      return
    }
    setApplicationError('')
    setSelectedHome(detailHome)
    setDetailHome(null)
  }

  const submitApplication = async (event) => {
    event.preventDefault()
    if (!selectedHome) return
    if (applicationMoveInDate <= new Date().toISOString().slice(0, 10)) {
      setApplicationError('Choose a move-in date in the future.')
      return
    }
    setApplying(true)
    setApplicationError('')
    try {
      await api.post('/applications', {
        unitId: selectedHome._id,
        moveInDate: applicationMoveInDate,
        occupants: 1,
        message: applicationMessage.trim(),
      })
      setSelectedHome(null)
      setApplicationMessage('')
      setApplicationMoveInDate('')
      onToast('Your application has been submitted. You can track its progress in your workspace.')
    } catch (cause) {
      setApplicationError(getErrorMessage(cause))
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="content-wrap resource-wrap favorites-wrap">
      <div className="welcome-row resource-header">
        <div><div className="eyebrow">YOUR COLLECTION</div><h1>Saved homes</h1><p className="welcome-subtitle">The rental homes you’ve saved for later.</p></div>
      </div>
      {error && <div className="request-state" role="alert"><span>{error}</span><button className="text-link" onClick={() => { setError(''); setLoading(true); api.get('/favorites').then(({ data }) => setHomes(data.data ?? [])).catch((cause) => setError(getErrorMessage(cause))).finally(() => setLoading(false)) }}>Try again</button></div>}
      {loading ? <div className="listing-loading"><span className="spinner" /> Loading saved homes…</div>
        : error ? null
          : homes.length === 0 ? <EmptyState title="No saved homes yet" text="Tap the heart on a rental listing to keep it here." />
            : <div className="home-grid">{homes.map((home) => {
              const isAvailable = home.propertyId?.isActive !== false && ['vacant', 'available'].includes(home.status)
              const unitId = String(home._id)
              return               <HomeCard
                key={unitId}
                home={home}
                isFavorite
                favoritePending={pendingIds.has(unitId)}
                canFavorite
                onClick={() => {
                  if (isAvailable) setDetailHome(home)
                  else onToast('This saved home is no longer available.')
                }}
                onToggleFavorite={() => removeFavorite(home)}
                isAvailable={isAvailable}
              />
            })}</div>}
      {detailHome && <HomeDetailsDialog key={detailHome._id} home={detailHome} onClose={() => setDetailHome(null)} onApply={continueToApplication} />}
      {selectedHome && <ApplicationDialog
        home={selectedHome}
        message={applicationMessage}
        moveInDate={applicationMoveInDate}
        error={applicationError}
        applying={applying}
        onMessage={setApplicationMessage}
        onMoveInDate={setApplicationMoveInDate}
        onClose={() => { setSelectedHome(null); setApplicationError('') }}
        onSubmit={submitApplication}
      />}
    </div>
  )
}

// Loads the role-specific dashboard and delegates rendering to tenant or manager views.
function Dashboard({ user, onNavigate }) {
  const role = user.role?.toLowerCase()
  const [dashboard, setDashboard] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activity, setActivity] = useState({ loading: true, properties: [], payments: [], error: '' })

  useEffect(() => {
    let active = true
    const requests = [api.get('/dashboard')]
    if (role !== 'tenant') {
      requests.push(api.get('/properties', { params: { page: 1, limit: 5 } }))
      requests.push(api.get('/payments', { params: { page: 1, limit: 5, sort: 'paymentDate', order: 'desc' } }))
    }

    Promise.allSettled(requests).then((results) => {
      if (!active) return
      const dashboardResult = results[0]
      if (dashboardResult.status === 'fulfilled') {
        const payload = dashboardResult.value.data
        setDashboard(payload.data ?? payload)
      } else {
        setError(getErrorMessage(dashboardResult.reason))
      }

      if (role !== 'tenant') {
        const propertyResult = results[1]
        const paymentResult = results[2]
        const propertyPayload = propertyResult.status === 'fulfilled' ? propertyResult.value.data.data : null
        const paymentPayload = paymentResult.status === 'fulfilled' ? paymentResult.value.data.data : null
        const activityError = [propertyResult, paymentResult].find((result) => result.status === 'rejected')
        setActivity({
          loading: false,
          properties: Array.isArray(propertyPayload) ? propertyPayload : propertyPayload?.items ?? [],
          payments: Array.isArray(paymentPayload) ? paymentPayload : paymentPayload?.items ?? [],
          error: activityError ? getErrorMessage(activityError.reason) : '',
        })
      } else {
        setActivity({ loading: false, properties: [], payments: [], error: '' })
      }
      setLoading(false)
    })
    return () => { active = false }
  }, [role])

  const isTenant = role === 'tenant'
  const greetingName = user.name?.split(' ')[0] || 'there'
  return (
    <div className="content-wrap">
      <div className="welcome-row">
        <div>
          <div className="eyebrow">YOUR PORTFOLIO AT A GLANCE</div>
          <h1>{greeting(isTenant)} {greetingName}</h1>
          <p className="welcome-subtitle">{isTenant ? 'Here’s what’s happening with your home today.' : 'Here’s what’s happening across your properties today.'}</p>
        </div>
        {/* <div className="welcome-actions">
          <button className="button button-secondary" onClick={() => onToast('Report export is being prepared.')}><CalendarDays size={16} /> June 1 – June 30 <ChevronDown size={14} /></button>
          {!isTenant &&           <button className="button button-primary" onClick={() => onNavigate('properties')}><Plus size={17} /> Add property</button>}
        </div> */}
      </div>
      {error && <div className="inline-alert"><ShieldCheck size={17} /><span>{error}. Check that the API is running, then refresh.</span></div>}
      {isTenant ? <TenantDashboard data={dashboard} loading={loading} onNavigate={onNavigate} /> : <ManagerDashboard data={dashboard} loading={loading} activity={activity} onNavigate={onNavigate} />}
    </div>
  )
}

// Manager/admin portfolio cards, occupancy, collections, and recent activity.
function ManagerDashboard({ data, loading, activity, onNavigate }) {
  const summary = data?.summary ?? data ?? {}
  const totalUnits = summary.totalUnits ?? summary.units
  const occupiedUnits = summary.occupiedUnits ?? (totalUnits != null && summary.availableUnits != null ? totalUnits - summary.availableUnits : null)
  const occupancyRate = summary.occupancyRate ?? (totalUnits ? Math.round((occupiedUnits / totalUnits) * 100) : null)
  const collected = Number(summary.rentCollected ?? 0)
  const rentDue = Number(summary.rentDue ?? 0)
  const collectionRate = rentDue > 0 ? Math.min(100, Math.round((collected / rentDue) * 100)) : 0
  const overdueCount = summary.overdueCount ?? 0
  const maintenanceCount = summary.openMaintenanceRequests ?? 0
  const applicationCount = summary.pendingApplications ?? 0
  const stats = [
    { title: 'Total properties', value: summary.totalProperties ?? summary.properties ?? '—', icon: Building2, change: 'In your portfolio', tone: 'violet' },
    { title: 'Occupied units', value: occupiedUnits == null ? '—' : `${occupiedUnits}${totalUnits != null ? ` / ${totalUnits}` : ''}`, icon: KeyRound, change: `${occupancyRate ?? '—'}% occupancy`, tone: 'blue' },
    { title: 'Active leases', value: summary.activeLeases ?? '—', icon: KeyRound, change: 'Current tenancies', tone: 'green' },
    { title: 'Overdue payments', value: overdueCount, icon: Clock3, change: overdueCount ? 'Needs your attention' : 'No overdue payments', tone: 'orange' },
  ]

  return (
    <>
      <section className="stats-grid" aria-label="Portfolio summary">
        {stats.map((stat) => <StatCard key={stat.title} {...stat} loading={loading} />)}
      </section>
      <section className="middle-grid">
        <div className="panel occupancy-panel">
          <div className="panel-heading"><div><h2>Rent collection</h2><p>Collected against rent due this month</p></div><span className="chart-period">This month</span></div>
          <div className="chart-summary"><strong>{loading ? '—' : money(collected)}</strong><span className="trend-pill"><Check size={13} /> {collectionRate}%</span><span className="comparison">of rent due collected</span></div>
          <div className="collection-track" role="img" aria-label={`${collectionRate}% of rent due collected`}><span style={{ width: `${collectionRate}%` }} /></div>
          <div className="collection-legend"><span><i className="legend-collected" /> Collected <strong>{money(collected)}</strong></span><span><i className="legend-due" /> Remaining <strong>{money(Math.max(0, rentDue - collected))}</strong></span></div>
        </div>
        <div className="panel attention-panel">
          <div className="panel-heading"><div><h2>Needs attention</h2><p>A few things need your eyes</p></div></div>
          <div className="attention-list">
            <AttentionItem icon={CreditCard} iconTone="orange" title={`${overdueCount} overdue payment${overdueCount === 1 ? '' : 's'}`} subtitle={overdueCount ? 'Review outstanding rent' : 'You’re all caught up'} action="Review" onClick={() => onNavigate('payments')} />
            <AttentionItem icon={Wrench} iconTone="blue" title={`${maintenanceCount} open maintenance request${maintenanceCount === 1 ? '' : 's'}`} subtitle="Requests from your tenants" action="View" onClick={() => onNavigate('maintenance')} />
            <AttentionItem icon={ClipboardList} iconTone="violet" title={`${applicationCount} application${applicationCount === 1 ? '' : 's'} to review`} subtitle="Applicants are waiting for an update" action="Review" onClick={() => onNavigate('applications')} />
          </div>
        </div>
      </section>
      <section className="panel properties-panel">
        <div className="panel-heading">
          <div><h2>Your properties</h2><p>A quick look at how your spaces are doing</p></div>
          <button className="text-link" onClick={() => onNavigate('properties')}>View all properties <ArrowRight size={15} /></button>
        </div>
        {activity.error ? <div className="request-state" role="alert">{activity.error}</div> : activity.loading ? <LoadingRows /> : activity.properties.length === 0 ? <EmptyState title="No properties yet" text="Add a property to start managing your portfolio." /> : (
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>PROPERTY</th><th>UNITS</th><th>OCCUPANCY</th><th>STATUS</th><th aria-label="Actions" /></tr></thead>
          <tbody>{activity.properties.map((property) => {
            const name = property.name || 'Property'
            const units = property.unitCount ?? property.units?.length ?? '—'
            const occupied = property.occupiedUnits
            const rate = property.occupancyRate ?? (units && occupied != null ? Math.round((occupied / units) * 100) : null)
            return <tr key={property._id || property.id || name}>
              <td><div className="property-cell"><div className="property-thumb palm" style={property.image ? { backgroundImage: `url("${property.image}")` } : undefined} /><div><strong>{name}</strong><span>{formatAddress(property.address) || property.region || '—'}</span></div></div></td>
              <td><span className="unit-count">{units} {units === 1 ? 'unit' : 'units'}</span><span className="table-sub">{occupied == null ? 'Occupancy not available' : `${occupied} occupied`}</span></td>
              <td><div className="occupancy-cell"><strong>{rate == null ? '—' : `${rate}%`}</strong><div className="progress-track"><span style={{ width: `${rate ?? 0}%` }} /></div></div></td>
              <td><span className={`status-pill ${property.status === 'Under maintenance' ? 'status-attention' : 'status-healthy'}`}><span />{property.status || 'Managed'}</span></td>
              <td><button className="row-arrow" aria-label={`View ${name}`} onClick={() => onNavigate('properties')}><ArrowRight size={16} /></button></td>
            </tr>
          })}</tbody>
        </table></div>
        )}
      </section>
      <section className="panel payments-panel">
        <div className="panel-heading">
          <div><h2>Recent payments</h2><p>Latest rent activity from your tenants</p></div>
          <button className="text-link" onClick={() => onNavigate('payments')}>All payments <ArrowRight size={15} /></button>
        </div>
        {activity.error ? <div className="request-state" role="alert">{activity.error}</div> : <PaymentHistory items={activity.payments} loading={activity.loading} />}
      </section>
      <footer className="dashboard-footer"><span>© 2026 Island Homes</span></footer>
    </>
  )
}

// Tenant lease summary, next rent, balance, and recent histories.
function TenantDashboard({ data, loading, onNavigate }) {
  const lease = data?.currentLease ?? data?.activeLeases?.[0] ?? {}
  const openMaintenanceCount = data?.openMaintenanceCount ?? data?.openMaintenanceRequests?.length ?? data?.openMaintenanceRequests ?? 0
  const nextRentDue = data?.nextRentDue
  const unit = lease.unitId ?? lease.unit ?? {}
  const property = lease.propertyId ?? lease.property ?? {}
  const maintenanceHistory = data?.maintenanceHistory ?? []
  return (
    <>
      <section className="stats-grid tenant-stats">
        <StatCard title="Next rent payment" value={nextRentDue ? money(nextRentDue.amount) : '—'} icon={Home} change={nextRentDue?.dueDate ? `${nextRentDue.status === 'overdue' ? 'Overdue' : nextRentDue.status === 'due' ? 'Due today' : 'Due'} ${formatDate(nextRentDue.dueDate)}` : lease._id ? 'No upcoming payments' : 'No active lease'} tone="violet" loading={loading} />
        <StatCard title="Outstanding balance" value={money(data?.outstandingBalance)} icon={CreditCard} change={Number(data?.outstandingBalance) > 0 ? 'Payment needed' : 'Your account is up to date'} tone="green" loading={loading} />
        <StatCard title="Lease ends" value={lease.endDate ? new Date(lease.endDate).toLocaleDateString('en-TT', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'} icon={CalendarDays} change={lease.status || 'Current lease'} tone="blue" loading={loading} />
        <StatCard title="Maintenance requests" value={openMaintenanceCount} icon={Wrench} change="Track your requests" tone="orange" loading={loading} />
      </section>
      <section className="middle-grid tenant-content tenant-home-section">
        <div className="panel tenant-home-panel">
          <div className="panel-heading"><div><h2>Your home</h2><p>Your current rental details</p></div><span className="status-pill status-healthy"><span /> Active lease</span></div>
          <div className="tenant-home-image savannah" style={property.image ? { backgroundImage: `url("${property.image}")` } : undefined} />
          <div className="tenant-home-meta"><div><h3>{property.name || 'Your rental home'}</h3><p>{formatAddress(property.address) || 'Property details will appear here when your lease is active.'}{unit.unitNumber ? ` · Unit ${unit.unitNumber}` : ''}</p></div><button className="button button-secondary small-button" onClick={() => onNavigate('leases')}>View lease <ArrowRight size={14} /></button></div>
        </div>
      </section>
      <section className="middle-grid tenant-content">
        <div className="panel payments-panel"><div className="panel-heading"><div><h2>Recent payments</h2><p>Your latest rent payment activity</p></div><button className="text-link" onClick={() => onNavigate('payments')}>View history <ArrowRight size={15} /></button></div><PaymentHistory items={data?.paymentHistory ?? data?.recentPayments ?? []} loading={loading} /></div>
        <div className="panel attention-panel"><div className="panel-heading"><div><h2>Maintenance updates</h2><p>Latest activity on your requests</p></div><button className="text-link" onClick={() => onNavigate('maintenance')}>View all <ArrowRight size={15} /></button></div>
          {loading ? <LoadingRows /> : maintenanceHistory.length === 0 ? <EmptyState title="No maintenance requests" text="If something needs attention, you can send a request here." /> : <div className="maintenance-history">{maintenanceHistory.slice(0, 3).map((request) => <div key={request._id} className="maintenance-history-row"><span className="attention-icon blue"><Wrench size={15} /></span><div><strong>{request.title}</strong><span>Updated {formatDate(request.updatedAt || request.createdAt)}</span></div><span className="status-pill status-attention"><span />{titleCase(request.status || 'Open')}</span></div>)}</div>}
        </div>
      </section>
    </>
  )
}

// Profile and password editing page for every signed-in role.
function ProfilePage({ user, onToast }) {
  const { updateProfile, changePassword } = useAuth()
  const [profile, setProfile] = useState({ name: user.name || '', phone: user.phone || '' })
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [profileSaving, setProfileSaving] = useState(false)
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [saved, setSaved] = useState(false)

  const saveProfile = async (event) => {
    event.preventDefault()
    setProfileSaving(true)
    setProfileError('')
    setSaved(false)
    try {
      await updateProfile({ name: profile.name.trim(), phone: profile.phone.trim() })
      setSaved(true)
      onToast('Your profile has been updated.')
    } catch (cause) {
      setProfileError(getErrorMessage(cause))
    } finally {
      setProfileSaving(false)
    }
  }

  const savePassword = async (event) => {
    event.preventDefault()
    setPasswordError('')
    if (password.newPassword !== password.confirmPassword) {
      setPasswordError('Your new passwords do not match.')
      return
    }
    if (password.newPassword.length < 10) {
      setPasswordError('Use at least 10 characters for your new password.')
      return
    }
    setPasswordSaving(true)
    try {
      await changePassword({ currentPassword: password.currentPassword, newPassword: password.newPassword })
      setPassword({ currentPassword: '', newPassword: '', confirmPassword: '' })
      onToast('Your password has been changed.')
    } catch (cause) {
      setPasswordError(getErrorMessage(cause))
    } finally {
      setPasswordSaving(false)
    }
  }

  return <div className="content-wrap resource-wrap">
    <div className="welcome-row resource-header"><div><div className="eyebrow">ACCOUNT SETTINGS</div><h1>Your profile</h1><p className="welcome-subtitle">Keep your contact details and account security up to date.</p></div></div>
    <div className="profile-settings-grid">
      <section className="panel profile-form-panel"><div className="panel-heading"><div><h2>Personal information</h2><p>Update how your property team reaches you.</p></div></div>
        {profileError && <div className="form-error" role="alert">{profileError}</div>}
        {saved && <div className="inline-alert success-alert" role="status"><Check size={15} /> Profile changes saved.</div>}
        <form className="auth-form profile-form" onSubmit={saveProfile}>
          <label>Full name<input required minLength="2" maxLength="100" value={profile.name} onChange={(event) => setProfile((current) => ({ ...current, name: event.target.value }))} autoComplete="name" /></label>
          <label>Email address<input type="email" value={user.email || ''} disabled /><span className="field-note">Your sign-in email can only be changed by an administrator.</span></label>
          <label>Trinidad & Tobago phone number<input required type="tel" pattern="[+]?(1[ -]?)?(868[ -]?)?[2-9][0-9]{2}[ -]?[0-9]{4}" value={profile.phone} onChange={(event) => setProfile((current) => ({ ...current, phone: event.target.value }))} placeholder="+1 (868) 555-0123" autoComplete="tel" /></label>
          <button className="button button-primary auth-submit" disabled={profileSaving}>{profileSaving ? 'Saving…' : 'Save changes'} <ArrowRight size={16} /></button>
        </form>
      </section>
      <section className="panel profile-form-panel"><div className="panel-heading"><div><h2>Password & security</h2><p>Choose a strong password that you don’t reuse elsewhere.</p></div></div>
        {passwordError && <div className="form-error" role="alert">{passwordError}</div>}
        <form className="auth-form profile-form" onSubmit={savePassword}>
          <label>Current password<input required type="password" autoComplete="current-password" value={password.currentPassword} onChange={(event) => setPassword((current) => ({ ...current, currentPassword: event.target.value }))} /></label>
          <label>New password<input required type="password" minLength="10" autoComplete="new-password" value={password.newPassword} onChange={(event) => setPassword((current) => ({ ...current, newPassword: event.target.value }))} placeholder="At least 10 characters" /></label>
          <label>Confirm new password<input required type="password" minLength="10" autoComplete="new-password" value={password.confirmPassword} onChange={(event) => setPassword((current) => ({ ...current, confirmPassword: event.target.value }))} /></label>
          <button className="button button-secondary auth-submit" disabled={passwordSaving}>{passwordSaving ? 'Updating…' : 'Change password'} <ShieldCheck size={15} /></button>
        </form>
      </section>
    </div>
  </div>
}

// Shared resource workspace for properties, applications, leases, payments,
// maintenance, tenants, and administrator users.
function ResourcePage({ page, user, onToast }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [pageNumber, setPageNumber] = useState(1)
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [filters, setFilters] = useState({})
  const [activeFilters, setActiveFilters] = useState({})
  const [sortOrder, setSortOrder] = useState('desc')
  const [retryToken, setRetryToken] = useState(0)
  const [createOpen, setCreateOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [createError, setCreateError] = useState('')
  const [unitProperty, setUnitProperty] = useState(null)
  const [managerProperty, setManagerProperty] = useState(null)
  const [managerToDelete, setManagerToDelete] = useState(null)
  const [actionDialog, setActionDialog] = useState(null)
  const actionDialogResolver = useRef(null)
  const [editingProperty, setEditingProperty] = useState(null)
  const endpoint = useMemo(() => ({ properties: '/properties', applications: '/applications', leases: '/leases', payments: '/payments', maintenance: '/maintenance', tenants: '/tenants', users: '/users' })[page], [page])
  const heading = titleCase(page)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let active = true
    api.get(endpoint, { params: { page: pageNumber, limit: 10, ...(debouncedSearch ? { search: debouncedSearch } : {}), ...activeFilters, ...(page === 'payments' ? { sort: 'dueDate', order: sortOrder } : page === 'maintenance' ? { sort: 'priority', order: sortOrder } : {}) } })
      .then(({ data }) => {
        const result = data.data ?? data
        if (active) {
          setItems(Array.isArray(result) ? result : result.items ?? result[page] ?? [])
          setTotal(data.pagination?.total ?? result.pagination?.total ?? 0)
          setTotalPages(data.pagination?.pages ?? result.pagination?.pages ?? 1)
        }
      })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [activeFilters, debouncedSearch, endpoint, page, pageNumber, retryToken, sortOrder])

  const filteredItems = items
  const role = user.role?.toLowerCase()
  const isTenant = role === 'tenant'
  const isAdministrator = ['admin', 'administrator'].includes(role)
  const canCreate = page === 'properties' && !isTenant
    || page === 'leases' && !isTenant
    || page === 'payments' && !isTenant
    || page === 'maintenance' && isTenant
    || page === 'users' && isAdministrator
  const actionLabel = ({ properties: 'Add property', leases: 'Create lease', payments: 'Record payment', maintenance: 'Request maintenance', users: 'Create manager' })[page]
  const applyFilters = (event) => {
    event.preventDefault()
    if (filters.from && filters.to && filters.from > filters.to) {
      setError('The start date must be on or before the end date.')
      return
    }
    setPageNumber(1)
    setLoading(true)
    setError('')
    setActiveFilters(Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== '')))
    setFiltersOpen(false)
  }
  const changeSort = (value) => {
    setSortOrder(value)
    setPageNumber(1)
    setLoading(true)
    setError('')
  }

  const requestActionDialog = (config) => new Promise((resolve) => {
    actionDialogResolver.current = resolve
    setActionDialog(config)
  })
  const resolveActionDialog = (value) => {
    const resolve = actionDialogResolver.current
    actionDialogResolver.current = null
    setActionDialog(null)
    resolve?.(value)
  }

  const performAction = async (item, action) => {
    const id = item._id || item.id
    if (!id) return
    if (action === 'delete' && !await requestActionDialog({
      title: 'Delete property?',
      message: 'This cannot be undone. Properties with units or related records cannot be deleted.',
      confirmLabel: 'Delete property',
      danger: true
    })) return
    if (action === 'delete-user' && !await requestActionDialog({
      title: `Delete ${item.name}?`,
      message: 'All of this tenant’s applications, leases, payments, maintenance requests, and related notifications will be permanently deleted. This cannot be undone.',
      confirmLabel: 'Delete tenant',
      danger: true
    })) return
    let reason
    if (action === 'void') {
      reason = await requestActionDialog({
        type: 'prompt',
        title: 'Void payment',
        message: 'Enter a reason. This will be saved with the payment record.',
        inputLabel: 'Reason',
        inputPlaceholder: 'Why is this payment being voided?',
        confirmLabel: 'Void payment',
        danger: true
      })
      if (!reason?.trim()) {
        if (reason !== null) onToast('A reason is required to void a payment.')
        return
      }
    }
    if (page === 'properties' && action === 'units') {
      setUnitProperty(item)
      return
    }
    if (page === 'properties' && action === 'assign-manager') {
      setManagerProperty(item)
      return
    }
    if (page === 'users' && action === 'delete-manager') {
      setManagerToDelete(item)
      return
    }
    if (page === 'properties' && action === 'edit') {
      try {
        const { data } = await api.get(`/properties/${id}`)
        setEditingProperty(data.property ?? data.data ?? data)
        setCreateError('')
      } catch (cause) {
        onToast(getErrorMessage(cause))
      }
      return
    }

    try {
      let response
      if (page === 'applications' && action === 'withdraw') response = await api.post(`/applications/${id}/withdraw`)
      else if (page === 'applications') response = await api.patch(`/applications/${id}/status`, { status: action.toLowerCase() })
      else if (page === 'leases') response = await api.patch(`/leases/${id}/status`, { status: action.toLowerCase() })
      else if (page === 'maintenance') response = await api.patch(`/maintenance/${id}/status`, { status: action.toLowerCase().replace(/\s+/g, '_') })
      else if (page === 'payments') response = await api.post(`/payments/${id}/void`, { reason: reason.trim() })
      else if (page === 'properties') {
        await api.delete(`/properties/${id}`)
        setItems((current) => current.filter((entry) => (entry._id || entry.id) !== id))
        const remainingTotal = Math.max(0, total - 1)
        const remainingPages = Math.max(1, Math.ceil(remainingTotal / 10))
        setTotal(remainingTotal)
        setTotalPages(remainingPages)
        if (pageNumber > remainingPages) {
          setPageNumber(remainingPages)
          setLoading(true)
        }
        onToast('Property deleted.')
        return
      } else if (page === 'users') {
        if (action === 'delete-user') {
          await api.delete(`/users/${id}`)
          setItems((current) => current.filter((entry) => (entry._id || entry.id) !== id))
          const remainingTotal = Math.max(0, total - 1)
          const remainingPages = Math.max(1, Math.ceil(remainingTotal / 10))
          setTotal(remainingTotal)
          setTotalPages(remainingPages)
          if (pageNumber > remainingPages) {
            setPageNumber(remainingPages)
            setLoading(true)
          }
          onToast('User and linked records permanently deleted.')
          return
        }
        response = await api.patch(`/users/${id}`, { isActive: !item.isActive })
      }
      const payload = response?.data
      const updated = payload?.application ?? payload?.lease ?? payload?.request ?? payload?.payment ?? payload?.user ?? payload?.data
      if (updated) setItems((current) => current.map((entry) => (entry._id || entry.id) === id ? updated : entry))
      else if (page !== 'payments') {
        const status = action === 'withdraw' ? 'withdrawn' : action.toLowerCase().replace(/\s+/g, '_')
        setItems((current) => current.map((entry) => (entry._id || entry.id) === id ? { ...entry, status } : entry))
      }
      onToast(action === 'void'
        ? 'Payment voided with a reason.'
        : `Record updated: ${titleCase(action)}.`)
    } catch (cause) {
      onToast(getErrorMessage(cause))
    }
  }

  const createRecord = async (values) => {
    setSaving(true)
    setCreateError('')
    try {
      let response
      if (page === 'payments') {
        const { leaseId, ...payment } = values
        response = await api.post(`/leases/${leaseId}/payments`, payment)
      } else if (page === 'properties' && editingProperty) {
        response = await api.patch(`/properties/${editingProperty._id}`, values)
      } else {
        response = await api.post(`/${page}`, values)
      }

      const payload = response.data
      const record = payload.property ?? payload.request ?? payload.lease ?? payload.payment ?? payload.data ?? payload
      if (page === 'properties' && editingProperty) {
        setItems((current) => current.map((item) => (item._id || item.id) === (record._id || record.id) ? record : item))
      } else {
        setItems((current) => [record, ...current])
      }
      setCreateOpen(false)
      setEditingProperty(null)
      const recordName = { properties: 'Property', leases: 'Lease', payments: 'Payment', maintenance: 'Maintenance request', users: 'User' }[page] || 'Record'
        onToast(page === 'payments' && payload.securityDepositRecorded
          ? 'Security deposit recorded in Payments. The unit is now reserved and hidden from rental listings.'
        : `${recordName} ${editingProperty ? 'updated' : 'saved'} successfully.`)
    } catch (cause) {
      setCreateError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }
  const columns = {
    properties: ['Property', 'Address', 'Units', 'Status'],
    applications: ['Applicant', 'Unit', 'Submitted', 'Status'],
    leases: ['Tenant', 'Property / unit', 'Term', 'Security deposit', 'Status'],
    payments: ['Tenant', 'Property', 'Payment type', 'Period', 'Date', 'Amount', 'Status'],
    maintenance: ['Request', 'Property / unit', 'Priority', 'Updated', 'Status'],
    tenants: ['Tenant', 'Contact', 'Property', 'Status'],
    users: ['Name', 'Email', 'Phone', 'Role'],
  }[page] || ['Name', 'Details', 'Status']

  return (
    <div className="content-wrap resource-wrap">
      <div className="welcome-row resource-header">
        <div><div className="eyebrow">PROPERTY OPERATIONS</div><h1>{heading}</h1><p className="welcome-subtitle">Stay on top of {page === 'maintenance' ? 'requests and repairs' : `your ${page.toLowerCase()}`}.</p></div>
        {canCreate && <button className="button button-primary" onClick={() => { setCreateError(''); setEditingProperty(null); setCreateOpen(true) }}><Plus size={17} /> {actionLabel}</button>}
      </div>
      <section className="panel resource-panel">
        <div className="resource-toolbar">
          <label className="resource-search"><Search size={16} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPageNumber(1); setLoading(true); setError('') }} placeholder={`Search ${page}...`} /></label>
          {['payments', 'maintenance'].includes(page) && <label className="sort-control">Sort<select aria-label="Sort results" value={sortOrder} onChange={(event) => changeSort(event.target.value)}><option value="desc">{page === 'maintenance' ? 'Priority: high first' : 'Newest first'}</option><option value="asc">{page === 'maintenance' ? 'Priority: low first' : 'Oldest first'}</option></select></label>}
          {['payments', 'maintenance'].includes(page) && <button className="button button-secondary filter-button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}><Filter size={15} /> Filters</button>}
        </div>
        {filtersOpen && <form className="filter-panel" onSubmit={applyFilters}>
          {page === 'payments' && <>
            <label>Rent period<input type="month" value={filters.period || ''} onChange={(event) => setFilters((current) => ({ ...current, period: event.target.value }))} /></label>
            <label>Payment status<select value={filters.status || ''} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">All statuses</option><option value="recorded">Recorded</option><option value="void">Void</option></select></label>
            <label>From date<input type="date" value={filters.from || ''} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} /></label>
            <label>To date<input type="date" value={filters.to || ''} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} /></label>
          </>}
          {page === 'maintenance' && <>
            <label>Status<select value={filters.status || ''} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">All statuses</option>{['open', 'assigned', 'in_progress', 'resolved', 'closed'].map((status) => <option key={status} value={status}>{titleCase(status.replace('_', ' '))}</option>)}</select></label>
            <label>Priority<select value={filters.priority || ''} onChange={(event) => setFilters((current) => ({ ...current, priority: event.target.value }))}><option value="">All priorities</option>{['low', 'medium', 'high', 'emergency'].map((priority) => <option key={priority} value={priority}>{priority === 'emergency' ? 'Urgent' : titleCase(priority)}</option>)}</select></label>
            <label>Category<select value={filters.category || ''} onChange={(event) => setFilters((current) => ({ ...current, category: event.target.value }))}><option value="">All categories</option>{['other', 'plumbing', 'electrical', 'appliance', 'structural', 'pest'].map((category) => <option key={category} value={category}>{category === 'other' ? 'General' : titleCase(category)}</option>)}</select></label>
          </>}
          <button className="button button-primary" type="submit">Apply filters</button><button className="text-link" type="button" onClick={() => { setFilters({}); setActiveFilters({}); setPageNumber(1); setLoading(true); setError(''); setFiltersOpen(false) }}>Clear all</button>
        </form>}
        {error && !loading && <div className="request-state" role="alert"><span>{error}</span><button className="text-link" onClick={() => { setError(''); setLoading(true); setRetryToken((current) => current + 1) }}>Try again</button></div>}
        {loading ? <LoadingRows /> : error ? null : filteredItems.length === 0 ? <EmptyState title={`No ${page} yet`} text="When there’s something here, you’ll find it in this list." /> : (
          <div className="table-scroll"><table className="data-table resource-table">
            <thead><tr>{columns.map((column) => <th key={column}>{column.toUpperCase()}</th>)}<th /></tr></thead>
            <tbody>{filteredItems.map((item, index) => <tr key={item._id || item.id || index}><ResourceCells page={page} item={item} /><td><ResourceActions page={page} item={item} user={user} onAction={(action) => performAction(item, action)} /></td></tr>)}</tbody>
          </table></div>
        )}
        {!loading && total > 0 && <div className="pagination"><span>Showing {(pageNumber - 1) * 10 + 1}–{Math.min(pageNumber * 10, total)} of {total} {page}</span><div><button aria-label="Previous page" disabled={pageNumber <= 1} onClick={() => { setPageNumber((current) => Math.max(1, current - 1)); setLoading(true); setError('') }}><ChevronLeft size={16} /></button><button className="page-number" aria-current="page">{pageNumber}</button><button aria-label="Next page" disabled={pageNumber >= totalPages} onClick={() => { setPageNumber((current) => Math.min(totalPages, current + 1)); setLoading(true); setError('') }}><ChevronRight size={16} /></button></div></div>}
      </section>
      {(createOpen || editingProperty) && <CreateRecordDialog key={editingProperty?._id || 'new-record'} page={page} initialProperty={editingProperty} saving={saving} error={createError} onClose={() => { setCreateOpen(false); setEditingProperty(null) }} onSubmit={createRecord} />}
      {unitProperty && <UnitManagerDialog
        property={unitProperty}
        onClose={() => setUnitProperty(null)}
        onToast={onToast}
        onUnitsChanged={(units) => {
          const countedUnits = units.filter((unit) => ['vacant', 'occupied', 'maintenance', 'available', 'rented'].includes(unit.status))
          const occupiedUnits = countedUnits.filter((unit) => ['occupied', 'rented'].includes(unit.status)).length
          setItems((current) => current.map((item) => (item._id || item.id) === (unitProperty._id || unitProperty.id)
            ? {
                ...item,
                unitCount: countedUnits.length,
                occupiedUnits,
                occupancyRate: countedUnits.length ? Math.round((occupiedUnits / countedUnits.length) * 100) : 0,
              }
            : item))
        }}
      />}
      {managerProperty && <PropertyManagerDialog
        property={managerProperty}
        onClose={() => setManagerProperty(null)}
        onAssigned={(updated) => {
          setItems((current) => current.map((item) => (item._id || item.id) === (updated._id || updated.id) ? updated : item))
          setManagerProperty(null)
          onToast('Property assigned to manager.')
        }}
      />}
      {managerToDelete && <ManagerDeletionDialog
        manager={managerToDelete}
        onClose={() => setManagerToDelete(null)}
        onDeleted={() => {
          const id = managerToDelete._id || managerToDelete.id
          setItems((current) => current.filter((item) => (item._id || item.id) !== id))
          const remainingTotal = Math.max(0, total - 1)
          const remainingPages = Math.max(1, Math.ceil(remainingTotal / 10))
          setTotal(remainingTotal)
          setTotalPages(remainingPages)
          if (pageNumber > remainingPages) {
            setPageNumber(remainingPages)
            setLoading(true)
          }
          setManagerToDelete(null)
          onToast('Manager deleted. Properties and records were transferred to the replacement manager.')
        }}
      />}
      {actionDialog && <ActionDialog config={actionDialog} onResolve={resolveActionDialog} />}
    </div>
  )
}

function ResourceCells({ page, item }) {
  const tenant = item.tenant ?? item.tenantId ?? item.leaseId?.tenantId
  const unit = item.unit ?? item.unitId ?? item.leaseId?.unitId ?? {}
  const property = item.property ?? item.leaseId?.propertyId ?? item.propertyId ?? unit.propertyId
  const name = item.name || item.title || tenant?.name || item.applicant?.name || item._id || 'Record'
  const propertyImage = item.image || item.images?.[0]
  const status = item.status || (page === 'payments' ? (item.voidedAt ? 'Voided' : 'Recorded') : page === 'properties' ? (item.isActive === false ? 'Inactive' : 'Managed') : page === 'users' ? (item.isActive === false ? 'Inactive' : 'Active') : 'Unknown')
  const positiveStatus = ['active', 'upcoming', 'vacant', 'resolved', 'recorded', 'paid', 'managed'].includes(status.toLowerCase())
  const badge = <span className={`status-pill ${positiveStatus ? 'status-healthy' : 'status-attention'}`}><span />{titleCase(status)}</span>
  if (page === 'properties') return <><td><div className="property-cell"><div className="property-thumb palm" style={propertyImage ? { backgroundImage: `url("${propertyImage}")` } : undefined} /><strong>{name}</strong></div></td><td>{formatAddress(item.address) || item.region || '—'}</td><td>{item.unitCount ?? item.units?.length ?? '—'}</td><td>{badge}</td></>
  if (page === 'payments') return <><td>{tenant?.name || 'Tenant'}</td><td>{property?.name || '—'}</td><td>{item.type === 'security_deposit' ? 'Security deposit' : 'Rent'}</td><td>{item.period || '—'}</td><td>{formatDate(item.paymentDate || item.paidAt)}</td><td>{money(item.amount)}</td><td>{badge}</td></>
  if (page === 'applications') return <><td>{tenant?.name || name}</td><td>{unit.unitNumber || '—'}</td><td>{formatDate(item.createdAt)}</td><td>{badge}</td></>
  if (page === 'leases') return <><td>{tenant?.name || 'Tenant'}</td><td>{property?.name || unit.unitNumber || '—'}</td><td>{formatDate(item.startDate)} – {formatDate(item.endDate)}</td><td><span className={`status-pill ${item.securityDepositPaidAt ? 'status-healthy' : 'status-attention'}`}><span />{item.securityDepositPaidAt ? 'Paid' : 'Due'} · {money(item.securityDeposit)}</span></td><td>{badge}</td></>
  if (page === 'maintenance') return <><td><div className="maintenance-title"><strong>{name}</strong><span>{item.category || 'General repair'}</span></div></td><td>{property?.name || unit.unitNumber || '—'}</td><td><span className={`priority-text ${item.priority?.toLowerCase()}`}>{titleCase(item.priority || 'Normal')}</span></td><td>{formatDate(item.updatedAt || item.createdAt)}</td><td>{badge}</td></>
  if (page === 'users') return <><td><div className="tenant-table-name"><div className="tenant-avatar lavender">{initials(item.name || 'User')}</div><strong>{item.name || 'User'}</strong></div></td><td>{item.email || '—'}</td><td>{item.phone || '—'}</td><td>{roleLabel(item.role)}</td></>
  return <><td><div className="tenant-table-name"><div className="tenant-avatar lavender">{initials(item.name || 'Tenant')}</div><strong>{item.name || 'Tenant'}</strong></div></td><td>{item.email || item.phone || '—'}</td><td>{item.propertyName || '—'}</td><td>{badge}</td></>
}

function ResourceActions({ page, item, user, onAction }) {
  const status = (item.status || '').toLowerCase().replace(/_/g, ' ')
  const isTenant = user.role?.toLowerCase() === 'tenant'
  const currentUserId = user._id || user.id
  const isCurrentUser = page === 'users'
    && currentUserId != null
    && String(item._id || item.id) === String(currentUserId)
  const actions = []
  if (page === 'applications') {
    if (isTenant && ['submitted', 'under review', 'pending'].includes(status)) actions.push({ label: 'Withdraw', action: 'withdraw' })
    if (!isTenant && ['submitted', 'pending'].includes(status)) {
      actions.push({ label: 'Start review', action: 'under_review' }, { label: 'Reject', action: 'Rejected' })
    }
    if (!isTenant && status === 'under review') {
      actions.push({ label: 'Approve', action: 'Approved' }, { label: 'Reject', action: 'Rejected' })
    }
  }
  if (page === 'leases' && !isTenant) {
    if (status === 'draft') actions.push({ label: 'Activate', action: 'Active' })
    if (status === 'active') actions.push({ label: 'Terminate', action: 'Terminated' })
  }
  if (page === 'maintenance') {
    if (isTenant && status === 'resolved') actions.push({ label: 'Confirm close', action: 'Closed' })
    if (!isTenant) {
      if (status === 'open') actions.push({ label: 'Assign', action: 'Assigned' })
      if (status === 'assigned') actions.push({ label: 'Start work', action: 'In progress' })
      if (status === 'in progress') actions.push({ label: 'Resolve', action: 'Resolved' })
    }
  }
  if (page === 'payments' && !isTenant && !item.voidedAt && status !== 'void' && status !== 'voided') actions.push({ label: 'Void', action: 'void' })
  if (page === 'properties' && !isTenant) {
    if (user.role?.toLowerCase() === 'admin') actions.push({ label: 'Assign manager', action: 'assign-manager' })
    actions.push({ label: 'Edit', action: 'edit' }, { label: 'Units', action: 'units' }, { label: 'Delete', action: 'delete' })
  }
  if (page === 'users' && user.role?.toLowerCase() === 'admin' && !isCurrentUser) {
    actions.push({ label: item.isActive === false ? 'Activate' : 'Deactivate', action: item.isActive === false ? 'activate-user' : 'deactivate-user' })
    if (item.role === 'tenant') actions.push({ label: 'Delete', action: 'delete-user' })
    if (item.role === 'landlord') actions.push({ label: 'Delete', action: 'delete-manager' })
  }
  if (!actions.length) return <span className="no-row-action">{isCurrentUser ? 'Current account' : '—'}</span>
  return <div className="row-actions">{actions.map(({ label, action }) => <button key={action} className={`row-action-button ${['Reject', 'Terminate', 'Void', 'Delete', 'Deactivate'].includes(label) ? 'danger' : ''}`} onClick={() => onAction(action)}>{label}</button>)}</div>
}

function PropertyManagerDialog({ property, onClose, onAssigned }) {
  const [managers, setManagers] = useState([])
  const [managerId, setManagerId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/users', { params: { role: 'landlord', active: true, page: 1, limit: 100 } })
      .then(({ data }) => {
        const result = data.data ?? data
        if (active) setManagers(Array.isArray(result) ? result : result.items ?? [])
      })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const submit = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const { data } = await api.patch(`/properties/${property._id || property.id}`, { managerId })
      onAssigned(data.property)
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="auth-dialog record-dialog" role="dialog" aria-modal="true" aria-labelledby="manager-dialog-title">
      <button className="dialog-close icon-button" aria-label="Close dialog" disabled={saving} onClick={onClose}><X size={19} /></button>
      <div className="auth-heading record-heading">
        <div className="eyebrow">PROPERTY OPERATIONS</div>
        <h2 id="manager-dialog-title">Assign property manager</h2>
        <p>{property.name} will appear in the selected manager’s portfolio.</p>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!loading && managers.length === 0 && !error && <div className="form-hint">No active property managers found. Create a manager account first.</div>}
      <form className="auth-form record-form" onSubmit={submit}>
        <label>Property manager<select required value={managerId} onChange={(event) => setManagerId(event.target.value)} disabled={loading || saving}>
          <option value="">{loading ? 'Loading managers…' : 'Select a manager'}</option>
          {managers.map((manager) => <option key={manager._id} value={manager._id}>{manager.name} ({manager.email})</option>)}
        </select></label>
        <button className="button button-primary auth-submit" disabled={loading || saving || managers.length === 0}>
          {saving ? 'Assigning…' : 'Assign manager'} <ArrowRight size={16} />
        </button>
      </form>
    </section>
  </div>
}

function ActionDialog({ config, onResolve, nested = false }) {
  const [value, setValue] = useState('')
  const isPrompt = config.type === 'prompt'
  const closeValue = isPrompt ? null : false
  const titleId = 'action-dialog-title'

  return <div
    className={`dialog-backdrop${nested ? ' nested-dialog' : ''}`}
    role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget) onResolve(closeValue) }}
  >
    <section className="auth-dialog record-dialog action-dialog" role={isPrompt ? 'dialog' : 'alertdialog'} aria-modal="true" aria-labelledby={titleId}>
      <button className="dialog-close icon-button" aria-label="Close dialog" onClick={() => onResolve(closeValue)}><X size={19} /></button>
      <div className="record-heading">
        <div className="eyebrow">PROPERTY OPERATIONS</div>
        <h2 id={titleId}>{config.title}</h2>
        <p>{config.message}</p>
      </div>
      <form className="auth-form record-form" onSubmit={(event) => {
        event.preventDefault()
        onResolve(isPrompt ? value : true)
      }}>
        {isPrompt && <label>{config.inputLabel}<textarea
          autoFocus
          maxLength="500"
          placeholder={config.inputPlaceholder}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        /></label>}
        <div className="action-dialog-actions">
          <button className="button button-secondary" type="button" onClick={() => onResolve(closeValue)}>Cancel</button>
          <button className={`button ${config.danger ? 'button-danger' : 'button-primary'}`} type="submit">{config.confirmLabel}</button>
        </div>
      </form>
    </section>
  </div>
}

function ManagerDeletionDialog({ manager, onClose, onDeleted }) {
  const [managers, setManagers] = useState([])
  const [managerId, setManagerId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    api.get('/users', { params: { role: 'landlord', active: true, page: 1, limit: 100 } })
      .then(({ data }) => {
        const result = data.data ?? data
        if (active) setManagers((Array.isArray(result) ? result : result.items ?? [])
          .filter((candidate) => String(candidate._id) !== String(manager._id)))
      })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [manager._id])

  const submit = async (event) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await api.delete(`/users/${manager._id}`, { data: { replacementManagerId: managerId } })
      onDeleted()
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="auth-dialog record-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-manager-title">
      <button className="dialog-close icon-button" aria-label="Close dialog" disabled={saving} onClick={onClose}><X size={19} /></button>
      <div className="auth-heading record-heading">
        <div className="eyebrow">PROPERTY OPERATIONS</div>
        <h2 id="delete-manager-title">Delete manager</h2>
        <p>Properties and tenant history will be transferred to the selected manager. Historical activity will show that manager as the recorder.</p>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {!loading && managers.length === 0 && !error && <div className="form-hint">Create or activate another property manager before deleting this account.</div>}
      <form className="auth-form record-form" onSubmit={submit}>
        <label>Replacement manager<select required value={managerId} onChange={(event) => setManagerId(event.target.value)} disabled={loading || saving}>
          <option value="">{loading ? 'Loading managers…' : 'Select a manager'}</option>
          {managers.map((candidate) => <option key={candidate._id} value={candidate._id}>{candidate.name} ({candidate.email})</option>)}
        </select></label>
        <button className="button button-primary auth-submit" disabled={loading || saving || managers.length === 0}>
          {saving ? 'Transferring and deleting…' : 'Transfer records and delete'} <ArrowRight size={16} />
        </button>
      </form>
    </section>
  </div>
}

function CreateRecordDialog({ page, initialProperty, saving, error, onClose, onSubmit }) {
  const isLease = page === 'leases'
  const isPayment = page === 'payments'
  const isMaintenance = page === 'maintenance'
  const needsLeases = isPayment || isMaintenance
  const [values, setValues] = useState(() => ({
    name: initialProperty?.name || '',
    email: '',
    phone: '',
    password: '',
    role: 'landlord',
    street: initialProperty?.address?.street || '',
    city: initialProperty?.address?.city || '',
    postalCode: initialProperty?.address?.postalCode || '',
    region: initialProperty?.address?.region || '',
    type: initialProperty?.type || '',
    description: initialProperty?.description || '',
    amenities: initialProperty?.amenities?.join(', ') || '',
    image: initialProperty?.image || '',
    images: initialProperty?.images || [],
    applicationId: '',
    terms: '',
    leaseId: '',
    unitId: '',
    tenantId: '',
    startDate: '',
    endDate: '',
    monthlyRent: '',
    securityDeposit: '',
    amount: '',
    paymentDate: '',
    period: '',
    method: 'cash',
    reference: '',
    title: '',
    category: 'other',
    priority: 'medium',
  }))
  const [options, setOptions] = useState([])
  const [optionsLoading, setOptionsLoading] = useState(isLease || needsLeases)
  const [optionsError, setOptionsError] = useState('')
  const [imageProcessing, setImageProcessing] = useState(false)
  const [imageError, setImageError] = useState('')

  useEffect(() => {
    let active = true
    const url = isLease ? '/applications' : '/leases'
    const params = isLease ? { status: 'approved', page: 1, limit: 100 } : { status: isPayment ? 'active,draft' : 'active', page: 1, limit: 100 }
    if (!isLease && !needsLeases) return () => { active = false }
    api.get(url, { params })
      .then(({ data }) => {
        const result = data.data ?? data
        if (active) setOptions(Array.isArray(result) ? result : result.items ?? [])
      })
      .catch((cause) => { if (active) setOptionsError(getErrorMessage(cause)) })
      .finally(() => { if (active) setOptionsLoading(false) })
    return () => { active = false }
  }, [isLease, isPayment, needsLeases])

  const setField = (field) => (event) => {
    const next = event.target.value
    setValues((current) => ({ ...current, [field]: next }))
  }
  const setPropertyImages = async (event) => {
    const input = event.currentTarget
    const files = Array.from(input.files || [])
    setImageError('')
    if (!files.length) return
    if (values.images.length + files.length > MAX_PROPERTY_IMAGES) {
      input.value = ''
      setImageError(`Add up to ${MAX_PROPERTY_IMAGES} gallery images.`)
      return
    }
    const unsupported = files.find((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    if (unsupported) {
      input.value = ''
      setImageError('Choose JPG, PNG, or WebP images.')
      return
    }
    if (files.some((file) => file.size > 8 * 1024 * 1024)) {
      input.value = ''
      setImageError('Choose images smaller than 8 MB each.')
      return
    }

    setImageProcessing(true)
    try {
      const images = await Promise.all(files.map(compressPropertyImage))
      setValues((current) => ({ ...current, images: [...current.images, ...images] }))
    } catch (cause) {
      setImageError(cause.message || 'This image could not be prepared.')
    } finally {
      input.value = ''
      setImageProcessing(false)
    }
  }
  const removePropertyImage = (index) => {
    setValues((current) => ({ ...current, images: current.images.filter((_, imageIndex) => imageIndex !== index) }))
  }
  const selectedOption = options.find((option) => (option._id || option.id) === (isLease ? values.applicationId : values.leaseId))
  const optionUnit = selectedOption?.unitId ?? selectedOption?.unit ?? {}
  const optionTenant = selectedOption?.tenantId ?? selectedOption?.tenant ?? {}
  const optionProperty = optionUnit?.propertyId ?? optionUnit?.property ?? selectedOption?.propertyId ?? {}
  const selectedLabel = (record) => {
    const unit = record.unitId ?? record.unit ?? {}
    const tenant = record.tenantId ?? record.tenant ?? {}
    const property = unit.propertyId ?? unit.property ?? record.propertyId ?? {}
    return `${tenant.name || 'Tenant'} · ${property.name || 'Property'}${unit.unitNumber ? ` · ${unit.unitNumber}` : ''}`
  }
  const submit = (event) => {
    event.preventDefault()
    if (imageProcessing) return
    if (isLease && values.endDate <= values.startDate) {
      setOptionsError('Lease end date must be after its start date.')
      return
    }
    if (isLease) {
      onSubmit({ applicationId: values.applicationId, startDate: values.startDate, endDate: values.endDate, terms: values.terms.trim() })
      return
    }
    if (isPayment) {
      const { leaseId, period, ...payment } = values
      onSubmit({ ...payment, ...(period ? { period } : {}), leaseId, amount: Number(values.amount) })
      return
    }
    if (isMaintenance) {
      onSubmit({ unitId: values.unitId, title: values.title.trim(), description: values.description.trim(), category: values.category, priority: values.priority })
      return
    }
    if (page === 'users') {
      onSubmit({ name: values.name.trim(), email: values.email.trim(), phone: values.phone.trim(), password: values.password, role: values.role })
      return
    }
    onSubmit({
      name: values.name.trim(),
      address: { street: values.street.trim(), city: values.city.trim(), region: values.region, postalCode: values.postalCode.trim(), country: 'TT' },
      type: values.type,
      description: values.description.trim(),
      amenities: values.amenities.split(',').map((amenity) => amenity.trim()).filter(Boolean),
      image: values.image || undefined,
      images: values.images,
    })
  }

  const title = initialProperty ? 'Edit property' : ({ properties: 'Add a property', leases: 'Create a lease', payments: 'Record a payment', maintenance: 'Request maintenance', users: 'Create a property manager' })[page]
  const submitLabel = initialProperty ? 'Save changes' : ({ properties: 'Save property', leases: 'Create draft lease', payments: 'Record payment', maintenance: 'Submit request', users: 'Create account' })[page]
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="auth-dialog record-dialog" role="dialog" aria-modal="true" aria-labelledby="record-title">
      <button className="dialog-close icon-button" aria-label="Close dialog" disabled={saving} onClick={onClose}><X size={19} /></button>
      <div className="auth-heading record-heading"><div className="eyebrow">ISLAND HOMES WORKSPACE</div><h2 id="record-title">{title}</h2><p>{recordDescription(page)}</p></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {optionsError && <div className="form-error" role="alert">{optionsError}</div>}
      <form className="auth-form record-form" onSubmit={submit}>
        {page === 'properties' && <>
          <label>Property name<input required minLength="2" maxLength="100" value={values.name} onChange={setField('name')} placeholder="e.g. Palm Court Apartments" /></label>
          <label>Street address<input required minLength="3" maxLength="200" value={values.street} onChange={setField('street')} placeholder="Street name and number" /></label>
          <div className="form-row"><label>City / town<input required value={values.city} onChange={setField('city')} placeholder="City or town" /></label><label>Postal code<input required value={values.postalCode} onChange={setField('postalCode')} placeholder="Postal code" /></label></div>
          <div className="form-row">
            <label>Region<select required value={values.region} onChange={setField('region')}><option value="">Select a region</option>{['Port of Spain', 'San Fernando', 'Chaguanas', 'Arima', 'Tobago'].map((region) => <option key={region}>{region}</option>)}</select></label>
            <label>Property type<select required value={values.type} onChange={setField('type')}><option value="">Select type</option>{[['Apartment', 'apartment'], ['House', 'house'], ['Townhouse', 'townhouse'], ['Condo', 'condo'], ['Commercial', 'other']].map(([label, type]) => <option key={type} value={type}>{label}</option>)}</select></label>
          </div>
          <label>Description<textarea required minLength="20" maxLength="1500" value={values.description} onChange={setField('description')} placeholder="Describe the property for your team and future tenants." /></label>
          <label>Amenities <span className="field-note">(comma separated)</span><input value={values.amenities} onChange={setField('amenities')} placeholder="Parking, laundry, garden" /></label>
          <label>Property photos <span className="field-note">(up to 4 images; JPG, PNG, or WebP; 8 MB each)</span><input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={imageProcessing || values.images.length >= MAX_PROPERTY_IMAGES} onChange={setPropertyImages} /></label>
          {initialProperty?.image && <div className="form-hint">The existing main photo will be kept.</div>}
          {imageProcessing && <div className="form-hint">Preparing your photos…</div>}
          {imageError && <div className="form-error" role="alert">{imageError}</div>}
          {(values.image || values.images.length > 0) && <div className="property-image-previews">
            {values.image && <img className="property-image-preview" src={values.image} alt="Existing main property photo" />}
            {values.images.map((image, index) => <div className="property-image-preview-wrap" key={`${index}-${image.length}`}>
              <img className="property-image-preview" src={image} alt={`Property photo ${index + 1}`} />
              <button type="button" className="property-image-remove" aria-label={`Remove property photo ${index + 1}`} disabled={imageProcessing} onClick={() => removePropertyImage(index)}><X size={14} /></button>
            </div>)}
          </div>}
        </>}
        {page === 'users' && <>
          <label>Full name<input required minLength="2" maxLength="100" value={values.name} onChange={setField('name')} placeholder="Property manager name" /></label>
          <label>Email address<input required type="email" autoComplete="email" value={values.email} onChange={setField('email')} placeholder="manager@example.com" /></label>
          <label>Phone number<input required type="tel" value={values.phone} onChange={setField('phone')} placeholder="+1 (868) 555-0123" /></label>
          <label>Temporary password<input required type="password" minLength="10" autoComplete="new-password" value={values.password} onChange={setField('password')} placeholder="At least 10 characters" /></label>
          <label>Role<select required value={values.role} onChange={setField('role')}><option value="landlord">Property manager</option><option value="tenant">Tenant</option></select></label>
        </>}
        {isLease && <>
          {optionsLoading ? <div className="form-loading"><span className="spinner" /> Finding approved applications…</div> : options.length === 0 ? <div className="form-hint">There are no approved applications yet. Review and approve an application before creating a lease.</div> : <>
            <label>Approved application<select required value={values.applicationId} onChange={(event) => {
              const application = options.find((option) => (option._id || option.id) === event.target.value)
              const unit = application?.unitId ?? application?.unit ?? {}
              setValues((current) => ({ ...current, applicationId: event.target.value, unitId: unit._id ?? unit, tenantId: (application?.tenantId ?? application?.tenant)?._id ?? (application?.tenantId ?? application?.tenant), monthlyRent: unit.monthlyRent ? String(unit.monthlyRent) : current.monthlyRent }))
            }}><option value="">Select an application</option>{options.map((application) => <option key={application._id || application.id} value={application._id || application.id}>{selectedLabel(application)}</option>)}</select></label>
            {values.applicationId && <div className="form-hint">Applicant: {optionTenant.name || 'Tenant'} · {optionProperty.name || 'Property'} {optionUnit.unitNumber ? `· Unit ${optionUnit.unitNumber}` : ''}</div>}
            <div className="form-row"><label>Start date<input required type="date" value={values.startDate} onChange={setField('startDate')} /></label><label>End date<input required type="date" min={values.startDate || undefined} value={values.endDate} onChange={setField('endDate')} /></label></div>
            <label>Lease terms <span className="field-note">(optional)</span><textarea maxLength="5000" value={values.terms} onChange={setField('terms')} placeholder="Add any agreed rental terms." /></label>
          </>}
        </>}
        {isPayment && <>
          {optionsLoading ? <div className="form-loading"><span className="spinner" /> Loading leases…</div> : options.length === 0 ? <div className="form-hint">No draft or active leases are available for payment recording.</div> : <label>Lease<select required value={values.leaseId} onChange={(event) => {
            const lease = options.find((option) => (option._id || option.id) === event.target.value)
            setValues((current) => ({
              ...current,
              leaseId: event.target.value,
              amount: String(lease?.firstPaymentIsDeposit ? lease.securityDeposit : lease?.monthlyRent ?? current.amount),
              period: lease?.firstPaymentIsDeposit ? '' : current.period
            }))
          }}><option value="">Select a lease</option>{options.map((lease) => <option key={lease._id || lease.id} value={lease._id || lease.id}>{selectedLabel(lease)}</option>)}</select></label>}
          {selectedOption && <div className="form-hint">
            {selectedOption.firstPaymentIsDeposit
              ? `This will be recorded as this lease's security deposit (${money(selectedOption.securityDeposit)}).`
              : 'This lease already has a security deposit. This payment will be recorded as rent.'}
          </div>}
          <div className="form-row">
            <label>Amount (TTD)<input required type="number" min="0.01" step="0.01" value={values.amount} onChange={setField('amount')} /></label>
            <label>Month paid / rent period<input required type="month" value={values.period} onChange={setField('period')} /></label>
          </div>
          <div className="form-row"><label>Payment date<input required type="date" value={values.paymentDate} onChange={setField('paymentDate')} /></label><label>Method<select required value={values.method} onChange={setField('method')}><option value="cash">Cash</option><option value="bankTransfer">Bank transfer</option><option value="cheque">Cheque</option></select></label></div>
          <label>Reference <span className="field-note">(optional)</span><input maxLength="100" value={values.reference} onChange={setField('reference')} placeholder="Receipt or transfer reference" /></label>
        </>}
        {isMaintenance && <>
          {optionsLoading ? <div className="form-loading"><span className="spinner" /> Finding your active lease…</div> : options.length === 0 ? <div className="form-hint">Maintenance requests are available for units on your active lease.</div> : <label>Rental home<select required value={values.unitId} onChange={(event) => setValues((current) => ({ ...current, unitId: event.target.value }))}><option value="">Select your home</option>{options.map((lease) => {
            const unit = lease.unitId ?? lease.unit ?? {}
            const property = unit.propertyId ?? unit.property ?? lease.propertyId ?? {}
            const unitId = unit._id ?? unit
            return <option key={lease._id || lease.id} value={unitId}>{property.name || 'Property'}{unit.unitNumber ? ` · Unit ${unit.unitNumber}` : ''}</option>
          })}</select></label>}
          <label>Request title<input required minLength="5" maxLength="100" value={values.title} onChange={setField('title')} placeholder="e.g. Kitchen sink is leaking" /></label>
          <label>Description<textarea required minLength="20" maxLength="1500" value={values.description} onChange={setField('description')} placeholder="Describe the issue and where it is happening." /></label>
          <div className="form-row"><label>Category<select value={values.category} onChange={setField('category')}>{['other', 'plumbing', 'electrical', 'appliance', 'structural', 'pest'].map((category) => <option key={category} value={category}>{category === 'other' ? 'General' : titleCase(category)}</option>)}</select></label><label>Priority<select value={values.priority} onChange={setField('priority')}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="emergency">Urgent</option></select></label></div>
        </>}
        <button className="button button-primary auth-submit" disabled={saving || imageProcessing || optionsLoading || ((isLease || needsLeases) && options.length === 0)}>{saving ? 'Saving…' : submitLabel} <ArrowRight size={16} /></button>
      </form>
      <p className="auth-security"><ShieldCheck size={14} /> Your changes are validated and saved securely.</p>
    </section>
  </div>
}

function recordDescription(page) {
  return ({
    properties: 'Add a place to your managed portfolio.',
    leases: 'Start a lease from an approved rental application.',
    payments: 'Record a rent payment. Island Homes never processes card or bank details.',
    maintenance: 'Tell your property team what needs attention.',
    users: 'Create a property manager account. Share the temporary password securely.',
  })[page]
}

function UnitManagerDialog({ property, onClose, onToast, onUnitsChanged }) {
  const [units, setUnits] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingUnit, setEditingUnit] = useState(null)
  const [saving, setSaving] = useState(false)
  const [unitToDelete, setUnitToDelete] = useState(null)

  useEffect(() => {
    let active = true
    api.get(`/properties/${property._id}/units`)
      .then(({ data }) => {
        const result = data.data ?? data
        if (active) setUnits(Array.isArray(result) ? result : result.units ?? [])
      })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [property._id])

  const saveUnit = async (values) => {
    setSaving(true)
    setError('')
    try {
      const response = editingUnit
        ? await api.patch(`/units/${editingUnit._id}`, values)
        : await api.post(`/properties/${property._id}/units`, values)
      const unit = response.data.unit ?? response.data.data ?? response.data
      const updatedUnits = editingUnit
        ? units.map((item) => item._id === unit._id ? unit : item)
        : [...units, unit]
      setUnits(updatedUnits)
      onUnitsChanged(updatedUnits)
      setEditorOpen(false)
      setEditingUnit(null)
      onToast('Unit saved successfully.')
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  const deleteUnit = (unit) => setUnitToDelete(unit)

  const confirmDeleteUnit = async (unit) => {
    setSaving(true)
    try {
      await api.delete(`/units/${unit._id}`)
      const updatedUnits = units.filter((entry) => entry._id !== unit._id)
      setUnits(updatedUnits)
      onUnitsChanged(updatedUnits)
      onToast('Unit deleted.')
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="auth-dialog unit-manager-dialog" role="dialog" aria-modal="true" aria-labelledby="units-title">
      <button className="dialog-close icon-button" aria-label="Close dialog" disabled={saving} onClick={onClose}><X size={19} /></button>
      <div className="record-heading"><div className="eyebrow">PROPERTY UNITS</div><h2 id="units-title">{property.name}</h2><p>{formatAddress(property.address)}</p></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {loading ? <LoadingRows /> : units.length === 0 ? <EmptyState title="No units yet" text="Add a unit to make this property available for rent." /> : <div className="unit-list">
        {units.map((unit) => <div className="unit-row" key={unit._id}>
          <div className="unit-number"><strong>{unit.unitNumber}</strong><span>{unit.bedrooms} bed · {unit.bathrooms} bath</span></div>
          <strong className="unit-rent">{money(unit.monthlyRent ?? unit.rent)}<small> / mo</small></strong>
          <span className={`status-pill ${['vacant', 'available'].includes(unit.status) && !unit.depositReserved ? 'status-healthy' : 'status-attention'}`}><span />{unit.depositReserved ? 'Reserved' : titleCase(unit.status || 'Vacant')}</span>
          <button className="row-action-button" onClick={() => { setEditingUnit(unit); setEditorOpen(true) }}>Edit</button>
          <button className="row-action-button danger" onClick={() => deleteUnit(unit)}>Delete</button>
        </div>)}
      </div>}
      <button className="button button-primary unit-add-button" onClick={() => { setEditingUnit(null); setEditorOpen(true) }}><Plus size={16} /> Add unit</button>
      {editorOpen && <UnitEditor unit={editingUnit} saving={saving} onClose={() => { setEditorOpen(false); setEditingUnit(null) }} onSubmit={saveUnit} />}
    </section>
    {unitToDelete && <ActionDialog
      nested
      config={{
        title: `Delete unit ${unitToDelete.unitNumber}?`,
        message: 'This action cannot be undone.',
        confirmLabel: 'Delete unit',
        danger: true
      }}
      onResolve={(confirmed) => {
        const unit = unitToDelete
        setUnitToDelete(null)
        if (confirmed) confirmDeleteUnit(unit)
      }}
    />}
  </div>
}

function UnitEditor({ unit, saving, onClose, onSubmit }) {
  const [values, setValues] = useState({
    unitNumber: unit?.unitNumber || '',
    bedrooms: unit?.bedrooms ?? '',
    bathrooms: unit?.bathrooms ?? '',
    squareFeet: unit?.squareFeet ?? '',
    monthlyRent: unit?.monthlyRent ?? unit?.rent ?? '',
    securityDeposit: unit?.securityDeposit ?? unit?.deposit ?? '',
    status: unit?.status === 'available'
      ? 'vacant'
      : ['occupied', 'rented'].includes(unit?.status)
        ? 'rented'
        : unit?.status || 'vacant',
    description: unit?.description || '',
  })
  const [error, setError] = useState('')
  const setField = (field) => (event) => setValues((current) => ({ ...current, [field]: event.target.value }))
  const submit = (event) => {
    event.preventDefault()
    const rent = Number(values.monthlyRent)
    const deposit = Number(values.securityDeposit)
    if (!Number.isFinite(rent) || rent <= 0 || !Number.isFinite(deposit) || deposit <= 0 || rent * 100 % 1 !== 0 || deposit * 100 % 1 !== 0) {
      setError('Rent must be positive and rent/deposit may have at most two decimal places.')
      return
    }
    const unit = {
      unitNumber: values.unitNumber.trim(),
      bedrooms: Number(values.bedrooms),
      bathrooms: Number(values.bathrooms),
      squareFeet: values.squareFeet === '' ? undefined : Number(values.squareFeet),
      monthlyRent: rent,
      securityDeposit: deposit,
      description: values.description.trim(),
    }
    if (values.status !== 'rented') unit.status = values.status
    onSubmit(unit)
  }
  return <div className="dialog-backdrop nested-dialog" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="auth-dialog record-dialog" role="dialog" aria-modal="true" aria-labelledby="unit-editor-title">
      <button className="dialog-close icon-button" aria-label="Close unit form" disabled={saving} onClick={onClose}><X size={19} /></button>
      <div className="auth-heading record-heading"><div className="eyebrow">RENTABLE SPACE</div><h2 id="unit-editor-title">{unit ? 'Edit unit' : 'Add a unit'}</h2><p>Choose accurate rent and availability details.</p></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <form className="auth-form record-form" onSubmit={submit}>
        <div className="form-row"><label>Unit number<input required maxLength="30" value={values.unitNumber} onChange={setField('unitNumber')} /></label><label>Bedrooms<input required type="number" min="0" max="10" step="1" value={values.bedrooms} onChange={setField('bedrooms')} /></label></div>
        <div className="form-row"><label>Bathrooms<input required type="number" min="0" max="10" step="0.5" value={values.bathrooms} onChange={setField('bathrooms')} /></label><label>Square feet <span className="field-note">(optional)</span><input type="number" min="0" value={values.squareFeet} onChange={setField('squareFeet')} /></label></div>
        <div className="form-row"><label>Monthly rent (TTD)<input required type="number" min="0.01" step="0.01" value={values.monthlyRent} onChange={setField('monthlyRent')} /></label><label>Security deposit (TTD)<input required type="number" min="0.01" step="0.01" value={values.securityDeposit} onChange={setField('securityDeposit')} /></label></div>
        <label>Availability<select value={values.status} onChange={setField('status')} disabled={['occupied', 'rented'].includes(unit?.status)}><option value="vacant">Vacant</option><option value="maintenance">Under maintenance</option><option value="inactive">Inactive</option>{['occupied', 'rented'].includes(unit?.status) && <option value="rented">Occupied (managed by lease)</option>}</select></label>
        <label>Description <span className="field-note">(optional)</span><textarea maxLength="2000" value={values.description} onChange={setField('description')} /></label>
        <button className="button button-primary auth-submit" disabled={saving}>{saving ? 'Saving…' : unit ? 'Save changes' : 'Add unit'} <ArrowRight size={16} /></button>
      </form>
    </section>
  </div>
}

function PublicSite({ user, initialSearch, onWorkspace, onLogin, onRegister, onToast }) {
  const [homes, setHomes] = useState([])
  const [favoriteUnitIds, setFavoriteUnitIds] = useState([])
  const [pendingFavoriteIds, setPendingFavoriteIds] = useState(() => new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState(initialSearch)
  const [region, setRegion] = useState('')
  const [propertyType, setPropertyType] = useState('')
  const [maxRent, setMaxRent] = useState('')
  const [minRent, setMinRent] = useState('')
  const [beds, setBeds] = useState('')
  const [showAllHomes, setShowAllHomes] = useState(Boolean(initialSearch))
  const [listingPage, setListingPage] = useState(1)
  const [listingPageCount, setListingPageCount] = useState(1)
  const [submittedQuery, setSubmittedQuery] = useState(() => initialSearch ? { search: initialSearch } : {})
  const [searchError, setSearchError] = useState('')
  const [selectedHome, setSelectedHome] = useState(null)
  const [detailHome, setDetailHome] = useState(null)
  const [applicationMessage, setApplicationMessage] = useState('')
  const [applicationMoveInDate, setApplicationMoveInDate] = useState('')
  const [applicationError, setApplicationError] = useState('')
  const [applying, setApplying] = useState(false)
  const userId = user?._id || user?.id
  const canFavorite = user?.role?.toLowerCase() === 'tenant'

  useEffect(() => {
    let active = true
    api.get('/listings', { params: { page: showAllHomes ? listingPage : 1, limit: showAllHomes ? 3 : 6, ...submittedQuery } })
      .then(({ data }) => {
        const result = data.data ?? data
        if (active) {
          setHomes(Array.isArray(result) ? result : result.items ?? result.listings ?? [])
          setListingPageCount(data.pagination?.pages ?? 1)
        }
      })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [listingPage, showAllHomes, submittedQuery])

  useEffect(() => {
    if (!userId || !canFavorite) return undefined
    let active = true
    api.get('/favorites')
      .then(({ data }) => { if (active) setFavoriteUnitIds(data.favoriteUnitIds ?? []) })
      .catch((cause) => { if (active) onToast(getErrorMessage(cause)) })
    return () => { active = false }
  }, [canFavorite, onToast, userId])

  const toggleFavorite = async (home) => {
    if (!canFavorite) {
      onToast('Only tenant accounts can save homes.')
      return
    }
    const unitId = String(home._id || home.id || '')
    if (!unitId) {
      onToast('This listing could not be saved.')
      return
    }
    if (!user) {
      onToast('Log in to save homes to your favorites.')
      onLogin()
      return
    }
    const isFavorite = favoriteUnitIds.includes(unitId)
    setPendingFavoriteIds((current) => new Set(current).add(unitId))
    try {
      if (isFavorite) await api.delete(`/favorites/${unitId}`)
      else await api.put(`/favorites/${unitId}`)
      setFavoriteUnitIds((current) => isFavorite
        ? current.filter((savedUnitId) => savedUnitId !== unitId)
        : [...new Set([...current, unitId])])
      onToast(isFavorite ? 'Removed from favorites.' : 'Saved to favorites.')
    } catch (cause) {
      onToast(getErrorMessage(cause))
    } finally {
      setPendingFavoriteIds((current) => {
        const next = new Set(current)
        next.delete(unitId)
        return next
      })
    }
  }

  const submitSearch = (event) => {
    event.preventDefault()
    if (minRent && maxRent && Number(minRent) > Number(maxRent)) {
      setSearchError('Minimum rent must not exceed maximum rent.')
      return
    }
    setSearchError('')
    setLoading(true)
    setError('')
    setShowAllHomes(true)
    setListingPage(1)
    const filters = {
      search: query.trim(),
      region,
      type: propertyType,
      maxRent,
      minRent,
      minBedrooms: beds,
    }
    setSubmittedQuery(Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== ''),
    ))
  }
  const applyForHome = async (event) => {
    event.preventDefault()
    if (!selectedHome) return
    if (applicationMoveInDate <= new Date().toISOString().slice(0, 10)) {
      setApplicationError('Choose a move-in date in the future.')
      return
    }
    setApplying(true)
    setApplicationError('')
    try {
      await api.post('/applications', {
        unitId: selectedHome._id,
        moveInDate: applicationMoveInDate,
        occupants: 1,
        message: applicationMessage.trim(),
      })
      setSelectedHome(null)
      setApplicationMessage('')
      setApplicationMoveInDate('')
      onToast('Your application has been submitted. You can track its progress in your workspace.')
    } catch (cause) {
      setApplicationError(getErrorMessage(cause))
    } finally {
      setApplying(false)
    }
  }
  const continueToApplication = () => {
    if (!detailHome) return
    if (!user) {
      setDetailHome(null)
      onLogin()
      return
    }
    if (user.role?.toLowerCase() !== 'tenant') {
      onToast('Only tenant accounts can apply for a home.')
      return
    }
    setApplicationError('')
    setSelectedHome(detailHome)
    setDetailHome(null)
  }
  const shownHomes = homes
  const toggleExploreHomes = () => {
    if (showAllHomes) {
      setShowAllHomes(false)
      setListingPage(1)
      setLoading(true)
      setError('')
      return
    }
    setRegion('')
    setPropertyType('')
    setQuery('')
    setMinRent('')
    setMaxRent('')
    setBeds('')
    setSearchError('')
    setError('')
    setLoading(true)
    setShowAllHomes(true)
    setListingPage(1)
    setSubmittedQuery({})
  }
  const changeListingPage = (page) => {
    setListingPage(page)
    setLoading(true)
    setError('')
  }

  return (
    <div className="public-shell">
      <header className="public-header">
        <a className="public-brand" href="#home" aria-label="Island Homes home"><div className="brand-mark"><Home size={17} strokeWidth={2.2} /></div><span>Island Homes</span></a>
        <nav className="public-nav"><a href="#homes">Find a home</a><a href="#how">How it works</a><button onClick={() => onToast('Contact Island Homes at hello@islandhomes.co.tt')}>For property owners</button></nav>
        <div className="public-actions">{user ? <button className="button button-secondary" onClick={onWorkspace}>Workspace <ArrowRight size={15} /></button> : <><button className="login-link" onClick={onLogin}>Log in</button><button className="button button-primary" onClick={onRegister}>Create account <ArrowRight size={15} /></button></>}</div>
      </header>
      <main>
        <section className="public-hero" id="home">
          <div className="hero-copy">
            <div className="eyebrow hero-eyebrow"><Sparkles size={10} className="hero-eyebrow-sparkle" /> A BETTER WAY TO FIND YOUR PLACE</div>
            <h1>Find a place<br />to <span>feel at home.</span></h1>
            <p>Thoughtful rentals, trusted people, and an easier way to make your next move in Trinidad & Tobago.</p>
            <div className="hero-trust"><div className="trust-avatars"><span>AM</span><span>JW</span><span>SR</span><span>+</span></div><div><strong>A little more peace of mind.</strong><span>Trusted local property management</span></div></div>
          </div>
          <div className="hero-visual">
            <div className="hero-image hero-home" />
            <div className="floating-note"><div className="note-icon"><Check size={15} /></div><div><strong>Home, made simple</strong><span>From search to move-in</span></div></div>
            <div className="hero-location"><MapPin size={11} className="hero-location-pin" /> TRINIDAD & TOBAGO</div>
          </div>
        </section>
        <section className="search-card" id="homes">
          <div className="search-card-heading"><div><h2>Let’s find your next home</h2><p>Explore thoughtfully managed rentals across the islands.</p></div><span className="listing-count"><span /> Updated listings</span></div>
          <form className="listing-search-form" onSubmit={submitSearch}>
            <label className="search-field location-field"><span>LOCATION</span><div><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="City, neighbourhood, property" /></div></label>
            <label className="search-field"><span>REGION</span><select value={region} onChange={(event) => setRegion(event.target.value)}><option value="">All regions</option><option>Port of Spain</option><option>San Fernando</option><option>Chaguanas</option><option>Arima</option><option>Tobago</option></select></label>
            <label className="search-field"><span>PROPERTY TYPE</span><select value={propertyType} onChange={(event) => setPropertyType(event.target.value)}><option value="">Any type</option><option value="apartment">Apartment</option><option value="house">House</option><option value="townhouse">Townhouse</option><option value="condo">Condo</option><option value="other">Commercial</option></select></label>
            <label className="search-field"><span>BEDROOMS</span><select value={beds} onChange={(event) => setBeds(event.target.value)}><option value="">Any bedrooms</option><option value="1">1+ bedroom</option><option value="2">2+ bedrooms</option><option value="3">3+ bedrooms</option></select></label>
            <label className="search-field"><span>MIN. RENT</span><select value={minRent} onChange={(event) => setMinRent(event.target.value)}><option value="">No minimum</option><option value="2000">TT$ 2,000</option><option value="4000">TT$ 4,000</option><option value="6000">TT$ 6,000</option></select></label>
            <label className="search-field"><span>MAX. RENT</span><select value={maxRent} onChange={(event) => setMaxRent(event.target.value)}><option value="">No maximum</option><option value="4000">TT$ 4,000</option><option value="6000">TT$ 6,000</option><option value="8000">TT$ 8,000</option><option value="10000">TT$ 10,000</option></select></label>
            <button className="button button-primary search-submit" type="submit"><Search size={16} /> Search homes</button>
          </form>
          {searchError && <p className="search-validation" role="alert">{searchError}</p>}
        </section>
        <section className="featured-section">
          <div className="featured-heading"><div><div className="eyebrow">A PLACE FOR EVERY KIND OF NEXT</div><h2>{showAllHomes ? 'All available homes' : 'Places you might love'}</h2><p>{showAllHomes ? 'Browse every available rental.' : 'Discover welcoming spaces, ready when you are.'}</p></div><button className="text-link" onClick={toggleExploreHomes}>{showAllHomes ? 'Show featured homes' : 'Explore all homes'} <ArrowRight size={15} /></button></div>
          {error && <div className="listing-error"><span>{error}</span><button onClick={() => setSubmittedQuery({ ...submittedQuery, refresh: Date.now() })}>Try again</button></div>}
          {loading && homes.length === 0 ? <div className="listing-loading"><span className="spinner" /> Finding available homes…</div> : error ? null : shownHomes.length === 0 ? <EmptyState title="No homes found" text="Try changing your search or check back soon for new listings." /> : (
            <div className="home-grid">{(showAllHomes ? shownHomes : shownHomes.slice(0, 3)).map((home, index) => {
              const unitId = String(home._id || home.id || '')
              return <HomeCard
                key={unitId || home.name || index}
                home={home}
                isFavorite={favoriteUnitIds.includes(unitId)}
                favoritePending={pendingFavoriteIds.has(unitId)}
                canFavorite={canFavorite}
                onClick={() => setDetailHome(home)}
                onToggleFavorite={() => toggleFavorite(home)}
              />
            })}</div>
          )}
          {showAllHomes && !error && listingPageCount > 1 && <div className="pagination listing-pagination">
            <span aria-live="polite">Page {listingPage} of {listingPageCount}</span>
            <div>
              <button aria-label="Previous listings page" disabled={loading || listingPage <= 1} onClick={() => changeListingPage(listingPage - 1)}><ChevronLeft size={16} /></button>
              <button className="page-number" aria-current="page">{listingPage}</button>
              <button aria-label="Next listings page" disabled={loading || listingPage >= listingPageCount} onClick={() => changeListingPage(listingPage + 1)}><ChevronRight size={16} /></button>
            </div>
          </div>}
          {!error && <div className="demo-caption">Listings will update when the property team publishes new homes.</div>}
        </section>
        <section className="how-section" id="how">
          <div className="how-intro"><div className="eyebrow">THE ISLAND HOMES APPROACH</div><h2>Moving should feel<br />like a fresh start.</h2><p>We bring the details, people and support together, so you can focus on the good part: settling in.</p></div>
          <div className="how-steps"><div className="how-step"><span>01</span><div><h3>Find your fit</h3><p>Search real, available rentals that match your life and budget.</p></div></div><div className="how-step"><span>02</span><div><h3>Apply with confidence</h3><p>Send your application securely and follow every update.</p></div></div><div className="how-step"><span>03</span><div><h3>Feel at home</h3><p>Manage your rent, lease and maintenance in one thoughtful place.</p></div></div></div>
        </section>
      </main>
      <footer className="public-footer">
        <a className="public-brand" href="#home"><div className="brand-mark"><Home size={15} /></div><span>Island Homes</span></a>
        <div className="public-footer-meta">
          <div className="public-footer-links">
            <span className="public-footer-credit">Developed by <strong>Kerry Mannette</strong></span>
            <a href="https://kerry-mannette.web.app/" target="_blank" rel="noreferrer">Portfolio</a>
            <a href="https://futuristic-designs.web.app/" target="_blank" rel="noreferrer">Futuristic Designs</a>
          </div>
          <span>© 2026 Island Homes · Trinidad & Tobago</span>
        </div>
      </footer>
      {detailHome && <HomeDetailsDialog key={detailHome._id || detailHome.id || 'home-details'} home={detailHome} onClose={() => setDetailHome(null)} onApply={continueToApplication} />}
      {selectedHome && <ApplicationDialog home={selectedHome} message={applicationMessage} moveInDate={applicationMoveInDate} error={applicationError} applying={applying} onMessage={setApplicationMessage} onMoveInDate={setApplicationMoveInDate} onClose={() => { setSelectedHome(null); setApplicationError('') }} onSubmit={applyForHome} />}
    </div>
  )
}

function HomeCard({ home, isFavorite, favoritePending, canFavorite = false, isAvailable = true, onClick, onToggleFavorite }) {
  const property = home.property ?? home.propertyId ?? home.unit?.propertyId ?? {}
  const name = property.name || home.propertyName || home.name || 'Rental home'
  const address = formatAddress(property.address) || formatAddress(home.address) || home.location || property.region || 'Trinidad & Tobago'
  const image = property.image || property.images?.[0] || home.image
  const bedrooms = home.bedrooms ?? home.unit?.bedrooms
  const bathrooms = home.bathrooms ?? home.unit?.bathrooms
  const rent = home.monthlyRent ?? home.rent
  return <article className="home-card">
    <div className="home-card-visual">
      <button className="home-card-image" style={image ? { backgroundImage: `url("${image}")` } : undefined} aria-label={`View ${name}`} onClick={onClick}><span className={`image-tag ${isAvailable ? '' : 'image-tag-unavailable'}`}>{isAvailable ? 'AVAILABLE NOW' : 'UNAVAILABLE'}</span></button>
      {canFavorite && <button
        type="button"
        className={`favorite-button ${isFavorite ? 'is-favorite' : ''}`}
        aria-label={isFavorite ? `Remove ${name} from favorites` : `Save ${name} to favorites`}
        aria-pressed={isFavorite}
        disabled={favoritePending}
        onClick={onToggleFavorite}
      >
        <Heart size={13} />
      </button>}
    </div>
    <div className="home-card-body"><div className="home-card-top"><span className="home-region"><MapPin size={11} className="home-region-pin" /><span className="home-region-text">{address.split(',').slice(-2).join(',').trim()}</span></span><div className="home-price"><strong>{rent == null ? '—' : money(rent)}</strong><span>/ month</span></div></div>
      <button className="home-title" onClick={onClick}>{name}</button><p className="home-address">{address}</p>            <div className="home-card-divider" /><div className="home-details"><span><Home size={15} /> {bedrooms ?? '—'} beds</span><span><Bath size={14} /> {bathrooms ?? '—'} baths</span><span><RulerCombined size={14} /> Managed home</span></div><button className="apply-home-button" onClick={onClick}>View details <ArrowRight size={14} /></button>
    </div>
  </article>
}

function HomeDetailsDialog({ home, onClose, onApply }) {
  const [details, setDetails] = useState(home)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeImage, setActiveImage] = useState(0)

  useEffect(() => {
    let active = true
    api.get(`/listings/${home._id}`)
      .then(({ data }) => {
        if (active) setDetails(data.data ?? data)
      })
      .catch((cause) => { if (active) setError(getErrorMessage(cause)) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [home._id])

  const property = details.property ?? details.propertyId ?? home.property ?? home.propertyId ?? {}
  const propertyPhotos = [...new Set([property.image, ...(Array.isArray(property.images) ? property.images : [])].filter(Boolean))]
  const hasPropertyPhotos = propertyPhotos.length > 0
  const photos = propertyPhotos
  const name = property.name || home.propertyName || home.name || 'Rental home'
  const address = formatAddress(property.address) || formatAddress(home.address) || home.location || 'Trinidad & Tobago'
  const rent = details.monthlyRent ?? details.rent ?? home.monthlyRent ?? home.rent
  const bedrooms = details.bedrooms ?? home.bedrooms
  const bathrooms = details.bathrooms ?? home.bathrooms
  const squareFeet = details.squareFeet ?? home.squareFeet
  const deposit = details.securityDeposit ?? details.deposit ?? home.securityDeposit ?? home.deposit
  const amenities = Array.isArray(property.amenities) ? property.amenities : []
  const description = property.description || details.description || home.description

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="auth-dialog property-details-dialog" role="dialog" aria-modal="true" aria-labelledby="property-details-title">
      <button className="dialog-close icon-button" aria-label="Close property details" onClick={onClose}><X size={19} /></button>
      <div className="property-details-gallery">
        <div className="property-gallery-main">
          {hasPropertyPhotos
            ? <img src={photos[activeImage]} alt={`${name} photo ${activeImage + 1}`} />
            : <div className="property-gallery-empty"><Building2 size={42} /><span>No photos available</span></div>}
          {photos.length > 1 && <>
            <button className="property-gallery-arrow previous" aria-label="Previous photo" onClick={() => setActiveImage((current) => (current - 1 + photos.length) % photos.length)}><ChevronLeft size={18} /></button>
            <button className="property-gallery-arrow next" aria-label="Next photo" onClick={() => setActiveImage((current) => (current + 1) % photos.length)}><ChevronRight size={18} /></button>
            <span className="property-gallery-count">{activeImage + 1} / {photos.length}</span>
          </>}
        </div>
        {photos.length > 1 && <div className="property-gallery-thumbnails">{photos.map((photo, index) => <button key={index} aria-label={`Show photo ${index + 1}`} aria-pressed={index === activeImage} onClick={() => setActiveImage(index)}><img src={photo} alt="" /></button>)}</div>}
      </div>
      <div className="property-details-content">
        <div className="eyebrow">AVAILABLE RENTAL</div>
        <h2 id="property-details-title">{name}</h2>
        <p className="property-details-address">{address}</p>
        {loading && <div className="property-details-loading"><span className="spinner" /> Loading full property details…</div>}
        {error && <div className="form-error" role="alert">Some details could not be loaded: {error}</div>}
        <div className="property-detail-price"><strong>{rent == null ? '—' : money(rent)}</strong><span>per month</span></div>
        <div className="property-detail-facts">
          <span><Home size={15} /> {bedrooms ?? '—'} beds</span>
          <span><Bath size={15} /> {bathrooms ?? '—'} baths</span>
          {squareFeet != null && <span><RulerCombined size={15} /> {squareFeet} sq ft</span>}
        </div>
        {deposit != null && <p className="property-detail-deposit">Security deposit: {money(deposit)}</p>}
        {property.type && <p className="property-detail-type">{titleCase(property.type)}</p>}
        {description && <div className="property-detail-description"><h3>About this home</h3><p>{description}</p></div>}
        {amenities.length > 0 && <div className="property-detail-amenities"><h3>Amenities</h3><div>{amenities.map((amenity) => <span key={amenity}>{amenity}</span>)}</div></div>}
        <button className="button button-primary property-details-apply" onClick={onApply}>Continue to apply <ArrowRight size={16} /></button>
      </div>
    </section>
  </div>
}

function AuthDialog({ mode, onClose, onSuccess, onSwitch }) {
  const { signIn, register } = useAuth()
  const [form, setForm] = useState({ name: '', email: '', password: '', phone: '' })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const isRegister = mode === 'register'
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }))

  const submit = async (event) => {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      if (isRegister) await register({ name: form.name, email: form.email, password: form.password, phone: form.phone })
      else await signIn({ email: form.email, password: form.password })
      onSuccess()
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally {
      setSubmitting(false)
    }
  }

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="auth-dialog" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <button className="dialog-close icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
      <div className="auth-brand"><div className="brand-mark"><Home size={17} /></div><span>Island Homes</span></div>
      <div className="auth-heading"><div className="eyebrow">{isRegister ? 'YOUR NEXT CHAPTER STARTS HERE' : 'WELCOME BACK'}</div><h2 id="auth-title">{isRegister ? 'Create your account' : 'Good to have you back.'}</h2><p>{isRegister ? 'Join Island Homes to apply for a home and manage your rental.' : 'Sign in to pick up right where you left off.'}</p></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <form className="auth-form" onSubmit={submit}>
        {isRegister && <label>Full name<input required minLength="2" value={form.name} onChange={update('name')} placeholder="e.g. Maya James" autoComplete="name" /></label>}
        <label>Email address<input required type="email" value={form.email} onChange={update('email')} placeholder="you@example.com" autoComplete="email" /></label>
        {isRegister && <label>Phone number<input required type="tel" value={form.phone} onChange={update('phone')} placeholder="+1 (868) 555-0123" autoComplete="tel" /></label>}
        <label>Password<input required type="password" minLength={isRegister ? 10 : 1} value={form.password} onChange={update('password')} placeholder={isRegister ? 'At least 10 characters' : 'Enter your password'} autoComplete={isRegister ? 'new-password' : 'current-password'} /></label>
        {!isRegister && <button type="button" className="forgot-link" onClick={() => setError('Please contact your property manager to reset your password.')}>Forgot password?</button>}
        <button className="button button-primary auth-submit" disabled={submitting}>{submitting ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'} <ArrowRight size={16} /></button>
      </form>
      <p className="auth-switch">{isRegister ? 'Already have an account?' : 'New to Island Homes?'} <button onClick={onSwitch}>{isRegister ? 'Sign in' : 'Create an account'}</button></p>
      <p className="auth-security"><ShieldCheck size={14} /> Your information is protected and secure.</p>
    </section>
  </div>
}

function ApplicationDialog({ home, message, moveInDate, error, applying, onMessage, onMoveInDate, onClose, onSubmit }) {
  const property = home.property ?? home.propertyId ?? {}
  const homeName = property.name || home.name || 'this home'
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="auth-dialog application-dialog" role="dialog" aria-modal="true" aria-labelledby="application-title">
      <button className="dialog-close icon-button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
      <div className="auth-brand"><div className="brand-mark"><Home size={17} /></div><span>Island Homes</span></div>
      <div className="auth-heading"><div className="eyebrow">YOUR NEXT CHAPTER</div><h2 id="application-title">Apply for {homeName}</h2><p>Introduce yourself to the property team. They’ll keep you updated as your application is reviewed.</p></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <form className="auth-form" onSubmit={onSubmit}>
        <label>Preferred move-in date<input required type="date" value={moveInDate} onChange={(event) => onMoveInDate(event.target.value)} /></label>
        <label>Message to the property team<textarea required minLength="20" maxLength="1000" value={message} onChange={(event) => onMessage(event.target.value)} placeholder="Tell us a little about yourself and why this home feels right." /></label>
        <button className="button button-primary auth-submit" disabled={applying}>{applying ? 'Submitting…' : 'Submit application'} <ArrowRight size={16} /></button>
      </form>
      <p className="auth-security"><ShieldCheck size={14} /> Your application is shared securely with the property manager.</p>
    </section>
  </div>
}

function StatCard({ title, value, icon: Icon, change, trend, tone, loading }) {
  return <article className="stat-card"><div className="stat-card-top"><span>{title}</span><span className={`stat-icon ${tone}`}><Icon size={17} strokeWidth={1.9} /></span></div><div className="stat-value">{loading ? <span className="skeleton skeleton-number" /> : value ?? '—'}</div><div className={`stat-change ${trend === 'down' ? 'warning' : ''}`}>{trend === 'down' ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />}<span>{change}</span></div></article>
}

function AttentionItem({ icon: Icon, iconTone, title, subtitle, action, onClick }) {
  return <div className="attention-item"><span className={`attention-icon ${iconTone}`}><Icon size={16} /></span><div className="attention-copy"><strong>{title}</strong><span>{subtitle}</span></div><button onClick={onClick}>{action}</button></div>
}

function PaymentHistory({ items, loading }) {
  if (loading) return <LoadingRows />
  if (!items.length) return <EmptyState title="No payments yet" text="Your payment history will show here once it’s available." />
  return <div className="payment-list">{items.map((payment) => {
    const tenantName = payment.tenant?.name || payment.tenantId?.name || payment.lease?.tenant?.name || payment.leaseId?.tenantId?.name || ''
    const status = payment.voidedAt ? 'Voided' : payment.status || 'Recorded'
    const isPaid = status.toLowerCase() === 'paid' || status.toLowerCase() === 'recorded'
    return <div className="payment-row" key={payment._id || payment.period}>
      <div className="tenant-avatar lavender">{initials(tenantName || 'Rent')}</div>
      <div className="payment-person"><strong>{payment.type === 'security_deposit' ? `${tenantName || 'Tenant'} · Security deposit` : tenantName || `Rent for ${payment.period || 'period'}`}</strong><span>{payment.type === 'security_deposit' ? 'Security deposit' : payment.period || formatDate(payment.paymentDate)}</span></div>
      <span className="payment-date">{formatDate(payment.paymentDate)}</span>
      <strong className="payment-amount">{money(payment.amount)}</strong>
      <span className={`payment-status ${isPaid ? 'paid' : 'pending'}`}>{isPaid ? <Check size={13} /> : <Clock3 size={13} />}{titleCase(status)}</span>
    </div>
  })}</div>
}

function EmptyState({ title, text }) {
  return <div className="empty-state"><div className="empty-icon"><Search size={20} /></div><strong>{title}</strong><span>{text}</span></div>
}

function LoadingRows() {
  return <div className="loading-rows"><span className="spinner" /><span>Loading your data…</span></div>
}

function Toast({ message }) {
  if (!message) return null
  return <div className="toast-message" role="status"><span className="toast-check"><Check size={15} /></span>{message}</div>
}

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'RW'
}

function greeting(isTenant) {
  const hour = new Date().getHours()
  if (hour < 12) return isTenant ? 'Good morning,' : 'Good morning,'
  if (hour < 17) return 'Good afternoon,'
  return 'Good evening,'
}

function roleLabel(role = '') {
  const value = role.toLowerCase()
  if (value === 'landlord' || value === 'propertymanager') return 'Property Manager'
  if (value === 'admin') return 'Administrator'
  return titleCase(role)
}

function formatAddress(address) {
  if (!address) return ''
  if (typeof address === 'string') return address
  return [address.street, address.city, address.region || address.state, address.postalCode].filter(Boolean).join(', ')
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-TT', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default App
// Main Island Homes interface: routing, role navigation, dashboards, and management workflows.
