import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FilePlus2, X } from 'lucide-react';
import type { PlanType, UnitSystem } from '../types/plan';

interface NewPlanModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: { name: string; planType: PlanType; units: UnitSystem }) => Promise<void>;
}

const UNIT_OPTIONS: readonly { value: UnitSystem; label: string }[] = [
  { value: 'm', label: 'Metros (m)' },
  { value: 'cm', label: 'Centímetros (cm)' },
  { value: 'mm', label: 'Milímetros (mm)' },
  { value: 'ft-in', label: 'Pies y pulgadas (ft-in)' },
  { value: 'ft', label: 'Pies (ft)' },
  { value: 'in', label: 'Pulgadas (in)' },
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'No se pudo crear el plano.';
}

export default function NewPlanModal({ open, onClose, onCreate }: NewPlanModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [planType, setPlanType] = useState<PlanType>('single');
  const [units, setUnits] = useState<UnitSystem>('m');
  const [formError, setFormError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  function updatePlanType(value: string) {
    setPlanType(value === 'project' ? 'project' : 'single');
  }

  function updateUnits(value: string) {
    setUnits(UNIT_OPTIONS.find((unit) => unit.value === value)?.value ?? 'm');
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setName('');
      setPlanType('single');
      setUnits('m');
      setFormError(null);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError('Escribe un nombre para el plano.');
      return;
    }

    setFormError(null);
    setIsCreating(true);
    try {
      await onCreate({ name: cleanName, planType, units });
      onClose();
    } catch (error: unknown) {
      setFormError(errorMessage(error));
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="planos-dialog"
      aria-labelledby="new-plan-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <header className="planos-dialog-header">
        <div>
          <p className="eyebrow">SpacePlanner 2D</p>
          <h2 id="new-plan-title">Nuevo plano</h2>
        </div>
        <button className="button button-quiet" type="button" aria-label="Cerrar" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <form className="planos-dialog-body" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <label className="field" htmlFor="plan-name">
          <span>Nombre del plano</span>
          <input
            id="plan-name"
            autoFocus
            maxLength={120}
            value={name}
            placeholder="Ej.: Apartamento familiar"
            aria-invalid={formError !== null && name.trim() === ''}
            onChange={(event) => {
              setName(event.currentTarget.value);
              setFormError(null);
            }}
          />
        </label>

        <div className="planos-dialog-fields">
          <label className="field" htmlFor="plan-type">
            <span>Tipo de plano</span>
            <select id="plan-type" value={planType} onChange={(event) => updatePlanType(event.currentTarget.value)}>
              <option value="single">Archivo suelto · una planta</option>
              <option value="project">Proyecto · varias plantas</option>
            </select>
          </label>
          <label className="field" htmlFor="plan-units">
            <span>Unidades</span>
            <select id="plan-units" value={units} onChange={(event) => updateUnits(event.currentTarget.value)}>
              {UNIT_OPTIONS.map((unit) => <option value={unit.value} key={unit.value}>{unit.label}</option>)}
            </select>
          </label>
        </div>

        {formError && <p className="auth-error" role="alert">{formError}</p>}
        <footer className="planos-dialog-actions">
          <button className="button button-quiet" type="button" disabled={isCreating} onClick={onClose}>Cancelar</button>
          <button className="button button-primary" type="submit" disabled={isCreating}>
            <FilePlus2 size={15} aria-hidden="true" /> {isCreating ? 'Creando…' : 'Crear y abrir'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
