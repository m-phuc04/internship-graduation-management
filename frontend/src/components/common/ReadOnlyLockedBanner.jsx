import React from 'react';
import { Lock } from 'lucide-react';

export const READ_ONLY_LOCKED_MESSAGE =
  'Hoạt động đã hoàn thành và kết quả đã được công bố. Bạn hiện chỉ có thể xem thông tin, tài liệu và kết quả đánh giá.';

const ReadOnlyLockedBanner = ({ className = '' }) => (
  <div
    className={`p-3.5 sm:p-4 rounded-2xl bg-blue-50/90 border border-blue-200/90 text-[#102d7d] flex items-start gap-3 text-xs shadow-2xs ${className}`}
    role="status"
  >
    <div className="w-8 h-8 rounded-xl bg-blue-100 text-[#123891] flex items-center justify-center shrink-0">
      <Lock className="w-4 h-4" />
    </div>
    <div className="leading-relaxed pt-0.5 font-medium">
      {READ_ONLY_LOCKED_MESSAGE}
    </div>
  </div>
);

export default ReadOnlyLockedBanner;
