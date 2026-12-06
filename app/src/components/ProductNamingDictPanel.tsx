import React, { useMemo, useState } from 'react';
import { BookOpen, Search, Sparkles } from 'lucide-react';
import { useI18n } from '../i18n';

interface Props {
  onSelectCollectionSearch: (keyword: string) => void;
}

const COLLECTION_GROUPS = [
  {
    group: 'Sofa family',
    topic: 'Emotion — Những cảm xúc khi trò chuyện cùng người thân, bạn bè',
    items: [
      { key: 'brezee', title: 'brezee (breathe + easy)', meaning: 'Cảm giác thư thái, dễ chịu như một nhịp thở nhẹ' },
      { key: 'murest', title: 'murest (murmur + rest)', meaning: 'Khoảnh khắc thư giãn cùng những cuộc trò chuyện nhẹ nhàng nhưng sâu sắc' },
      { key: 'lilow', title: 'lilow (little + slow)', meaning: 'Chậm lại để cảm nhận những khoảnh khắc đoàn viên mà ta vô tình bỏ lỡ' },
      { key: 'nelia', title: 'nelia (Nest + Familiar)', meaning: 'Tổ ấm thân quen, nơi ta tìm thấy sự gần gũi và an yên' },
    ],
  },
  {
    group: 'Bàn',
    topic: 'Behavior — Những cử chỉ cao đẹp truyền thống thường bắt gặp trên bàn ăn của người Việt',
    items: [
      { key: 'noma', title: 'noma (Nook + Manner)', meaning: 'Một chiếc bàn giúp hoàn thiện không gian đầy ý tứ' },
      { key: 'pourin', title: 'pourin (Pour + in)', meaning: 'Sự tinh tế trong những lần mời hoặc rót thêm nước cho nhau' },
      { key: 'stillie', title: 'stillie (Still + Intimacy)', meaning: 'Sự gần gũi, thân mật ngay cả trong những khoảng lặng quanh bàn ăn' },
      { key: 'cherish', title: 'cherish', meaning: 'Trân trọng từng khoảnh khắc bên nhau, dù giản dị nhưng chan chứa tình thân' },
    ],
  },
  {
    group: 'Kệ',
    topic: 'Memory',
    items: [
      { key: 'nolyn', title: 'nolyn (note + rhythm)', meaning: 'Nhịp sống đều đặn, được đánh dấu bằng từng lần sử dụng sản phẩm' },
      { key: 'keepsake', title: 'keepsake', meaning: 'Một món đồ giản dị nhưng lưu giữ những kỷ niệm to lớn, đầy hoài niệm' },
      { key: 'rebon', title: 'rebon (relief + bond)', meaning: 'Kết nối làm dịu nhẹ đi những căng thẳng thường nhật' },
    ],
  },
  {
    group: 'Đèn',
    topic: 'Dòng chảy năng lượng — Ánh sáng trở thành điểm tựa nâng đỡ cho hoạt động thường nhật',
    items: [
      { key: 'lumee', title: 'lumee (Light + Me)', meaning: 'Ánh sáng thân thuộc, nơi bạn tìm lại và nạp đầy năng lượng' },
      { key: 'elia', title: 'elia (Energy + Light)', meaning: 'Nguồn sáng âm thầm, bền bỉ nuôi dưỡng không gian sống' },
      { key: 'solace', title: 'solace', meaning: 'Ánh sáng dịu dàng, làm lắng lại năng lượng và nâng đỡ cảm xúc' },
      { key: 'livia', title: 'livia (Live + Via)', meaning: 'Ánh sáng dẫn đường, để cuộc sống trôi chảy và nhẹ nhàng hơn' },
    ],
  },
  {
    group: 'Ghế',
    topic: 'Thời tiết — Mỗi chiếc ghế như một người bạn tâm giao đồng hành qua mọi cột mốc',
    items: [
      { key: 'raima', title: 'raima (Ray + Mellow)', meaning: 'Tia nắng dịu dàng, gợi cảm giác thư thái như buổi chiều êm ả' },
      { key: 'sunlin', title: 'sunlin (sun + linger)', meaning: 'Ánh nắng chầm chậm lan tỏa, lưu lại sự ấm áp trong không gian' },
      { key: 'sunim', title: 'sunim (sun + intimate)', meaning: 'Ánh nắng gần gũi, thân mật, như khoảnh khắc cùng nhau ngồi lại chuyện trò' },
      { key: 'noma', title: 'noma (Nook + Manner)', meaning: 'Một chiếc ghế giúp hoàn thiện không gian đầy ý tứ' },
    ],
  },
  {
    group: 'Gối',
    topic: 'Cảm giác chạm — Thị giác, xúc giác, cảm xúc, trạng thái tinh thần',
    items: [
      { key: 'dozy', title: 'dozy', meaning: 'Cảm giác êm ái khiến cơ thể thả lỏng, dễ dàng đi vào giấc ngủ' },
    ],
  },
  {
    group: 'Mirror',
    topic: 'Chuỗi lời chào, câu chúc — Tương tác với bản thân khi soi gương',
    items: [
      { key: 'whassup', title: 'whassup', meaning: 'Lời chào tươi vui, khởi động ngày mới đầy năng lượng' },
      { key: 'cherin', title: 'cherin (Cheer + Begin)', meaning: 'Khởi đầu ngày mới bằng niềm vui' },
      { key: 'be-there', title: 'be-there', meaning: 'Lời nhắn về sự hiện diện, như chiếc gương luôn đồng hành cùng bạn' },
      { key: 'wonder', title: 'wonder', meaning: 'Cảm giác hứng khởi, chờ đợi một ngày mới sắp tới' },
      { key: 'deary', title: 'deary', meaning: 'Gửi chút yêu thương để bắt đầu ngày mới' },
    ],
  },
  {
    group: 'Utility items (mâm, hũ tăm, hộp khăn giấy...)',
    topic: '“Almost Said” — Những điều không cần nói ra khi sở hữu món đồ tiện ích đúng gout',
    items: [
      { key: 'maybe-one', title: 'maybe-one', meaning: 'Món đồ giản dị nhưng chính là thứ bạn đã tìm kiếm bấy lâu' },
      { key: 'little-wish', title: 'little-wish', meaning: 'Món đồ nhỏ nhưng tạo nên một không gian trọn vẹn như bạn mong muốn' },
      { key: 'one-day', title: 'one-day', meaning: 'Món đồ mà biết đâu một ngày nào đó bạn sẽ cần tới' },
      { key: 'five-day', title: 'five-day', meaning: 'Người bạn đồng hành quen thuộc trong sinh hoạt thường ngày' },
      { key: 'harmin', title: 'harmin (harmony - intimacy)', meaning: 'Không gian sum vầy ấm cúng, nơi cảm xúc và câu chuyện hòa quyện' },
      { key: 'nuggi', title: 'nuggi (nest + snug)', meaning: 'Khi mình ngồi xuống một góc nhỏ thật vừa vặn, êm ái' },
      { key: 'allin', title: 'allin (all + in)', meaning: 'Gợi cảm giác mọi món nhỏ cần dùng trong ngày đều gom lại gọn gàng trong một chiếc túi' },
    ],
  },
];

