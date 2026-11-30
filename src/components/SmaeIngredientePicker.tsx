import { useState, useEffect, useRef, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, X, Check, Plus } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/components/ui/use-toast';
import type { Ingrediente, EquivalenciaItem } from '@/types';
import { normalizeGroup, SMAE_GROUP_LABELS } from '@/lib/smaeGroups';
import { normalizeSmaeUnit } from '@/lib/smaeUnits';
import { queryKeys } from '@/lib/queryKeys';
import { amountPerBaseEquivalent, buildScaledCatalogEquivalences } from '@/lib/smaeCatalogScaling';

// ─── Label legible por grupo SMAE ─────────────────────────────────────────────
const GRUPO_LABELS: Record<string, string> = {
  verduras: 'Verduras',
  frutas: 'Frutas',
  cerealSinGr: 'Cereal s/grasa',
  cerealConGr: 'Cereal c/grasa',
  leguminosas: 'Leguminosas',
  aoaMuyBajo: 'AOA Muy Bajo',
  aoaBajo: 'AOA Bajo',
  aoaModerado: 'AOA Moderado',
  aoaAlto: 'AOA Alto',
  lecheDesc: 'Leche Descrem.',
  lecheSemi: 'Leche Semi',
  lecheEntera: 'Leche Entera',
  lecheAz: 'Leche Azucarada',
  grasaSinProt: 'Grasa s/prot',
  grasaConProt: 'Grasa c/prot',
  azSinGr: 'Azúcar s/grasa',
  azConGr: 'Azúcar c/grasa',
};

const GRUPO_COLORS: Record<string, string> = {
  verduras: '#22c55e', frutas: '#f59e0b',
  cerealSinGr: '#a78bfa', cerealConGr: '#7c3aed',
  leguminosas: '#84cc16',
  aoaMuyBajo: '#38bdf8', aoaBajo: '#0ea5e9', aoaModerado: '#0284c7', aoaAlto: '#0369a1',
  lecheDesc: '#f472b6', lecheSemi: '#e879f9', lecheEntera: '#d946ef', lecheAz: '#c026d3',
  grasaSinProt: '#fb923c', grasaConProt: '#ef4444',
  azSinGr: '#fbbf24', azConGr: '#d97706',
};

// 'GR' es el código histórico para "unidad ancla en gramos" (la inmensa mayoría del catálogo).
// Alimentos con otra unidad base (ml, pz, serv...) usan ese código en mayúsculas como su propio
// "ancla" — así toda la lógica de auto-conversión gramos↔eq sigue funcionando igual, solo que
// comparada contra la unidad ancla real del alimento en vez de 'GR' fijo.
const unidadBaseToCode = (base?: string): string => normalizeSmaeUnit(base || 'g');

interface SmaeAlimento {
  id: string;
  nombre: string;
  grupo: string;
  equivalentesBase?: number; // cuántos eq del grupo base vale la porción (default 1)
  pesoGramos: number;       // valor ancla (gramos o cualquier unidad base)
  unidadBase?: string;      // ej. 'g', 'botellita', 'paquete'
  porcionCasera?: string;
  cantidadPorcion?: number;
  unidadPorcion?: string;
  equivalencias?: { grupo: string; cantidad: number | string }[]; // Multi-grupo
}

interface Props {
  ingrediente: Ingrediente;
  index: number;
  gapByGroup?: Record<string, number>;
  onUpdate: (updated: Partial<Ingrediente>) => void;
  onRemove: () => void;
  /** Si es true, oculta el botón de guardar en catálogo SMAE.
   *  Usar cuando el picker se renderiza desde CreateEditPlan (menú de paciente)
   *  para evitar creaciones accidentales en el catálogo global. */
  readonlyCatalog?: boolean;
}

const loadSmae = async ({ signal }: { signal: AbortSignal }): Promise<SmaeAlimento[]> => {
  const { data } = await api.get('/api/alimentos-smae', { signal });
  return data?.data || data || [];
};

const normalizeSearch = (name: string) =>
  name.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const decimalNumber = (value: string | number | undefined) =>
  Number(String(value ?? '').trim().replace(',', '.'));

