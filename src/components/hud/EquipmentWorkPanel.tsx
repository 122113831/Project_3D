'use client';

import { useEquipmentPanel } from '@/store/useEquipmentPanel';
import { EquipmentWorkCard } from './equipment/EquipmentWorkCard';

export { EquipmentWorkCard };

/**
 * Popup detail alat yang terbuka saat papan nama alat (RTG, RS, TT, ITV, …)
 * di lapangan diklik. Isinya di ./equipment/EquipmentWorkCard.tsx.
 */
export function EquipmentWorkPanel() {
  const code = useEquipmentPanel((s) => s.code);
  const type = useEquipmentPanel((s) => s.type);
  const close = useEquipmentPanel((s) => s.close);
  if (!code) return null;
  return <EquipmentWorkCard code={code} type={type} onClose={close} />;
}
