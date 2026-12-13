/**
 * Everything the parent reads from us outside the website -- e-mails and SMS -- in the
 * language they used on the form (English or Kinyarwanda). Staff screens stay English.
 *
 * Keep the wording short and plain: many parents read these on a phone.
 */
export type ParentLang = "en" | "rw";

/** "fr" (older cases) and anything unknown fall back to English. */
export const langOf = (v: unknown): ParentLang => (String(v ?? "").toLowerCase() === "rw" ? "rw" : "en");

export interface AckInput {
  firstName: string;
  subject: string;
  lines: string;
  code: string;
  many: boolean;
  urgent: boolean;
  amashuri: boolean;
}

const EN = {
  desk: "Parent Help Desk",
  reference: "Reference",
  track: "Track my case",
  open: "Open my case",
  footer: "You get this e-mail because you raised a concern on the Parent Help Desk.",
  yourSchools: "Your programs",
  orOpen: "Button not working? Open this link:",
  copyHint: "Tip: touch and hold a code to copy it. The blue button below opens your case without typing anything.",
  sentBy: "Sent by Amashuri",
  ackIntro: (first: string, subject: string) => `Thank you, ${first}. We received your concern "${subject}".`,
  caseLabel: "Your case",
  codeLabel: "Your access code",
  codeNote: (many: boolean) => `Keep it private. With a reference and this code you can follow ${many ? "every case" : "your case"} and reply on the tracking page.`,
  ackNext: (a: { urgent: boolean; amashuri: boolean }): string =>
    a.urgent
      ? "Because it is about a child's safety, the program's safeguarding team was told at once. If a child is in danger now, call 116 (child helpline) or 112 (police)."
      : a.amashuri
        ? "Amashuri support will reply within 2 working days."
        : "The program aims to reply within 2 school days. We will e-mail you each time there is news.",
  codeIntro: "Here is your new access code. The old one no longer works.",
  casesWord: "Your cases",
  concernsCount: (n: number) => `${n} concerns`,

  ackSubject: (subject: string, refs: string) => `Received: ${subject} (${refs})`,
  ackHeading: "We received your concern",
  ack: (a: AckInput) =>
    `Thank you, ${a.firstName}. We received your concern "${a.subject}".\n\n` +
    `${a.many ? "Each one is its own case:" : "Your case:"}\n${a.lines}\n\n` +
    `Your access code: ${a.code}\nKeep it private. With a reference and this code you can follow ${a.many ? "every case" : "your case"} and reply on the tracking page.\n\n` +
    (a.urgent
      ? "Because it is about a child's safety, the program's safeguarding team was told at once. If a child is in danger now, call 116 (child helpline) or 112 (police)."
      : a.amashuri
        ? "Amashuri support will reply within 2 working days."
        : "The program aims to reply within 2 school days. We will e-mail you each time there is news."),

  replyHeading: "New reply to your concern",
  awaitingHeading: "The program needs your reply",
  resolvedHeading: "Your concern was resolved",
  resolvedTail: "If this does not solve it, reply from the tracking page within 14 days to reopen the case.",
  reviewHeading: "The program is looking at your concern",
  review: (program: string, amashuri: boolean) => `${amashuri ? "Amashuri support" : program} has started reviewing your concern. You will get an e-mail as soon as there is a reply.`,
  reopenedHeading: "Your concern was reopened",
  reopened: "The team reopened your case and is working on it again.",
  closedHeading: "Your case was closed",
  closed: "Your case is now closed. If you need more help, you can raise a new concern at any time.",
  autoClosed: (days: number) => `Your case was closed ${days} days after it was resolved. If you still need help, raise a new concern.`,
  duplicate: "This case repeats another one you sent, so it was closed. The other case stays open.",
  amashuriHeading: "Amashuri is now involved",
  amashuri: "Amashuri support is now following your case together with the program.",

  codeSubject: "Your Parent Help Desk access code",
  codeHeading: "Your new access code",
  code: (code: string, refs: string) => `Your new access code is ${code}.\nThe old one no longer works.\n\nYour cases: ${refs}`,

  sms: {
    ACK: "received your concern",
    REPLY: "replied to your concern",
    CODE: "sent your new access code by e-mail",
    STATUS: "updated your concern",
    read: "Read it",
  },
};

