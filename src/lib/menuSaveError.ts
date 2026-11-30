export const menuSaveErrorToast = (error: any) => {
  const status = error?.response?.status;
  const messages: Record<number, string> = {
    400: 'Revisa los datos del menú antes de volver a guardar.',
    401: 'Tu sesión venció. Vuelve a iniciar sesión.',
    403: 'Tu usuario no tiene permiso para guardar este menú.',
    404: 'El plan o un registro relacionado ya no está disponible.',
    409: 'Hay un conflicto al guardar. Revisa el plan antes de reintentar.',
    413: 'El menú supera el tamaño permitido.',
    429: 'Hay demasiadas solicitudes. Espera un momento.',
  };
  const rawId = error?.response?.data?.requestId;
  const requestId = typeof rawId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)
    ? rawId : null;
  let description: string;
  if (!error?.response) {
    description = error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT'
      ? 'El servidor tardó demasiado en responder.'
      : 'No se pudo confirmar la respuesta del servidor.';
    description += ' Conserva esta pantalla y revisa si el menú quedó guardado antes de reintentar.';
  } else {
    description = messages[status] || 'El servidor no pudo completar el guardado. Conserva esta pantalla y revisa el plan antes de reintentar.';
  }
  return {
    title: 'No se pudo confirmar el guardado',
    description: description + (requestId ? ` Referencia: ${requestId}.` : ' Reporta la hora del intento a soporte.'),
    variant: 'destructive' as const,
    duration: 20000,
  };
};
