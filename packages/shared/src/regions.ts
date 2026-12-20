import type { GymSettings, Language, PaymentMethod, RegionKey } from './types.js';

export interface RegionPreset {
  label: string;
  currency: string;
  locale: string;
  timeZone: string;
  phoneCode: string;
  language: Language;
  taxPercent: number;
  taxLabel: string;
  paymentMethods: PaymentMethod[];
}

/** Starting points only: the owner can change every value in Settings. */
export const REGIONS: Record<RegionKey, RegionPreset> = {
  pk: { label: 'Pakistan', currency: 'PKR', locale: 'en-PK', timeZone: 'Asia/Karachi', phoneCode: '92', language: 'en', taxPercent: 0, taxLabel: 'GST', paymentMethods: ['cash', 'jazzcash', 'easypaisa', 'bank', 'card'] },
  in: { label: 'India', currency: 'INR', locale: 'en-IN', timeZone: 'Asia/Kolkata', phoneCode: '91', language: 'en', taxPercent: 18, taxLabel: 'GST', paymentMethods: ['cash', 'upi', 'bank', 'card'] },
  eu: { label: 'Europe', currency: 'EUR', locale: 'en-IE', timeZone: 'Europe/Berlin', phoneCode: '49', language: 'en', taxPercent: 19, taxLabel: 'VAT', paymentMethods: ['cash', 'card', 'bank'] },
  other: { label: 'Other', currency: 'USD', locale: 'en-US', timeZone: 'UTC', phoneCode: '1', language: 'en', taxPercent: 0, taxLabel: 'Tax', paymentMethods: ['cash', 'card', 'bank'] }
};

export function defaultSettings(region: RegionKey = 'pk'): GymSettings {
  const r = REGIONS[region];
  return {
    name: 'My Gym', city: '', address: '', phone: '', whatsapp: '', email: '', instagram: '', facebook: '', website: '',
    region, currency: r.currency, locale: r.locale, timeZone: r.timeZone, phoneCode: r.phoneCode, language: r.language,
    taxPercent: r.taxPercent, taxLabel: r.taxLabel, taxInclusive: true, paymentMethods: [...r.paymentMethods],
    invoicePrefix: 'INV-', memberPrefix: 'GYM-', staticCards: true, soonDays: 3, graceDays: 3, gayabDays: 10, maxFreezeDays: 30,
    brandColor: '#c8f031', openingHours: '', waiverText: '', payInfo: '', updatedAt: 0
  };
}