export const SmaeIngredientePicker = ({ ingrediente: ing, gapByGroup, onUpdate, onRemove, readonlyCatalog = true }: Props) => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: alimentos, isFetching: isFetchingSmae, isError: isSmaeError, refetch: refetchSmae } = useQuery({
    queryKey: queryKeys.alimentosSmae,
    queryFn: loadSmae,
  });
  const [query, setQuery] = useState(ing.descripcion || '');
  const [showDropdown, setShowDropdown] = useState(false);
  const [isFreeText, setIsFreeText] = useState(false);
  const searchText = normalizeSearch(query);
  const results = useMemo(() => {
    if (!showDropdown || searchText.length < 2 || !alimentos) return [];
    const matches = alimentos.filter(food => normalizeSearch(food.nombre).includes(searchText));
    const exact = matches.findIndex(food => normalizeSearch(food.nombre) === searchText);
    if (exact > 0) matches.unshift(...matches.splice(exact, 1));
    return matches.slice(0, 12);
  }, [alimentos, searchText, showDropdown]);

  const [cantidad, setCantidad] = useState<string>(ing.cantidad?.toString() || '');
  const [unidad, setUnidad] = useState(normalizeSmaeUnit(ing.unidad || 'GR'));
  const [decimalDraft, setDecimalDraft] = useState<{ field: 'cantidad' | number; value: string } | null>(null);

  const food = useMemo(() => {
    if (!ing.descripcion || isFreeText) return undefined;
    return ing.alimentoSmaeId
      ? alimentos?.find(a => a.id === ing.alimentoSmaeId)
      : alimentos?.find(a => normalizeSearch(a.nombre) === normalizeSearch(ing.descripcion));
  }, [alimentos, ing.alimentoSmaeId, ing.descripcion, isFreeText]);
  const smaeUnidadBase = food?.unidadBase || 'g';
  const anchorUnit = unidadBaseToCode(smaeUnidadBase);
  const smaeGrPorEq = ing.smaeGrPorEq || amountPerBaseEquivalent(food?.pesoGramos, food?.equivalentesBase);
  const smaeUnidadPorcion = normalizeSmaeUnit(food?.unidadPorcion);
  const smaePiezasPorEq = smaeUnidadPorcion ? amountPerBaseEquivalent(food?.cantidadPorcion, food?.equivalentesBase) : 0;

  // A saved portion is an explicit relation in its own unit, even without a catalog match.
  const savedPortion = useRef({
    description: ing.descripcion,
    unit: normalizeSmaeUnit(ing.unidad || 'GR'),
    perEq: decimalNumber(ing.equivalencias?.[0]?.cantidad ?? ing.eqCantidad) > 0
      ? amountPerBaseEquivalent(ing.cantidad, ing.equivalencias?.[0]?.cantidad ?? ing.eqCantidad) : 0,
  });
  const portionPerEq =
    unidad === anchorUnit && smaeGrPorEq > 0 ? smaeGrPorEq
      : unidad === smaeUnidadPorcion && smaePiezasPorEq > 0 ? smaePiezasPorEq
        : !food && !isFreeText && ing.descripcion === savedPortion.current.description && unidad === savedPortion.current.unit
          ? savedPortion.current.perEq : 0;

  // ─── Multi-equivalencias ───────────────────────────────────────────────────
  const initEquivs = (): EquivalenciaItem[] => {
    // Filtramos equivalencias vacías (sin grupo) que se pudieron haber guardado
    // cuando el usuario escribió un alimento libre sin seleccionar del catálogo SMAE.
    const validEquivs = (ing.equivalencias || []).filter(
      (e) => e.grupo && String(e.grupo).trim() !== ''
    );
    if (validEquivs.length > 0) return validEquivs;
    if (ing.eqCantidad !== undefined && ing.eqGrupo && ing.eqGrupo.trim() !== '') {
      return [{ cantidad: ing.eqCantidad, grupo: ing.eqGrupo }];
    }
    return [{ cantidad: '', grupo: '' }];
  };
  const [equivalencias, setEquivalencias] = useState<EquivalenciaItem[]>(initEquivs);

  // ─── Combobox state for grupo equivalencia inputs ──────────────────────────
  const [focusedEquivIdx, setFocusedEquivIdx] = useState<number | null>(null);
  const [grupoInputValues, setGrupoInputValues] = useState<Record<number, string>>({});
  const equivRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Close grupo dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (focusedEquivIdx !== null) {
        const ref = equivRefs.current[focusedEquivIdx];
        if (ref && !ref.contains(e.target as Node)) {
          setFocusedEquivIdx(null);
        }
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [focusedEquivIdx]);

  // ─── Quick Modal ───────────────────────────────────────────────────────────
  const [showQuickModal, setShowQuickModal] = useState(false);
  const [quickGrupo, setQuickGrupo] = useState('verduras');
  const [quickGramos, setQuickGramos] = useState('');
  const [quickPorcion, setQuickPorcion] = useState('');
  const [isSavingQuick, setIsSavingQuick] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const editingEquivalences = useRef<EquivalenciaItem[] | null>(null);

  // ─── Cerrar dropdown al hacer clic afuera ─────────────────────────────────
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // ─── Sincronizar con props cuando el padre actualiza (importar/escalar) ───
  useEffect(() => {
    // Si el usuario está activamente editando este ingrediente, NO sincronizamos
    // cantidad o equivalencias desde props para evitar el "congelamiento" o saltos.
    if (editingEquivalences.current) return;

    const propCant = ing.cantidad?.toString() || '';
    if (propCant !== cantidad) setCantidad(propCant);
    if (normalizeSmaeUnit(ing.unidad || 'GR') !== unidad.toUpperCase()) setUnidad(normalizeSmaeUnit(ing.unidad || 'GR'));

    if (ing.descripcion !== query) {
      setQuery(ing.descripcion || '');
      setIsFreeText(false);
    }

    const nextEquivs = initEquivs();
    if (JSON.stringify(nextEquivs) !== JSON.stringify(equivalencias)) {
      setEquivalencias(nextEquivs);
    }
  }, [ing]);

  const openSearch = () => {
    if (!showDropdown) void refetchSmae({ cancelRefetch: false });
    setShowDropdown(true);
  };

  const roundMeasure = (value: number) => Number(value.toFixed(2));

  // ─── Seleccionar alimento del catálogo ────────────────────────────────────
  const handleSelect = (alimento: SmaeAlimento) => {
    const reference = amountPerBaseEquivalent(alimento.pesoGramos, alimento.equivalentesBase);
    if (!(reference > 0) || !Number.isFinite(reference)) {
      toast({ title: 'Referencia SMAE incompleta', description: 'Se conservó el ingrediente original. Revisa la cantidad de referencia del alimento en el catálogo SMAE.' });
      return;
    }
    setQuery(alimento.nombre);
    setIsFreeText(false);
    setShowDropdown(false);

    const baseEq = alimento.equivalentesBase && alimento.equivalentesBase > 0 ? alimento.equivalentesBase : 1;
    const grPorEq = amountPerBaseEquivalent(alimento.pesoGramos, baseEq);
    const grupoKey = alimento.grupo;
    const eqLabel = GRUPO_LABELS[grupoKey] || grupoKey;
    // Porción por defecto: porción casera si existe, si no la unidad ancla del alimento
    const hasHouseholdPortion = Number(alimento.cantidadPorcion) > 0 && Boolean(alimento.unidadPorcion?.trim()) &&
      normalizeSmaeUnit(alimento.unidadPorcion) !== unidadBaseToCode(alimento.unidadBase);
    const baseCant = hasHouseholdPortion ? Number(alimento.cantidadPorcion) : alimento.pesoGramos;
    const uFinal = hasHouseholdPortion ? normalizeSmaeUnit(alimento.unidadPorcion) : unidadBaseToCode(alimento.unidadBase);

    // eq que aporta 1 porción del grupo base (editable en catálogo, default 1)
    let eqVal = baseEq;
    let finalCant = baseCant;

    // Auto-escalado a la carta (Eliminamos el bloqueo de "unidades discretas" porque al
    // agregar alimentos individuales sí queremos que multiplique la porción, ej: 1 eq = 17 fresas -> 2 eq = 34 fresas)
    if (gapByGroup && gapByGroup[grupoKey] !== undefined && gapByGroup[grupoKey] > 0) {
      const missing = gapByGroup[grupoKey];
      const portions = missing / baseEq;   // cuántas porciones llenan el faltante
      eqVal = missing;
      finalCant = parseFloat((baseCant * portions).toFixed(2));
    }

    const eqsExtra = Array.isArray(alimento.equivalencias) ? alimento.equivalencias : [];
    const allEquivs = buildScaledCatalogEquivalences(eqLabel, baseEq, eqVal, eqsExtra);

    setCantidad(finalCant.toString());
    setUnidad(uFinal);
    setEquivalencias(allEquivs);
    onUpdate({
      descripcion: alimento.nombre,
      cantidad: finalCant,
      unidad: uFinal,
      smaeGrPorEq: grPorEq,
      alimentoSmaeId: alimento.id,
      equivalencias: allEquivs,
      eqCantidad: eqVal,
      eqGrupo: eqLabel,
    });
  };

  const readDecimalDraft = (field: 'cantidad' | number, value: string) => {
    const trimmed = value.trim();
    if (!/^\d*(?:[.,]\d*)?$/.test(trimmed)) return;
    const parsed = /\d/.test(trimmed) ? decimalNumber(trimmed) : undefined;
    if (parsed !== undefined && !Number.isFinite(parsed)) return;
    setDecimalDraft({ field, value });
    return parsed;
  };

  const startDecimalEdit = () => {
    editingEquivalences.current = equivalencias;
  };

  const finishDecimalEdit = () => {
    editingEquivalences.current = null;
    setDecimalDraft(null);
  };

  const scaleEquivalences = (nextBase: number) => {
    // Keep the starting ratio while typing, even if the draft passes through zero.
    const reference = editingEquivalences.current ?? equivalencias;
    const base = decimalNumber(reference[0]?.cantidad);
    return equivalencias.map((eq, idx) => {
      if (idx === 0) return { ...eq, cantidad: nextBase };
      const original = decimalNumber(reference[idx]?.cantidad);
      return base > 0 && original > 0 ? { ...eq, cantidad: roundMeasure(original * (nextBase / base)) } : eq;
    });
  };

  const handleCantidadChange = (value: string) => {
    const amount = readDecimalDraft('cantidad', value);
    if (amount === undefined) return;
    setCantidad(String(amount));

    if (!(portionPerEq > 0) || !equivalencias[0]?.grupo) {
      onUpdate({ cantidad: amount, unidad });
      return;
    }

    const nextBase = roundMeasure(amount / portionPerEq);
    const nextEquivs = scaleEquivalences(nextBase);
    setEquivalencias(nextEquivs);
    onUpdate({
      cantidad: amount,
      unidad,
      equivalencias: nextEquivs,
      eqCantidad: nextBase,
      eqGrupo: nextEquivs[0].grupo,
      smaeGrPorEq,
    });
  };

  const handleEqChange = (idx: number, value: string) => {
    const nextEq = readDecimalDraft(idx, value);
    if (nextEq === undefined) return;

    const canConvert = idx === 0 && portionPerEq > 0;
    const nextEquivs = canConvert
      ? scaleEquivalences(nextEq)
      : equivalencias.map((eq, i) => i === idx ? { ...eq, cantidad: nextEq } : eq);

    setEquivalencias(nextEquivs);
    const updates: Partial<Ingrediente> = {
      equivalencias: nextEquivs,
      eqCantidad: decimalNumber(nextEquivs[0].cantidad),
      eqGrupo: nextEquivs[0].grupo,
      smaeGrPorEq,
    };

    if (canConvert) {
      const amount = roundMeasure(nextEq * portionPerEq);
      setCantidad(String(amount));
      updates.cantidad = amount;
    }

    onUpdate(updates);
  };

  const updateEquivGroup = (idx: number, value: string) => {
    const nextEquivs = equivalencias.map((eq, i) =>
      i === idx ? { ...eq, grupo: normalizeGroup(value) } : eq
    );
    setEquivalencias(nextEquivs);
    onUpdate({
      equivalencias: nextEquivs,
      eqCantidad: decimalNumber(nextEquivs[0].cantidad) || 0,
      eqGrupo: nextEquivs[0].grupo,
    });
  };

  /** Select a grupo from the dropdown suggestions */
  const selectGrupoForEquiv = (idx: number, grupo: string) => {
    // Clear the input override
    setGrupoInputValues(prev => { const next = { ...prev }; delete next[idx]; return next; });
    updateEquivGroup(idx, grupo);
    setFocusedEquivIdx(null);
  };

  /** Commit the current grupo input value (normalize on blur) */
  const commitGrupoInput = (idx: number) => {
    const rawVal = grupoInputValues[idx] ?? equivalencias[idx]?.grupo ?? '';
    if (rawVal.trim()) {
      updateEquivGroup(idx, rawVal);
    }
    setGrupoInputValues(prev => { const next = { ...prev }; delete next[idx]; return next; });
    // Delay closing to allow click on dropdown items
    setTimeout(() => setFocusedEquivIdx(null), 150);
  };

  /** Get the display value for grupo input */
  const getGrupoDisplayValue = (idx: number): string => {
    if (grupoInputValues[idx] !== undefined) return grupoInputValues[idx];
    return equivalencias[idx]?.grupo?.toString() ?? '';
  };

  /** Get filtered suggestions for the grupo input */
  const getGrupoSuggestions = (idx: number): string[] => {
    const raw = (grupoInputValues[idx] ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (!raw) return SMAE_GROUP_LABELS;
    return SMAE_GROUP_LABELS.filter(label =>
      label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(raw)
    );
  };

  const addEquiv = () => setEquivalencias(prev => [...prev, { cantidad: '', grupo: '' }]);

  const removeEquiv = (idx: number) => {
    if (equivalencias.length <= 1) return;
    const newEquivs = equivalencias.filter((_, i) => i !== idx);
    setEquivalencias(newEquivs);
    setGrupoInputValues(prev => { const next = { ...prev }; delete next[idx]; return next; });
    onUpdate({ equivalencias: newEquivs, eqCantidad: parseFloat(newEquivs[0].cantidad.toString()) || 0, eqGrupo: newEquivs[0].grupo });
  };

  // ─── Quick Save al catálogo SMAE ──────────────────────────────────────────
  const handleSaveQuickFood = async () => {
    if (readonlyCatalog) return;
    if (!quickGramos || parseFloat(quickGramos) <= 0) return;
    setIsSavingQuick(true);
    try {
      const payload = {
        nombre: query,
        grupo: quickGrupo,
        pesoGramos: parseFloat(quickGramos),
        esPersonalizado: true,
        porcionCasera: quickPorcion || '',
        cantidadPorcion: null,
        unidadPorcion: '',
      };
      const { data } = await api.post('/api/alimentos-smae', payload);
      const newFood = data?.data || data;
      await queryClient.cancelQueries({ queryKey: queryKeys.alimentosSmae });
      queryClient.setQueryData<SmaeAlimento[]>(queryKeys.alimentosSmae, previous => [...(previous || []), newFood]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.alimentosSmae });
      handleSelect(newFood);
      setShowQuickModal(false);
      setQuickGramos(''); setQuickPorcion('');
    } catch (err: any) {
      const duplicado = err?.response?.status === 409;
      toast({
        title: duplicado ? 'Ya existe' : 'Error',
        description: err?.response?.data?.error || 'No se pudo guardar el alimento.',
        variant: 'destructive',
      });
      console.error('Error al guardar alimento rápido:', err);
    } finally {
      setIsSavingQuick(false);
    }
  };

  // ─── Datos derivados para el badge del grupo ───────────────────────────────
  const smaeGrupoKey = food?.grupo;
  const grupoColor = smaeGrupoKey ? (GRUPO_COLORS[smaeGrupoKey] || '#8a8a8a') : '#8a8a8a';
  const grupoLabel = smaeGrupoKey ? (GRUPO_LABELS[smaeGrupoKey] || smaeGrupoKey) : null;
  const hasSmae = smaeGrPorEq > 0;

  return (
    <div className="relative space-y-2 pb-4 border-b border-border-default last:border-0 last:pb-0">

      {/* ─── Búsqueda de alimento ─── */}
      <div ref={wrapperRef} className="relative">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-muted pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                const value = e.target.value;
                setQuery(value);
                setIsFreeText(true);
                if (normalizeSearch(value).length >= 2) openSearch();
                else setShowDropdown(false);

                if (!value.trim()) {
                  setCantidad('');
                  setUnidad('GR');
                  setEquivalencias([{ cantidad: '', grupo: '' }]);
                  onUpdate({
                    descripcion: '', cantidad: '', unidad: 'GR', smaeGrPorEq: 0,
                    alimentoSmaeId: undefined, equivalencias: [], eqCantidad: 0, eqGrupo: '',
                  });
                } else if (smaeGrPorEq > 0 || ing.alimentoSmaeId) {
                  setEquivalencias([{ cantidad: '', grupo: '' }]);
                  onUpdate({
                    descripcion: value, smaeGrPorEq: 0, alimentoSmaeId: undefined,
                    equivalencias: [], eqCantidad: 0, eqGrupo: '',
                  });
                } else {
                  onUpdate({ descripcion: value });
                }
              }}
              onFocus={() => {
                if (isFreeText && searchText.length >= 2) openSearch();
              }}
              placeholder="Buscar en catálogo SMAE o escribir libre..."
              className="w-full pl-8 pr-28 py-2 bg-bg-base rounded-[6px] text-[13px] font-semibold text-white outline-none border border-border-subtle focus:border-[#555] transition-colors placeholder:text-[#999] placeholder:font-medium"
            />
            {grupoLabel && (
              <span
                className="absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded text-[10px] font-bold"
                style={{ background: grupoColor + '22', color: grupoColor, border: `1px solid ${grupoColor}44` }}
              >
                {grupoLabel}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onRemove}
            className="shrink-0 p-2 text-[#d57a7a] border border-[#5a2929] bg-[#281818] hover:text-white hover:bg-[#7f1d1d] rounded-[6px] transition-colors"
            title="Eliminar ingrediente"
            aria-label="Eliminar ingrediente"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dropdown */}
        {showDropdown && (
          <div className="absolute z-50 left-0 right-8 mt-1 bg-[#111] border border-[#333] rounded-[8px] shadow-2xl flex flex-col overflow-hidden">
            <div className="max-h-56 overflow-y-auto w-full">
              {results.length > 0 ? results.map((a) => {
                const col = GRUPO_COLORS[a.grupo] || '#8a8a8a';
                const lbl = GRUPO_LABELS[a.grupo] || a.grupo;
                return (
                  <button
                    key={a.id} type="button"
                    onMouseDown={(e) => { e.preventDefault(); handleSelect(a); }}
                    className="w-full text-left px-3 py-2 hover:bg-[#1a1a1a] transition-colors flex items-center justify-between gap-3 border-b border-[#222] last:border-0"
                  >
                    <div>
                      <p className="text-[13px] font-bold text-white m-0">{a.nombre}</p>
                      <p className="text-[11px] font-medium text-[#b0b0b0] m-0">
                        {Number(amountPerBaseEquivalent(a.pesoGramos, a.equivalentesBase).toFixed(2))} {a.unidadBase || 'g'} = 1 eq · {a.pesoGramos} {a.unidadBase || 'g'} = {a.equivalentesBase || 1} eq por porción
                      </p>
                    </div>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap flex-shrink-0"
                      style={{ background: col + '22', color: col, border: `1px solid ${col}44` }}>
                      {lbl}
                    </span>
                  </button>
                );
              }) : (
                <div role="status" className="p-3 text-[12px] text-[#888] text-center w-full">
                  {isFetchingSmae ? 'Buscando en el catálogo SMAE…'
                    : isSmaeError ? 'No se pudo consultar el catálogo SMAE' : 'No se encontraron resultados'}
                </div>
              )}
            </div>
            {query.trim().length >= 2 && !readonlyCatalog && (
              <button type="button"
                onMouseDown={(e) => { e.preventDefault(); setShowQuickModal(true); setShowDropdown(false); }}
                className="w-full text-center px-3 py-2.5 hover:bg-[#1a1a1a] transition-colors border-t border-[#333] text-[#90c2ff] font-medium text-[12px] flex items-center justify-center bg-[#111]">
                ⭐ Guardar "{query}" en Catálogo SMAE
              </button>
            )}
          </div>
        )}

        {/* Quick Modal — solo visible cuando el catálogo NO es readonly */}
        {showQuickModal && !readonlyCatalog && (
          <div className="bg-[#1a1a1a] border border-[#333] rounded-[8px] p-3 mt-2 space-y-3 animate-slide-up relative z-40 shadow-xl">
            <p className="text-[12px] font-bold text-white mb-2">⭐ Añadir "{query}" al Catálogo SMAE</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[10px] text-text-muted uppercase tracking-wider block mb-1">Grupo SMAE</label>
                <select value={quickGrupo} onChange={(e) => setQuickGrupo(e.target.value)}
                  className="w-full bg-[#111] px-2 py-1.5 rounded-[4px] text-[12px] text-white border border-[#333] outline-none">
                  {Object.entries(GRUPO_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] text-text-muted uppercase tracking-wider block mb-1">Gramos × 1 eq</label>
                <input type="number" value={quickGramos} onChange={(e) => setQuickGramos(e.target.value)}
                  placeholder="Ej. 30"
                  className="w-full bg-[#111] px-2 py-1.5 rounded-[4px] text-[12px] text-white border border-[#333] outline-none placeholder:text-[#555]" />
              </div>
              <div className="col-span-2">
                <label className="text-[10px] text-text-muted uppercase tracking-wider block mb-1">Porción Casera (Opcional)</label>
                <input type="text" value={quickPorcion} onChange={(e) => setQuickPorcion(e.target.value)}
                  placeholder="Ej. 1 taza, 1 pieza, 2 cdas"
                  className="w-full bg-[#111] px-2 py-1.5 rounded-[4px] text-[12px] text-white border border-[#333] outline-none placeholder:text-[#555]" />
              </div>
            </div>
            <div className="flex items-center justify-between pt-1 mt-2">
              <span className="text-[10px] text-[#777] italic">Se guardará permanentemente en el catálogo</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setShowQuickModal(false)}
                  className="text-[11px] text-[#8a8a8a] hover:text-white px-2 py-1 rounded transition-colors border border-transparent hover:border-[#444]">
                  Cancelar
                </button>
                <button type="button" onClick={handleSaveQuickFood}
                  disabled={isSavingQuick || !quickGramos || parseFloat(quickGramos) <= 0}
                  className="text-[11px] font-bold bg-brand-primary text-bg-base px-3 py-1.5 rounded-[4px] hover:bg-white transition-colors disabled:opacity-50 flex items-center gap-1 shadow-sm">
                  {isSavingQuick ? 'Guardando...' : <><Check className="w-3 h-3" /> Guardar y Usar</>}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ─── Cantidad / Unidad ─── */}
      <div className="grid grid-cols-2 gap-2 mb-2">
        <div>
          <label className="text-[10px] text-text-muted uppercase tracking-wider block mb-1">
            Cantidad{unidad ? ` (${unidad.toLowerCase()})` : ''}
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={decimalDraft?.field === 'cantidad' ? decimalDraft.value : cantidad}
            onChange={(e) => handleCantidadChange(e.target.value)}
            onFocus={startDecimalEdit}
            onBlur={finishDecimalEdit}
            className={`w-full bg-bg-base px-2 py-2 rounded-[6px] text-[13px] font-bold text-center outline-none border transition-colors ${hasSmae ? 'text-[#90c2ff] border-[#90c2ff]/30 focus:border-[#90c2ff]' : 'text-white border-border-subtle focus:border-[#444]'}`}
            placeholder="0"
          />
        </div>
        <div>
          <label className="text-[10px] text-text-muted uppercase tracking-wider block mb-1">Unidad</label>
          {hasSmae ? (
            <select
              value={unidad.toUpperCase().trim()}
              onChange={(e) => {
                const nextUnit = e.target.value;
                const currentEq = decimalNumber(equivalencias[0]?.cantidad) || 0;
                const amountPerEq = nextUnit === anchorUnit ? smaeGrPorEq : (nextUnit === smaeUnidadPorcion ? smaePiezasPorEq : 0);
                setUnidad(nextUnit);
                if (currentEq > 0 && amountPerEq > 0) {
                  const nextAmount = parseFloat((currentEq * amountPerEq).toFixed(2));
                  setCantidad(nextAmount.toString());
                  onUpdate({ unidad: nextUnit, cantidad: nextAmount });
                } else {
                  onUpdate({ unidad: nextUnit });
                }
              }}
              className="w-full bg-bg-base px-2 py-2 rounded-[6px] text-[13px] font-bold text-white text-center outline-none border border-border-subtle focus:border-[#444]"
            >
              {[...new Set([anchorUnit, ...(smaePiezasPorEq > 0 && smaeUnidadPorcion ? [smaeUnidadPorcion] : []), unidad.toUpperCase().trim()])].map(code => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
          ) : (
            <input
              value={unidad}
              onChange={(e) => { const code = normalizeSmaeUnit(e.target.value); setUnidad(code); onUpdate({ unidad: code }); }}
              className="w-full bg-bg-base px-2 py-2 rounded-[6px] text-[13px] font-bold text-white text-center outline-none border border-border-subtle focus:border-[#444] lowercase"
              placeholder="gr"
            />
          )}
        </div>
      </div>

      {/* ─── EQUIVALENCIAS ─── */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between mb-1">
          <label className="text-[10px] uppercase tracking-wider text-text-muted">
            Equivalencias{portionPerEq > 0 ? ` (auto ↔ ${unidad.toLowerCase()})` : ' (manual)'}
          </label>
          <button type="button" onClick={addEquiv}
            className="flex items-center gap-1 text-[10px] text-[#90c2ff] hover:text-white transition-colors px-1.5 py-0.5 rounded hover:bg-[#1a2a3a]">
            <Plus className="w-3 h-3" /> Añadir grupo
          </button>
        </div>

        {equivalencias.map((eq, idx) => {
          const grupoDisplay = getGrupoDisplayValue(idx);
          const isGrupoFocused = focusedEquivIdx === idx;
          const suggestions = isGrupoFocused ? getGrupoSuggestions(idx) : [];

          return (
            <div key={idx} className="flex items-center gap-1.5">
              {idx > 0 && <span className="text-[11px] font-black text-[#888] w-4 text-center flex-shrink-0">+</span>}
              {idx === 0 && <span className="w-4 flex-shrink-0" />}

              {/* Cantidad eq — si es idx 0 y tiene ancla SMAE, el cambio regenera los gramos */}
              <input
                type="text"
                inputMode="decimal"
                value={decimalDraft?.field === idx ? decimalDraft.value : eq.cantidad.toString()}
                onChange={(e) => handleEqChange(idx, e.target.value)}
                onFocus={startDecimalEdit}
                onBlur={finishDecimalEdit}
                className={`w-16 bg-bg-base px-2 py-1.5 rounded-[6px] text-[13px] font-bold text-center outline-none border transition-colors flex-shrink-0 ${hasSmae && idx === 0 ? 'text-[#90c2ff] border-[#90c2ff]/30' : 'text-white border-border-subtle focus:border-[#444]'
                  }`}
                placeholder="0"
              />
              <span className="text-[11px] font-bold text-[#999] flex-shrink-0">eq</span>

              {/* Grupo combobox con sugerencias */}
              <div className="relative flex-1" ref={el => { equivRefs.current[idx] = el; }}>
                <input
                  value={grupoDisplay}
                  onChange={(e) => {
                    setGrupoInputValues(prev => ({ ...prev, [idx]: e.target.value }));
                    setFocusedEquivIdx(idx);
                  }}
                  onFocus={() => setFocusedEquivIdx(idx)}
                  onBlur={() => commitGrupoInput(idx)}
                  className={`w-full bg-bg-base px-2 py-1.5 rounded-[6px] text-[13px] font-bold outline-none border transition-colors ${hasSmae && idx === 0 ? 'text-[#90c2ff] border-[#90c2ff]/30' : 'text-white border-border-subtle focus:border-[#444]'
                    }`}
                  placeholder="Grupo (ej. AOA Muy Bajo)"
                />
                {isGrupoFocused && suggestions.length > 0 && (
                  <div className="absolute z-50 left-0 right-0 bottom-full mb-1 bg-[#111] border border-[#444] rounded-[8px] shadow-[0_4px_16px_rgba(0,0,0,0.5)] max-h-[180px] overflow-y-auto custom-scrollbar">
                    {suggestions.map(label => {
                      const col = GRUPO_COLORS[Object.entries(GRUPO_LABELS).find(([, v]) => v === label)?.[0] || ''] || '#8a8a8a';
                      return (
                        <button
                          key={label}
                          type="button"
                          onMouseDown={(e) => { e.preventDefault(); selectGrupoForEquiv(idx, label); }}
                          className="w-full text-left px-3 py-2 text-[12px] font-semibold text-white hover:bg-[#1a1a1a] transition-colors flex items-center gap-2 border-b border-[#222] last:border-0"
                        >
                          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: col }} />
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {equivalencias.length > 1 && (
                <button type="button" onClick={() => removeEquiv(idx)}
                  className="text-[#555] hover:text-accent-red transition-colors p-1 flex-shrink-0">
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}

        {/* Chip de ancla SMAE — muestra cuántos g = 1 eq */}
        {hasSmae && (
          <p className="text-[10px] text-[#555] italic">
            📐 {Number(smaeGrPorEq.toFixed(2))} {smaeUnidadBase} = 1 eq{portionPerEq > 0 ? ' · cambia cantidad o EQ y el otro se ajusta automático' : ''}
          </p>
        )}

        {/* Preview de la fórmula completa */}
        {equivalencias.some(e => e.cantidad && e.grupo) && (
          <p className="text-[11px] text-text-muted bg-bg-base px-2 py-1 rounded-[4px] border border-border-default inline-block m-0 mt-1">
            {cantidad} {unidad} {query} →{' '}
            <span className="font-bold text-[#90c2ff]">
              {equivalencias
                .filter(e => e.cantidad && e.grupo)
                .map(e => `${e.cantidad} Eq ${e.grupo}`)
                .join(' + ')}
            </span>
          </p>
        )}
      </div>
    </div>
  );
};

export default SmaeIngredientePicker;
