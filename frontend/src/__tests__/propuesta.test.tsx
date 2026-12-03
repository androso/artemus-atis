import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ArtemusApiError,
  acceptVersionLayout,
  compareVersions,
  conflictosDe,
  downloadArtemusExport,
  editVersionLayout,
  generatePropuesta,
  getPropuesta,
  regeneratePropuesta,
  restoreVersionLayout,
} from '../api/artemusClient';
import { BotonesExportacion, PropuestaBalance, PropuestaPendientes } from '../components/PropuestaPanel';
import { BarraEdicion, HistorialVersiones, TablaComparacion } from '../components/PropuestaVersiones';
import type { ComparacionVersiones, ConflictoEspacial, VersionLayout } from '../types/artemus';
import { formatArea } from '../espacios/validation';
import { formatMetros } from '../propuesta/edicion';
import {
  crearTransformacion,
  espaciosDePlanta,
  etiquetaRecinto,
  formatDiferencia,
  plantasDe,
} from '../propuesta/layout';
import { geometria, propuestaRegistro, proyecto, version, versionObsoleta } from './propuestaFixture';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('exportación técnica', () => {
  it.each([
    ['BORRADOR', true, false, true],
    ['OBSOLETA', true, false, true],
    ['ACEPTADA', false, false, true],
    ['ACEPTADA', true, true, true],
    ['ACEPTADA', true, false, false],
  ] as const)('aplica el estado y los permisos (%s, %s, %s)', (estado, canExport, ocupado, bloqueado) => {
    const markup = renderToStaticMarkup(<BotonesExportacion project={proyecto}
      version={{ ...version, estado }} canExport={canExport} ocupado={ocupado} editando={false} />);
    expect(markup).not.toContain('Exportación técnica');
    expect(markup).toMatch(/Exportar a SpacePlanner 2D.*Exportar PDF.*Exportar DXF \(CAD 1:1\)/);
    expect(markup.match(/<button[^>]*>/g)).toHaveLength(3);
    expect(markup.match(/<button[^>]*disabled/g) ?? []).toHaveLength(bloqueado ? 2 : 0);
  });

  it.each(['pdf', 'dxf'] as const)('descarga el binario %s con el nombre del servidor', async (format) => {
    vi.useFakeTimers();
    const filename = `Casa_Ana_v2.1_20261203.${format}`;
    const fetchMock = vi.fn().mockResolvedValue(new Response(Uint8Array.of(1, 2, 3), {
      headers: { 'Content-Type': `application/${format}`, 'Content-Disposition': `attachment; filename="${filename}"` },
    }));
    const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    const createObjectURL = vi.fn().mockReturnValue('blob:exportacion');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('document', { body: { append: vi.fn() }, createElement: vi.fn().mockReturnValue(link) });
    vi.stubGlobal('window', { setTimeout });
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    await downloadArtemusExport('p-1', format, 'v-2');
    expect(fetchMock).toHaveBeenCalledWith(`/api/proyectos/p-1/exportar/${format}?version_id=v-2`, { credentials: 'include' });
    expect(createObjectURL.mock.calls[0][0].size).toBe(3);
    expect(link).toMatchObject({ href: 'blob:exportacion', download: filename });
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:exportacion');
  });

  it('propaga errores del servidor y rechaza una respuesta exitosa que no sea un adjunto', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ok: false, error: 'Solo propuestas aceptadas.' }, 422))
      .mockResolvedValueOnce(jsonResponse({ ok: true })));
    await expect(downloadArtemusExport('p-1', 'pdf')).rejects.toMatchObject({
      message: 'Solo propuestas aceptadas.', status: 422,
    });
    await expect(downloadArtemusExport('p-1', 'pdf')).rejects.toBeInstanceOf(ArtemusApiError);
  });
});

