import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { AlertTriangle } from 'lucide-react';
import Sidebar from './components/layouts/Sidebar.jsx';
import { AppTopbar } from './components/layouts/Topbar.jsx';
import { supabase } from './lib/supabaseClient';
import { AUTH_VIEWS, ensureUserProfile, getMfaStatus, signOut } from './lib/auth';
import { API_BASE_URL } from './utils/api';

const Login = lazy(() => import('./auth/Login.jsx'));
const CreateAccount = lazy(() => import('./auth/CreateAccount.jsx'));
const ForgotPassword = lazy(() => import('./auth/ForgotPassword.jsx'));
const ResetPassword = lazy(() => import('./auth/ResetPassword.jsx'));
const MfaChallengeScreen = lazy(() => import('./auth/MfaChallengeScreen.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Scanner = lazy(() => import('./pages/Scanner.jsx'));
const Registry = lazy(() => import('./pages/Registry.jsx'));
const ScanHistory = lazy(() => import('./pages/ScanHistory.jsx'));
const ReportIssue = lazy(() => import('./pages/ReportIssue.jsx'));
const Analytics = lazy(() => import('./pages/Analytics.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'));
const ProductsCatalog = lazy(() => import('./pages/ProductsCatalog.jsx'));
const EstablishmentsMap = lazy(() => import('./pages/EstablishmentsMap.jsx'));
const VerificationQueue = lazy(() => import('./pages/VerificationQueue.jsx'));
const LandingPage = lazy(() => import('./pages/LandingPage.jsx'));

const PUBLIC_NON_BLOCKING_VIEWS = new Set([
  'landing',
  'products',
  'map',
  'registry',
  'scanner',
  'login',
  'create-account',
  'forgot-password',
]);

const RouteFallback = ({ dark = false }) => (
  <div
    className={`flex flex-1 min-h-[60vh] items-center justify-center px-4 ${
      dark ? 'min-h-screen bg-[#0e1625]' : 'bg-slate-50'
    }`}
  >
    <div
      className={`flex items-center gap-2.5 rounded-2xl border px-5 py-3 text-xs sm:text-sm font-semibold shadow-xs ${
        dark
          ? 'border-slate-700 bg-slate-900 text-slate-200'
          : 'border-slate-200 bg-white text-slate-600'
      }`}
    >
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" />
      <span>Loading view...</span>
    </div>
  </div>
);

const VALID_VIEWS = new Set([
  'landing',
  'profile',
  'dashboard',
  'scanner',
  'products',
  'map',
  'registry',
  'scan-history',
  'report-issue',
  'verification-queue',
  'analytics',
  'settings',
  'login',
  'create-account',
  'forgot-password',
  'reset-password',
]);

const getInitialView = () => {
  if (typeof window === 'undefined') return 'landing';

  // 1. Password recovery check must happen FIRST before general OAuth redirect check
  if (
    window.location.hash.includes('type=recovery') ||
    window.location.search.includes('type=recovery') ||
    window.location.pathname.includes('reset-password')
  ) {
    return 'reset-password';
  }

  // 2. If returning from OAuth callback (access token hash or auth code in query)
  if (
    window.location.hash.includes('access_token') ||
    window.location.hash.includes('id_token') ||
    window.location.search.includes('code=')
  ) {
    return 'dashboard';
  }

  // 2. Check clean HTML5 pathname (e.g. /products, /scanner, /map, /registry)
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '').trim();
  if (path && VALID_VIEWS.has(path)) {
    return path;
  }

  // 3. Fallback to hash navigation for backward compatibility (e.g. /#products)
  const hash = window.location.hash.replace('#', '').trim();
  if (hash && VALID_VIEWS.has(hash)) {
    return hash;
  }

  return 'landing';
};

export default function App() {
  const [currentView, setCurrentView] = useState(getInitialView);
  const [viewParams, setViewParams] = useState({});
  const [userRole, setUserRole] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [authLoading, setAuthLoading] = useState(true);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [isRecoveryFlow, setIsRecoveryFlow] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery') ||
      window.location.pathname.includes('reset-password')
    );
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true));

  // Normalize legacy hash URL (e.g. /#products) into clean pathname (/products)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash) {
      if (
        window.location.hash.includes('type=recovery') ||
        window.location.hash.includes('access_token') ||
        window.location.hash.includes('id_token')
      ) {
        return;
      }
      const hash = window.location.hash.replace('#', '').trim();
      if (hash && VALID_VIEWS.has(hash)) {
        const cleanPath = hash === 'landing' ? '/' : `/${hash}`;
        window.history.replaceState({ view: hash, params: {} }, '', cleanPath);
      }
    }
  }, []);

  useEffect(() => {
    // Silently warm up the Render backend container in the background
    fetch(`${API_BASE_URL}/health`).catch(() => {});
  }, []);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleViewChange = useCallback((view, params = {}, pushHistory = true) => {
    // In-app back action: pops browser history if available, else falls back to landing
    if (view === 'back') {
      if (typeof window !== 'undefined' && window.history.length > 1) {
        window.history.back();
        return;
      }
      view = 'landing';
    }

    const requestedView = view;

    if (view === 'profile' && !userRole) {
      view = 'login';
    }

    if (view === 'analytics' && userRole !== 'admin') {
      view = 'dashboard';
    }

    if (view === 'verification-queue' && userRole !== 'admin') {
      view = 'dashboard';
    }

    const wasRedirected = view !== requestedView;

    setViewParams(params || {});
    if (view !== 'reset-password') {
      setIsRecoveryFlow(false);
    }
    setCurrentView(view);

    // Sync clean path into browser history; replaceState prevents trapped redirects or stale protected URLs
    if (typeof window !== 'undefined' && (pushHistory || wasRedirected)) {
      const cleanPath = view === 'landing' ? '/' : `/${view}`;
      if (wasRedirected || !pushHistory) {
        window.history.replaceState({ view, params: params || {} }, '', cleanPath);
      } else {
        window.history.pushState({ view, params: params || {} }, '', cleanPath);
      }
    }
  }, [userRole]);

  // Synchronize browser Back / Forward buttons with in-app views via popstate
  useEffect(() => {
    const handlePopState = (e) => {
      if (e.state?.view && VALID_VIEWS.has(e.state.view)) {
        handleViewChange(e.state.view, e.state.params || {}, false);
      } else {
        const path = window.location.pathname.replace(/^\/+|\/+$/g, '').trim();
        if (path && VALID_VIEWS.has(path)) {
          handleViewChange(path, {}, false);
        } else {
          const hash = window.location.hash.replace('#', '').trim();
          if (hash && VALID_VIEWS.has(hash)) {
            handleViewChange(hash, {}, false);
          } else {
            handleViewChange('landing', {}, false);
          }
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [handleViewChange]);

  const restoreAuthenticatedUser = useCallback(async (userOrId) => {
    const userObj = typeof userOrId === 'object' ? userOrId : { id: userOrId };

    try {
      const mfaStatus = await getMfaStatus();
      if (mfaStatus.needsChallenge) {
        setMfaRequired(true);
        setUserRole(null);
        setCurrentUser(null);
        setCurrentView((prev) => (prev === 'login' ? 'dashboard' : prev));
        return false;
      }
    } catch {
      // Proceed normally if MFA check cannot run
    }

    setMfaRequired(false);

    const role = await ensureUserProfile(userObj);
    if (!role) {
      await supabase.auth.signOut().catch(() => {});
      setUserRole(null);
      setCurrentUser(null);
      return false;
    }

    setUserRole(role);

    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, email, role')
        .eq('id', userObj.id)
        .maybeSingle();

      const email = profile?.email || userObj.email || '';
      const fullName = profile?.full_name ||
        userObj.user_metadata?.full_name ||
        userObj.user_metadata?.name ||
        (email ? email.split('@')[0] : 'User');

      setCurrentUser({
        id: userObj.id,
        email,
        name: fullName,
        role: profile?.role || role,
      });
    } catch {
      setCurrentUser({
        id: userObj.id,
        email: userObj.email || '',
        name: userObj.user_metadata?.full_name || (userObj.email ? userObj.email.split('@')[0] : 'User'),
        role,
      });
    }

    setCurrentView((prev) => {
      const isRecovery = typeof window !== 'undefined' && (
        window.location.hash.includes('type=recovery') ||
        window.location.search.includes('type=recovery') ||
        window.location.pathname.includes('reset-password') ||
        prev === 'reset-password'
      );

      if (isRecovery) {
        if (typeof window !== 'undefined' && (window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery'))) {
          window.history.replaceState({ view: 'reset-password', params: {} }, '', '/reset-password');
        }
        return 'reset-password';
      }

      const isOAuthRedirect = typeof window !== 'undefined' && (
        window.location.hash.includes('access_token') ||
        window.location.hash.includes('id_token') ||
        window.location.search.includes('code=')
      );

      // Prevent jumping prematurely while CreateAccount displays its success notice
      if (prev === 'create-account' && !isOAuthRedirect) {
        return prev;
      }

      if (AUTH_VIEWS.has(prev) || isOAuthRedirect) {
        if (typeof window !== 'undefined' && isOAuthRedirect) {
          window.history.replaceState({ view: 'dashboard', params: {} }, '', '/dashboard');
        }
        return 'dashboard';
      }
      return prev;
    });
    return true;
  }, []);

  useEffect(() => {
    let isMounted = true;

    const initializeAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();

      if (session?.user && isMounted) {
        await restoreAuthenticatedUser(session.user);
      }

      if (isMounted) {
        setAuthLoading(false);
      }
    };

    initializeAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!isMounted) {
        return;
      }

      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryFlow(true);
        handleViewChange('reset-password', { isRecoveryFlow: true }, true);
        return;
      }

      if (event === 'SIGNED_OUT') {
        setMfaRequired(false);
        setUserRole(null);
        setCurrentUser(null);
        handleViewChange('landing', {}, true);
        return;
      }

      if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'MFA_CHALLENGE_VERIFIED') && session?.user) {
        await restoreAuthenticatedUser(session.user);
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [restoreAuthenticatedUser, handleViewChange]);

  // Enforce protected route redirects once initial auth session check finishes
  useEffect(() => {
    if (authLoading) return;

    let redirectedView = null;
    if (currentView === 'profile' && !userRole) {
      redirectedView = 'login';
    } else if ((currentView === 'analytics' || currentView === 'verification-queue') && userRole !== 'admin') {
      redirectedView = 'dashboard';
    }

    if (redirectedView) {
      setCurrentView(redirectedView);
      if (typeof window !== 'undefined') {
        const cleanPath = redirectedView === 'landing' ? '/' : `/${redirectedView}`;
        window.history.replaceState({ view: redirectedView, params: {} }, '', cleanPath);
      }
    }
  }, [authLoading, currentView, userRole]);

  const handleLogin = (view, role) => {
    if (view === 'mfa-challenge') {
      setMfaRequired(true);
      setUserRole(null);
      setCurrentUser(null);
      return;
    }
    if (role !== null) {
      setUserRole(role);
    }
    handleViewChange(view, {}, true);
  };

  const handleMfaVerified = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      const ok = await restoreAuthenticatedUser(session.user);
      if (ok) {
        handleViewChange('dashboard', {}, true);
      }
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch {
      // Clear local state even if the remote sign-out request fails.
    } finally {
      setMfaRequired(false);
      setUserRole(null);
      setCurrentUser(null);
      handleViewChange('landing', {}, true);
    }
  };

  const toggleSidebar = () => {
    setIsSidebarOpen((prev) => !prev);
  };

  const renderContent = () => {
    switch (currentView) {
      case 'landing':
        return <LandingPage onViewChange={handleViewChange} userRole={userRole} />;
      case 'profile':
        return userRole ? (
          <ProfilePage onViewChange={handleViewChange} initialFilter={viewParams.tab || 'all'} />
        ) : null;
      case 'dashboard':
        return <Dashboard userRole={userRole} onViewChange={handleViewChange} />;
      case 'scanner':
        return <Scanner isOnline={isOnline} onViewChange={handleViewChange} />;
      case 'products':
        return (
          <ProductsCatalog
            userRole={userRole}
            onViewChange={handleViewChange}
            initialSearchQuery={viewParams.searchQuery || ''}
            initialStatusFilter={viewParams.statusFilter || ''}
          />
        );
      case 'map':
        return (
          <EstablishmentsMap
            userRole={userRole}
            onViewChange={handleViewChange}
            initialSearchQuery={viewParams.searchQuery || ''}
          />
        );
      case 'registry':
        return (
          <Registry
            userRole={userRole}
            onViewChange={handleViewChange}
            initialMode={viewParams.registryMode || 'additives'}
            initialStatusFilter={viewParams.statusFilter || ''}
          />
        );
      case 'scan-history':
        return <ScanHistory userRole={userRole} onViewChange={handleViewChange} />;
      case 'report-issue':
        return (
          <ReportIssue
            userRole={userRole}
            onViewChange={handleViewChange}
            initialParams={viewParams}
          />
        );
      case 'verification-queue':
        return userRole === 'admin' ? (
          <VerificationQueue userRole={userRole} onViewChange={handleViewChange} initialTab={viewParams.tab || 'establishments'} />
        ) : (
          <Dashboard userRole={userRole} onViewChange={handleViewChange} />
        );
      case 'analytics':
        return userRole === 'admin' ? (
          <Analytics onViewChange={handleViewChange} />
        ) : (
          <Dashboard userRole={userRole} onViewChange={handleViewChange} />
        );
      case 'settings':
        return <Settings onViewChange={handleViewChange} />;
      default:
        return <Dashboard userRole={userRole} onViewChange={handleViewChange} />;
    }
  };

  if (authLoading && !PUBLIC_NON_BLOCKING_VIEWS.has(currentView)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0e1625] px-4">
        <div className="rounded-2xl border border-slate-700 bg-slate-900 px-6 py-4 text-sm font-semibold text-slate-200">
          Restoring your session...
        </div>
      </div>
    );
  }

  if (currentView === 'landing') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <LandingPage onViewChange={handleViewChange} userRole={userRole} />
      </Suspense>
    );
  }

  if (mfaRequired && currentView !== 'reset-password') {
    return (
      <Suspense fallback={<RouteFallback dark />}>
        <MfaChallengeScreen onVerified={handleMfaVerified} onSignOut={handleSignOut} />
      </Suspense>
    );
  }

  if (currentView === 'login') {
    return (
      <Suspense fallback={<RouteFallback dark />}>
        <Login onLogin={handleLogin} onViewChange={handleViewChange} layout="login" />
      </Suspense>
    );
  }

  if (currentView === 'create-account') {
    return (
      <Suspense fallback={<RouteFallback dark />}>
        <CreateAccount onViewChange={handleViewChange} layout="create" />
      </Suspense>
    );
  }

  if (currentView === 'forgot-password') {
    return (
      <Suspense fallback={<RouteFallback dark />}>
        <ForgotPassword onViewChange={handleViewChange} />
      </Suspense>
    );
  }

  if (currentView === 'reset-password') {
    return (
      <Suspense fallback={<RouteFallback dark />}>
        <ResetPassword
          onViewChange={handleViewChange}
          userRole={userRole}
          isRecoveryFlow={viewParams?.isRecoveryFlow !== undefined ? viewParams.isRecoveryFlow : isRecoveryFlow}
        />
      </Suspense>
    );
  }

  return (
    <Sidebar
      currentView={currentView}
      onViewChange={handleViewChange}
      userRole={userRole}
      onSignOut={handleSignOut}
      isSidebarOpen={isSidebarOpen}
      toggleSidebar={toggleSidebar}
    >
      <AppTopbar
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={toggleSidebar}
        onProfileClick={() => handleViewChange('profile')}
        userRole={userRole}
        currentUser={currentUser}
        onSignOut={handleSignOut}
        onSignInClick={() => handleViewChange('login')}
        onLogoClick={() => handleViewChange('landing')}
        onViewChange={handleViewChange}
      />
      {!isOnline && (
        <div className="bg-amber-600 text-white text-center py-2 text-xs font-bold tracking-wide shadow-inner animate-pulse flex items-center justify-center gap-2">
          <AlertTriangle size={14} /> You are offline. Scanning and database lookups are unavailable until the connection returns.
        </div>
      )}
      <Suspense fallback={<RouteFallback />}>
        {renderContent()}
      </Suspense>
    </Sidebar>
  );
}
