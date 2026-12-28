import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ScrollManager } from './components/ScrollManager'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { FullPageSpinner } from './components/Spinner'
import { hashSession, supabase } from './lib/supabase'
import { AccessCode, AccessGate } from './screens/AccessCode'
import { Login } from './screens/Login'
import { MfaChallenge } from './screens/MfaChallenge'
import { SignUp } from './screens/SignUp'

// Screens load on demand, so the sign-in screens (the first visit) download only what they need.
const PAGE_TITLES: Record<string, string> = {
  '/': 'Overview',
  '/budget': 'Budget',
  '/accounts': 'Accounts',
  '/investments': 'Investments',
  '/transactions': 'Transactions',
  '/cash-flow': 'Cash flow',
  '/recurring': 'Recurring',
  '/credit-cards': 'Credit cards',
  '/loans': 'Mortgages & loans',
  '/income': 'Income',
  '/future': 'Future',
  '/forecast': 'Forecast',
  '/tax': 'Tax',
  '/household': 'Household',
  '/profile': 'Profile',
  '/exports': 'Exports',
  '/help': 'Connection help',
  '/settings': 'Settings',
  '/more': 'More',
  '/connect': 'Connect an account',
  '/import': 'Import',
  '/oauth': 'Connecting your account',
  '/login': 'Sign in',
  '/signup': 'Create your account',
  '/forgot': 'Reset password',
  '/reset': 'Choose a new password',
  '/access': 'Access code',
  '/auth/callback': 'Signing in',
}

/** Tab titles follow the screen, the way the iPhone app names each page. */
function DocumentTitle() {
  const { pathname } = useLocation()
  useEffect(() => {
    const name = PAGE_TITLES[pathname]
    document.title = name ? `${name} – Davey` : 'Davey'
  }, [pathname])
  return null
}

// Rarely used signed-out screens load on demand, keeping the first download under its budget.
const ForgotPassword = lazy(() => import('./screens/ForgotPassword').then((m) => ({ default: m.ForgotPassword })))
const ResetPassword = lazy(() => import('./screens/ResetPassword').then((m) => ({ default: m.ResetPassword })))
const ResetLinkExpired = lazy(() => import('./screens/ResetPassword').then((m) => ({ default: m.ResetLinkExpired })))
const Transactions = lazy(() => import('./screens/Transactions').then((m) => ({ default: m.Transactions })))
const Overview = lazy(() => import('./screens/Overview').then((m) => ({ default: m.Overview })))
const Connect = lazy(() => import('./screens/Connect').then((m) => ({ default: m.Connect })))
const ImportStatement = lazy(() => import('./screens/ImportStatement').then((m) => ({ default: m.ImportStatement })))
const OAuthReturn = lazy(() => import('./screens/Connect').then((m) => ({ default: m.OAuthReturn })))
const Accounts = lazy(() => import('./screens/Accounts').then((m) => ({ default: m.Accounts })))
const Budget = lazy(() => import('./screens/Budget').then((m) => ({ default: m.Budget })))
const CashFlow = lazy(() => import('./screens/CashFlow').then((m) => ({ default: m.CashFlow })))
const CreditCards = lazy(() => import('./screens/CreditCards').then((m) => ({ default: m.CreditCards })))
const Exports = lazy(() => import('./screens/Exports').then((m) => ({ default: m.Exports })))
const Household = lazy(() => import('./screens/Household').then((m) => ({ default: m.Household })))
const Tax = lazy(() => import('./screens/Tax').then((m) => ({ default: m.Tax })))
const Investments = lazy(() => import('./screens/Investments').then((m) => ({ default: m.Investments })))
const Loans = lazy(() => import('./screens/Loans').then((m) => ({ default: m.Loans })))
const Income = lazy(() => import('./screens/Income').then((m) => ({ default: m.Income })))
const Future = lazy(() => import('./screens/Future').then((m) => ({ default: m.Future })))
const Forecast = lazy(() => import('./screens/Forecast').then((m) => ({ default: m.Forecast })))
const RecurringScreen = lazy(() => import('./screens/Recurring').then((m) => ({ default: m.RecurringScreen })))
const ConnectionHelp = lazy(() => import('./screens/ConnectionHelp').then((m) => ({ default: m.ConnectionHelp })))
const More = lazy(() => import('./screens/More').then((m) => ({ default: m.More })))
const Settings = lazy(() => import('./screens/Settings').then((m) => ({ default: m.Settings })))
const ProfilePage = lazy(() => import('./screens/Settings').then((m) => ({ default: m.ProfilePage })))
const Layout = lazy(() => import('./components/Layout').then((m) => ({ default: m.Layout })))
const DataProvider = lazy(() => import('./lib/DataProvider').then((m) => ({ default: m.DataProvider })))

