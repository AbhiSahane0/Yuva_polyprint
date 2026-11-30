import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AppSettings,
  CreateQuotationInput,
  Paginated,
  Quotation,
  QuotationEmail as QuotationEmailRecord,
  QuotationResponseRecord,
  QuotationShareLink,
  QuotationSortField,
  QuotationStatus,
  RecordOutcomeInput,
  RecordOutcomeResult,
  QuotationSummary,
  SendQuotationInput,
  SendQuotationResult,
  SortDirection,
  UpdateQuotationInput,
} from '@yuva/shared';
import { request, requestBlob } from '@/lib/api-client';
import { settle } from '@/lib/query';

export interface QuotationListParams {
  page: number;
  pageSize: number;
  q?: string;
  status?: QuotationStatus;
  /** Omitted for the default work-queue order. */
  sort?: QuotationSortField;
  dir?: SortDirection;
}

export const quotationKeys = {
  all: ['quotations'] as const,
  lists: () => [...quotationKeys.all, 'list'] as const,
  list: (params: QuotationListParams) => [...quotationKeys.lists(), params] as const,
  detail: (id: string) => [...quotationKeys.all, 'detail', id] as const,
  nextNumber: () => [...quotationKeys.all, 'next-number'] as const,
  emails: (id: string) => [...quotationKeys.all, 'emails', id] as const,
  links: (id: string) => [...quotationKeys.all, 'links', id] as const,
  responses: (id: string) => [...quotationKeys.all, 'responses', id] as const,
};

export function useQuotations(params: QuotationListParams) {
  return useQuery({
    queryKey: quotationKeys.list(params),
    queryFn: () =>
      request<Paginated<QuotationSummary>>({ url: '/quotations', method: 'GET', params }),
    placeholderData: keepPreviousData,
  });
}

export function useQuotation(id: string | null) {
  return useQuery({
    queryKey: quotationKeys.detail(id ?? ''),
    queryFn: () => request<Quotation>({ url: `/quotations/${id}`, method: 'GET' }),
    enabled: Boolean(id),
  });
}

export function useNextQuotationNumber(enabled: boolean) {
  return useQuery({
    queryKey: quotationKeys.nextNumber(),
    queryFn: () => request<{ number: number }>({ url: '/quotations/next-number', method: 'GET' }),
    enabled,
  });
}

/**
 * The works' figures, as they stood on `onDate`.
 *
 * Without a date this is what the works holds now, which is what a new
 * quotation wants. With one it is what it held then — so opening a quotation
 * written for an older day costs it on that day's overheads, which is what the
 * server does when it saves. The two disagreed before, silently: the screen
 * showed today's rate against a line the server had priced at 2022's.
 */
export function useSettings(onDate?: string) {
  return useQuery({
    queryKey: ['settings', onDate ?? 'today'],
    queryFn: () =>
      request<AppSettings>({
        url: '/settings',
        method: 'GET',
        ...(onDate ? { params: { onDate } } : {}),
      }),
    staleTime: 5 * 60_000,
  });
}

export function useCreateQuotation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateQuotationInput) =>
      request<Quotation>({ url: '/quotations', method: 'POST', data: input }),
    onSuccess: () => settle(queryClient, quotationKeys.all),
  });
}

/**
 * A revision of an existing quotation — same number, next version.
 *
 * Invalidates the list because creating one changes which version is the
 * current one, and the list only ever shows that.
 */
export function useCreateQuotationVersion() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<Quotation>({ url: `/quotations/${id}/versions`, method: 'POST' }),
    onSuccess: (quotation) => {
      /*
       * Everything, not just the list. A revision changes which version is the
       * current one, and it also changes the answer to "what versions are
       * there" — which the preview's dropdown asks under the id it was opened
       * with, not under the new one. Invalidating the list alone left that
       * dropdown showing one version when there were two.
       */
      queryClient.setQueryData(quotationKeys.detail(quotation.id), quotation);
      return settle(queryClient, quotationKeys.all);
    },
  });
}

/** Every version of one quotation's number, newest first. */
export function useQuotationVersions(id: string | null) {
  return useQuery({
    queryKey: [...quotationKeys.detail(id ?? ''), 'versions'],
    queryFn: () => request<QuotationSummary[]>({ url: `/quotations/${id}/versions` }),
    enabled: Boolean(id),
  });
}

