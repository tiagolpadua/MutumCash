import { describe, expect, it } from 'vitest';
import {
  REGIONS,
  defaultCurrencyForRegion,
  isRegion,
  regionFromLocale,
} from '@shared/regions';

describe('regions', () => {
  it('is a sorted, unique list of alpha-2 codes', () => {
    expect(REGIONS.length).toBe(249);
    expect(REGIONS.toSorted()).toEqual([...REGIONS]);
    expect(new Set(REGIONS).size).toBe(REGIONS.length);
    for (const code of REGIONS) expect(code).toMatch(/^[A-Z]{2}$/);
  });

  it('isRegion', () => {
    expect(isRegion('BR')).toBe(true);
    expect(isRegion('ZZ')).toBe(false);
    expect(isRegion('br')).toBe(false);
  });

  it('maps regions to default currencies', () => {
    expect(defaultCurrencyForRegion('MX')).toBe('MXN');
    expect(defaultCurrencyForRegion('BR')).toBe('BRL');
    expect(defaultCurrencyForRegion('PT')).toBe('EUR');
    expect(defaultCurrencyForRegion('DE')).toBe('EUR');
    expect(defaultCurrencyForRegion('CN')).toBe('CNY');
    expect(defaultCurrencyForRegion('KW')).toBe('KWD');
    expect(defaultCurrencyForRegion('BG')).toBe('EUR');
    expect(defaultCurrencyForRegion('KY')).toBe('KYD');
    expect(defaultCurrencyForRegion('DM')).toBe('XCD');
    expect(defaultCurrencyForRegion('CW')).toBe('ANG');
    expect(defaultCurrencyForRegion('ZZ')).toBe('USD');
    expect(defaultCurrencyForRegion('AQ')).toBe('USD');
  });

  it('extracts the region from a locale tag', () => {
    expect(regionFromLocale('es-MX')).toBe('MX');
    expect(regionFromLocale('pt-BR')).toBe('BR');
    expect(regionFromLocale('zh-Hans-CN')).toBe('CN');
    expect(regionFromLocale('en_us')).toBe('US');
    expect(regionFromLocale('es-419')).toBeNull();
    expect(regionFromLocale('en')).toBeNull();
  });
});
