import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isPreviewUnresolved, type PreviewTemplateBody } from './types';
import { dexterKeys, previewDexterTemplate } from '../api/dexter-queries';

/**
 * On-demand template preview (`templateId` XOR `draft` + `address`).
 * Manual fetch via mutation — no polling, no cache: every preview is a
 * fresh dry-run (render-only, never persists template state, never activates).
 * Successful `address`-resolved calls persist the latest snapshot server-side,
 * so `placeholdersPreviewAll` is invalidated automatically on success.
 */
export function usePreviewTemplate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PreviewTemplateBody) => previewDexterTemplate(body),
    onSuccess: (data, variables) => {
      if (variables.address !== undefined && !isPreviewUnresolved(data)) {
        void client.invalidateQueries({
          queryKey: dexterKeys.placeholdersPreviewAll,
        });
      }
    },
  });
}
