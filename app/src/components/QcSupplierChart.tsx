import React from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useI18n } from '../i18n';

export default function QcSupplierChart({ data }: { data: { supplier: string; units: number; skus: number }[] }) {
  const { t } = useI18n();
  return (
    <div className="h-44">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ left: 10, right: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
          <XAxis type="number" tick={{ fontSize: 11, fill: '#6e5543' }} />
          <YAxis dataKey="supplier" type="category" width={95} tick={{ fontSize: 11, fill: '#3B281A' }} />
          <Tooltip formatter={(v: any) => [`${v} ${t('sản phẩm lỗi', 'defective units')}`, t('Tổng lỗi', 'Total Defects')]} />
          <Bar dataKey="units" fill="#9A2B26" radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