export function useUpdateQuotation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateQuotationInput }) =>
      request<Quotation>({ url: `/quotations/${id}`, method: 'PATCH', data: input }),
    onSuccess: (quotation) => {
      /* The server's own answer goes straight in — no round trip needed to
         confirm what it just told us. Only the LIST has to be re-read. */
      queryClient.setQueryData(quotationKeys.detail(quotation.id), quotation);
      return settle(queryClient, quotationKeys.lists());
    },
  });
}

export function useDeleteQuotation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ id: string }>({ url: `/quotations/${id}`, method: 'DELETE' }),
    onSuccess: () => settle(queryClient, quotationKeys.lists()),
  });
}

/**
 * URLs the browser hits directly. The preview shows the real generated PDF
 * (served inline rather than as a download), so the document on screen is
 * exactly the file the customer receives.
 */
/**
 * Fetches the generated PDF.
 *
 * The document is rendered by Chromium on the server and takes fifteen seconds
 * or more, so it is fetched **once** and the resulting blob is reused for the
 * preview, the download and the open-in-a-new-tab. Pointing each of those at
 * the endpoint separately would rebuild the same document from scratch every
 * time.
 *
 * It goes through `requestBlob` — and therefore the shared axios instance —
 * because the endpoint requires a session, and the token is attached by the
 * request interceptor. That is also why these are no longer plain URLs handed
 * to `<a href>` and `<object data>`: a browser navigation cannot carry an
 * Authorization header, so those links answered 401 the moment sign-in landed.
 */
export function fetchQuotationPdf(id: string) {
  return requestBlob({ url: `/quotations/${id}/pdf`, method: 'GET' });
}

/**
 * Falls back to a readable name when the server sends no Content-Disposition —
 * the same shape the server uses: the company, then the quotation number.
 */
export function quotationPdfName(
  filename: string | null,
  number: number | string,
  customerName = '',
): string {
  if (filename) return filename;
  const company = customerName.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `${company || 'Customer'}_Quotation_${number}.pdf`;
}

/**
 * Emails the quotation with its PDF attached.
 *
 * Rendering happens on the server before the message goes out, so this is slow
 * — fifteen seconds and up. Every caller shows that wait.
 */
export function useSendQuotation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, ...input }: SendQuotationInput & { id: string }) =>
      request<SendQuotationResult>({ url: `/quotations/${id}/send`, method: 'POST', data: input }),
    onSuccess: (_result, variables) =>
      // Sending moves a draft to Sent, so the list and the row are both stale.
      settle(queryClient, quotationKeys.all, quotationKeys.emails(variables.id)),
  });
}

/** Every recorded send for one quotation, newest first. */
export function useQuotationEmails(id: string | null) {
  return useQuery({
    queryKey: quotationKeys.emails(id ?? ''),
    queryFn: () => request<QuotationEmailRecord[]>({ url: `/quotations/${id}/emails` }),
    enabled: id !== null,
  });
}

/**
 * Records the customer's answer.
 *
 * Winning creates the customer and their jobs, so this invalidates those
 * caches too — the customer list is genuinely different afterwards.
 */
export function useRecordOutcome() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, ...input }: RecordOutcomeInput & { id: string }) =>
      request<RecordOutcomeResult>({
        url: `/quotations/${id}/outcome`,
        method: 'POST',
        data: input,
      }),
    onSuccess: () => settle(queryClient, quotationKeys.all, ['customers']),
  });
}

/* -------------------------------------------------------------------------- */
/* The customer's own link                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Mints a link and hands back the whole address.
 *
 * **The only moment the token exists on this side.** It is in the response and
 * nowhere else — the server keeps a hash — so whatever the office does with it
 * must be done with what this returns. Asking again mints a different one and
 * withdraws nothing, which is why the button that calls this says "new link"
 * rather than "show link".
 */
export function useCreateQuotationLink() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: string) =>
      request<QuotationShareLink>({ url: `/quotations/${id}/link`, method: 'POST' }),
    onSuccess: (_link, id) => settle(queryClient, quotationKeys.links(id)),
  });
}

/** Every link issued for this quotation — without their tokens. */
export function useQuotationLinks(id: string | null) {
  return useQuery({
    queryKey: quotationKeys.links(id ?? ''),
    queryFn: () => request<QuotationShareLink[]>({ url: `/quotations/${id}/links` }),
    enabled: id !== null,
  });
}

/** What the customer said on it, with the detail that corroborates it. */
export function useQuotationResponses(id: string | null) {
  return useQuery({
    queryKey: quotationKeys.responses(id ?? ''),
    queryFn: () => request<QuotationResponseRecord[]>({ url: `/quotations/${id}/responses` }),
    enabled: id !== null,
  });
}
