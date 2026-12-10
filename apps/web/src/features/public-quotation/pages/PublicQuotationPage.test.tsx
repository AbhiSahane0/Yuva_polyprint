import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PublicQuotation } from '@yuva/shared';
import { ApiClientError } from '@/lib/api-client';

/**
 * **The page a customer sees, and the only one in this app that is not ours.**
 *
 * What is pinned here is what the customer can and cannot do: answer once,
 * say who they are, and give a reason for a refusal. The figures on the page
 * come from the server's projection, which has its own tests — these cover
 * the page's own behaviour around them.
 */

const view = vi.hoisted(() => ({
  current: null as PublicQuotation | null,
  error: null as unknown,
}));
const respond = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock('../api/public-quotation-api', () => ({
  usePublicQuotation: () => ({
    data: view.current,
    isLoading: false,
    error: view.error,
    refetch: vi.fn(),
  }),
  useRespondToQuotation: () => ({ mutate: respond.mutate, isPending: false }),
  fetchPublicQuotationPdf: vi.fn(),
}));

const { default: PublicQuotationPage } = await import('./PublicQuotationPage');

const QUOTATION: PublicQuotation = {
  number: 124,
  version: 1,
  date: '2026-11-24',
  customerName: 'A S Agro',
  title: 'Besan range',
  items: [
    {
      position: 1,
      jobName: 'Lokratna Besan 500gm',
      description: 'Standup pouch',
      widthMm: 170,
      heightMm: 240,
      micron: 82,
      colours: 4,
      quantityKg: 500,
      ratePerKg: 240,
      quantityPouches: 20000,
      ratePerPouch: 6,
      totalAmount: 120000,
      pricingBasis: 'PER_KG',
      cylinderCost: 36480,
    },
  ],
  materialSubtotal: 120000,
  cylinderSubtotal: 36480,
  grandSubtotal: 156480,
  grandWithGst: 184646,
  gstPercent: 18,
  totalAdvance: 120480,
  terms: ['Quotation valid for 15 days.'],
  notes: '',
  expiresAt: '2026-12-14T06:30:00.000Z',
  response: null,
};

