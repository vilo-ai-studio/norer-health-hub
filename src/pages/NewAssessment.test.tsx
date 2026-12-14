import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import api from '@/lib/api';
import NewAssessment from './NewAssessment';

vi.mock('@/lib/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/CalcomScheduling', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test('guarda el objetivo de cada consulta y precarga el último al crear otra', async () => {
  const patientPath = '/api/pacientes/local-test';
  const assessmentsPath = `${patientPath}/valoraciones`;
  const assessments = [
    { id: 'reciente', fecha: '2026-12-14', numeroValoracion: 3, objetivo: 'Seguimiento nutricional' },
    { id: 'anterior', fecha: '2026-10-19', numeroValoracion: 2, objetivo: 'Composición corporal' },
    { id: 'legacy', fecha: '2026-07-27', numeroValoracion: 1, objetivo: null },
  ];
  vi.mocked(api.get).mockImplementation(async url => {
    const data = url === patientPath
      ? {
          id: 'local-test', nombre: 'Paciente ficticio', mostrarBioimpedancia: false,
          ejercicio: { objetivo: 'Objetivo del expediente' },
          valoraciones: assessments,
        }
      : assessments.find(item => url === `${assessmentsPath}/${item.id}`) ?? null;
    return { data: { data } };
  });
  vi.mocked(api.put).mockImplementation(async (url, data) => {
    const edited = assessments.find(item => url === `${assessmentsPath}/${item.id}`);
    if (edited) edited.objetivo = data.objetivo;
    return { data: { data: edited } };
  });
  vi.mocked(api.post).mockResolvedValue({ data: { data: { id: 'nueva' } } });

  const openObjective = async (pathname: string, value: string) => {
    cleanup();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={[pathname]}>
          <Routes>
            <Route path="/pacientes/:id/valoraciones/:valoracionId/editar" element={<NewAssessment />} />
            <Route path="/pacientes/:id/valoracion/nueva" element={<NewAssessment />} />
            <Route path="/dashboard" element={<div>Guardado</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Dinámica Deportiva' }));
    const input = screen.getByRole('textbox', { name: 'Objetivo de esta consulta' });
    await waitFor(() => expect(input).toHaveValue(value));
    return input;
  };
  const save = () => fireEvent.click(screen.getByRole('button', { name: /^Guardar\s+→$/ }));

  const current = await openObjective('/pacientes/local-test/valoraciones/reciente/editar', 'Seguimiento nutricional');
  fireEvent.change(current, { target: { value: 'Embarazo' } });
  save();
  await screen.findByText('Guardado');
  expect(api.put).toHaveBeenCalledWith(`${assessmentsPath}/reciente`, expect.objectContaining({ objetivo: 'Embarazo' }));
  const recordUpdate = vi.mocked(api.put).mock.calls.find(([url]) => url === patientPath);
  expect(recordUpdate?.[1].ejercicio).toBeDefined();
  expect(recordUpdate?.[1].ejercicio).not.toHaveProperty('objetivo');

  await openObjective('/pacientes/local-test/valoraciones/anterior/editar', 'Composición corporal');
  await openObjective('/pacientes/local-test/valoraciones/legacy/editar', '');
  const next = await openObjective('/pacientes/local-test/valoracion/nueva', 'Embarazo');
  fireEvent.change(next, { target: { value: 'Seguimiento' } });
  save();
  await screen.findByText('Guardado');
  expect(api.post).toHaveBeenCalledWith(assessmentsPath, expect.objectContaining({ objetivo: 'Seguimiento' }));
  expect(assessments.map(item => item.objetivo)).toEqual(['Embarazo', 'Composición corporal', null]);
}, 12_000);