const RW: typeof EN = {
  desk: "Ubufasha bw'Ababyeyi",
  reference: "Nimero y'ikibazo",
  track: "Kurikirana ikibazo cyanjye",
  open: "Fungura ikibazo cyanjye",
  footer: "Wohererejwe iyi imeyili kuko watanze ikibazo ku rubuga rw'Ubufasha bw'Ababyeyi.",
  yourSchools: "Porogaramu zawe",
  orOpen: "Niba buto idakora, fungura iyi link:",
  copyHint: "Inama: kanda umwanya muto kuri kode kugira ngo uyikoporore. Buto iri hasi ifungura ikibazo cyawe utanditse ikintu.",
  sentBy: "Byoherejwe na Amashuri",
  ackIntro: (first: string, subject: string) => `Murakoze, ${first}. Twakiriye ikibazo cyawe "${subject}".`,
  caseLabel: "Ikibazo cyawe",
  codeLabel: "Kode yawe y'ibanga",
  codeNote: (many: boolean) => `Ntuyimenyeshe undi muntu. Ukoresheje nimero y'ikibazo n'iyi kode, ushobora gukurikirana ${many ? "ibibazo/ibyifuzo byawe byose" : "ikibazo cyawe"} no gusubiza ku rubuga.`,
  ackNext: (a: { urgent: boolean; amashuri: boolean }): string =>
    a.urgent
      ? "Kubera ko kireba umutekano w'umwana, itsinda rya porogaramu rishinzwe kurinda abana ryamenyeshejwe ako kanya. Niba hari umwana uri mu kaga ubu, hamagara 116 (ubufasha ku bana) cyangwa 112 (Polisi)."
      : a.amashuri
        ? "Itsinda ry'ubufasha rya Amashuri rizagusubiza mu minsi 2 y'akazi."
        : "Porogaramu igerageza gusubiza mu minsi 2 y'amasomo. Tuzakoherereza imeyili igihe cyose hari amakuru mashya.",
  codeIntro: "Dore kode yawe nshya y'ibanga. Iya mbere ntigikora.",
  casesWord: "Ibibazo/Ibyifuzo byawe",
  concernsCount: (n: number) => `ibibazo/ibyifuzo ${n}`,

  ackSubject: (subject: string, refs: string) => `Twakiriye: ${subject} (${refs})`,
  ackHeading: "Twakiriye ikibazo cyawe",
  ack: (a: AckInput) =>
    `Murakoze, ${a.firstName}. Twakiriye ikibazo cyawe "${a.subject}".\n\n` +
    `${a.many ? "Buri kimwe gifite nimero yacyo:" : "Ikibazo cyawe:"}\n${a.lines}\n\n` +
    `Kode yawe y'ibanga: ${a.code}\nNtuyimenyeshe undi muntu. Ukoresheje nimero y'ikibazo n'iyi kode, ushobora gukurikirana ${a.many ? "ibibazo/ibyifuzo byawe byose" : "ikibazo cyawe"} no gusubiza ku rubuga.\n\n` +
    (a.urgent
      ? "Kubera ko kireba umutekano w'umwana, itsinda rya porogaramu rishinzwe kurinda abana ryamenyeshejwe ako kanya. Niba hari umwana uri mu kaga ubu, hamagara 116 (ubufasha ku bana) cyangwa 112 (Polisi)."
      : a.amashuri
        ? "Itsinda ry'ubufasha rya Amashuri rizagusubiza mu minsi 2 y'akazi."
        : "Porogaramu igerageza gusubiza mu minsi 2 y'amasomo. Tuzakoherereza imeyili igihe cyose hari amakuru mashya."),

  replyHeading: "Porogaramu yasubije ikibazo cyawe",
  awaitingHeading: "Porogaramu ikeneye igisubizo cyawe",
  resolvedHeading: "Ikibazo cyawe cyakemutse",
  resolvedTail: "Niba bitagikemuye, subiza ku rubuga rwo gukurikirana mu minsi 14 kugira ngo ikibazo cyongere gifungurwe.",
  reviewHeading: "Porogaramu yatangiye gusuzuma ikibazo cyawe",
  review: (school: string, amashuri: boolean) => `${amashuri ? "Itsinda ry'ubufasha rya Amashuri ryatangiye" : `${school} yatangiye`} gusuzuma ikibazo cyawe. Uzahabwa imeyili igihe cyose hari igisubizo.`,
  reopenedHeading: "Ikibazo cyawe cyongeye gufungurwa",
  reopened: "Itsinda ryongeye gufungura ikibazo cyawe kandi rirongera kugikurikirana.",
  closedHeading: "Ikibazo cyawe cyafunzwe",
  closed: "Ikibazo cyawe cyafunzwe. Niba ukeneye ubundi bufasha, ushobora gutanga ikindi kibazo igihe icyo ari cyo cyose.",
  autoClosed: (days: number) => `Ikibazo cyawe cyafunzwe nyuma y'iminsi ${days} gikemutse. Niba ugikeneye ubufasha, tanga ikindi kibazo.`,
  duplicate: "Iki kibazo gisubiramo ikindi wohereje, ni yo mpamvu cyafunzwe. Ikindi kibazo kiracyakurikiranwa.",
  amashuriHeading: "Amashuri yinjiye mu kibazo cyawe",
  amashuri: "Itsinda ry'ubufasha rya Amashuri ubu rikurikiranye ikibazo cyawe rifatanyije na porogaramu.",

  codeSubject: "Kode yawe y'ibanga y'Ubufasha bw'Ababyeyi",
  codeHeading: "Kode yawe nshya y'ibanga",
  code: (code: string, refs: string) => `Kode yawe nshya y'ibanga ni ${code}.\nIya mbere ntigikora.\n\nIbibazo/Ibyifuzo byawe: ${refs}`,

  sms: {
    ACK: "ryakiriye ikibazo cyawe",
    REPLY: "ryasubije ikibazo cyawe",
    CODE: "ryakoherereje kode nshya kuri imeyili",
    STATUS: "ryavuguruye ikibazo cyawe",
    read: "Soma",
  },
};

export const parentText = (lang: unknown) => (langOf(lang) === "rw" ? RW : EN);
