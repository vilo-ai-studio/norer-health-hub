import { describe, expect, it } from 'vitest';
import { menuSaveErrorToast } from './menuSaveError';

const requestId = 'dd7fd805-c6b3-4d22-9e29-c35338711dfa';

describe('menuSaveErrorToast', () => {
  it('muestra una referencia y una explicación segura sin copiar errores clínicos', () => {
    const toast = menuSaveErrorToast({ response: { status: 500, data: {
      requestId, error: 'Datos privados del paciente',
    } } });
    expect(toast.description).toContain(requestId);
    expect(toast.description).not.toContain('Datos privados');
    expect(toast.description).toContain('revisa el plan');
  });
  it.each([401, 403, 404, 409, 413, 429])('explica el rechazo HTTP %s', (status) => {
    const toast = menuSaveErrorToast({ response: { status, data: { requestId } } });
    expect(toast.description).toContain(requestId);
    expect(toast.description).not.toContain('El servidor no pudo completar');
  });
  it.each(['ECONNABORTED', 'ETIMEDOUT', 'ERR_NETWORK'])('no afirma pérdida de datos ante %s', (code) => {
    const toast = menuSaveErrorToast({ code });
    expect(toast.description).toContain('revisa si el menú quedó guardado');
    expect(toast.description).toContain('Reporta la hora');
  });
  it('no muestra una referencia arbitraria ni contenido del error', () => {
    const toast = menuSaveErrorToast({ response: { status: 400, data: { requestId: 'dato privado' } } });
    expect(toast.description).not.toContain('dato privado');
    expect(toast.description).toContain('Revisa los datos');
  });
});
