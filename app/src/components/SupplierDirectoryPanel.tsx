import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2, CheckCircle2, Download, Edit3, Factory, FileSpreadsheet, Landmark, Mail,
  Phone, Plus, Save, Search, ShoppingBag, Store, Trash2, UploadCloud, X
} from 'lucide-react';
import { apiDownload, apiGet, apiSend, apiUpload, AuthUser, canDo, fmtNum, fmtVnd, NavIntent } from '../api';
import { useI18n } from '../i18n';
import type { PoPrefillPayload } from './PurchaseOrderFormModal';

interface Props {
  user: AuthUser;
  onToast: (msg: string, tone?: 'ok' | 'err') => void;
  onCreatePo?: (prefill: PoPrefillPayload) => void;
  onNavigate?: (tab: string, intent?: NavIntent) => void;
}

const EMPTY_FORM = {
  code: '',
  sub_code: '',
  name: '',
  partner_type: 'FACTORY',
  category: '',
  legal_name: '',
  name_en: '',
  representative_name: '',
  postal_code: '',
  address: '',
  tel: '',
  fax: '',
  establishment_date: '',
  total_employees: '',
  capital: '',
  annual_sales: '',
  net_income: '',
  main_product_line: '',
  main_bank: '',
  tax_code: '',
  ipo_info: '',
  sales_postal_code: '',
  sales_address: '',
  sales_dept_name: '',
  sales_pic: '',
  sales_tel: '',
  sales_fax_email: '',
  acc_postal_code: '',
  acc_address: '',
  acc_dept_name: '',
  acc_pic: '',
  acc_tel: '',
  acc_fax_email: '',
  receipt_of_order: '',
  order_channel: '',
  delivery_terms: '',
  shelf_life_req: '',
  payment_terms: '50_50',
  payment_mode: '',
  contract_no: '',
  contract_signed_date: '',
  swift_code: '',
  bank_name: '',
  bank_branch: '',
  bank_account: '',
  bank_branch_address: '',
  bank_account_holder: '',
  contact_info: '',
  notes: '',
};