export default function ProductNamingDictPanel({ onSelectCollectionSearch }: Props) {
  const { t } = useI18n();
  const [q, setQ] = useState('');

  const filteredGroups = useMemo(() => {
    const kw = q.trim().toLowerCase();
    if (!kw) return COLLECTION_GROUPS;
    return COLLECTION_GROUPS.map(g => ({
      ...g,
      items: g.items.filter(
        it =>
          g.group.toLowerCase().includes(kw) ||
          it.title.toLowerCase().includes(kw) ||
          it.meaning.toLowerCase().includes(kw)
      ),
    })).filter(g => g.items.length > 0);
  }, [q]);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl p-4 border border-[#E6DDD1] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-sm text-[#3B281A] flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#8B5E3C]" />
            {t('Từ Điển Tên Collection & Ý Nghĩa Sản Phẩm benom', 'benom Collection Naming & Product Story Dictionary')}
          </h3>
          <p className="text-xs text-[#6e5543] mt-0.5">
            {t('Nhấp vào bất kỳ tên bộ sưu tập nào để lọc nhanh toàn bộ Barcode liên quan trong Master Data.', 'Click any collection pill to filter its SKUs in Master Data.')}
          </p>
        </div>
        <div className="relative min-w-[240px]">
          <Search className="w-3.5 h-3.5 text-[#6e5543] absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={t('Tìm tên collection (stillie, keepsake, raima...)', 'Search collection name...')}
            className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#D6BCA5] text-xs"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredGroups.map(g => (
          <div key={g.group} className="bg-white rounded-xl p-4 border border-[#E6DDD1] space-y-2.5">
            <div>
              <div className="text-sm font-bold text-[#3B281A] flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#224B85]" /> {g.group}
              </div>
              <div className="text-[11px] text-[#6e5543] italic">{g.topic}</div>
            </div>
            <div className="divide-y divide-[#F0E9DF]">
              {g.items.map(it => (
                <div key={`${g.group}-${it.title}`} className="py-2 flex items-start justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-[#3B281A]">{it.title}</div>
                    <div className="text-[11px] text-[#6e5543] mt-0.5">{it.meaning}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectCollectionSearch(it.key)}
                    className="shrink-0 px-2 py-1 rounded-md bg-[#F8F4EC] border border-[#D6BCA5] text-[10px] font-semibold text-[#3B281A] hover:bg-[#3B281A] hover:text-white transition-colors cursor-pointer"
                  >
                    {t('Lọc SKU →', 'Filter SKUs →')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-[#FAF7F2] border border-[#D6BCA5] rounded-xl p-4 text-xs text-[#3B281A] space-y-1">
        <div className="font-bold">{t('Quy ước đặt tên sản phẩm Master Data:', 'Master Data Naming Notes:')}</div>
        <div>1. Sản phẩm trùng collection gồm: Kệ/Bàn/Ghế Welin (On Hold), Ruột/Vỏ gối Dozy, Bàn/Đôn Pourin, Kệ 1/2/3/5 tầng Keepsake & Welin.</div>
        <div>2. Những tên không kèm từ ghép kế bên là từ đơn có nghĩa.</div>
        <div>3. Ghi chữ thường hết cho tất cả tên chuẩn (`Product Name EN / VN` trong Master CSV).</div>
      </div>
    </div>
  );
}