describe('cliente de propuesta US-05', () => {
  it('consulta y genera con los endpoints del proyecto', async () => {
    const versiones = [version, versionObsoleta];
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        ok: true, propuesta: propuestaRegistro, versiones, version_activa: version, pendientes: [],
      }))
      .mockResolvedValueOnce(jsonResponse({
        ok: true, mensaje: 'Propuesta generada. Se creó la versión v2.0.', propuesta: propuestaRegistro, version, versiones,
      }, 201));
    vi.stubGlobal('fetch', fetchMock);

    const consulta = await getPropuesta('p-1');
    expect(consulta.version_activa?.codigo_version).toBe('v2.0');
    expect(consulta.versiones.map((v) => [v.codigo_version, v.estado, v.es_activa])).toEqual([
      ['v2.0', 'BORRADOR', true],
      ['v1.0', 'OBSOLETA', false],
    ]);
    expect(consulta.version_activa?.geometria).toEqual(geometria);
    await expect(generatePropuesta('p-1')).resolves.toMatchObject({ version: { version_id: 'v-2' } });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/proyectos/p-1/propuesta', {
      method: 'GET', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/proyectos/p-1/propuesta/generar', {
      method: 'POST', credentials: 'include',
    });
  });

  it('expone los pendientes y los datos de sobreocupación que devuelve el servidor', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        ok: false,
        error: 'Faltan requisitos obligatorios antes de generar la propuesta 2D.',
        detalles: { pendientes: ['Agregar al menos un baño.'] },
      }, 400))
      .mockResolvedValueOnce(jsonResponse({
        ok: false,
        error: 'Las áreas solicitadas superan el área construible.',
        detalles: { area_solicitada: 82, area_construible_total: 60, exceso_m2: 22 },
      }, 422)));

    const faltan = await generatePropuesta('p-1').catch((caught: unknown) => caught);
    const excede = await generatePropuesta('p-1').catch((caught: unknown) => caught);

    expect(faltan).toBeInstanceOf(ArtemusApiError);
    expect((faltan as ArtemusApiError).detalles).toEqual({ pendientes: ['Agregar al menos un baño.'] });
    expect((excede as ArtemusApiError).status).toBe(422);
    expect((excede as ArtemusApiError).detalles.exceso_m2).toBe(22);
  });

  it('rechaza una versión con geometría inválida', async () => {
    const invalida = {
      ...version,
      geometria: { ...geometria, espacios: [{ ...geometria.espacios[0], ancho: 0 }] },
    };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true, propuesta: propuestaRegistro, versiones: [invalida], version_activa: invalida, pendientes: [],
    })));

    await expect(getPropuesta('p-1')).rejects.toBeInstanceOf(ArtemusApiError);
  });
});

describe('geometría del lienzo US-05', () => {
  it('ajusta el terreno al lienzo y pone la calle abajo', () => {
    const t = crearTransformacion({ frente: 10, fondo: 20 }, 420, 10);

    expect(t.escala).toBe(40);
    expect(t.ancho).toBe(420);
    expect(t.alto).toBe(820);
    // A 1 m square at the street corner sits at the bottom-left of the plot.
    expect(t.rect(0, 0, 1, 1)).toEqual({ x: 10, y: 10 + 19 * 40, w: 40, h: 40 });
  });

  it('limita la escala por el alto máximo en terrenos profundos', () => {
    const t = crearTransformacion({ frente: 10, fondo: 100 }, 420, 10, 520);

    expect(t.escala).toBe(5);
    expect(t.alto).toBe(520);
  });

  it('separa los espacios por planta y muestra todas las plantas', () => {
    expect(plantasDe(geometria)).toEqual([1, 2]);
    expect(plantasDe({ numero_plantas: 3 })).toEqual([1, 2, 3]);
    expect(espaciosDePlanta(geometria, 2).map((e) => e.nombre)).toEqual(['Dormitorio Principal']);
  });

  it('elige una etiqueta que quepa en el recinto', () => {
    const medir = (texto: string, tamano: number) => texto.length * tamano * 0.6;

    expect(etiquetaRecinto('Sala', 18, { w: 160, h: 120 }, medir)).toEqual({
      lineas: ['Sala', `${formatArea(18)} m²`], tamano: 12,
    });
    expect(etiquetaRecinto('Dormitorio Secundario 2', 12, { w: 100, h: 80 }, medir)?.lineas).toEqual([
      'Dormitorio', 'Secundario 2', `${formatArea(12)} m²`,
    ]);
    const recortada = etiquetaRecinto('Dormitorio Principal', 16, { w: 70, h: 44 }, medir);
    expect(recortada?.lineas[0]).toMatch(/…$/);
    expect(etiquetaRecinto('Baño', 5, { w: 60, h: 18 }, medir)?.lineas).toEqual([`${formatArea(5)} m²`]);
    expect(etiquetaRecinto('Baño', 5, { w: 12, h: 12 }, medir)).toBeNull();
  });

  it('formatea la diferencia con signo', () => {
    expect(formatDiferencia(1.5)).toBe(`+${formatArea(1.5)}`);
    expect(formatDiferencia(-2.25)).toBe(`−${formatArea(2.25)}`);
    expect(formatDiferencia(0.001)).toBe('0');
  });
});