export default function SupplierDirectoryPanel({ user, onToast, onCreatePo }: Props) {
  const { t } = useI18n();
  const canCreate = canDo(user, 'merchandise', 'create');
  const canEdit = canDo(user, 'merchandise', 'update');
  const canExport = canDo(user, 'merchandise', 'export');
  const isAdmin = canDo(user, 'merchandise', 'delete');

  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQ, setSearchQ] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'FACTORY' | 'TRADING' | 'DISCONTINUE'>('ALL');
  const [editingSupplier, setEditingSupplier] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [isNew, setIsNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = async (force = false, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      setRows(await apiGet('/api/merchandise/suppliers?summary=1', { cacheMs: 45000, force }));
    } catch (e: any) {
      onToast(e.message, 'err');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return rows.filter(r => {
      if (typeFilter !== 'ALL' && String(r.partner_type || '').toUpperCase() !== typeFilter) return false;
      if (!q) return true;
      return (
        String(r.code || '').toLowerCase().includes(q) ||
        String(r.sub_code || '').toLowerCase().includes(q) ||
        String(r.name || '').toLowerCase().includes(q) ||
        String(r.legal_name || '').toLowerCase().includes(q) ||
        String(r.name_en || '').toLowerCase().includes(q) ||
        String(r.tax_code || '').toLowerCase().includes(q) ||
        String(r.contract_no || '').toLowerCase().includes(q) ||
        String(r.receipt_of_order || '').toLowerCase().includes(q) ||
        String(r.representative_name || '').toLowerCase().includes(q) ||
        String(r.sales_pic || '').toLowerCase().includes(q) ||
        String(r.acc_pic || '').toLowerCase().includes(q) ||
        String(r.category || '').toLowerCase().includes(q)
      );
    });
  }, [rows, searchQ, typeFilter]);

  const stats = useMemo(() => {
    const factory = rows.filter(r => r.partner_type === 'FACTORY').length;
    const trading = rows.filter(r => r.partner_type === 'TRADING').length;
    const complete = rows.filter(r => Number(r.profile_completeness || 0) >= 66).length;
    return { total: rows.length, factory, trading, complete };
  }, [rows]);

  const openModal = (r?: any) => {
    if (!r) {
      setIsNew(true);
      setLoadingDetail(false);
      setEditingSupplier({ ...EMPTY_FORM });
    } else {
      setIsNew(false);
      const next: any = { ...EMPTY_FORM };
      for (const k of Object.keys(EMPTY_FORM)) {
        if (r[k] !== undefined && r[k] !== null) next[k] = String(r[k]);
      }
      setEditingSupplier(next);
      if (r.code) {
        setLoadingDetail(true);
        apiGet(`/api/merchandise/suppliers/${encodeURIComponent(r.code)}`, { cacheMs: 45000 })
          .then((full: any) => {
            if (!full) return;
            setEditingSupplier((prev: any) => {
              if (!prev || prev.code !== r.code) return prev;
              const hydrated: any = { ...prev };
              for (const k of Object.keys(EMPTY_FORM)) {
                if (full[k] !== undefined && full[k] !== null) hydrated[k] = String(full[k]);
              }
              return hydrated;
            });
          })
          .catch(() => {})
          .finally(() => setLoadingDetail(false));
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSupplier) return;
    setSaving(true);
    try {
      if (isNew) {
        await apiSend('/api/merchandise/suppliers', 'POST', editingSupplier);
        onToast(t(`Đã thêm Nhà Cung Cấp ${editingSupplier.name}!`, `Added supplier ${editingSupplier.name}!`));
      } else {
        await apiSend(`/api/merchandise/suppliers/${encodeURIComponent(editingSupplier.code)}`, 'PUT', editingSupplier);
        onToast(t(`Đã lưu hồ sơ NCC ${editingSupplier.name}!`, `Saved supplier ${editingSupplier.name}!`));
      }
      setEditingSupplier(null);
      await load(true, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (r: any) => {
    if (!confirm(t(`Xóa Nhà Cung Cấp ${r.name} (${r.code})?`, `Delete supplier ${r.name} (${r.code})?`))) return;
    try {
      await apiSend(`/api/merchandise/suppliers/${encodeURIComponent(r.code)}`, 'DELETE');
      setRows(prev => prev.filter(item => item.code !== r.code));
      onToast(t(`Đã xóa NCC ${r.name}`, `Deleted supplier ${r.name}`));
    } catch (err: any) {
      onToast(err.message, 'err');
    }
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const res = await apiUpload('/api/merchandise/suppliers/import-csv', file);
      onToast(t(
        `Nạp CSV thành công: thêm mới ${res.inserted}, cập nhật ${res.updated} NCC!`,
        `CSV imported: ${res.inserted} added, ${res.updated} updated!`
      ));
      await load(true, { silent: true });
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setImporting(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await apiDownload('/api/merchandise/suppliers/export', 'Benom_Suppliers_Directory.xlsx');
      onToast(t('Đã xuất Excel Hồ Sơ Nhà Cung Cấp!', 'Exported Supplier Directory Excel!'));
    } catch (err: any) {
      onToast(err.message, 'err');
    } finally {
      setExporting(false);
    }
  };

  const triggerCreatePo = (r: any) => {
    if (!onCreatePo) return;
    const contactStr = [
      r.sales_pic ? `${r.sales_pic} (${r.sales_tel || r.sales_fax_email || ''})` : '',
      r.acc_pic && r.acc_pic !== r.sales_pic ? `KT: ${r.acc_pic} (${r.acc_tel || ''})` : '',
      r.receipt_of_order || '',
    ].filter(Boolean).join(' • ') || r.contact_info || '';
    onCreatePo({
      po_category: r.partner_type === 'FACTORY' ? 'FACTORY' : 'TRADING',
      supplier_code: r.code,
      supplier_name: r.name,
      vendor_legal_name: r.legal_name || r.name,
      vendor_tax_code: r.tax_code || '',
      vendor_address: r.address || '',
      vendor_bank_account: r.bank_account || '',
      vendor_bank_name: [r.bank_name, r.bank_branch].filter(Boolean).join(' - '),
      vendor_contact: contactStr,
      contract_no: r.contract_no || '',
      payment_mode: r.payment_terms || (r.partner_type === 'FACTORY' ? '50_50' : '100_NET30'),
    });
  };

  const f = (label: string, field: keyof typeof EMPTY_FORM, opts?: { placeholder?: string; span2?: boolean; textarea?: boolean }) => (
    <div className={opts?.span2 ? 'sm:col-span-2' : ''}>
      <label className="text-[11px] font-semibold text-[#6e5543]">{label}</label>
      {opts?.textarea ? (
        <textarea
          rows={2}
          disabled={!canEdit}
          value={editingSupplier?.[field] || ''}
          onChange={e => setEditingSupplier((prev: any) => ({ ...prev, [field]: e.target.value }))}
          placeholder={opts?.placeholder}
          className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white disabled:bg-[#FAF7F2]"
        />
      ) : (
        <input
          disabled={!canEdit}
          value={editingSupplier?.[field] || ''}
          onChange={e => setEditingSupplier((prev: any) => ({ ...prev, [field]: e.target.value }))}
          placeholder={opts?.placeholder}
          className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white disabled:bg-[#FAF7F2]"
        />
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium">{t('Tổng Nhà Cung Cấp', 'Total Suppliers')}</div>
          <div className="text-xl font-bold text-[#3B281A] mt-1">{stats.total}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Lưu trữ chuẩn Bảng Thông Tin', 'Standard Info Directory')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Factory className="w-3.5 h-3.5 text-[#3B281A]" /> {t('Factory (Xưởng SX)', 'Factory (Manufacturer)')}
          </div>
          <div className="text-xl font-bold text-[#3B281A] mt-1">{stats.factory}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Nội thất, Đèn, Gốm', 'Furniture, Lighting, Ceramics')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <Store className="w-3.5 h-3.5 text-[#224B85]" /> {t('Trading (Thương mại)', 'Trading (Distributor)')}
          </div>
          <div className="text-xl font-bold text-[#224B85] mt-1">{stats.trading}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Gia dụng, Lifestyle, F&B', 'Homeware, Lifestyle, F&B')}</div>
        </div>
        <div className="bg-white rounded-xl p-3.5 border border-[#E6DDD1]">
          <div className="text-[11px] text-[#6e5543] font-medium flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#234E36]" /> {t('Hồ sơ Đầy đủ Pháp lý & Bank', 'Complete Legal & Bank Profile')}
          </div>
          <div className="text-xl font-bold text-[#234E36] mt-1">{stats.complete} / {stats.total}</div>
          <div className="text-[11px] text-[#6e5543]">{t('Sẵn sàng xuất Hợp đồng / PO', 'Ready for Contract / PO')}</div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              placeholder={t('Tìm mã NCC, tên công ty, MST, người phụ trách...', 'Search supplier code, legal name, tax ID, PIC...')}
              className="pl-8 pr-7 py-1.5 rounded-lg border border-[#D6BCA5] text-xs w-64"
            />
            {searchQ && (
              <button type="button" onClick={() => setSearchQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6e5543] cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="inline-flex rounded-lg border border-[#D6BCA5] bg-[#FAF7F2] p-0.5 text-xs">
            {(['ALL', 'FACTORY', 'TRADING', 'DISCONTINUE'] as const).map(tp => (
              <button
                key={tp}
                type="button"
                onClick={() => setTypeFilter(tp)}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${typeFilter === tp ? 'bg-[#3B281A] text-white' : 'text-[#3B281A]'}`}
              >
                {tp === 'ALL' ? t('Tất cả', 'All') : tp}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <>
              <label className="px-3 py-1.5 rounded-lg bg-[#224B85] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1a3a68] cursor-pointer">
                <UploadCloud className="w-3.5 h-3.5" />
                {importing ? t('Đang nạp CSV...', 'Importing CSV...') : t('Nạp Bảng Thông Tin CSV', 'Import Supplier CSV')}
                <input type="file" accept=".csv" className="hidden" onChange={handleImportCsv} />
              </label>

              <button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                className="px-3 py-1.5 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                {exporting ? t('Đang xuất...', 'Exporting...') : t('Xuất Excel', 'Export Excel')}
              </button>
            </>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={() => openModal()}
              className="px-3.5 py-1.5 rounded-lg bg-[#3B281A] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#563C28] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {t('Thêm NCC', 'Add Supplier')}
            </button>
          )}
        </div>
      </div>

      {/* Suppliers Table */}
      <div className="bg-white rounded-xl border border-[#E6DDD1] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="bg-[#F8F4EC] border-b border-[#E6DDD1] text-[#6e5543]">
                <th className="py-2.5 px-3">{t('Mã / Thương hiệu', 'Code / Brand')}</th>
                <th className="py-2.5 px-3">{t('Pháp nhân & Đại diện (Company Profile)', 'Legal Company & Representative')}</th>
                <th className="py-2.5 px-3">{t('MST & Địa chỉ', 'Tax ID & Address')}</th>
                <th className="py-2.5 px-3">{t('Phòng KD & Kế toán', 'Sales & Accounting PIC')}</th>
                <th className="py-2.5 px-3">{t('Tài khoản Ngân hàng VNĐ', 'VND Bank Account')}</th>
                <th className="py-2.5 px-2 text-center">SKU / PO</th>
                <th className="py-2.5 px-3 text-right">{t('Thao tác', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0E9DF]">
              {loading ? (
                <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Đang tải danh bạ Nhà Cung Cấp...', 'Loading supplier directory...')}</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="py-8 text-center text-[#6e5543]">{t('Không tìm thấy Nhà Cung Cấp phù hợp.', 'No matching suppliers found.')}</td></tr>
              ) : filtered.map(r => (
                <tr key={r.code} className="hover:bg-[#FAF7F2]">
                  <td className="py-2.5 px-3 align-top">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[11px] font-bold text-[#224B85]">{r.code}</span>
                      {r.sub_code && (
                        <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-[#F8F4EC] border border-[#E6DDD1] text-[#6e5543]">
                          {r.sub_code}
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-[#3B281A]">{r.name}</div>
                    <div className="flex flex-wrap items-center gap-1 mt-1">
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        r.partner_type === 'FACTORY' ? 'bg-amber-50 text-amber-900' :
                        r.partner_type === 'DISCONTINUE' ? 'bg-red-50 text-[#9A2B26]' :
                        'bg-blue-50 text-[#224B85]'
                      }`}>
                        {r.partner_type}
                      </span>
                      {r.category && <span className="text-[10px] text-[#6e5543]">{r.category}</span>}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 align-top max-w-[250px]">
                    <div className="font-semibold text-[#3B281A]">{r.legal_name || <span className="italic text-[#a38f7e]">{t('Chưa cập nhật', 'Not set')}</span>}</div>
                    {r.name_en && (
                      <div className="text-[10px] text-[#6e5543] italic mt-0.5">{r.name_en}</div>
                    )}
                    {r.representative_name && (
                      <div className="text-[11px] text-[#6e5543] mt-0.5">{t('Đại diện:', 'Rep:')} <strong>{r.representative_name}</strong></div>
                    )}
                    {(r.contract_no || r.shelf_life_req) && (
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        {r.contract_no && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FAF7F2] border border-[#E6DDD1] font-mono text-[#3B281A]">
                            {r.contract_no}{r.contract_signed_date ? ` (${r.contract_signed_date})` : ''}
                          </span>
                        )}
                        {r.shelf_life_req && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-[#234E36] font-semibold">
                            HSD: {r.shelf_life_req}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 align-top max-w-[240px]">
                    {r.tax_code ? (
                      <div className="font-mono font-bold text-[#3B281A]">MST: {r.tax_code}</div>
                    ) : (
                      <div className="text-[11px] text-[#a38f7e] italic">{t('Chưa có MST', 'No Tax ID')}</div>
                    )}
                    {r.address && <div className="text-[11px] text-[#6e5543] line-clamp-2 mt-0.5">{r.address}</div>}
                    {r.tel && <div className="text-[10px] text-[#6e5543]"><Phone className="w-2.5 h-2.5 inline mr-0.5" /> {r.tel}</div>}
                  </td>
                  <td className="py-2.5 px-3 align-top max-w-[220px]">
                    {r.sales_pic && (
                      <div className="text-[11px]">
                        <span className="font-semibold text-[#234E36]">KD:</span> {r.sales_pic} {r.sales_tel ? `(${r.sales_tel})` : ''}
                      </div>
                    )}
                    {r.acc_pic && (
                      <div className="text-[11px]">
                        <span className="font-semibold text-[#224B85]">KT:</span> {r.acc_pic} {r.acc_tel ? `(${r.acc_tel})` : ''}
                      </div>
                    )}
                    {(r.receipt_of_order || r.sales_fax_email || r.acc_fax_email) && (
                      <div className="text-[10px] text-[#6e5543] truncate mt-0.5" title={r.receipt_of_order || r.sales_fax_email || r.acc_fax_email}>
                        <Mail className="w-2.5 h-2.5 inline mr-0.5" /> {r.receipt_of_order || r.sales_fax_email || r.acc_fax_email}
                      </div>
                    )}
                    {r.order_channel && (
                      <div className="text-[10px] text-[#6e5543] mt-0.5">
                        {t('Đặt hàng:', 'Order via:')} <strong className="uppercase">{r.order_channel}</strong>
                      </div>
                    )}
                    {!r.sales_pic && !r.acc_pic && !r.receipt_of_order && r.contact_info && (
                      <div className="text-[11px] text-[#6e5543] line-clamp-2">{r.contact_info}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 align-top max-w-[220px]">
                    {r.bank_account ? (
                      <>
                        <div className="font-mono font-bold text-[#3B281A]">{r.bank_account}</div>
                        <div className="text-[11px] text-[#6e5543] truncate">{r.bank_name}{r.bank_branch ? ` — ${r.bank_branch}` : ''}</div>
                        {r.bank_account_holder && <div className="text-[10px] text-[#6e5543] truncate">{r.bank_account_holder}</div>}
                      </>
                    ) : (
                      <span className="text-[11px] text-[#a38f7e] italic">{t('Chưa có TK NH', 'No bank info')}</span>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-center align-top whitespace-nowrap">
                    <div className="font-bold text-[#3B281A]">{fmtNum(r.sku_count || 0)} SKU</div>
                    <div className="text-[10px] text-[#6e5543]">{r.po_count || 0} PO{r.total_po_vnd > 0 ? ` (${fmtVnd(r.total_po_vnd)})` : ''}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right align-top whitespace-nowrap space-x-1">
                    <button
                      type="button"
                      onClick={() => openModal(r)}
                      className="px-2.5 py-1 rounded-lg bg-[#F8F4EC] border border-[#D6BCA5] text-[#3B281A] text-[11px] font-semibold hover:bg-[#EFE7DC] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> {canEdit ? t('Chi tiết / Sửa', 'View / Edit') : t('Xem', 'View')}
                    </button>
                    {canEdit && onCreatePo && r.partner_type !== 'DISCONTINUE' && (
                      <button
                        type="button"
                        onClick={() => triggerCreatePo(r)}
                        className="px-2.5 py-1 rounded-lg bg-[#234E36] text-white text-[11px] font-semibold hover:bg-[#1b3d2a] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ShoppingBag className="w-3 h-3" /> {t('Lập PO', 'New PO')}
                      </button>
                    )}
                    {isAdmin && (r.po_count || 0) === 0 && (
                      <button
                        type="button"
                        onClick={() => handleDelete(r)}
                        className="p-1 rounded-lg border border-red-200 text-[#9A2B26] hover:bg-red-50 cursor-pointer"
                        title={t('Xóa NCC', 'Delete supplier')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5-Section Supplier Profile Modal (mirrors Bảng Thông Tin CSV) */}
      {editingSupplier && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 overflow-y-auto">
          <form onSubmit={handleSave} className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden border border-[#E6DDD1]">
            <div className="px-5 py-3.5 bg-[#3B281A] text-[#F8F4EC] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-[#D6BCA5]" />
                <div>
                  <div className="font-bold text-sm">
                    {isNew ? t('Thêm Hồ Sơ Nhà Cung Cấp Mới', 'Add New Supplier Profile') : `${editingSupplier.name} (${editingSupplier.code}) — ${t('Hồ Sơ Chi Tiết NCC', 'Full Supplier Profile')}`}
                  </div>
                  <div className="text-[11px] text-[#D6BCA5]">
                    {loadingDetail
                      ? t('Đang tải đầy đủ 40 trường hồ sơ pháp lý & ngân hàng...', 'Loading full 40-field legal & bank profile...')
                      : t('Đầy đủ 5 nhóm trường theo chuẩn Bảng Thông Tin NCC (Kohnan / benom)', 'All 5 sections aligned with Supplier Master Information Sheet')}
                  </div>
                </div>
              </div>
              <button type="button" onClick={() => setEditingSupplier(null)} className="p-1 rounded-lg hover:bg-white/15 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Section 1: Company Profile */}
              <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-3">
                <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5 border-b border-[#E6DDD1] pb-2">
                  <Building2 className="w-4 h-4 text-[#3B281A]" />
                  1. {t('Hồ Sơ Công Ty (Company Profile)', 'Company Profile')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-[#6e5543]">{t('Mã NCC (Supplier Code)', 'Supplier Code')}</label>
                    <input
                      disabled={!isNew}
                      value={editingSupplier.code}
                      onChange={e => setEditingSupplier((p: any) => ({ ...p, code: e.target.value }))}
                      placeholder={t('Tự sinh nếu để trống', 'Auto if blank')}
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs font-mono bg-white disabled:bg-[#EFE7DC]"
                    />
                  </div>
                  {f(t('Tên thương hiệu (Brand Name)*', 'Brand Name*'), 'name')}
                  <div>
                    <label className="text-[11px] font-semibold text-[#6e5543]">{t('Phân loại NCC', 'Type')}</label>
                    <select
                      disabled={!canEdit}
                      value={editingSupplier.partner_type}
                      onChange={e => setEditingSupplier((p: any) => ({ ...p, partner_type: e.target.value }))}
                      className="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-[#D6BCA5] text-xs bg-white"
                    >
                      <option value="FACTORY">{t('FACTORY (Xưởng SX)', 'FACTORY (Manufacturer)')}</option>
                      <option value="TRADING">{t('TRADING (Thương mại)', 'TRADING (Distributor)')}</option>
                      <option value="DISCONTINUE">{t('DISCONTINUE (Ngưng)', 'DISCONTINUE (Inactive)')}</option>
                    </select>
                  </div>
                  {f(t('Tên Công Ty Pháp Lý (NAME VN)', 'Legal Company Name (NAME VN)'), 'legal_name', { span2: true })}
                  {f(t('Mã Phụ (SUB CODE)', 'Sub Code (SUB CODE)'), 'sub_code')}
                  {f(t('Tên Tiếng Anh (NAME EN)', 'English Company Name (NAME EN)'), 'name_en', { span2: true })}
                  {f(t('Mã Số Thuế (TAX CODE)', 'Tax Code (TAX CODE)'), 'tax_code')}
                  {f(t('Người Đại Diện (NAME OF REPRESENTATIVE)', 'Representative Name'), 'representative_name')}
                  {f(t('Ngành hàng / Nhóm SP', 'Product Category'), 'category')}
                  {f(t('Ngày Thành Lập (DD/MM/YYYY)', 'Establishment Date'), 'establishment_date')}
                  {f(t('Địa Chỉ Trụ Sở (ADDRESS Head Office)', 'Head Office Address'), 'address', { span2: true })}
                  {f(t('Mã Bưu Chính (POSTAL CODE)', 'Postal Code'), 'postal_code')}
                  {f(t('Số Điện Thoại (TEL)', 'TEL'), 'tel')}
                  {f('Fax', 'fax')}
                  {f(t('Tổng SL Nhân Viên (TOTAL EMPLOYEES)', 'Total Employees'), 'total_employees')}
                  {f(t('Vốn Điều Lệ (CAPITAL)', 'Capital'), 'capital')}
                  {f(t('Doanh Thu Hàng Năm (ANNUAL SALES)', 'Annual Sales'), 'annual_sales')}
                  {f(t('Thu Nhập Ròng (NET INCOME)', 'Net Income'), 'net_income')}
                  {f(t('Dòng Sản Phẩm Chính (MAIN PRODUCT LINE)', 'Main Product Line'), 'main_product_line', { span2: true, textarea: true })}
                  {f(t('Thông Tin Ngân Hàng Chính (MAIN BANK)', 'Main Bank Info'), 'main_bank')}
                  {f(t('Phát hành Cổ Phiếu (IPO)', 'IPO Info'), 'ipo_info')}
                  {f(t('Ghi Chú (Địa chỉ sáp nhập, điều khoản giao hàng...)', 'Notes (Merged address, lead time...)'), 'notes', { span2: true, textarea: true })}
                </div>
              </div>

              {/* Section 2 & 3: Sales Dept & Accounting Dept */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-3">
                  <h3 className="font-bold text-sm text-[#234E36] border-b border-[#E6DDD1] pb-2">
                    2. {t('Phòng Kinh Doanh (Sales Dept)', 'Sales Dept')}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {f(t('Người Phụ Trách (PIC)', 'Person In Charge'), 'sales_pic')}
                    {f(t('Điện Thoại (TEL)', 'Tel'), 'sales_tel')}
                    {f(t('Email / Fax Kinh Doanh', 'Email / Fax'), 'sales_fax_email', { span2: true })}
                    {f(t('Tên Phòng (DEPT.)', 'Dept Name'), 'sales_dept_name')}
                    {f(t('Mã Bưu Chính', 'Postal Code'), 'sales_postal_code')}
                    {f(t('Địa Chỉ Văn Phòng KD', 'Sales Address'), 'sales_address', { span2: true })}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-3">
                  <h3 className="font-bold text-sm text-[#224B85] border-b border-[#E6DDD1] pb-2">
                    3. {t('Phòng Kế Toán (Accounting Dept)', 'Accounting Dept')}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {f(t('Người Phụ Trách (PIC)', 'Person In Charge'), 'acc_pic')}
                    {f(t('Điện Thoại (TEL)', 'Tel'), 'acc_tel')}
                    {f(t('Email / Fax Kế Toán', 'Email / Fax'), 'acc_fax_email', { span2: true })}
                    {f(t('Tên Phòng (DEPT.)', 'Dept Name'), 'acc_dept_name')}
                    {f(t('Mã Bưu Chính', 'Postal Code'), 'acc_postal_code')}
                    {f(t('Địa Chỉ Phòng Kế Toán', 'Accounting Address'), 'acc_address', { span2: true })}
                  </div>
                </div>
              </div>

              {/* Section 4 & 5: Terms & Conditions + VND Bank Account */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-3">
                  <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5 border-b border-[#E6DDD1] pb-2">
                    <FileSpreadsheet className="w-4 h-4" />
                    4. {t('Điều Khoản & Điều Kiện (Terms & Conditions)', 'Terms & Conditions')}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {f(t('Email/Fax Nhận Đơn (RECEIPT OF ORDER)', 'Receipt of Order (Email/Fax)'), 'receipt_of_order', { span2: true })}
                    {f(t('Kênh Đặt Hàng (mail / zalo)', 'Order Channel'), 'order_channel', { placeholder: 'mail / zalo' })}
                    {f(t('Yêu Cầu HSD (PRODUCT expiration date)', 'Product Expiration Requirement'), 'shelf_life_req', { placeholder: 'Không thời hạn / 80% / 85%' })}
                    {f(t('Phân Phối / Giao Hàng (DELIVERY)', 'Delivery Terms'), 'delivery_terms')}
                    {f(t('Điều Khoản TT (PAYMENT TERM)', 'Payment Term'), 'payment_terms', { placeholder: 'VD: 50_50, NET30' })}
                    {f(t('Hình Thức TT (PAYMENT MODE)', 'Payment Mode'), 'payment_mode')}
                    {f(t('Số Hợp Đồng (CONTRACT CODE)', 'Contract Code'), 'contract_no')}
                    {f(t('Ngày Ký HĐ (SIGNED DATE)', 'Contract Signed Date'), 'contract_signed_date', { placeholder: 'DD/MM/YYYY' })}
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E6DDD1] space-y-3">
                  <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5 border-b border-[#E6DDD1] pb-2">
                    <Landmark className="w-4 h-4 text-[#224B85]" />
                    5. {t('Thông Tin Tài Khoản VNĐ (Bank Account)', 'VND Bank Account')}
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {f(t('Số Tài Khoản (ACCOUNT No.)', 'Account No.'), 'bank_account')}
                    {f('SWIFT CODE', 'swift_code')}
                    {f(t('Tên Ngân Hàng (BANK NAME)', 'Bank Name'), 'bank_name', { span2: true })}
                    {f(t('Chi Nhánh (BRANCH NAME)', 'Branch Name'), 'bank_branch')}
                    {f(t('Tên Chủ Tài Khoản (ACCOUNT HOLDER)', 'Account Holder Name'), 'bank_account_holder')}
                    {f(t('Địa Chỉ Chi Nhánh (BRANCH ADDRESS)', 'Branch Address'), 'bank_branch_address', { span2: true })}
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-[#F8F4EC] border-t border-[#E6DDD1] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingSupplier(null)}
                className="px-4 py-2 rounded-lg border border-[#D6BCA5] text-xs font-semibold cursor-pointer"
              >
                {t('Đóng', 'Close')}
              </button>
              {canEdit && (
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-[#234E36] text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1b3d2a] cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? t('Đang lưu...', 'Saving...') : t('Lưu Hồ Sơ NCC', 'Save Supplier')}
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
