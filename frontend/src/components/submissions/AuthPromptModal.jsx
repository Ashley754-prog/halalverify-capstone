import { Info, LogIn, ShieldAlert } from 'lucide-react';
import Modal from '../ui/Modal';

export default function AuthPromptModal({
  isOpen,
  onClose,
  onNavigate,
  actionTitle = 'Contribute to the Registry',
}) {
  const handleLogin = () => {
    onClose();
    onNavigate?.('login');
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title=""
      size="md"
      floatingClose
    >
      <div className="text-center py-2 space-y-4">
        <div className="w-11 h-11 rounded-full bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 mx-auto">
          <ShieldAlert size={22} />
        </div>

        <div className="space-y-2">
          <h3 className="text-lg font-black text-slate-900">
            {actionTitle ? `Account Required: ${actionTitle}` : 'Account Required to Contribute'}
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto leading-relaxed">
            To prevent spam and protect the Zamboanga City Halal directory, only signed-in users can submit new food places or products for admin review.
          </p>
        </div>

        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-left flex items-start gap-2.5 text-xs text-slate-700">
          <Info size={16} className="shrink-0 text-emerald-700 mt-0.5" />
          <span>
            Contributing takes under a minute. Every submission is reviewed by HalalVerify admins before publication and credited to your account.
          </span>
        </div>

        <div className="pt-2 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleLogin}
            className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-xs transition cursor-pointer"
          >
            <LogIn size={18} />
            <span>Log In or Create Account</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-semibold text-xs sm:text-sm transition cursor-pointer"
          >
            Cancel and Continue Browsing
          </button>
        </div>
      </div>
    </Modal>
  );
}
