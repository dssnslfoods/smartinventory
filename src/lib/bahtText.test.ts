import { describe, it, expect } from 'vitest';
import { bahtText } from './bahtText';

describe('bahtText', () => {
  it('writes baht and satang', () => {
    expect(bahtText(892.24)).toBe('แปดร้อยเก้าสิบสองบาทยี่สิบสี่สตางค์');
    expect(bahtText(913.78)).toBe('เก้าร้อยสิบสามบาทเจ็ดสิบแปดสตางค์');
  });
  it('says ถ้วน for whole baht', () => {
    expect(bahtText(100)).toBe('หนึ่งร้อยบาทถ้วน');
    expect(bahtText(0)).toBe('ศูนย์บาทถ้วน');
  });
  it('uses เอ็ด, สิบ and ยี่สิบ', () => {
    expect(bahtText(11)).toBe('สิบเอ็ดบาทถ้วน');
    expect(bahtText(21)).toBe('ยี่สิบเอ็ดบาทถ้วน');
    expect(bahtText(101)).toBe('หนึ่งร้อยเอ็ดบาทถ้วน');
    expect(bahtText(1)).toBe('หนึ่งบาทถ้วน');
    expect(bahtText(10)).toBe('สิบบาทถ้วน');
  });
  it('handles millions', () => {
    expect(bahtText(1_000_000)).toBe('หนึ่งล้านบาทถ้วน');
    expect(bahtText(2_500_001.5)).toBe('สองล้านห้าแสนเอ็ดบาทห้าสิบสตางค์');
    expect(bahtText(11_000_000)).toBe('สิบเอ็ดล้านบาทถ้วน');
  });
  it('satang only', () => {
    expect(bahtText(0.25)).toBe('ยี่สิบห้าสตางค์');
  });
  it('rounds to satang', () => {
    expect(bahtText(1.005 + 0.0001)).toBe('หนึ่งบาทหนึ่งสตางค์');
  });
});