describe('panel de propuesta US-05', () => {
  it('lista los pendientes y no muestra nada si no hay', () => {
    const markup = renderToStaticMarkup(
      <PropuestaPendientes pendientes={['Registrar el terreno del proyecto.']} />,
    );

    expect(markup).toContain('Registrar el terreno del proyecto.');
    expect(markup).toContain('role="alert"');
    expect(renderToStaticMarkup(<PropuestaPendientes pendientes={[]} />)).toBe('');
  });

  it('compara el área solicitada con la obtenida por recinto', () => {
    const markup = renderToStaticMarkup(<PropuestaBalance version={version} />);

    expect(markup).toContain('Balance dimensional (Solicitado vs. Obtenido)');
    expect(markup).toContain('Dormitorio Principal');
    expect(markup).toContain('Planta 2');
    expect(markup).toContain(formatArea(15.52));
    expect(markup).toContain(`−${formatArea(0.48)}`);
    expect(markup).toContain('balance-negative');
    expect(markup).toContain(formatArea(geometria.balance_areas.total_circulacion));
    expect(markup).toContain(formatArea(geometria.balance_areas.total_construida));
  });
});

const editada: VersionLayout = {
  ...version,
  version_id: 'v-3',
  numero: 3,
  codigo_version: 'v2.1',
  geometria: { ...geometria, editado_manualmente: true, version_origen: 'v2.0' },
};

const comparacion: ComparacionVersiones = {
  version_1: { version_id: 'v-2', codigo_version: 'v2.0', area_obtenida: 39.52 },
  version_2: { version_id: 'v-3', codigo_version: 'v2.1', area_obtenida: 38.62 },
  diferencia_area_total: -0.9,
  recintos_modificados: 1,
  resumen: 'v2.1 frente a v2.0: 1 de 3 recintos cambian (Sala 12.00 m² → 11.10 m², se movió 0.15 m).',
  cambios: [
    { id: 'r-sala-1', nombre: 'Sala', planta: 1, area_v1: 12, area_v2: 11.1, delta_area: -0.9, desplazamiento_m: 0.15 },
    { id: 'r-cocina-1', nombre: 'Cocina', planta: 1, area_v1: 12, area_v2: 12, delta_area: 0, desplazamiento_m: 0 },
    { id: 'r-dorm-1', nombre: 'Dormitorio Principal', planta: 2, area_v1: 15.52, area_v2: null, delta_area: -15.52, desplazamiento_m: null },
  ],
};

