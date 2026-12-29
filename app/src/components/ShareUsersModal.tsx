import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2, ChevronDown, ChevronUp, Copy, KeyRound, Mail,
  RotateCcw, Save, Send, Shield, SlidersHorizontal, Trash2, UserPlus, Users, X
} from 'lucide-react';
import {
  ACTIONS,
  apiGet,
  apiSend,
  AuthUser,
  computeOverrideDelta,
  countPermissionOverrides,
  MODULES,
  normalizeRole,
  PERMISSION_GROUPS,
  type PermissionAction,
  type PermissionMatrix,
  resolveUserPermissions,
  ROLE_CODES,
  ROLE_DEFAULT_PERMISSIONS,
  ROLE_META,
} from '../api';
import { useI18n } from '../i18n';

interface Props {
  currentUser?: AuthUser | null;
  onSelfPermissionsUpdated?: () => void;
  onClose: () => void;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
}

function generateTempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = 'Bn';
  for (let i = 0; i < bytes.length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function cloneMatrix(src: PermissionMatrix): PermissionMatrix {
  const out: PermissionMatrix = {};
  for (const mod of MODULES) {
    out[mod.key] = {};
    for (const act of mod.actions) {
      out[mod.key][act] = Boolean(src?.[mod.key]?.[act]);
    }
  }
  return out;
}

interface MatrixEditorProps {
  role: string;
  matrix: PermissionMatrix;
  onChange: (next: PermissionMatrix) => void;
  lang: 'vi' | 'en';
}

function PermissionMatrixEditor({ role, matrix, onChange, lang }: MatrixEditorProps) {
  const normRole = normalizeRole(role);
  const baseMatrix = ROLE_DEFAULT_PERMISSIONS[normRole];
  const delta = useMemo(() => computeOverrideDelta(role, matrix), [role, matrix]);
  const stats = useMemo(() => countPermissionOverrides(role, delta), [role, delta]);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    dashboard: true,
    sales: true,
    ops: true,
    product: false,
    quality: false,
    system: false,
  });

  const toggleGroupOpen = (gid: string) => {
    setOpenGroups(prev => ({ ...prev, [gid]: !prev[gid] }));
  };

  const toggleGroupAll = (gid: string) => {
    const grpMods = MODULES.filter(m => m.group === gid);
    const allOn = grpMods.every(m => m.actions.every(a => Boolean(matrix[m.key]?.[a])));
    const next = cloneMatrix(matrix);
    for (const m of grpMods) {
      for (const a of m.actions) {
        next[m.key][a] = !allOn;
      }
      if (normRole === 'ADMIN' && m.key === 'system') {
        next.system.update = true;
        next.system.export = true;
      }
    }
    onChange(next);
  };

  const toggleCell = (modKey: string, actKey: PermissionAction) => {
    const next = cloneMatrix(matrix);
    const curVal = Boolean(next[modKey]?.[actKey]);
    next[modKey][actKey] = !curVal;
    // Safeguard: ADMIN always keeps user management & backup
    if (normRole === 'ADMIN' && modKey === 'system' && (actKey === 'update' || actKey === 'export')) {
      next[modKey][actKey] = true;
    }
    onChange(next);
  };

  const toggleRow = (modKey: string, validActions: PermissionAction[]) => {
    const next = cloneMatrix(matrix);
    const allOn = validActions.every(a => Boolean(next[modKey]?.[a]));
    for (const a of validActions) {
      next[modKey][a] = !allOn;
    }
    if (normRole === 'ADMIN' && modKey === 'system') {
      next.system.update = true;
      next.system.export = true;
    }
    onChange(next);
  };

  const resetDefaults = () => {
    onChange(cloneMatrix(baseMatrix));
  };

  const allGroupsOpen = PERMISSION_GROUPS.every(g => Boolean(openGroups[g.id]));
  const toggleAllGroups = () => {
    const nextState: Record<string, boolean> = {};
    for (const g of PERMISSION_GROUPS) nextState[g.id] = !allGroupsOpen;
    setOpenGroups(nextState);
  };

  return (
    <div className="bg-white border border-[#D6BCA5] rounded-xl overflow-hidden">
      <div className="px-3.5 py-2.5 bg-[#FAF7F2] border-b border-[#E6DDD1] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px]">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#3B281A]" />
          <span className="font-bold text-[#3B281A]">
            {lang === 'en' ? 'Module Permission Matrix' : 'Ma trận quyền chi tiết theo Module'}
          </span>
          {stats.total === 0 ? (
            <span className="px-2 py-0.5 rounded-full bg-[#EFE7DC] text-[#6e5543] font-semibold">
              {lang === 'en' ? 'Using Role Default' : 'Theo mặc định vai trò'}
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 font-semibold">
              {stats.added > 0 ? `+${stats.added} ${lang === 'en' ? 'granted' : 'cấp thêm'}` : ''}
              {stats.added > 0 && stats.removed > 0 ? ' • ' : ''}
              {stats.removed > 0 ? `-${stats.removed} ${lang === 'en' ? 'revoked' : 'bỏ bớt'}` : ''}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={toggleAllGroups}
            className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-white text-[#6e5543] hover:bg-[#F8F4EC] text-[11px] font-semibold cursor-pointer"
          >
            {allGroupsOpen ? (lang === 'en' ? 'Collapse All' : 'Thu gọn tất cả') : (lang === 'en' ? 'Expand All' : 'Mở rộng tất cả')}
          </button>
          <button
            type="button"
            onClick={resetDefaults}
            disabled={stats.total === 0}
            className="px-2.5 py-1 rounded-lg border border-[#D6BCA5] bg-white text-[#3B281A] hover:bg-[#F8F4EC] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          >
            <RotateCcw className="w-3 h-3" />
            {lang === 'en' ? 'Reset to Role Default' : 'Khôi phục mặc định vai trò'}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[11px] text-left">
          <thead>
            <tr className="bg-[#F8F4EC] text-[#6e5543] border-b border-[#E6DDD1]">
              <th className="py-2 px-3 font-semibold">{lang === 'en' ? 'Module / Area' : 'Phân hệ (Module)'}</th>
              {ACTIONS.map(act => (
                <th key={act.key} className="py-2 px-1.5 text-center font-semibold whitespace-nowrap" title={lang === 'en' ? act.labelEn : act.labelVi}>
                  <div>{lang === 'en' ? act.labelEn : act.labelVi}</div>
                  <div className="text-[9px] font-mono text-[#8b735b]">({act.shortVi})</div>
                </th>
              ))}
              <th className="py-2 px-2 text-center font-semibold">{lang === 'en' ? 'All' : 'Nhanh'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFE7DC]">
            {PERMISSION_GROUPS.map(grp => {
              const grpMods = MODULES.filter(m => m.group === grp.id);
              if (!grpMods.length) return null;
              const isOpen = Boolean(openGroups[grp.id]);
              const enabledCount = grpMods.filter(m => Boolean(matrix[m.key]?.view)).length;
              const grpAllOn = grpMods.every(m => m.actions.every(a => Boolean(matrix[m.key]?.[a])));
              return (
                <React.Fragment key={grp.id}>
                  <tr className="bg-[#EFE7DC]/75 border-y border-[#D6BCA5]">
                    <td colSpan={ACTIONS.length + 1} className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => toggleGroupOpen(grp.id)}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 font-extrabold text-xs text-[#3B281A]">
                          {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-[#6e5543]" /> : <ChevronDown className="w-3.5 h-3.5 text-[#6e5543]" />}
                          {lang === 'en' ? grp.labelEn : grp.labelVi}
                          <span className="px-1.5 py-0.5 rounded-full bg-white text-[#563C28] text-[10px] font-mono font-bold border border-[#D6BCA5]">
                            {enabledCount}/{grpMods.length}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="py-2 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => toggleGroupAll(grp.id)}
                        className="px-2 py-0.5 rounded border border-[#3B281A]/30 bg-white text-[10px] font-bold text-[#3B281A] hover:bg-[#3B281A] hover:text-white cursor-pointer whitespace-nowrap"
                      >
                        {grpAllOn ? (lang === 'en' ? 'Clear all' : 'Tắt nhóm') : (lang === 'en' ? 'All on' : 'Bật nhóm')}
                      </button>
                    </td>
                  </tr>
                  {isOpen && grpMods.map(mod => {
                    const allOn = mod.actions.every(a => Boolean(matrix[mod.key]?.[a]));
                    return (
                      <tr key={mod.key} className="hover:bg-[#FAF7F2]">
                        <td className="py-2 pl-6 pr-3">
                          <div className="font-semibold text-[#3B281A]">{lang === 'en' ? mod.labelEn : mod.labelVi}</div>
                          {mod.noteVi && <div className="text-[10px] text-[#6e5543]">{mod.noteVi}</div>}
                        </td>
                        {ACTIONS.map(act => {
                          const supported = mod.actions.includes(act.key);
                          if (!supported) {
                            return <td key={act.key} className="py-2 px-1.5 text-center text-[#c7b7a6]">—</td>;
                          }
                          const checked = Boolean(matrix[mod.key]?.[act.key]);
                          const defVal = Boolean(baseMatrix[mod.key]?.[act.key]);
                          const isExtra = checked && !defVal;
                          const isRevoked = !checked && defVal;
                          const lockedAdmin = normRole === 'ADMIN' && mod.key === 'system' && (act.key === 'update' || act.key === 'export');
                          const customLabel = lang === 'en' ? mod.actionLabelsEn?.[act.key] : mod.actionLabelsVi?.[act.key];

                          return (
                            <td key={act.key} className="py-2 px-1.5 text-center">
                              <label
                                className={`inline-flex flex-col items-center gap-0.5 px-1.5 py-1 rounded-md cursor-pointer select-none ${
                                  isExtra
                                    ? 'bg-emerald-50 ring-1 ring-emerald-500/60'
                                    : isRevoked
                                      ? 'bg-red-50 ring-1 ring-red-400/60'
                                      : ''
                                }`}
                                title={customLabel || (lang === 'en' ? act.labelEn : act.labelVi)}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={lockedAdmin}
                                  onChange={() => toggleCell(mod.key, act.key)}
                                  className="accent-[#234E36] w-3.5 h-3.5 cursor-pointer disabled:opacity-50"
                                />
                                {customLabel && (
                                  <span className="text-[9px] leading-tight text-[#6e5543] max-w-[68px] truncate">{customLabel}</span>
                                )}
                              </label>
                            </td>
                          );
                        })}
                        <td className="py-2 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => toggleRow(mod.key, mod.actions)}
                            className="px-2 py-0.5 rounded border border-[#D6BCA5] text-[10px] font-semibold text-[#3B281A] hover:bg-[#EFE7DC] cursor-pointer"
                          >
                            {allOn ? (lang === 'en' ? 'None' : 'Tắt') : (lang === 'en' ? 'Full' : 'Bật')}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-3.5 py-2 bg-[#FAF7F2] border-t border-[#E6DDD1] text-[10px] text-[#6e5543] flex flex-wrap gap-3">
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-100 border border-emerald-500 inline-block" /> {lang === 'en' ? 'Granted extra beyond role' : 'Cấp thêm so với vai trò'}</span>
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-red-100 border border-red-400 inline-block" /> {lang === 'en' ? 'Revoked from role default' : 'Bỏ bớt so với mặc định'}</span>
      </div>
    </div>
  );
}

export default function ShareUsersModal({ currentUser, onSelfPermissionsUpdated, onClose, onToast }: Props) {
  const { lang, t } = useI18n();
  const [users, setUsers] = useState<any[]>([]);
  const [mailerReady, setMailerReady] = useState(false);
  const [lastInvite, setLastInvite] = useState<{ email: string; fullName: string; password: string; role: string; sent: boolean; isReset?: boolean; error?: string } | null>(null);
  const [resendingId, setResendingId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add Member Form + optional custom matrix
  const [showAddMatrix, setShowAddMatrix] = useState(false);
  const [form, setForm] = useState(() => ({
    email: '',
    full_name: '',
    department: 'Store 3001',
    role: 'VIEWER',
    password: generateTempPassword(),
    send_email: true,
  }));
  const [formPerms, setFormPerms] = useState<PermissionMatrix>(() =>
    cloneMatrix(ROLE_DEFAULT_PERMISSIONS.VIEWER)
  );

  // Per-user Edit Drawer State (Full profile + Role + Custom Permissions Matrix)
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<{
    full_name: string;
    department: string;
    role: string;
    active: number;
    matrix: PermissionMatrix;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const load = async () => {
    try {
      const [list, ms] = await Promise.all([
        apiGet('/api/users'),
        apiGet<{ configured: boolean }>('/api/users/mailer-status').catch(() => ({ configured: false })),
      ]);
      setUsers(list);
      setMailerReady(Boolean(ms.configured));
    } catch (e: any) {
      onToast(e.message, 'err');
    }
  };

  useEffect(() => { load(); }, []);

  const handleFormRoleChange = (nextRole: string) => {
    setForm(prev => ({ ...prev, role: nextRole }));
    setFormPerms(cloneMatrix(ROLE_DEFAULT_PERMISSIONS[normalizeRole(nextRole)]));
  };

  const getRoleLabel = (r: string) => {
    const m = ROLE_META[r] || ROLE_META[normalizeRole(r)];
    return lang === 'en' ? (m?.labelEn || r) : (m?.labelVi || r);
  };

  const buildInviteText = (inv: { email: string; fullName: string; password: string; role: string; isReset?: boolean }) => {
    const appUrl = window.location.origin;
    if (lang === 'en') {
      return [
        `Hello ${inv.fullName},`,
        inv.isReset
          ? `Your password for benom Operations Hub has been reset.`
          : `You have been invited to the benom Operations Hub.`,
        `- URL: ${appUrl}`,
        `- Email: ${inv.email}`,
        `- ${inv.isReset ? 'New Password' : 'Password'}: ${inv.password}`,
        `- Role: ${getRoleLabel(inv.role)}`,
      ].join('\n');
    }
    return [
      `Xin chào ${inv.fullName},`,
      inv.isReset
        ? `Mật khẩu đăng nhập hệ thống benom Operations Hub của bạn đã được cấp lại.`
        : `Bạn đã được mời tham gia hệ thống vận hành nội bộ benom Operations Hub.`,
      `- Đường dẫn: ${appUrl}`,
      `- Email đăng nhập: ${inv.email}`,
      `- ${inv.isReset ? 'Mật khẩu mới' : 'Mật khẩu'}: ${inv.password}`,
      `- Quyền truy cập: ${getRoleLabel(inv.role)}`,
    ].join('\n');
  };

  const addUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const delta = computeOverrideDelta(form.role, formPerms);
      const created = { email: form.email, fullName: form.full_name, password: form.password, role: form.role };
      const res = await apiSend('/api/users', 'POST', {
        ...form,
        permissions_override: delta,
      });
      const sent = Boolean(res.email_result?.sent);
      setLastInvite({ ...created, sent, error: res.email_result?.error });
      if (sent) {
        onToast(`Đã tạo tài khoản & gửi email mời tới ${form.email}!`);
      } else {
        onToast(`Đã tạo tài khoản ${form.email}!`);
      }
      setForm({ email: '', full_name: '', department: 'Store 3001', role: 'VIEWER', password: generateTempPassword(), send_email: true });
      setFormPerms(cloneMatrix(ROLE_DEFAULT_PERMISSIONS.VIEWER));
      setShowAddMatrix(false);
      load();
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSubmitting(false);
    }
  };

  const updateUser = async (u: any, patch: any) => {
    try {
      const res = await apiSend(`/api/users/${u.id}`, 'PUT', {
        full_name: u.full_name,
        department: u.department,
        role: u.role,
        active: u.active,
        ...patch,
      });
      if (res.email_result?.sent) {
        onToast(`Đã cập nhật & gửi email mật khẩu mới tới ${u.email}!`);
      } else {
        onToast(`Đã cập nhật quyền cho ${u.email}`);
      }
      if (currentUser && Number(currentUser.id) === Number(u.id)) {
        onSelfPermissionsUpdated?.();
      }
      load();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const openEditDrawer = (u: any) => {
    if (editingUserId === u.id) {
      setEditingUserId(null);
      setEditDraft(null);
      return;
    }
    setEditingUserId(u.id);
    setEditDraft({
      full_name: u.full_name || '',
      department: u.department || 'benom',
      role: u.role || 'VIEWER',
      active: u.active ? 1 : 0,
      matrix: cloneMatrix(resolveUserPermissions(u)),
    });
  };

  const handleEditRoleChange = (nextRole: string) => {
    if (!editDraft) return;
    setEditDraft({
      ...editDraft,
      role: nextRole,
      matrix: cloneMatrix(ROLE_DEFAULT_PERMISSIONS[normalizeRole(nextRole)]),
    });
  };

  const saveEditDrawer = async (u: any) => {
    if (!editDraft) return;
    setSavingEdit(true);
    try {
      const delta = computeOverrideDelta(editDraft.role, editDraft.matrix);
      await updateUser(u, {
        full_name: editDraft.full_name,
        department: editDraft.department,
        role: editDraft.role,
        active: editDraft.active,
        permissions_override: delta,
      });
      setEditingUserId(null);
      setEditDraft(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const resetPassword = async (u: any) => {
    const pwd = prompt(`Nhập mật khẩu mới cho ${u.email} (tối thiểu 4 ký tự):`);
    if (!pwd || pwd.trim().length < 4) return;
    await updateUser(u, { new_password: pwd.trim() });
  };

  const resendPassword = async (u: any) => {
    const msg = lang === 'en'
      ? `Generate a new password and resend login credentials to ${u.email} (${u.full_name})?`
      : `Tạo mật khẩu mới và gửi lại thông tin đăng nhập cho ${u.email} (${u.full_name})?`;
    if (!confirm(msg)) return;
    setResendingId(u.id);
    try {
      const res = await apiSend(`/api/users/${u.id}/resend-password`, 'POST', {});
      const sent = Boolean(res.email_result?.sent);
      setLastInvite({
        email: res.email || u.email,
        fullName: res.full_name || u.full_name,
        password: res.password,
        role: res.role || u.role,
        sent,
        isReset: true,
        error: res.email_result?.error,
      });
      if (sent) {
        onToast(t(`Đã tạo mật khẩu mới & gửi email tới ${u.email}!`, `Generated new password & emailed ${u.email}!`));
      } else {
        onToast(t(`Đã tạo mật khẩu mới cho ${u.email} — sao chép hoặc gửi mail bên trên!`, `New password created for ${u.email} — copy or email above!`));
      }
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setResendingId(null);
    }
  };

  const deleteUser = async (u: any) => {
    const ov = countPermissionOverrides(u.role, u.permissions_json);
    const extraNote = ov.total > 0 ? ` (đang có +${ov.added}/-${ov.removed} quyền tùy chỉnh)` : '';
    if (!confirm(`Bạn chắc chắn muốn xóa vĩnh viễn tài khoản ${u.email} — ${u.full_name} [${getRoleLabel(u.role)}]${extraNote}?`)) return;
    try {
      await apiSend(`/api/users/${u.id}`, 'DELETE');
      onToast(`Đã xóa tài khoản ${u.email}`);
      if (editingUserId === u.id) {
        setEditingUserId(null);
        setEditDraft(null);
      }
      load();
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const copyInvite = async () => {
    if (!lastInvite) return;
    await navigator.clipboard.writeText(buildInviteText(lastInvite));
    onToast('Đã sao chép lời mời + mật khẩu! Bạn có thể dán gửi qua Zalo/Email.');
  };

  const formAddDeltaStats = countPermissionOverrides(form.role, computeOverrideDelta(form.role, formPerms));

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E6DDD1]">
        <div className="px-5 py-4 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#D6BCA5]" />
            <div>
              <div className="font-bold text-sm">{t('Chia Sẻ & Phân Quyền Chi Tiết Theo Module', 'Share & Granular Module Permissions')}</div>
              <div className="text-[11px] text-[#D6BCA5]">
                {t('6 vai trò chuẩn SOD + Cá nhân hoá cấp thêm / bỏ bớt từng module', '6 SOD roles + Per-user module customization')} •{' '}
                {mailerReady ? t('Email mời tự động: ĐÃ BẬT ✓', 'Auto-invite email: ENABLED ✓') : t('Email tự động: Chưa cấu hình SMTP', 'Auto email: SMTP not configured')}
              </div>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Add Member Form */}
          <form onSubmit={addUser} className="bg-[#F8F4EC] p-4 rounded-xl border border-[#D6BCA5] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-[#234E36]" /> {t('Mời / Tạo tài khoản thành viên mới', 'Invite / Create New Member')}
              </div>
              <button
                type="button"
                onClick={() => setShowAddMatrix(v => !v)}
                className="px-2.5 py-1 rounded-lg bg-white border border-[#D6BCA5] text-[#3B281A] font-semibold inline-flex items-center gap-1 hover:bg-[#FAF7F2] cursor-pointer text-[11px]"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#224B85]" />
                <span>
                  {t('Tuỳ chỉnh quyền module', 'Customize Permissions')}
                  {formAddDeltaStats.total > 0 ? ` (+${formAddDeltaStats.added}/-${formAddDeltaStats.removed})` : ''}
                </span>
                {showAddMatrix ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input required type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="Email (e.g. name@benom.vn)" className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white" />
              <input required value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} placeholder={t('Họ và tên', 'Full name')} className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white" />
              <input value={form.department} onChange={e => setForm({ ...form, department: e.target.value })} placeholder={t('Phòng ban (e.g. Store 3001)', 'Department')} className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white" />
              <input value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} placeholder={t('Mật khẩu khởi tạo', 'Initial password')} className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
              <select value={form.role} onChange={e => handleFormRoleChange(e.target.value)} className="px-3 py-2 rounded-lg border border-[#D6BCA5] bg-white font-semibold">
                {ROLE_CODES.map(code => (
                  <option key={code} value={code}>{getRoleLabel(code)}</option>
                ))}
              </select>
              <div className="text-[11px] text-[#6e5543] bg-white/70 px-3 py-1.5 rounded-lg border border-[#E6DDD1]">
                {lang === 'en' ? ROLE_META[form.role]?.descEn : ROLE_META[form.role]?.descVi}
              </div>
            </div>

            {showAddMatrix && (
              <PermissionMatrixEditor
                role={form.role}
                matrix={formPerms}
                onChange={setFormPerms}
                lang={lang}
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <label className="flex items-center gap-2 text-[#3B281A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.send_email}
                  onChange={e => setForm({ ...form, send_email: e.target.checked })}
                  className="accent-[#234E36]"
                />
                <span>{t('Tự động gửi Email mời kèm mật khẩu tới thành viên này', 'Auto-send invite email with password to this member')}</span>
              </label>
              <button disabled={submitting} type="submit" className="px-4 py-2 rounded-lg bg-[#234E36] text-white font-semibold hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60">
                {submitting ? t('Đang tạo & gửi mail...', 'Creating & sending...') : t('+ Cấp quyền truy cập', '+ Grant Access')}
              </button>
            </div>
          </form>

          {/* Invite Result Banner */}
          {lastInvite && (
            <div className={`p-3.5 rounded-xl border text-xs space-y-2 ${lastInvite.sent ? 'bg-emerald-50 border-[#234E36] text-[#234E36]' : 'bg-amber-50 border-amber-400 text-amber-950'}`}>
              <div className="font-bold flex items-center gap-1.5">
                {lastInvite.sent ? <CheckCircle2 className="w-4 h-4" /> : <Mail className="w-4 h-4" />}
                {lastInvite.isReset
                  ? (lastInvite.sent
                      ? t(`Đã cấp lại & gửi email mật khẩu mới tới ${lastInvite.email}!`, `Reset & emailed new password to ${lastInvite.email}!`)
                      : t(`Đã cấp mật khẩu mới cho ${lastInvite.email}: ${lastInvite.password} (${lastInvite.error || 'Chưa cấu hình SMTP'})`, `New password for ${lastInvite.email}: ${lastInvite.password} (${lastInvite.error || 'SMTP not configured'})`))
                  : (lastInvite.sent
                      ? t(`Đã gửi email mời kèm mật khẩu tới ${lastInvite.email}!`, `Sent invite email with password to ${lastInvite.email}!`)
                      : t(`Đã tạo tài khoản ${lastInvite.email} (${lastInvite.error || 'Chưa cấu hình SMTP'})`, `Created account ${lastInvite.email} (${lastInvite.error || 'SMTP not configured'})`))}
              </div>
              <div className="text-[11px] font-mono bg-white/80 px-2.5 py-1 rounded-lg border border-current/15 inline-block">
                {lastInvite.email} • {t('Mật khẩu:', 'Password:')} <b>{lastInvite.password}</b>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={copyInvite} className="px-3 py-1.5 rounded-lg bg-white border border-[#D6BCA5] text-[#3B281A] font-semibold flex items-center gap-1 hover:bg-[#F8F4EC] cursor-pointer">
                  <Copy className="w-3.5 h-3.5" /> {lastInvite.isReset ? t('Sao chép mật khẩu mới (Zalo)', 'Copy New Password') : t('Sao chép tin nhắn mời (Zalo)', 'Copy Invite Message')}
                </button>
                <a
                  href={`mailto:${encodeURIComponent(lastInvite.email)}?subject=${encodeURIComponent(lastInvite.isReset ? '[benom Operations Hub] Mật khẩu đăng nhập mới' : '[benom Operations Hub] Invitation')}&body=${encodeURIComponent(buildInviteText(lastInvite))}`}
                  className="px-3 py-1.5 rounded-lg bg-[#3B281A] text-white font-semibold flex items-center gap-1 hover:bg-[#563C28]"
                >
                  <Mail className="w-3.5 h-3.5" /> {t('Mở Gmail / Outlook gửi ngay', 'Open Email App')}
                </a>
              </div>
            </div>
          )}

          {/* Members List */}
          <div className="space-y-2">
            <div className="font-bold text-[#3B281A] flex items-center gap-1.5">
              <Shield className="w-4 h-4" /> {t('Danh sách thành viên & tuỳ chỉnh phân quyền', 'Members & Individual Permissions')} ({users.length})
            </div>
            <div className="divide-y divide-[#EFE7DC] border border-[#E6DDD1] rounded-xl overflow-hidden">
              {users.map(u => {
                const ov = countPermissionOverrides(u.role, u.permissions_json);
                const isEditing = editingUserId === u.id && editDraft;
                const roleOpts = u.role === 'EDITOR' ? ['EDITOR', ...ROLE_CODES] : ROLE_CODES;

                return (
                  <div key={u.id} className={`bg-white ${!u.active ? 'opacity-60' : ''}`}>
                    <div className="p-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-[180px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[#3B281A]">{u.full_name}</span>
                          {ov.total > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[10px] font-semibold">
                              {ov.added > 0 ? `+${ov.added}` : ''}{ov.added > 0 && ov.removed > 0 ? '/' : ''}{ov.removed > 0 ? `-${ov.removed}` : ''} {t('tuỳ chỉnh', 'custom')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#6e5543]">{u.email} • {u.department}</div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={u.role}
                          onChange={e => updateUser(u, { role: e.target.value })}
                          className="px-2 py-1.5 rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] font-semibold text-[11px]"
                        >
                          {roleOpts.map(rc => (
                            <option key={rc} value={rc}>{getRoleLabel(rc)}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => openEditDrawer(u)}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            isEditing
                              ? 'bg-[#3B281A] text-white border-[#3B281A]'
                              : 'bg-[#F8F4EC] text-[#3B281A] border-[#D6BCA5] hover:bg-[#EFE7DC]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>{isEditing ? t('Đóng sửa quyền', 'Close') : t('Phân quyền / Sửa', 'Customize / Edit')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => resendPassword(u)}
                          disabled={resendingId === u.id}
                          className="px-2.5 py-1.5 rounded-lg border border-[#224B85]/35 bg-blue-50 text-[#224B85] hover:bg-blue-100 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-55"
                          title={t('Tạo mật khẩu mới & gửi lại qua Email / Zalo', 'Generate new password & resend via Email / Zalo')}
                        >
                          <Send className="w-3 h-3" />
                          <span>{resendingId === u.id ? t('Đang gửi...', 'Sending...') : t('Gửi lại mật khẩu', 'Resend Password')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => resetPassword(u)}
                          className="p-1.5 rounded-lg border border-[#D6BCA5] text-[#3B281A] hover:bg-[#F8F4EC] cursor-pointer"
                          title={t('Tự nhập mật khẩu mới', 'Set custom password')}
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateUser(u, { active: u.active ? 0 : 1 })}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                            u.active ? 'bg-amber-50 text-amber-800 hover:bg-amber-100' : 'bg-emerald-50 text-[#234E36]'
                          }`}
                        >
                          {u.active ? t('Khóa', 'Disable') : t('Mở lại', 'Enable')}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteUser(u)}
                          className="p-1.5 rounded-lg bg-red-50 text-[#9A2B26] hover:bg-red-100 cursor-pointer"
                          title={t('Xóa vĩnh viễn tài khoản', 'Delete account')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isEditing && editDraft && (
                      <div className="px-3.5 pb-4 pt-2 bg-[#FAF7F2] border-t border-[#E6DDD1] space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6e5543] mb-1">{t('Họ và tên', 'Full name')}</label>
                            <input
                              value={editDraft.full_name}
                              onChange={e => setEditDraft({ ...editDraft, full_name: e.target.value })}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6e5543] mb-1">{t('Phòng ban', 'Department')}</label>
                            <input
                              value={editDraft.department}
                              onChange={e => setEditDraft({ ...editDraft, department: e.target.value })}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-[#6e5543] mb-1">{t('Vai trò gốc (Preset)', 'Base Role Preset')}</label>
                            <select
                              value={editDraft.role}
                              onChange={e => handleEditRoleChange(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] bg-white font-semibold"
                            >
                              {roleOpts.map(rc => (
                                <option key={rc} value={rc}>{getRoleLabel(rc)}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <PermissionMatrixEditor
                          role={editDraft.role}
                          matrix={editDraft.matrix}
                          onChange={matrix => setEditDraft({ ...editDraft, matrix })}
                          lang={lang}
                        />

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => { setEditingUserId(null); setEditDraft(null); }}
                            className="px-3 py-1.5 rounded-lg border border-[#D6BCA5] bg-white text-[#6e5543] font-semibold hover:bg-[#F8F4EC] cursor-pointer"
                          >
                            {t('Huỷ', 'Cancel')}
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => saveEditDrawer(u)}
                            className="px-4 py-1.5 rounded-lg bg-[#234E36] text-white font-semibold hover:bg-[#1b3d2a] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {savingEdit ? t('Đang lưu...', 'Saving...') : t('Lưu thay đổi quyền', 'Save Permissions')}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
