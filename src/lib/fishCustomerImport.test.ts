import { describe, expect, it } from 'vitest';
import { parseCustomerSheet, importPayload, templateSheet } from './fishCustomerImport';
import { th } from '@/i18n/th';

const T = th.fish.customerImport;

describe('parseCustomerSheet', () => {
  it('reads the template headers and keeps numbers as text', () => {
    const sheet = [
      ...templateSheet(),
      [100001, 'ร้าน เอ', 'สีลม', 'คุณเอ', '0810000001', 13.7286, 100.534],
    ];
    const r = parseCustomerSheet(sheet);
    expect(r.missing).toEqual([]);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      line: 2, action: 'insert', errors: [],
      data: { sap_code: '100001', name: 'ร้าน เอ', lat: '13.7286', lng: '100.534' },
    });
  });

  it('accepts English headers in any order and optional columns left out', () => {
    const r = parseCustomerSheet([[' Name ', 'SAP_Code'], ['B', 'X1']]);
    expect(r.rows[0].data).toEqual({ sap_code: 'X1', name: 'B', address: '', contact_name: '', phone: '', lat: '', lng: '' });
  });

  it('reports missing required columns and parses nothing', () => {
    const r = parseCustomerSheet([['ชื่อลูกค้า', 'ที่อยู่'], ['A', 'B']]);
    expect(r.missing).toEqual(['sap_code']);
    expect(r.rows).toEqual([]);
  });

  it('skips blank lines but keeps sheet line numbers', () => {
    const r = parseCustomerSheet([templateSheet()[0], ['', '', ''], ['S2', 'two']]);
    expect(r.rows.map(x => x.line)).toEqual([3]);
  });

  it('flags each bad row with its reasons', () => {
    const r = parseCustomerSheet([
      ['รหัส SAP', 'ชื่อลูกค้า', 'ละติจูด', 'ลองจิจูด'],
      ['', 'no code', '', ''],
      ['A', '', '', ''],
      ['B', 'half', '13.7', ''],
      ['C', 'text', '13.7', 'east'],
      ['D', 'far', '95', '100'],
      ['A', 'again', '', ''],
      ['X'.repeat(51), 'long', '', ''],
    ]);
    expect(r.rows.map(x => x.errors)).toEqual([
      [T.errSap],
      [T.errName],
      [T.errPointHalf],
      [T.errPointNumber],
      [T.errPointRange],
      [T.errSapRepeated],
      [T.errSapLong],
    ]);
    expect(r.rows.every(x => x.action === null)).toBe(true);
  });

  it('matches existing customers the way the server does', () => {
    const existing = [
      { code: 'C1',     sap_code: '100001' },
      { code: '200001', sap_code: null },
      { code: '300001', sap_code: '999' },
    ];
    const r = parseCustomerSheet([
      ['sap', 'name'],
      ['100001', 'by SAP code'],
      ['200001', 'adopts a v1 code'],
      ['300001', 'code held by another SAP code'],
      ['400001', 'new'],
    ], existing);
    expect(r.rows.map(x => x.action)).toEqual(['update', 'update', null, 'insert']);
    expect(r.rows[2].errors).toEqual([T.errCodeTaken]);
  });

  it('builds the RPC payload from the parsed rows', () => {
    const r = parseCustomerSheet([['sap', 'name'], ['1', 'a']]);
    expect(importPayload(r.rows)).toEqual([{ sap_code: '1', name: 'a', address: '', contact_name: '', phone: '', lat: '', lng: '' }]);
  });
});
