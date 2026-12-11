import { useEffect, useState, useRef } from 'react';
import { Eye, EyeOff, Compass, ChevronRight, X } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { fetchUserRole, signInWithProvider } from '../lib/auth';

export const CreateAccount = ({ onViewChange, layout = 'create' }) => {
  const [mounted, setMounted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const oauthTimerRef = useRef(null);
  const [form, setForm] = useState({
    firstName: '',
    middleInitial: '',
    lastName: '',
    contactNumber: '',
    gender: '',
    birthdate: '',
    age: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  const todayIso = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  })();

  const computeAgeFromBirthdate = (dateStr) => {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
    const [year, month, day] = dateStr.split('-').map(Number);
    const today = new Date();
    let years = today.getFullYear() - year;
    const monthDiff = today.getMonth() + 1 - month;
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
      years -= 1;
    }
    if (years < 0 || years > 120) return '';
    return String(years);
  };

  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 20);
    return () => clearTimeout(t);
  }, []);

  // Reset OAuth loading state when returning from OAuth popup/tab or on page focus/restore
  useEffect(() => {
    const handleWindowActive = () => {
      setOauthLoading('');
      if (oauthTimerRef.current) {
        clearTimeout(oauthTimerRef.current);
        oauthTimerRef.current = null;
      }
    };

    window.addEventListener('pageshow', handleWindowActive);
    window.addEventListener('focus', handleWindowActive);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleWindowActive();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pageshow', handleWindowActive);
      window.removeEventListener('focus', handleWindowActive);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (oauthTimerRef.current) {
        clearTimeout(oauthTimerRef.current);
      }
    };
  }, []);

  const handleChange = (field, value) => {
    if (field === 'birthdate') {
      const calculatedAge = computeAgeFromBirthdate(value);
      setForm(prev => ({ ...prev, birthdate: value, age: calculatedAge }));
      return;
    }
    if (field === 'middleInitial') {
      const cleaned = value.replace(/[^a-zA-Z.\s]/g, '').toUpperCase().slice(0, 3);
      setForm(prev => ({ ...prev, middleInitial: cleaned }));
      return;
    }
    setForm(prev => ({ ...prev, [field]: value }));
  };

  const formatMiddleInitial = (raw) => {
    const letters = String(raw || '').replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 2);
    if (!letters) return '';
    return `${letters}.`;
  };

  const getFullName = () => {
    const mi = formatMiddleInitial(form.middleInitial);
    return [form.firstName, mi, form.lastName]
      .map(value => value.trim())
      .filter(Boolean)
      .join(' ');
  };

  const handleCreateAccount = async (event) => {
    event.preventDefault();
    setIsLoading(true);
    setErrorMessage('');
    setSuccessMessage('');

    const phoneDigits = form.contactNumber.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
      setErrorMessage('Please enter a valid contact number (e.g., 0917 123 4567).');
      setIsLoading(false);
      return;
    }

    if (!form.gender) {
      setErrorMessage('Please select your gender.');
      setIsLoading(false);
      return;
    }

    const computedAgeStr = form.birthdate ? computeAgeFromBirthdate(form.birthdate) : form.age;
    const numericAge = Number(computedAgeStr);
    if (!form.birthdate || !Number.isInteger(numericAge) || numericAge < 10 || numericAge > 120) {
      setErrorMessage('Please enter a valid birthdate (age must be between 10 and 120).');
      setIsLoading(false);
      return;
    }

    if (form.password !== form.confirmPassword) {
      setErrorMessage('Passwords do not match.');
      setIsLoading(false);
      return;
    }

    if (form.password.length < 8) {
      setErrorMessage('Password must be at least 8 characters.');
      setIsLoading(false);
      return;
    }

    const formattedMi = formatMiddleInitial(form.middleInitial);
    const fullName = getFullName();

    const { data, error } = await supabase.auth.signUp({
      email: form.email.trim(),
      password: form.password,
      options: {
        data: {
          full_name: fullName,
          first_name: form.firstName.trim(),
          middle_initial: formattedMi || null,
          last_name: form.lastName.trim(),
          contact_number: form.contactNumber.trim(),
          gender: form.gender,
          birthdate: form.birthdate,
          age: numericAge,
        },
      },
    });

    if (error) {
      setErrorMessage(error.message);
      setIsLoading(false);
      return;
    }

    if (data?.session) {
      const role = await fetchUserRole(data.session.user);
      if (!role) {
        await supabase.auth.signOut().catch(() => {});
        setErrorMessage('Account created, but your profile could not be initialized. Please try signing in again.');
        setIsLoading(false);
        return;
      }
      setSuccessMessage('Account created successfully! Taking you to your dashboard...');
      setIsLoading(false);
      setTimeout(() => {
        onViewChange('dashboard');
      }, 700);
      return;
    }

    setSuccessMessage('Account created successfully! Please check your email to verify.');
    setIsLoading(false);

    setTimeout(() => {
      onViewChange('login');
    }, 1200);
  };

  const handleProviderSignIn = async (provider) => {
    if (oauthTimerRef.current) {
      clearTimeout(oauthTimerRef.current);
    }
    setOauthLoading(provider);
    setErrorMessage('');

    oauthTimerRef.current = setTimeout(() => {
      setOauthLoading('');
    }, 4000);

    try {
      await signInWithProvider(provider);
    } catch (error) {
      if (oauthTimerRef.current) {
        clearTimeout(oauthTimerRef.current);
        oauthTimerRef.current = null;
      }
      const providerName = provider === 'google' ? 'Google' : 'Facebook';
      const msg = error.message || '';
      if (msg.toLowerCase().includes('not enabled') || msg.toLowerCase().includes('unsupported')) {
        setErrorMessage(`${providerName} authentication needs to be enabled in your Supabase Project Dashboard.`);
      } else {
        setErrorMessage(msg);
      }
      setOauthLoading('');
    }
  };

  return (
    <div className="flex min-h-dvh md:h-dvh min-h-0 items-center justify-center overflow-y-auto md:overflow-hidden bg-[#0e1625] px-4 py-4 sm:py-6">
      <div className="relative my-auto grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-3xl bg-white shadow-2xl transition-all duration-500 md:h-full md:max-h-[48rem] md:grid-cols-2">
        {/* Brand Showcase Panel (Visible on Desktop) */}
        <div className={`hidden md:flex flex-col items-center justify-center bg-linear-to-br from-[#064e3b] via-[#047857] to-[#10b981] p-8 lg:p-10 text-white transition-all duration-500 ease-out ${layout === 'create' ? 'md:order-2' : 'md:order-1'} ${mounted ? 'opacity-100 translate-x-0' : layout === 'create' ? 'opacity-0 translate-x-8' : 'opacity-0 -translate-x-8'}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-emerald-200">System Gateway</p>
          <div className="mt-6 flex h-32 w-32 lg:h-36 lg:w-36 items-center justify-center rounded-full">
            <img src="/halalverify-logo.png" alt="HALALVERIFY logo" className="h-32 w-32 lg:h-36 lg:w-36 rounded-full object-cover object-center shadow-xl" />
          </div>
          <h2 className="mt-6 text-center text-2xl lg:text-3xl font-black tracking-[0.25em] text-white">HALALVERIFY</h2>
          <p className="mt-2 text-center text-sm font-medium text-emerald-100/90 leading-relaxed max-w-xs">
            Zamboanga Halal Compliance, Food Safety &amp; Optical Inspection System
          </p>
        </div>

        <button
          type="button"
          onClick={() => onViewChange?.('landing')}
          aria-label="Return to home"
          title="Return to home"
          className="absolute right-3 top-3 z-10 rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 md:text-white md:hover:bg-white/15 md:hover:text-white md:focus-visible:ring-white"
        >
          <X size={20} aria-hidden="true" />
        </button>

        {/* Form Panel */}
        <div className={`relative flex min-h-0 items-center justify-center overflow-hidden bg-white p-5 sm:p-7 md:p-8 transition-all duration-500 ${layout === 'create' ? 'md:order-1' : 'md:order-2'} ${mounted ? 'opacity-100 translate-x-0' : layout === 'create' ? 'opacity-0 -translate-x-8' : 'opacity-0 translate-x-8'}`}>
          <form onSubmit={handleCreateAccount} className="flex w-full max-w-md flex-col justify-start md:h-full md:min-h-0 md:overflow-y-auto overscroll-contain py-1 pr-1.5 [scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent]">
            {/* Mobile Brand Header */}
            <div className="md:hidden flex items-center justify-center gap-2 mb-3">
              <img src="/halalverify-logo.png" alt="HalalVerify Logo" className="h-8 w-8 rounded-full object-cover shadow-xs" />
              <span className="font-black tracking-wider text-slate-900 text-sm sm:text-base">HALALVERIFY</span>
            </div>

            {/* Title and Subtitle matching benchmark accessibility */}
            <div className="mb-4 text-center">
              <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight text-emerald-950">Create Your Account</h3>
              <p className="mt-1 text-xs text-slate-500">
                Your details stay private and are used only for your HalalVerify profile.
              </p>
            </div>

            {/* Benchmark Pill Toggle Switch */}
            <div className="mb-5 flex rounded-full bg-slate-100 p-1 border border-slate-200/80">
              <button
                type="button"
                onClick={() => onViewChange?.('login')}
                className="flex-1 rounded-full py-2 text-sm font-semibold text-slate-600 hover:text-slate-900 transition cursor-pointer"
              >
                Sign In
              </button>
              <button
                type="button"
                className="flex-1 rounded-full py-2 text-sm font-bold text-white bg-emerald-800 shadow-xs cursor-default"
              >
                Register
              </button>
            </div>

            {/* Section 1: Personal Details */}
            <div className="space-y-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800/80">
                Personal Information
              </p>

              {/* Name Row: First Name, M.I., Last Name */}
              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-5">
                  <label htmlFor="signup-first-name" className="mb-1 block text-xs font-semibold text-slate-700">
                    First Name
                  </label>
                  <input
                    id="signup-first-name"
                    name="given-name"
                    autoComplete="given-name"
                    enterKeyHint="next"
                    required
                    type="text"
                    value={form.firstName}
                    onChange={e => handleChange('firstName', e.target.value)}
                    placeholder="Juan"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
                <div className="col-span-2">
                  <label htmlFor="signup-middle-initial" className="mb-1 block text-xs font-semibold text-slate-700">
                    M.I.
                  </label>
                  <input
                    id="signup-middle-initial"
                    name="additional-name"
                    autoComplete="additional-name"
                    enterKeyHint="next"
                    type="text"
                    maxLength={3}
                    value={form.middleInitial}
                    onChange={e => handleChange('middleInitial', e.target.value)}
                    placeholder="D."
                    aria-label="Middle Initial (optional)"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-1.5 text-center text-sm font-medium uppercase text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
                <div className="col-span-5">
                  <label htmlFor="signup-last-name" className="mb-1 block text-xs font-semibold text-slate-700">
                    Last Name
                  </label>
                  <input
                    id="signup-last-name"
                    name="family-name"
                    autoComplete="family-name"
                    enterKeyHint="next"
                    required
                    type="text"
                    value={form.lastName}
                    onChange={e => handleChange('lastName', e.target.value)}
                    placeholder="Dela Cruz"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
              </div>

              {/* Gender Segmented Radio Group (No native select dropdown) */}
              <fieldset className="border-0 p-0 m-0">
                <legend className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Gender
                </legend>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 'Male', label: 'Male' },
                    { value: 'Female', label: 'Female' },
                    { value: 'Prefer not to say', label: 'Prefer not to say' },
                  ].map((option) => {
                    const isSelected = form.gender === option.value;
                    return (
                      <label
                        key={option.value}
                        className={`flex h-10 items-center justify-center rounded-xl border px-2 text-center text-xs font-semibold transition cursor-pointer select-none ${
                          isSelected
                            ? 'border-emerald-700 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-600/15'
                            : 'border-slate-200 bg-slate-50/60 text-slate-600 hover:border-slate-300 hover:bg-white hover:text-slate-900'
                        }`}
                      >
                        <input
                          type="radio"
                          name="gender"
                          value={option.value}
                          checked={isSelected}
                          onChange={e => handleChange('gender', e.target.value)}
                          required
                          className="sr-only"
                        />
                        <span className="leading-tight">{option.label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              {/* Birthdate & Auto-Calculated Age Row */}
              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8">
                  <label htmlFor="signup-birthdate" className="mb-1 block text-xs font-semibold text-slate-700">
                    Birthdate
                  </label>
                  <input
                    id="signup-birthdate"
                    name="bday"
                    type="date"
                    autoComplete="bday"
                    required
                    min="1900-01-01"
                    max={todayIso}
                    value={form.birthdate}
                    onChange={e => handleChange('birthdate', e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 text-sm font-medium text-slate-900 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
                <div className="col-span-4">
                  <label htmlFor="signup-age" className="mb-1 block text-xs font-semibold text-slate-700">
                    Age
                  </label>
                  <input
                    id="signup-age"
                    name="age"
                    type="text"
                    inputMode="numeric"
                    readOnly
                    value={form.age ? `${form.age} yrs` : ''}
                    placeholder="—"
                    aria-label="Age (auto-calculated from birthdate)"
                    title="Automatically calculated from your birthdate"
                    className="h-10 w-full rounded-xl border border-slate-200/80 bg-slate-100/90 px-2 text-center text-sm font-bold text-slate-700 placeholder:text-slate-400 outline-none cursor-default"
                  />
                </div>
              </div>

              {/* Contact Number */}
              <div>
                <label htmlFor="signup-contact" className="mb-1 block text-xs font-semibold text-slate-700">
                  Contact Number
                </label>
                <input
                  id="signup-contact"
                  name="tel"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  enterKeyHint="next"
                  required
                  value={form.contactNumber}
                  onChange={e => handleChange('contactNumber', e.target.value)}
                  placeholder="0917 123 4567"
                  maxLength={20}
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                />
              </div>

              {/* Divider to Account Credentials */}
              <div className="pt-2 border-t border-slate-100">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800/80">
                  Account Credentials
                </p>
              </div>

              <div>
                <label htmlFor="signup-email" className="mb-1 block text-xs font-semibold text-slate-700">
                  Email Address
                </label>
                <input
                  id="signup-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  enterKeyHint="next"
                  required
                  value={form.email}
                  onChange={e => handleChange('email', e.target.value)}
                  placeholder="name@example.com"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                />
              </div>

              <div>
                <label htmlFor="signup-password" className="mb-1 block text-xs font-semibold text-slate-700">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="signup-password"
                    name="new-password"
                    autoComplete="new-password"
                    enterKeyHint="next"
                    required
                    minLength={8}
                    type={showPassword ? 'text' : 'password'}
                    value={form.password}
                    onChange={e => handleChange('password', e.target.value)}
                    placeholder="At least 8 characters"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 pr-10 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 focus:outline-none cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <Eye size={18} /> : <EyeOff size={18} />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="signup-confirm-password" className="mb-1 block text-xs font-semibold text-slate-700">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="signup-confirm-password"
                    name="confirm-password"
                    autoComplete="new-password"
                    enterKeyHint="done"
                    required
                    minLength={8}
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={form.confirmPassword}
                    onChange={e => handleChange('confirmPassword', e.target.value)}
                    placeholder="Re-enter your password"
                    className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/60 px-3 pr-10 text-sm font-medium text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-600/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(prev => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 focus:outline-none cursor-pointer"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    {showConfirmPassword ? <Eye size={18} /> : <EyeOff size={18} />}
                  </button>
                </div>
              </div>
            </div>

            {errorMessage && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">
                {errorMessage}
              </div>
            )}

            {successMessage && (
              <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
                {successMessage}
              </div>
            )}

            <div className="mt-6 space-y-4">
              <button
                type="submit"
                disabled={isLoading}
                className="h-11 sm:h-12 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-800 hover:bg-emerald-700 text-sm sm:text-base font-bold tracking-wide text-white transition active:scale-95 duration-150 shadow-md shadow-emerald-900/20 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                {isLoading ? 'Creating Account...' : 'Register'}
              </button>

              <div className="pt-1">
                <div className="flex items-center gap-3 text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-400">
                  <span className="h-px flex-1 bg-slate-200" />
                  <span>Or continue with</span>
                  <span className="h-px flex-1 bg-slate-200" />
                </div>
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => handleProviderSignIn('google')}
                    disabled={Boolean(oauthLoading)}
                    className="h-11 sm:h-12 flex w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white text-sm sm:text-base font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                  >
                    <span className="text-lg font-black leading-none text-[#4285f4]">G</span>
                    {oauthLoading === 'google' ? 'Opening...' : 'Continue with Google'}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed px-1">
                By creating an account, you consent to account and scan-history storage under the Philippine Data Privacy Act (RA 10173). Label scans are processed via Google Gemini Vision OCR with RapidOCR failover.
              </p>

              {/* Guest Access Option */}
              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => onViewChange('scanner')}
                  className="w-full group flex items-center justify-between p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-emerald-50/50 hover:border-emerald-300 transition text-left cursor-pointer active:scale-[0.99]"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0 shadow-xs group-hover:scale-105 transition">
                      <Compass size={18} />
                    </div>
                    <div>
                      <p className="text-sm sm:text-base font-bold text-slate-900 group-hover:text-emerald-800 transition flex items-center gap-1.5">
                        Continue as Guest
                        <span className="text-xs font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                          Instant
                        </span>
                      </p>
                      <p className="text-xs sm:text-sm text-slate-600">
                        Scan, search &amp; find Halal spots without signing in
                      </p>
                    </div>
                  </div>
                  <ChevronRight size={18} className="text-emerald-700 group-hover:translate-x-1 transition shrink-0" />
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default CreateAccount;
