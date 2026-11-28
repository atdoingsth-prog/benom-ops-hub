import React from 'react';
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import { useI18n } from '../i18n';

interface Props {
  chartData: Array<{ name: string; fee: number; cust: number }>;
}

export default function Delivery3plChart({ chartData }: Props) {
  const { lang, t } = useI18n();
  const unit = lang === 'en' ? 'k VND' : 'k đ';
  return (
    <div className="bg-white rounded-xl p-4 border border-[#E6DDD1]">
      <h3 className="font-bold text-sm text-[#3B281A] mb-1">
        {t('Phí 3PL vs Khách Đóng (Nghìn đ)', '3PL Cost vs Customer Paid (k VND)')}
      </h3>
      <p className="text-[11px] text-[#6e5543] mb-3">
        {t('So sánh chi phí thực trả & thu hộ theo hãng', 'Compare actual 3PL cost against customer shipping charges by carrier')}
      </p>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#EFE7DC" />
            <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#3B281A' }} />
            <YAxis tick={{ fontSize: 10, fill: '#6e5543' }} />
            <Tooltip formatter={(v: any) => [`${v} ${unit}`, '']} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="fee" name={t('Fee 3PL (k đ)', '3PL Fee (k VND)')} fill="#9A2B26" radius={[4, 4, 0, 0]} />
            <Bar dataKey="cust" name={t('Khách trả (k đ)', 'Customer Paid (k VND)')} fill="#234E36" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
