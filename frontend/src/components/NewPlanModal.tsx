import React, { useEffect, useRef, useState } from 'react';
import { FileText, Layers, X } from 'lucide-react';
import type { PlanType, UnitSystem } from '../types/plan';
import { UNIT_LABELS } from '../utils/units';

interface NewPlanModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: { name: string; planType: PlanType; units: UnitSystem }) => void;
}

export const NewPlanModal: React.FC<NewPlanModalProps> = ({ open, onClose, onCreate }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [planType, setPlanType] = useState<PlanType>('single');
  const [units, setUnits] = useState<UnitSystem>('ft-in');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setName('');
      setPlanType('single');
      setUnits('ft-in');
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreate({
      name: name.trim() || 'Mi nuevo plano',
      planType,
      units,
    });
  };

  return (
    <dialog
      ref={dialogRef}
      className="sp-dialog new-plan-dialog"
      aria-labelledby="new-plan-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-header">
        <h1 id="new-plan-title" className="dialog-title">
          Nuevo plano
        </h1>
        <button
          type="button"
          className="icon-btn-sm"
          onClick={onClose}
          aria-label="Cerrar"
        >
          <X size={16} />
        </button>
      </div>

      <form className="dialog-body" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor="new-plan-name" className="form-label">
            Nombre
          </label>
          <input
            id="new-plan-name"
            type="text"
            className="form-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Mi casa"
          />
        </div>

        <div className="form-field">
          <span className="form-label">Tipo</span>
          <div className="plan-type-grid">
            <button
              type="button"
              className={`plan-type-card ${planType === 'project' ? 'active' : ''}`}
              onClick={() => setPlanType('project')}
            >
              <Layers size={18} />
              <strong>Proyecto</strong>
              <span>Varias plantas</span>
            </button>
            <button
              type="button"
              className={`plan-type-card ${planType === 'single' ? 'active' : ''}`}
              onClick={() => setPlanType('single')}
            >
              <FileText size={18} />
              <strong>Archivo suelto</strong>
              <span>Un solo nivel</span>
            </button>
          </div>
        </div>

        <div className="form-field">
          <label htmlFor="new-plan-units" className="form-label">
            Unidades
          </label>
          <select
            id="new-plan-units"
            className="form-select"
            value={units}
            onChange={(e) => setUnits(e.target.value as UnitSystem)}
          >
            {(Object.keys(UNIT_LABELS) as UnitSystem[]).map((u) => (
              <option key={u} value={u}>
                {UNIT_LABELS[u].full}
              </option>
            ))}
          </select>
          <p className="form-hint">
            Se guarda con el plano. Puedes cambiar las unidades más adelante en el editor.
          </p>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn-ghost-sm" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn-blue-primary">
            Crear y abrir
          </button>
        </div>
      </form>
    </dialog>
  );
};