describe('aceptación de propuesta US-07', () => {
  it('envía la confirmación explícita y devuelve el nuevo estado del proyecto', async () => {
    const aceptada = { ...version, estado: 'ACEPTADA' };
    const estado = 'ACEPTADA_PENDIENTE_REVISION';
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true, mensaje: 'Aceptada', propuesta: { ...propuestaRegistro, estado },
      version: aceptada, versiones: [aceptada], estado_proyecto: estado,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const resultado = await acceptVersionLayout('p-1', 'v-2', true);

    expect(resultado.estado_proyecto).toBe(estado);
    expect(resultado.version.estado).toBe('ACEPTADA');
    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos/p-1/versiones/v-2/aceptar', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmado: true }),
    });
  });

  it('solo ofrece aceptar borradores en un historial editable', () => {
    const props = {
      versiones: [version, versionObsoleta], seleccionadaId: version.version_id, ocupado: false,
      onAbrir: vi.fn(), onRestaurar: vi.fn(), onAceptar: vi.fn(),
    };
    const editable = renderToStaticMarkup(<HistorialVersiones {...props} readOnly={false} />);
    const soloLectura = renderToStaticMarkup(<HistorialVersiones {...props} readOnly />);
    expect(editable).toContain('aria-label="Aceptar propuesta v2.0"');
    expect(editable).not.toContain('aria-label="Aceptar propuesta v1.0"');
    expect(soloLectura).not.toContain('Aceptar propuesta');
  });

  it('permite restaurar una copia sin ofrecer una segunda aceptación', () => {
    const aceptada: VersionLayout = { ...versionObsoleta, estado: 'ACEPTADA', es_activa: true };
    const html = renderToStaticMarkup(<HistorialVersiones
      versiones={[version, aceptada]} seleccionadaId={aceptada.version_id}
      readOnly={false} ocupado={false} onAbrir={vi.fn()} onRestaurar={vi.fn()} onAceptar={vi.fn()}
    />);
    expect(html).toContain('aria-label="Restaurar v1.0 como versión de trabajo"');
    expect(html).not.toContain('aria-label="Aceptar propuesta');
  });
});

describe('cliente de edición y versiones US-06', () => {
  it('regenera, edita, restaura y compara con los endpoints del contrato', async () => {
    const resultado = { ok: true, mensaje: 'ok', propuesta: propuestaRegistro, version: editada, versiones: [editada, version] };
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(resultado, 201))
      .mockResolvedValueOnce(jsonResponse(resultado, 201))
      .mockResolvedValueOnce(jsonResponse(resultado, 201))
      .mockResolvedValueOnce(jsonResponse({ ok: true, comparacion }));
    vi.stubGlobal('fetch', fetchMock);
    const cambio = { id: 'r-sala-1', planta: 1, x: 1, y: 1, ancho: 2.7, alto: 4 };

    await regeneratePropuesta('p-1');
    const edicion = await editVersionLayout('p-1', 'v-2', [cambio]);
    await restoreVersionLayout('p-1', 'v-1');
    const resultadoComparacion = await compareVersions('p-1', 'v-2', 'v-3');

    expect(edicion.version.geometria).toMatchObject({ editado_manualmente: true, version_origen: 'v2.0' });
    expect(resultadoComparacion).toEqual(comparacion);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/proyectos/p-1/propuesta/regenerar', {
      method: 'POST', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/proyectos/p-1/versiones/v-2/editar', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ espacios: [cambio] }),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/proyectos/p-1/versiones/v-1/restaurar', {
      method: 'POST', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/api/proyectos/p-1/propuesta/comparar?v1=v-2&v2=v-3', {
      method: 'GET', credentials: 'include',
    });
  });

  it('lee los conflictos de una edición rechazada', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: false,
      error: 'La edición no se guardó: corrija los recintos marcados en rojo.',
      detalles: {
        conflictos: [
          { tipo: 'SOLAPE', espacio_id: 'r-sala-1', otro_espacio_id: 'r-cocina-1', mensaje: 'Colisión entre Sala y Cocina.' },
          { tipo: 'SIN_ACCESO', espacio_id: 'r-cocina-1', nombre: 'Cocina', mensaje: "'Cocina' no tiene acceso." },
          { tipo: 'DESCONOCIDO', mensaje: 'se ignora' },
        ],
      },
    }, 422)));

    const error = await editVersionLayout('p-1', 'v-2', []).catch((caught: unknown) => caught);

    expect((error as ArtemusApiError).status).toBe(422);
    expect(conflictosDe(error)).toEqual([
      { tipo: 'SOLAPE', espacio_id: 'r-sala-1', otro_espacio_id: 'r-cocina-1', mensaje: 'Colisión entre Sala y Cocina.' },
      { tipo: 'SIN_ACCESO', espacio_id: 'r-cocina-1', nombre: 'Cocina', mensaje: "'Cocina' no tiene acceso." },
    ]);
    expect(conflictosDe(new Error('otro'))).toEqual([]);
  });
});

