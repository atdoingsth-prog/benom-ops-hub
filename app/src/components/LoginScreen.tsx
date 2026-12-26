import React, { useState } from 'react';
import { Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react';
import { apiSend, AuthUser, setAuthToken } from '../api';
import { useI18n } from '../i18n';

interface Props {
  onSuccess: (user: AuthUser) => void;
}

export default function LoginScreen({ onSuccess }: Props) {
  const { lang, setLang, t } = useI18n();
  const [email, setEmail] = useState(import.meta.env.DEV ? 'admin@benom.vn' : '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiSend<{ token: string; user: AuthUser }>('/api/auth/login', 'POST', { email, password });
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err.message || t('Đăng nhập thất bại', 'Sign in failed'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen benom-warm-atmosphere flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#FFFDF9] rounded-3xl shadow-[0_22px_50px_-18px_rgba(59,40,26,0.2)] border border-[#E6DDD1] overflow-hidden">
        <div className="bg-[#FFFDF9] border-b border-[#EFE6D8] px-7 pt-7 pb-6 text-center relative">
          <div className="absolute top-3.5 right-3.5 inline-flex rounded-lg bg-[#F3ECE1] border border-[#E6DDD1] p-0.5 text-[10px] font-bold">
            <button type="button" onClick={() => setLang('vi')} className={`px-2 py-0.5 rounded-md cursor-pointer ${lang === 'vi' ? 'bg-[#FFFDF9] text-[#3B281A] shadow-xs' : 'text-[#8C7A6B]'}`}>VI</button>
            <button type="button" onClick={() => setLang('en')} className={`px-2 py-0.5 rounded-md cursor-pointer ${lang === 'en' ? 'bg-[#FFFDF9] text-[#3B281A] shadow-xs' : 'text-[#8C7A6B]'}`}>EN</button>
          </div>
          <div className="inline-flex items-center gap-2 justify-center">
            <span className="text-3xl font-extrabold tracking-tight text-[#3B281A]">benom</span>
            <span className="px-2 py-0.5 rounded-lg bg-[#F3ECE1] border border-[#E6DDD1] text-[#563C28] text-xs font-extrabold">
              hub 3.0
            </span>
          </div>
          <div className="text-[11px] uppercase tracking-[0.18em] text-[#8C7A6B] mt-1.5 font-semibold">Kohnan Việt Nam</div>
        </div>

        <form onSubmit={handleSubmit} className="p-7 space-y-4">
          <div className="text-center mb-2">
            <h1 className="text-lg font-bold text-[#3B281A]">{t('Đăng nhập nội bộ', 'Internal Sign In')}</h1>
            <p className="text-xs text-[#6e5543]">{t('Hệ thống điều phối, kho 9005, phụ cấp KTV & hậu mãi', 'Dispatch, DC 9005 Warehouse, Tech Allowance & After-sales')}</p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-[#9A2B26] text-[#9A2B26] text-xs font-medium">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#6e5543] mb-1">{t('Email tài khoản', 'Account Email')}</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
              <input
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="name@benom.vn"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-[#D6BCA5] text-sm focus:outline-none focus:border-[#3B281A]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#6e5543] mb-1">{t('Mật khẩu', 'Password')}</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#6e5543] absolute left-3 top-2.5" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder={t('Nhập mật khẩu...', 'Enter password...')}
                className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-[#D6BCA5] text-sm focus:outline-none focus:border-[#3B281A]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(prev => !prev)}
                title={showPassword ? t('Ẩn mật khẩu', 'Hide password') : t('Hiện mật khẩu', 'Show password')}
                aria-label={showPassword ? t('Ẩn mật khẩu', 'Hide password') : t('Hiện mật khẩu', 'Show password')}
                className="absolute right-2.5 top-2 p-1 rounded-lg text-[#6e5543] hover:text-[#3B281A] hover:bg-[#F8F4EC] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            disabled={loading}
            type="submit"
            className="w-full py-2.5 rounded-xl bg-[#3B281A] text-[#F8F4EC] font-semibold text-sm hover:bg-[#563C28] transition-colors cursor-pointer disabled:opacity-60"
          >
            {loading ? t('Đang xác thực...', 'Signing in...') : t('Đăng nhập', 'Sign In')}
          </button>

          {import.meta.env.DEV ? (
            <div className="pt-3 border-t border-[#EFE7DC] text-[11px] text-[#6e5543] space-y-1">
              <div className="flex items-center gap-1 font-semibold text-[#3B281A]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#234E36]" /> {t('Chế độ Local Dev — Chọn nhanh vai trò kiểm thử:', 'Local Dev Mode — Quick test role picker:')}
              </div>
              <div className="grid grid-cols-2 gap-1 pt-1">
                {[
                  ['admin@benom.vn', t('Admin (Toàn quyền)', 'Admin (Full Access)')],
                  ['store@benom.vn', t('Store/CSKH (Sửa)', 'Store/CS (Editor)')],
                  ['ktv@benom.vn', t('KTV (Ký BM-01)', 'Tech (Sign BM-01)')],
                  ['viewer@benom.vn', t('Quản lý (Chỉ xem)', 'Manager (Viewer)')],
                ].map(([em, lbl]) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => { setEmail(em); setPassword('benom2026'); }}
                    className="text-left px-2 py-1 rounded-lg bg-[#FAF7F2] hover:bg-[#EFE7DC] border border-[#E6DDD1] cursor-pointer"
                  >
                    <div className="font-semibold text-[#3B281A]">{lbl}</div>
                    <div className="text-[10px] text-[#6e5543]">{em}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="pt-3 border-t border-[#EFE7DC] text-[11px] text-[#6e5543] flex items-start gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#234E36] shrink-0 mt-0.5" />
              <span>{t('Hệ thống nội bộ Công ty TNHH Kohnan Việt Nam. Liên hệ Operations Lead để cấp tài khoản hoặc đặt lại mật khẩu.', 'Internal system of Kohnan Vietnam Co., Ltd. Contact Operations Lead for account access or password reset.')}</span>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
