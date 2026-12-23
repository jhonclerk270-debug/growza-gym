export type RawFields = Record<string, any>;
export interface RawLicence { hold: '' | 'paused' | 'missing'; plan: string; grid: RawFields | null }
export function licenceId(): string;
export function readLicence(fields: RawFields | null): { hold: '' | 'paused' | 'missing'; plan: string };
export function fetchLicence(): Promise<RawLicence | null>;
export function licenceHold(): Promise<'' | 'paused' | 'missing'>;
export function resetLicenceCache(): void;
