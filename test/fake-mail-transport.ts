export interface SentMail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** In-memory stand-in for the nodemailer transport: tests read letters here, nothing goes out. */
export class FakeMailTransport {
  readonly sent: SentMail[] = [];

  sendMail(message: SentMail): Promise<{ messageId: string }> {
    this.sent.push(message);
    return Promise.resolve({ messageId: `fake-${this.sent.length}` });
  }

  clear(): void {
    this.sent.length = 0;
  }

  /** The link in the letter: `…/{locale}/{page}?token=…`. */
  static linkOf(mail: SentMail): URL {
    const match = /https?:\/\/\S+token=[\w-]+/.exec(mail.text);
    if (!match) throw new Error('No link with a token in the letter');
    return new URL(match[0]);
  }

  static tokenOf(mail: SentMail): string {
    return FakeMailTransport.linkOf(mail).searchParams.get('token')!;
  }
}
