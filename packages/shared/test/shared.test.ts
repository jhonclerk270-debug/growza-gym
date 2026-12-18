import { describe, expect, it } from 'vitest';
import {
  addMonths, assignableRoles, can, canManageStaff, dayIn, dayStart, defaultSettings, en, fillTemplate, formatMoney,
  inScope, MESSAGES, settingsSchema, staffInviteSchema, toE164, translate, waLink, zoneOffsetMinutes
} from '../src/index.js';
import type { StaffUser } from '../src/index.js';

const staff = (role: StaffUser['role'], branchIds = ['main'], uid: string = role): StaffUser =>
  ({ uid, email: `${uid}@x.com`, name: uid, phone: '', role, branchIds, active: true, sv: 1, createdAt: 0, updatedAt: 0 });

describe('dates in the gym time zone', () => {
  it('uses the gym day, not UTC', () => {
    const at = Date.parse('2026-12-18T20:30:00Z'); // 01:30 next day in Karachi
    expect(dayIn('Asia/Karachi', at)).toBe('2026-12-19');
    expect(dayIn('Europe/Berlin', at)).toBe('2026-12-18');
  });
  it('knows zone offsets and day starts', () => {
    expect(zoneOffsetMinutes('Asia/Karachi', Date.now())).toBe(300);
    expect(zoneOffsetMinutes('Asia/Kolkata', Date.now())).toBe(330);
    expect(new Date(dayStart('2026-12-19', 'Asia/Karachi')).toISOString()).toBe('2026-12-18T19:00:00.000Z');
    expect(new Date(dayStart('2026-07-01', 'Europe/Berlin')).toISOString()).toBe('2026-06-30T22:00:00.000Z'); // summer time
  });
  it('adds months without overflowing', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2027-12-15', 1)).toBe('2028-01-15');
  });
});

describe('money and phones follow settings', () => {
  it('formats in the gym currency', () => {
    expect(formatMoney(3000, { locale: 'en-PK', currency: 'PKR', timeZone: 'Asia/Karachi' })).toMatch(/3,000/);
    expect(formatMoney(150000, { locale: 'en-IN', currency: 'INR', timeZone: 'Asia/Kolkata' })).toMatch(/1,50,000/);
    expect(formatMoney(49.5, { locale: 'de-DE', currency: 'EUR', timeZone: 'Europe/Berlin' })).toMatch(/49,50\s?€/);
  });
  it('stores phones as E.164', () => {
    expect(toE164('0300 1234567', '92')).toBe('+923001234567');
    expect(toE164('3001234567', '92')).toBe('+923001234567');
    expect(toE164('923001234567', '92')).toBe('+923001234567');
    expect(toE164('98765 43210', '91')).toBe('+919876543210');
    expect(toE164('+49 151 2345678', '92')).toBe('+491512345678');
    expect(toE164('0049 151 2345678', '92')).toBe('+491512345678');
    expect(toE164('12', '92')).toBe('');
    expect(waLink('+923001234567', 'Hi Ali')).toBe('https://wa.me/923001234567?text=Hi%20Ali');
    expect(fillTemplate('Hi {name}, {x}', { name: 'Ali' })).toBe('Hi Ali, {x}');
  });
});

describe('roles', () => {
  it('owner can do everything, receptionist cannot touch settings or reports', () => {
    expect(can(staff('owner'), 'audit.view')).toBe(true);
    expect(can(staff('manager'), 'audit.view')).toBe(false);
    expect(can(staff('manager'), 'staff.manage')).toBe(true);
    expect(can(staff('receptionist'), 'settings.edit')).toBe(false);
    expect(can(staff('receptionist'), 'reports.view')).toBe(false);
    expect(can(staff('receptionist'), 'payments.record')).toBe(true);
    expect(can(staff('trainer'), 'members.view')).toBe(false);
    expect(can({ ...staff('owner'), active: false }, 'settings.view')).toBe(false);
  });
  it('managers only manage lower roles in their own branches', () => {
    const m = staff('manager', ['a']);
    expect(assignableRoles(m)).toEqual(['receptionist', 'trainer']);
    expect(canManageStaff(m, staff('receptionist', ['a'], 'r1'))).toBe(true);
    expect(canManageStaff(m, staff('receptionist', ['b'], 'r2'))).toBe(false);
    expect(canManageStaff(m, staff('manager', ['a'], 'm2'))).toBe(false);
    expect(canManageStaff(m, m)).toBe(false);
    expect(inScope(m, 'b')).toBe(false);
    expect(inScope(staff('owner', []), 'b')).toBe(true);
  });
});

describe('forms', () => {
  it('accepts region defaults and rejects bad values', () => {
    for (const r of ['pk', 'in', 'eu', 'other'] as const) expect(settingsSchema.safeParse({ ...defaultSettings(r) }).success).toBe(true);
    const bad = settingsSchema.safeParse({ ...defaultSettings('pk'), currency: 'RS', timeZone: 'Mars/Base', paymentMethods: [] });
    expect(bad.success).toBe(false);
    expect(staffInviteSchema.safeParse({ name: 'A', email: 'not-an-email', role: 'trainer', branchIds: ['main'] }).success).toBe(false);
  });
});

describe('translations', () => {
  it('Urdu and Hindi have every English key and no empty text', () => {
    for (const [lang, dict] of Object.entries(MESSAGES)) {
      expect(Object.keys(dict).sort(), lang).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(dict)) expect(v.trim(), `${lang} ${k}`).not.toBe('');
    }
  });
  it('keeps the same {placeholders} in every language', () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    for (const dict of Object.values(MESSAGES)) for (const k of Object.keys(en) as (keyof typeof en)[]) expect(ph(dict[k]), k).toBe(ph(en[k]));
  });
  it('fills variables', () => {
    expect(translate('en', 'auth.locked', { minutes: 5 })).toBe('Too many tries. Please wait 5 minutes.');
    expect(translate('ur', 'dash.welcome', { name: 'Ali' })).toContain('Ali');
  });
});
