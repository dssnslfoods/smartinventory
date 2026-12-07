import { useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import { useImportCustomers } from '@/hooks/useFishMasterV2';
import type { FishCustomer } from '@/hooks/useFishQuery';
import {
  IMPORT_MAX_ROWS, TEMPLATE_HEADERS, importPayload, parseCustomerSheet, templateSheet,
  type ParsedImport,
} from '@/lib/fishCustomerImport';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';

// v56 (flow v2, FR2-0.3) — admin picks an .xlsx, sees every row with what it
// will do (insert / update) or why it is wrong, and confirms only when every
// row is right. fn2_import_customers checks again and saves all or nothing.

const T = th.fish.customerImport;

export function CustomerImportModal({ customers, onClose, onDone }: {
  customers: FishCustomer[];
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const importer = useImportCustomers();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [onlyErrors, setOnlyErrors] = useState(false);

  const counts = useMemo(() => {
    const rows = parsed?.rows ?? [];
    return {
      total: rows.length,
      ins: rows.filter(r => r.action === 'insert').length,
      upd: rows.filter(r => r.action === 'update').length,
      bad: rows.filter(r => r.errors.length > 0).length,
    };
  }, [parsed]);

  const downloadTemplate = async () => {
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet(templateSheet());
    ws['!cols'] = templateSheet()[0].map(() => ({ wch: 18 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'customers');
    XLSX.writeFile(wb, 'customer_import_template.xlsx');
  };

  const readFile = async (file: File) => {
    setFileName(file.name);
    setParsed(null);
    setProblem(null);
    setReading(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const sheet = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: '' });
      const result = parseCustomerSheet(sheet, customers);
      if (result.missing.length > 0) {
        setProblem(`${T.missing} ${result.missing.map(f => TEMPLATE_HEADERS[f]).join(', ')}`);
      } else if (result.rows.length === 0) {
        setProblem(T.noRows);
      } else if (result.rows.length > IMPORT_MAX_ROWS) {
        setProblem(T.tooMany);
      } else {
        setParsed(result);
      }
    } catch {
      setProblem(T.readFailed);
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const confirm = async () => {
    if (!parsed || counts.bad > 0) return;
    setProblem(null);
    try {
      const r = await importer.mutateAsync(importPayload(parsed.rows));
      onDone(T.done(r.inserted, r.updated));
    } catch (e) {
      setProblem(errorMessage(e));
    }
  };

  const shown = (parsed?.rows ?? []).filter(r => !onlyErrors || r.errors.length > 0);

  return (
    <Modal
      title={T.title}
      width="max-w-4xl"
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={confirm} busy={importer.isPending} disabled={!parsed || counts.bad > 0}>
          {T.confirm(counts.total)}
        </PrimaryButton>
      </>}
    >
      <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>{T.intro}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton onClick={downloadTemplate}><Download size={14} />{T.template}</SecondaryButton>
        <SecondaryButton onClick={() => fileRef.current?.click()} disabled={reading}>
          <FileSpreadsheet size={14} />{T.choose}
        </SecondaryButton>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          aria-label={T.choose}
          onChange={e => { const f = e.target.files?.[0]; if (f) void readFile(f); }}
        />
        {fileName && <span className="text-xs truncate max-w-xs" style={{ color: 'var(--text-muted)' }}>{fileName}</span>}
        {reading && <span className="flex items-center gap-1 text-xs" style={{ color: 'var(--text-muted)' }}><Loader2 size={12} className="animate-spin" />{T.reading}</span>}
      </div>

      {problem && (
        <div className="px-3 py-2 rounded-lg text-sm bg-red-50 text-red-700 [.dark_&]:bg-red-900/30 [.dark_&]:text-red-300" role="alert">{problem}</div>
      )}

      {parsed && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium" style={{ color: 'var(--text)' }} data-testid="import-summary">
              {T.summary(counts.total, counts.ins, counts.upd, counts.bad)}
            </p>
            {counts.bad > 0 && (
              <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                <input type="checkbox" checked={onlyErrors} onChange={e => setOnlyErrors(e.target.checked)} className="accent-cyan-600" />
                {T.showOnlyErrors}
              </label>
            )}
          </div>
          {counts.bad > 0 && <p className="text-xs text-red-600">{T.fixFirst}</p>}
          <div className="rounded-lg border overflow-auto max-h-[45vh]" style={{ borderColor: 'var(--border)' }}>
            <table className="w-full text-xs min-w-[720px]">
              <thead className="sticky top-0" style={{ backgroundColor: 'var(--bg-alt)' }}>
                <tr>
                  {[T.colLine, TEMPLATE_HEADERS.sap_code, TEMPLATE_HEADERS.name, TEMPLATE_HEADERS.address, TEMPLATE_HEADERS.phone, `${TEMPLATE_HEADERS.lat}, ${TEMPLATE_HEADERS.lng}`, T.colAction].map(h => (
                    <th key={h} className="px-2.5 py-2 text-left font-semibold whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {shown.map(r => (
                  <tr key={r.line} className={cn(r.errors.length > 0 && 'bg-red-50/60 [.dark_&]:bg-red-900/20')}>
                    <td className="px-2.5 py-1.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>{r.line}</td>
                    <td className="px-2.5 py-1.5 font-mono" style={{ color: 'var(--text)' }}>{r.data.sap_code}</td>
                    <td className="px-2.5 py-1.5" style={{ color: 'var(--text)' }}>{r.data.name}</td>
                    <td className="px-2.5 py-1.5 max-w-[200px] truncate" style={{ color: 'var(--text-muted)' }}>{r.data.address}</td>
                    <td className="px-2.5 py-1.5 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{r.data.phone}</td>
                    <td className="px-2.5 py-1.5 font-mono whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{r.data.lat && `${r.data.lat}, ${r.data.lng}`}</td>
                    <td className="px-2.5 py-1.5">
                      {r.errors.length > 0 ? (
                        <span className="text-red-600">{r.errors.join(' · ')}</span>
                      ) : (
                        <span className={r.action === 'insert' ? 'text-emerald-700 [.dark_&]:text-emerald-300' : 'text-cyan-700 [.dark_&]:text-cyan-300'}>
                          {r.action === 'insert' ? T.actionInsert : T.actionUpdate}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
