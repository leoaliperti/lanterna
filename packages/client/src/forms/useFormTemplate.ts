import { useCallback, useEffect, useState } from "react";
import type { FormTemplate, FormTemplateResponse } from "@lanterna/shared";
import { getForm } from "./formApi";

/**
 * Modulo PDF: quello della campagna (`sheetId` assente) o quello di una scheda di personaggio.
 * Restituisce il template (se c'è) e se il PDF è caricato. Si ricarica con `reload`.
 */
export function useFormTemplate(campaignId: string, sheetId: string | null = null) {
  const [data, setData] = useState<FormTemplateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await getForm(campaignId, sheetId));
      setError(null);
    } catch {
      setError("Non riesco a leggere il modulo.");
    } finally {
      setLoading(false);
    }
  }, [campaignId, sheetId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Il template completo (con la versione del formato), o `null` se il modulo non c'è.
  const template: FormTemplate | null = data?.template ? { version: 1, ...data.template } : null;
  return { data, template, hasPdf: data?.hasPdf ?? false, loading, error, reload };
}