describe('panel de edición y versiones US-06', () => {
  const [sala, cocina] = geometria.espacios;
  const props = {
    codigoBase: 'v2.0',
    recintos: [sala, cocina],
    seleccionado: sala,
    cambios: 1,
    guardando: false,
    onSeleccionar: () => undefined,
    onMedida: () => undefined,
    onGuardar: () => undefined,
    onDescartar: () => undefined,
  };

  it('con conflictos, la barra se pone roja, los lista y bloquea el guardado', () => {
    const conflictos: ConflictoEspacial[] = [
      { tipo: 'SOLAPE', espacio_id: sala.id, otro_espacio_id: cocina.id, mensaje: "Colisión entre 'Sala' y 'Cocina' en planta 1." },
    ];

    const markup = renderToStaticMarkup(<BarraEdicion {...props} conflictos={conflictos} />);

    expect(markup).toContain('edicion-barra-error');
    expect(markup).toContain('role="alert"');
    expect(markup).toContain('corrija los recintos marcados en rojo');
    expect(markup).toContain('Colisión entre &#x27;Sala&#x27; y &#x27;Cocina&#x27; en planta 1.');
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>.*Guardar como nueva versión/);
  });

  it('sin conflictos permite guardar y muestra las medidas del recinto', () => {
    const markup = renderToStaticMarkup(<BarraEdicion {...props} conflictos={[]} />);

    expect(markup).not.toContain('edicion-barra-error');
    expect(markup).toContain('Editando a partir de v2.0');
    expect(markup).toContain('1 recinto modificado, sin conflictos visibles.');
    expect(markup).not.toMatch(/<button[^>]*disabled=""[^>]*>.*Guardar como nueva versión/);
    expect(markup).toContain('id="edicion-ancho"');
    expect(markup).toContain(`${formatArea(12)} m²`);
  });

  it('sin cambios no deja guardar', () => {
    const markup = renderToStaticMarkup(<BarraEdicion {...props} cambios={0} conflictos={[]} />);

    expect(markup).toContain('Sin cambios todavía.');
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>.*Guardar como nueva versión/);
  });

  it('el historial muestra todas las versiones con su origen y solo restaura las que no son de trabajo', () => {
    const markup = renderToStaticMarkup(
      <HistorialVersiones
        versiones={[editada, { ...version, es_activa: false, estado: 'OBSOLETA' }, versionObsoleta]}
        seleccionadaId="v-3"
        readOnly={false}
        ocupado={false}
        onAbrir={() => undefined}
        onRestaurar={() => undefined}
      />,
    );

    expect(markup).toContain('Historial inmutable de versiones');
    expect(markup).toContain('Editada de v2.0');
    expect(markup).toContain('Generada');
    expect(markup.match(/Abrir 2D/g)).toHaveLength(3);
    expect(markup).not.toContain('Restaurar v2.1');
    expect(markup).toContain('Restaurar v2.0 como versión de trabajo');
    expect(markup).toContain('Restaurar v1.0 como versión de trabajo');
  });

  it('el historial de un arquitecto no ofrece restaurar', () => {
    const markup = renderToStaticMarkup(
      <HistorialVersiones
        versiones={[version, versionObsoleta]}
        seleccionadaId="v-2"
        readOnly
        ocupado={false}
        onAbrir={() => undefined}
        onRestaurar={() => undefined}
      />,
    );

    expect(markup).not.toContain('Restaurar');
  });

  it('la tabla del comparador muestra áreas, diferencias y desplazamientos', () => {
    const markup = renderToStaticMarkup(<TablaComparacion comparacion={comparacion} />);

    expect(markup).toContain(comparacion.resumen);
    expect(markup).toContain('v2.0 (m²)');
    expect(markup).toContain('v2.1 (m²)');
    expect(markup).toContain(`−${formatArea(0.9)}`);
    expect(markup).toContain(`<td>${formatMetros(0.15)}</td>`);
    expect(markup).toContain('—'); // the bedroom is missing from v2.1
    expect(markup.match(/comparador-modificado/g)).toHaveLength(2);
  });
});