/** Signed in with email and password, or the sign-in screen. */
function Gate({ children, signedOut }: { children: ReactNode; signedOut?: ReactNode }) {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'signedOut') {
    if (signedOut) return <>{signedOut}</>
    const next = location.pathname + location.search
    return <Navigate to={next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`} replace />
  }
  if (status === 'mfaRequired') return <MfaChallenge />
  return <>{children}</>
}

/** Reset links are single use: each token is verified at most once per browser tab (StrictMode runs effects twice). */
const verifiedTokens = new Set<string>()
function claimToken(tokenHash: string): boolean {
  const key = `davey.verified.${tokenHash}`
  try {
    if (verifiedTokens.has(tokenHash) || sessionStorage.getItem(key)) return false
    sessionStorage.setItem(key, '1')
  } catch {
    if (verifiedTokens.has(tokenHash)) return false
  }
  verifiedTokens.add(tokenHash)
  return true
}

/**
 * The reset link's landing page. Supabase's verify page has usually used the link already and sent a session (PKCE
 * ?code=, exchanged by supabase-js on load, or #access_token): then it goes straight to "Choose a new password".
 * A ?token_hash= link is verified only when there's no session yet, and only once. "Expired" only without a session.
 */
function ResetRoute() {
  const { refresh } = useAuth()
  const [checking, setChecking] = useState(true)
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current) return
    ran.current = true
    const params = new URLSearchParams(window.location.search)
    const tokenHash = params.get('token_hash')
    void (async () => {
      try {
        await hashSession
        const { data } = await supabase.auth.getSession()
        if (!data.session && tokenHash && claimToken(tokenHash)) {
          await supabase.auth.verifyOtp({ type: 'recovery', token_hash: tokenHash })
        }
        await refresh()
      } finally {
        window.history.replaceState(null, '', window.location.pathname)
        setChecking(false)
      }
    })()
  }, [refresh])
  if (checking) return <FullPageSpinner />
  return (
    <Gate signedOut={<ResetLinkExpired />}>
      <ResetPassword />
    </Gate>
  )
}

/** Signed-out screens sit behind the company access code; a signed-in visitor goes straight on (Login redirects). */
function SignedOutOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'mfaRequired') return <MfaChallenge />
  if (status !== 'signedOut') return <>{children}</>
  return <AccessGate>{children}</AccessGate>
}

export const LINK_EXPIRED = 'That sign-in link has expired or was already used. Sign in with your email and password.'

/**
 * Where an old emailed sign-in link lands. There is no emailed code. A session supabase-js already
 * exchanged (a ?code= on this device) goes into the app. Anything else goes to email-and-password sign-in.
 */
function AuthCallbackRoute() {
  const { refresh } = useAuth()
  const navigate = useNavigate()
  const ran = useRef(false)
  useEffect(() => {
    if (ran.current) return
    ran.current = true
    const url = new URL(window.location.href)
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''))
    const tokenHash = url.searchParams.get('token_hash')
    const linkError = url.searchParams.get('error_code') ?? hash.get('error_code') ?? url.searchParams.get('error') ?? hash.get('error')
    void (async () => {
      await hashSession
      const { data } = await supabase.auth.getSession()
      window.history.replaceState(null, '', window.location.pathname)
      await refresh()
      if (data.session) navigate('/', { replace: true })
      else navigate('/login', { replace: true, state: { linkMessage: linkError || tokenHash || url.searchParams.get('code') ? LINK_EXPIRED : undefined } })
    })()
  }, [navigate, refresh])
  return <FullPageSpinner />
}

function Protected() {
  return (
    <Gate>
      <Suspense fallback={<FullPageSpinner />}>
        <DataProvider>
          <Layout />
        </DataProvider>
      </Suspense>
    </Gate>
  )
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/access" element={<AccessCode />} />
      <Route path="/login" element={<SignedOutOnly><Login /></SignedOutOnly>} />
      <Route path="/signup" element={<SignedOutOnly><SignUp /></SignedOutOnly>} />
      <Route path="/forgot" element={<SignedOutOnly><ForgotPassword /></SignedOutOnly>} />
      <Route path="/reset" element={<ResetRoute />} />
      <Route path="/auth/callback" element={<AuthCallbackRoute />} />
      <Route element={<Protected />}>
        <Route index element={<Overview />} />
        <Route path="/transactions" element={<Transactions />} />
        <Route path="/connect" element={<Connect />} />
        <Route path="/import" element={<ImportStatement />} />
        <Route path="/oauth" element={<OAuthReturn />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/help" element={<ConnectionHelp />} />
        <Route path="/more" element={<More />} />
        <Route path="/budget" element={<Budget />} />
        <Route path="/cash-flow" element={<CashFlow />} />
        <Route path="/recurring" element={<RecurringScreen />} />
        <Route path="/credit-cards" element={<CreditCards />} />
        <Route path="/loans" element={<Loans />} />
        <Route path="/income" element={<Income />} />
        <Route path="/future" element={<Future />} />
        <Route path="/forecast" element={<Forecast />} />
        <Route path="/investments" element={<Investments />} />
        <Route path="/household" element={<Household />} />
        <Route path="/exports" element={<Exports />} />
        <Route path="/tax" element={<Tax />} />
        <Route path="/security" element={<Navigate to="/settings" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export function App() {
  return (
    <BrowserRouter basename="/app">
      <DocumentTitle />
      <ScrollManager />
      <AuthProvider>
        <Suspense fallback={<FullPageSpinner />}>
          <AppRoutes />
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  )
}
