import type { Quotation } from '@yuva/shared';
import { renderHtmlToPdf } from '../../lib/pdf.js';
import { renderQuotationHtml } from './quotation-document.js';

/**
 * The quotation as the customer receives it.
 *
 * The Chromium that prints it is shared with every other document the API
 * makes — see `lib/pdf.ts`. This file is only the pairing of this template
 * with that printer.
 */
export async function renderQuotationPdf(quotation: Quotation): Promise<Uint8Array> {
  return renderHtmlToPdf(renderQuotationHtml(quotation));
}

/**
 * The file's name: the company first, then the quotation number —
 * `Samadhan_Mahil_Gruh_Udyog_Quotation_147.pdf` — so a folder of them sorts
 * by customer. Letters and digits only, because the name travels in an HTTP
 * header and an email attachment, and both mangle anything else.
 */
export function quotationFileName(quotation: Pick<Quotation, 'customerName' | 'number'>): string {
  const company = quotation.customerName.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `${company || 'Customer'}_Quotation_${quotation.number}.pdf`;
}