function show() {
  render(
    <MemoryRouter initialEntries={['/q/' + 'a'.repeat(64)]}>
      <Routes>
        <Route path="/q/:token" element={<PublicQuotationPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  view.current = QUOTATION;
  view.error = null;
  respond.mutate.mockReset();
});

describe('what the customer reads', () => {
  it('names the quotation and who it is for', () => {
    show();

    expect(screen.getByText('#124')).toBeTruthy();
    expect(screen.getByText(/A S Agro/)).toBeTruthy();
    expect(screen.getByText('Lokratna Besan 500gm')).toBeTruthy();
  });

  it('shows the total and the advance, which are what they check first', () => {
    show();

    expect(screen.getAllByText('Rs. 1,84,646').length).toBeGreaterThan(0);
    expect(screen.getByText('Rs. 1,20,480')).toBeTruthy();
  });

  /* A link that will not open has one state, whatever the reason: the
     customer's next step is the same in all of them. */
  it('explains itself when the link will not open', () => {
    view.current = null;
    view.error = new ApiClientError('This quotation link has expired.', 'NOT_FOUND', 404);
    show();

    expect(screen.getByText('This link will not open')).toBeTruthy();
    expect(screen.getByText(/has expired/)).toBeTruthy();
  });
});

describe('answering it', () => {
  it('asks who they are before it will take an acceptance', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Accept this quotation/ }));

    expect(screen.getByLabelText(/Your name/)).toBeTruthy();
  });

  it('sends the acceptance with the name and designation they typed', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Accept this quotation/ }));
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Sunil Kale' } });
    fireEvent.change(screen.getByLabelText(/Your designation/), {
      target: { value: 'Purchase Manager' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm acceptance' }));

    expect(respond.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: 'ACCEPTED',
        personName: 'Sunil Kale',
        personRole: 'Purchase Manager',
      }),
      expect.anything(),
    );
  });

  /*
   * Both are asked for, and the browser is told so.
   *
   * The office wanted a name and a designation against every answer, so a
   * quotation accepted a year ago still says who agreed to it and what they
   * were. `respondToQuotationSchema` is what actually enforces it — these two
   * mark the boxes so a customer is stopped at the form rather than by the
   * server.
   */
  it('will not take an answer without a name or a designation', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Accept this quotation/ }));

    expect(screen.getByLabelText(/Your name/).hasAttribute('required')).toBe(true);
    expect(screen.getByLabelText(/Your designation/).hasAttribute('required')).toBe(true);

    /* And the browser acts on it: a name alone does not get sent. */
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Sunil Kale' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm acceptance' }));

    expect(respond.mutate).not.toHaveBeenCalled();
  });

  /*
   * The envelope's own summary is "Validation failed", which tells a customer
   * nothing about which box to fill. The schema's message has to reach the
   * field it is about.
   */
  it('puts the server’s objection against the field it is about', () => {
    respond.mutate.mockImplementation(
      (_input: unknown, options: { onError: (cause: unknown) => void }) => {
        options.onError(
          new ApiClientError('Validation failed', 'VALIDATION_ERROR', 422, {
            personRole: 'Please give your designation',
          }),
        );
      },
    );

    show();
    fireEvent.click(screen.getByRole('button', { name: /Accept this quotation/ }));
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Sunil Kale' } });
    /* A single letter clears the browser's check and fails the schema's. */
    fireEvent.change(screen.getByLabelText(/Your designation/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm acceptance' }));

    expect(screen.getByText('Please give your designation')).toBeTruthy();
    expect(screen.queryByText('Validation failed')).toBeNull();
  });

  it('takes a refusal down the other path', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Not this time/ }));
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Sunil Kale' } });
    fireEvent.change(screen.getByLabelText(/Your designation/), {
      target: { value: 'Purchase Manager' },
    });
    fireEvent.change(screen.getByLabelText(/Why not/), {
      target: { value: 'Rate is above our budget.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send our answer' }));

    expect(respond.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'DECLINED', note: 'Rate is above our budget.' }),
      expect.anything(),
    );
  });

  /*
   * Two people at one company open the same forwarded mail. The second must
   * see what their colleague did rather than a fresh pair of buttons — and
   * the one who accepted must see their own acceptance when they come back to
   * check that it went through.
   */
  it('shows the answer already given instead of the buttons', () => {
    view.current = {
      ...QUOTATION,
      response: {
        decision: 'ACCEPTED',
        personName: 'Sunil Kale',
        personRole: 'Purchase',
        note: 'Please start the cylinders.',
        respondedAt: '2026-11-24T09:00:00.000Z',
      },
    };
    show();

    expect(screen.getByText('This quotation has been accepted')).toBeTruthy();
    expect(screen.getByText(/Sunil Kale/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Accept this quotation/ })).toBeNull();
  });

  it('says so when they turned it down', () => {
    view.current = {
      ...QUOTATION,
      response: {
        decision: 'DECLINED',
        personName: 'Sunil Kale',
        personRole: '',
        note: 'Too dear.',
        respondedAt: '2026-11-24T09:00:00.000Z',
      },
    };
    show();

    expect(screen.getByText('This quotation was declined')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Accept this quotation/ })).toBeNull();
  });
});

/**
 * **The page and the printed quotation must say the same price.**
 *
 * They did not. The PDF rounded to whole rupees and this page did not, so one
 * quotation showed Rs. 306 a kilogram on the attachment and Rs. 305.68 on the
 * page the email linked to — in front of the same customer, who has both.
 */
describe('what the customer reads here against what the PDF prints', () => {
  it('rounds the rate a kilogram to whole rupees', () => {
    view.current = {
      ...QUOTATION,
      items: [{ ...QUOTATION.items[0]!, ratePerKg: 305.68, quantityKg: 307.233 }],
    };
    show();

    expect(screen.getByText(/307 kg at Rs\. 306 per kg/)).toBeTruthy();
    expect(screen.queryByText(/305\.68/)).toBeNull();
    expect(screen.queryByText(/307\.23/)).toBeNull();
  });

  it('rounds a per-piece rate the same way', () => {
    view.current = {
      ...QUOTATION,
      items: [
        {
          ...QUOTATION.items[0]!,
          pricingBasis: 'PER_POUCH',
          quantityPouches: 21_565,
          ratePerPouch: 6.5208,
        },
      ],
    };
    show();

    expect(screen.getByText(/21,565 pcs at Rs\. 7 each/)).toBeTruthy();
  });

  /* The one exception, and the reason it exists: "Rs. 0 each" is not a price. */
  it('keeps the paise on a pouch costing less than a rupee', () => {
    view.current = {
      ...QUOTATION,
      items: [
        {
          ...QUOTATION.items[0]!,
          pricingBasis: 'PER_POUCH',
          quantityPouches: 10_000,
          ratePerPouch: 0.4,
        },
      ],
    };
    show();

    expect(screen.getByText(/Rs\. 0\.40 each/)).toBeTruthy();
  });
});
