import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * **The sending address is not ours to choose.**
 *
 * Resend will only accept a `from` on a domain verified with the account, and
 * every receiving server checks the same thing through SPF and DKIM. So when
 * the office asks for a mail to come from the customer, what the app can give
 * them is the customer's *name* in front of the verified address — the half a
 * mail client shows in its list — and a reply address that reaches them.
 *
 * These tests pin that the address survives, because a header this builds
 * wrongly is not a wrong-looking inbox row: it is a message Resend rejects.
 */

const config = vi.hoisted(() => ({
  from: 'Yuva Polyprint <info@yuvapolyprint.com>',
  key: 'test-key',
}));

/* The real env, with only the sending address made movable. */
vi.mock('../config/env.js', async (importOriginal) => {
  const actual = (await importOriginal()) as { env: Record<string, unknown> };
  return {
    env: {
      ...actual.env,
      get MAIL_FROM() {
        return config.from;
      },
      /* So the test does not depend on whether this machine has a real key. */
      get RESEND_API_KEY() {
        return config.key;
      },
    },
  };
});

const { sendEmail, senderDisplayName, senderWithName } = await import('./mailer.js');

afterEach(() => {
  vi.unstubAllGlobals();
  config.from = 'Yuva Polyprint <info@yuvapolyprint.com>';
});

describe('the name in front of the sender', () => {
  it('keeps the verified address and puts the name before it', () => {
    config.from = 'Yuva Polyprint <info@yuvapolyprint.com>';

    expect(senderWithName('A S Agro via Yuva Polyprint')).toBe(
      '"A S Agro via Yuva Polyprint" <info@yuvapolyprint.com>',
    );
  });

  it('finds the address when the configured sender is bare', () => {
    config.from = 'info@yuvapolyprint.com';

    expect(senderWithName('A S Agro')).toBe('"A S Agro" <info@yuvapolyprint.com>');
    expect(senderDisplayName()).toBeNull();
  });

  it('reads back the name the sender already carries', () => {
    config.from = 'Yuva Polyprint & Packaging <info@yuvapolyprint.com>';
    expect(senderDisplayName()).toBe('Yuva Polyprint & Packaging');

    config.from = '"Yuva Polyprint" <info@yuvapolyprint.com>';
    expect(senderDisplayName()).toBe('Yuva Polyprint');
  });

  /*
   * Customer names are typed by the office, not by the customer, so this is
   * not a hostile input in practice. It is still the one place a typed value
   * reaches an address header, and a name carrying `<` or a newline would make
   * that header ambiguous rather than merely ugly.
   */
  it('neutralises anything that would delimit an address', () => {
    config.from = 'Yuva Polyprint <info@yuvapolyprint.com>';

    const built = senderWithName('A S Agro <spoof@elsewhere.com>\r\nBcc: someone@else.com');

    expect(built).toBe(
      '"A S Agro spoof elsewhere.com Bcc someone else.com" <info@yuvapolyprint.com>',
    );
    expect(built).not.toContain('\r');
    expect(built).not.toContain('\n');
    /* One address, and it is ours. */
    expect(built.match(/</g)).toHaveLength(1);
  });

  /* Nothing left to show means the configured sender, unchanged. */
  it('falls back to the configured sender when the name is empty', () => {
    config.from = 'Yuva Polyprint <info@yuvapolyprint.com>';

    expect(senderWithName('   ')).toBe('Yuva Polyprint <info@yuvapolyprint.com>');
    expect(senderWithName('@@@')).toBe('Yuva Polyprint <info@yuvapolyprint.com>');
  });
});

/**
 * What Resend is actually handed.
 *
 * The helpers above can be right and the message still go out under the works'
 * own name, because the name has to be carried from the caller to the `from`
 * field of the request. This is that journey, with the network stubbed: it is
 * the only assertion in this file about the shape Resend sees.
 */
describe('the request that reaches Resend', () => {
  function stubResend(): ReturnType<typeof vi.fn> {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: 'e1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function bodyOf(fetchMock: ReturnType<typeof vi.fn>) {
    const call = fetchMock.mock.calls[0] as [string, { body: string }];
    return JSON.parse(call[1].body) as { from: string; reply_to?: string };
  }

  it('carries the customer in the from field and in the reply address', async () => {
    const fetchMock = stubResend();

    await sendEmail({
      to: ['office@yuvapolyprint.com'],
      subject: 'Quotation #124 ACCEPTED — A S Agro',
      text: 'accepted',
      html: '<p>accepted</p>',
      fromName: 'A S Agro via Yuva Polyprint',
      replyTo: 'purchase@asagro.in',
    });

    const body = bodyOf(fetchMock);
    expect(body.from).toBe('"A S Agro via Yuva Polyprint" <info@yuvapolyprint.com>');
    expect(body.reply_to).toBe('purchase@asagro.in');
  });

  /* Every other mail this app sends goes out exactly as it did before. */
  it('leaves the configured sender untouched when no name is given', async () => {
    const fetchMock = stubResend();

    await sendEmail({
      to: ['buyer@asagro.in'],
      subject: 'Quotation #124',
      text: 'quotation',
      html: '<p>quotation</p>',
    });

    const body = bodyOf(fetchMock);
    expect(body.from).toBe('Yuva Polyprint <info@yuvapolyprint.com>');
    expect(body.reply_to).toBeUndefined();
  });
});
