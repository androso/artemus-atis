import React, { useEffect, useRef, useState } from 'react';
import { Download, FileCode2, FileImage, FileText, Minus, Plus, X } from 'lucide-react';
import { requestBackendPdf } from '../utils/exportClient';
import type { ExportOptions, Plan } from '../types/plan';
import {
  downloadBlob,
  exportPlanAsJson,
  exportPlanAsPng,
  renderArchitecturalSheet,
} from '../utils/exportClient';

interface ExportModalProps {
  open: boolean;
  plan: Plan;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ open, plan, onClose }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const [options, setOptions] = useState<ExportOptions>({
    format: 'pdf',
    paperSize: 'A4',
    blackAndWhite: false,
    includeDimensions: true,
    includeLabels: true,
    includeSchedule: true,
    floorId: plan.activeFloorId,
  });
  const [previewZoom, setPreviewZoom] = useState(100);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOptions((prev) => ({ ...prev, floorId: plan.activeFloorId }));
  }, [plan.activeFloorId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setPreviewZoom(100);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Live sheet preview redraw whenever options or plan change
  useEffect(() => {
    if (!open || !previewRef.current) return;
    renderArchitecturalSheet(previewRef.current, plan, options, 1.4);
  }, [open, options, plan]);

  const handleDownload = async () => {
    setDownloading(true);
    setError(null);
    try {
      if (options.format === 'png') {
        await exportPlanAsPng(plan, options);
      } else if (options.format === 'json') {
        exportPlanAsJson(plan);
      } else {
        const pdfBlob = await requestBackendPdf(plan, options);
        const safeName = (plan.name || 'plano').trim().replace(/\s+/g, '_');
        downloadBlob(pdfBlob, `${safeName}.pdf`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo exportar el plano.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="sp-dialog export-dialog"
      aria-labelledby="export-modal-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-header">
        <div>
          <h1 id="export-modal-title" className="dialog-title">
            Exportar plano
          </h1>
          <p className="dialog-subtitle">
            Elige qué incluir: la vista previa muestra exactamente lo que vas a descargar.
          </p>
        </div>
        <button type="button" className="icon-btn-sm" onClick={onClose} aria-label="Cerrar">
          <X size={16} />
        </button>
      </div>

      {error && <p role="alert">{error}</p>}
      <div className="export-layout">
        {/* Left: Live Sheet Preview */}
        <div className="export-preview-pane">
          <div className="export-preview-stage">
            <canvas
              ref={previewRef}
              className="export-sheet-canvas"
              style={{ transform: `scale(${previewZoom / 100})` }}
            />
          </div>
          <div className="export-preview-controls">
            <button
              type="button"
              className="icon-btn-sm"
              onClick={() => setPreviewZoom((z) => Math.max(60, z - 15))}
              aria-label="Alejar vista previa"
            >
              <Minus size={14} />
            </button>
            <span className="mono">{previewZoom}%</span>
            <button
              type="button"
              className="icon-btn-sm"
              onClick={() => setPreviewZoom((z) => Math.min(160, z + 15))}
              aria-label="Acercar vista previa"
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="btn-ghost-xs"
              onClick={() => setPreviewZoom(100)}
            >
              Ajustar
            </button>
          </div>
        </div>

        {/* Right: Format & Sheet Options (exact match to PDF page 11!) */}
        <div className="export-controls-pane">
          <div className="export-section">
            <div className="export-section-label">DESCARGAR COMO</div>
            <div className="export-format-grid">
              <button
                type="button"
                className={`format-card ${options.format === 'png' ? 'active' : ''}`}
                onClick={() => setOptions({ ...options, format: 'png' })}
              >
                <FileImage size={18} />
                <strong>PNG</strong>
                <span>Imagen</span>
              </button>
              <button
                type="button"
                className={`format-card ${options.format === 'pdf' ? 'active' : ''}`}
                onClick={() => setOptions({ ...options, format: 'pdf' })}
              >
                <FileText size={18} />
                <strong>PDF</strong>
                <span>Imprimir</span>
              </button>
              <button
                type="button"
                className={`format-card ${options.format === 'json' ? 'active' : ''}`}
                onClick={() => setOptions({ ...options, format: 'json' })}
              >
                <FileCode2 size={18} />
                <strong>JSON</strong>
                <span>Respaldo</span>
              </button>
            </div>
            <p className="export-hint">
              {options.format === 'pdf'
                ? 'Documento vectorial listo para imprimir a escala.'
                : options.format === 'png'
                ? 'Imagen PNG de alta resolución (2x) lista para compartir.'
                : 'Archivo completo del plano con todas las plantas y muebles.'}
            </p>
          </div>

          <div className="export-section">
            <div className="export-section-label">PLANTAS</div>
            <div className="export-floors-list">
              {plan.floors.map((fl) => (
                <label key={fl.id} className="check-row">
                  <input
                    type="radio"
                    name="export-floor"
                    checked={(options.floorId || plan.activeFloorId) === fl.id}
                    onChange={() => setOptions({ ...options, floorId: fl.id })}
                  />
                  <span>
                    {fl.name}
                    {fl.id === plan.activeFloorId ? ' (actual)' : ''}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="export-section">
            <div className="export-section-label">COMPOSICIÓN</div>
            <select
              className="form-select"
              value={options.paperSize}
              onChange={(e) =>
                setOptions({ ...options, paperSize: e.target.value as 'A4' | 'letter' })
              }
            >
              <option value="A4">A4 · Ajustar a la página</option>
              <option value="letter">Carta (Letter) · Ajustar a la página</option>
            </select>

            <div className="export-checks">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={options.includeDimensions}
                  onChange={(e) =>
                    setOptions({ ...options, includeDimensions: e.target.checked })
                  }
                />
                <span>Incluir cotas de paredes</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={options.includeLabels}
                  onChange={(e) => setOptions({ ...options, includeLabels: e.target.checked })}
                />
                <span>Nombres y áreas de habitaciones</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={options.includeSchedule}
                  onChange={(e) => setOptions({ ...options, includeSchedule: e.target.checked })}
                />
                <span>Lista de elementos (muebles)</span>
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={options.blackAndWhite}
                  onChange={(e) => setOptions({ ...options, blackAndWhite: e.target.checked })}
                />
                <span>Blanco y negro</span>
              </label>
            </div>
          </div>

          <div className="export-cta-wrap">
            <button
              type="button"
              className="btn-navy-primary full-w"
              disabled={downloading}
              onClick={handleDownload}
            >
              <Download size={15} />
              <span>
                {downloading
                  ? 'Generando...'
                  : options.format === 'pdf'
                  ? 'Descargar PDF'
                  : options.format === 'png'
                  ? 'Descargar PNG'
                  : 'Descargar archivo (.json)'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
};
