/**
 * The public Parent Help Desk pages in English and Kinyarwanda (owner request 2026-12-12).
 * Staff screens stay English. The language the parent reads in is also the language of
 * every e-mail they get (backend services/parentDesk/parentText.ts): keep the two in step.
 *
 * The choice is remembered on the device; the first visit follows the browser.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

export type Lang = "en" | "rw";
const STORE_KEY = "amashuri.parentDesk.lang";

// ---------------------------------------------------------------------------
// Field-check messages (rules.ts)
// ---------------------------------------------------------------------------

export interface RuleText {
  nameNeeded: string;
  childNameNeeded: string;
  atLeast: (n: number) => string;
  atMost: (n: number) => string;
  lettersOnly: string;
  firstAndLast: string;
  emailNeeded: string;
  emailWrong: string;
  emailKeep: string;
  pickCountry: string;
  phoneNeeded: string;
  phoneDigits: (country: string, n: number) => string;
  phoneTooShort: (country: string, n: number) => string;
  phoneTooLong: (country: string, n: number) => string;
  phoneStartsWith: (country: string, starts: string) => string;
  phoneInvalid: (country: string) => string;
  phoneOtherCountry: string;
  titleNeeded: string;
  describe: string;
  tellMore: (n: number) => string;
  ownWords: string;
}

export const RULES_EN: RuleText = {
  nameNeeded: "Your name is needed.",
  childNameNeeded: "Write the child's name.",
  atLeast: (n) => `At least ${n} characters.`,
  atMost: (n) => `At most ${n} characters.`,
  lettersOnly: "Letters only, with spaces, hyphens or apostrophes.",
  firstAndLast: "Write the first and last name.",
  emailNeeded: "Your e-mail is needed: the school replies there.",
  emailWrong: "This e-mail address doesn't look right.",
  emailKeep: "Please use an e-mail address you keep.",
  pickCountry: "Pick the phone's country.",
  phoneNeeded: "Your phone number is needed.",
  phoneDigits: (c, n) => `${c} mobile: ${n} digits after the code.`,
  phoneTooShort: (c, n) => `Too short: ${c} mobile numbers have ${n} digits after the code.`,
  phoneTooLong: (c, n) => `Too long: ${c} mobile numbers have ${n} digits after the code.`,
  phoneStartsWith: (c, s) => `${c} mobile numbers start with ${s}.`,
  phoneInvalid: (c) => `This isn't a valid ${c} mobile number.`,
  phoneOtherCountry: "This number belongs to another country. Pick that country.",
  titleNeeded: "Give it a short title.",
  describe: "Describe what happened.",
  tellMore: (n) => `Tell a little more: at least ${n} characters.`,
  ownWords: "Please describe the problem in your own words (no links).",
};

const RULES_RW: RuleText = {
  nameNeeded: "Andika amazina yawe.",
  childNameNeeded: "Andika izina ry'umwana.",
  atLeast: (n) => `Nibura inyuguti ${n}.`,
  atMost: (n) => `Ntirenze inyuguti ${n}.`,
  lettersOnly: "Koresha inyuguti gusa (umwanya, akanyerezo cyangwa apositrofe biremewe).",
  firstAndLast: "Andika amazina abiri: izina n'irindi zina.",
  emailNeeded: "Andika imeyili yawe: ni ho program igusubiriza.",
  emailWrong: "Iyi imeyili ntisa neza.",
  emailKeep: "Koresha imeyili ukoresha buri gihe.",
  pickCountry: "Hitamo igihugu cya telefoni.",
  phoneNeeded: "Andika nimero ya telefoni yawe.",
  phoneDigits: (c, n) => `${c}: imibare ${n} nyuma ya kode y'igihugu.`,
  phoneTooShort: (c, n) => `Ni ngufi: nimero zo muri ${c} zigira imibare ${n} nyuma ya kode.`,
  phoneTooLong: (c, n) => `Ni ndende: nimero zo muri ${c} zigira imibare ${n} nyuma ya kode.`,
  phoneStartsWith: (c, s) => `Nimero za telefoni zigendanwa zo muri ${c} zitangirwa na ${s}.`,
  phoneInvalid: (c) => `Iyi si nimero ya telefoni igendanwa yo muri ${c}.`,
  phoneOtherCountry: "Iyi nimero ni iyo mu kindi gihugu. Hitamo icyo gihugu.",
  titleNeeded: "Andika umutwe mugufi.",
  describe: "Sobanura ibyabaye.",
  tellMore: (n) => `Sobanura gato birenzeho: nibura inyuguti ${n}.`,
  ownWords: "Sobanura ikibazo mu magambo yawe (nta mihuza/links).",
};

// ---------------------------------------------------------------------------
// Page text
// ---------------------------------------------------------------------------

const EN = {
  lang: "English",
  langShort: "EN",
  switchTo: "Hindura ururimi: Kinyarwanda",
  desk: "Parent Help Desk",
  by: "by Amashuri",
  privateNote: "Private: only the programs you choose see this.",
  visitsNote: "We record visits (IP address, approximate place) for security.",
  privacy: "Privacy",
  ok: "OK",
  looksGood: "Looks good",
  optional: "optional",
  more: (n: number) => `${n} more`,

  steps: {
    schools: { label: "Programs", blurb: "Where your children study", title: "Which program is it about?" },
    you: { label: "You", blurb: "How the program reaches you", title: "About you" },
    children: { label: "Children", blurb: "Names only", title: "Your children" },
    concern: { label: "Concern", blurb: "What happened", title: "What is it about?" },
    send: { label: "Send", blurb: "Check and send", title: "Check and send" },
  },
  stepOf: (i: number, n: number) => `Step ${i} of ${n}`,
  progress: "Progress",
  stepsNav: "Steps",
  railTitle: "Raise a concern with your child's program",
  railBlurb: "About 3 minutes. The program answers within two school days, child-safety concerns within 4 hours.",
  writingTo: "Writing to",
  trackSent: "Track a concern you sent",
  trackShort: "Track a concern",
  noAccount: "No account needed",
  back: "Back",
  next: "Continue",
  send: "Send",
  sendTo: (n: number) => `Send to ${n} programs`,
  sending: "Sending…",
  loadFailTitle: "We couldn't open the help desk",
  loadFail: "We couldn't load the programs.",
  tryAgain: "Try again",
  loadingSchools: "Loading programs",

  // Programs
  schoolsIntro: "Children in different programs? Pick them all: each program gets only its own part.",
  picked: (n: number, max: number) => `${n} of ${max} picked`,
  searchSchools: "Search program or district",
  noSchools: "No program takes concerns online yet.",
  noSchoolMatch: (q: string) => `No program matches “${q}”.`,
  pickSchool: "Pick at least one program.",
  maxSchools: (n: number) => `At most ${n} programs at once.`,

  // You
  fullName: "Full name",
  fullNamePh: "First and last name",
  relation: "You are the child's",
  relations: { MOTHER: "Mother", FATHER: "Father", GUARDIAN: "Guardian", OTHER: "Other" },
  pickRelation: "Choose how you are related to the child.",
  phone: "Mobile number",
  phoneHint: "The program may call or text this number.",
  phoneCountry: (name: string, dial: string) => `Phone country: ${name} ${dial}`,
  searchCountry: "Search country or code",
  noCountry: (q: string) => `No country matches “${q}”.`,
  countrySet: (name: string) => `Country set to ${name}`,
  email: "E-mail",
  emailHint: "Your reference, code and every reply come here.",
  didYouMean: "Did you mean",
  reach: "Best way to reach you",
  contact: { CALL: "Call", WHATSAPP: "WhatsApp", EMAIL: "E-mail", SMS: "SMS" },
  soon: "soon",
  smsSoon: "SMS replies are not available yet.",

  // Children
  childrenIntro: "Names only, as the program knows them.",
  childrenMany: "Tap the program each child is in.",
  childrenNoId: "",
  noChildren: "No child added yet.",
  addChildTitle: "Add a child",
  editChildTitle: "Edit child",
  childName: "Child's full name",
  whichSchool: "Program",
  save: "Save",
  add: "Add",
  cancel: "Cancel",
  close: "Close",
  editChild: (name: string) => `Edit ${name}`,
  childAdded: (name: string) => `${name} added`,
  childRemoved: (name: string) => `${name} removed`,
  childrenCount: (n: number, max: number) => `${n} of ${max}`,
  searchTopic: "Search a topic",
  pickTopic: "Choose a topic",
  noTopic: (q: string) => `No topic matches “${q}”.`,
  child: (i: number) => `Child ${i}`,
  childPh: "Child's full name",
  removeChild: (i: number) => `Remove child ${i}`,
  schoolOfChild: (i: number) => `Program of child ${i}`,
  addChild: "Add a child",
  pickChildSchool: "Choose this child's program.",
  childTwice: "This child is already on the list.",
  everySchool: "Every program you picked needs at least one child.",
  oneChild: "Add at least one child.",

  // Concern
  about: "It is about",
  pickCategory: "Choose what it is about.",
  categories: {
    teaching: "Teaching & learning",
    marks: "Marks, reports & exams",
    fees: "Fees & payments",
    discipline: "Discipline & behaviour",
    safety: "Child safety & wellbeing",
    staff: "Staff conduct",
    facilities: "Transport, meals & facilities",
    communication: "Communication with the program",
    app: "Amashuri app & sign-in",
    other: "Something else",
  } as Record<string, string>,
  urgentNote: "Marked urgent. The program's safeguarding team is told at once and replies within 4 hours. If a child is in danger now, call 116 or the police on 112.",
  amashuriNote: "Amashuri's support team answers this one, not the program.",
  title: "Title",
  titlePh: "e.g. Maths mark missing on the report",
  what: "What happened?",
  whatShort: "What happened?",
  whatHint: "When, where and who was involved. Facts help most.",
  whatPh: "Describe the problem in a few sentences.",
  solution: "What would solve it?",
  solutionHint: "Your idea helps the program act faster.",
  solutionPh: "e.g. Correct the mark and send me the new report.",
  solutionLabel: "Your suggested solution",
  grade: "Grade",
  gradePick: "Choose a grade",
  gradeSearch: "Search a grade",
  gradeNone: (q: string) => `No grade matches “${q}”.`,
  gradeHint: "The grade your child is in, in this program.",
  concernsTitle: (n: number) => (n > 1 ? `${n} concerns` : "Your concern"),
  addConcern: "Add another concern",
  addConcernTitle: "Another concern",
  editConcernTitle: "Edit concern",
  sameDetails: (who: string) => `Same details and children: ${who}.`,
  removeConcern: (title: string) => `Remove ${title}`,
  editConcern: (title: string) => `Edit ${title}`,
  concernAdded: "Concern added",
  concernRemoved: "Concern removed",
  titleTwice: "Two concerns have the same title.",
  totalCases: (n: number) => `${n} cases in total: one per concern and program.`,

  // Send
  concern: "Concern",
  edit: "Edit",
  editWhat: (what: string) => `Edit ${what}`,
  from: "From",
  goesTo: "Goes to",
  casesPerSchool: (n: number) => `${n} cases, one per program`,
  ownPart: "Each program sees only its own children and never the other programs.",
  after1: "You get a reference and a 6-digit access code, also by e-mail.",
  after2Urgent: "The safeguarding team replies within 4 hours.",
  after2: "The program replies within two school days.",
  after3: "Follow every reply at amashuri.com/parents/track.",
  whatNext: "What happens next",
  consent: (many: boolean) => `I agree that ${many ? "these programs" : "the program"} and Amashuri may use these details to handle my concern. They are deleted two years after it is closed.`,
  consentNeeded: "Please agree so the program may use these details.",
  checkFirst: "Some details need a look before sending.",
  captchaFirst: "Please complete the quick check first.",
  sentMany: (n: number) => `Sent to ${n} programs`,
  sentOne: "Your concern was sent",
  sendFailed: "We couldn't send it. Please try again.",

  // Done
  done: "Done",
  doneRail: "Thank you. Your concern is with the program.",
  doneRailBlurb: "Keep your reference and access code: they open your case on any device.",
  emailed: "Confirmation sent to",
  emailedNote: "Check your inbox (and spam) for the reference and code.",
  checkInbox: "Check your e-mail",
  inboxBody: (email: string) => `We sent a confirmation to ${email}. Tap “Track my case” in it to follow every reply, with no code to type.`,
  openMail: (app: string) => `Open ${app}`,
  spamHint: "Not there in a few minutes? Look in Spam or Promotions.",
  stepSent: "Concern sent",
  stepEmailed: "Confirmation e-mailed to you",
  stepReply: (when: string) => `First reply by ${when}`,
  stepUpdates: "Every reply also comes to your e-mail",
  remembered: "This device stays signed in to your case for 30 days.",
  openedFromLink: "Opened from your e-mail",
  paste: "Paste",
  pastedBoth: "Reference and code pasted",
  pasteNothing: "No reference or code found in what you copied.",
  pasteBlocked: "Press and hold in the box, then choose Paste.",
  notEmailed: "We couldn't send the confirmation e-mail to",
  notEmailedNote: "Your concern was received. Copy or save the code below: you need it to follow your case.",
  accessCode: "Access code",
  codePrivate: (many: boolean) => `Keep it private. With a reference, it opens ${many ? "all your cases" : "your case"}.`,
  copyAll: "Copy all",
  copied: "Copied",
  copiedToast: "Reference and code copied",
  copyFail: "Couldn't copy. Write them down instead.",
  saveText: "Save as text",
  savedToast: "Saved to your downloads",
  yourCases: "Your cases",
  urgent: "Urgent",
  amashuriSupport: "Amashuri support",
  replyBy: (when: string) => `Reply expected by ${when}`,
  raiseAnother: "Raise another",
  trackIt: "Track it",
  textTrack: "Track",

  // Track
  trackRailTitle: "Follow your concern",
  trackRailBlurb: "Your reference and access code are in the e-mail we sent. One code opens every program you wrote to.",
  raiseNew: "Raise a new concern",
  trackTitle: "Track a concern",
  forgotTitle: "Get your code again",
  opening: "Opening your case…",
  reference: "Reference",
  refHint: "Like PHD-2026-00042: it is in your e-mail.",
  refShort: "Like PHD-2026-00042.",
  codeHint: "The 6-digit code from your e-mail.",
  forgot: "Forgot the code?",
  openCase: "Open my case",
  casesOpened: (n: number) => (n > 1 ? `${n} cases opened` : "Case opened"),
  signedOut: "Signed out of your case",
  forgotIntro: "We send the code again to the e-mail you used. Nothing is shown here, to keep your case private.",
  emailUsed: "E-mail you used",
  sendCode: "Send the code",
  codeOnWay: "If the details match, the code is on its way",
  codeSentNote: (email: string) => `If ${email} is the address on this case, a new e-mail with your code is on its way. Check spam too.`,
  backToTrack: "Back to tracking",
  sendCodeFail: "Couldn't send it. Try again later.",
  refresh: "Refresh",
  updated: "Updated",
  leave: "Close my case on this device",
  sent: (when: string) => `Sent ${when}`,
  status: {
    RECEIVED: "Received",
    UNDER_REVIEW: "Under review",
    IN_PROGRESS: "In progress",
    AWAITING_PARENT: "Awaiting your reply",
    RESOLVED: "Resolved",
    CLOSED: "Closed",
    REJECTED: "Closed",
  } as Record<string, string>,
  progressSteps: ["Received", "Under review", "In progress", "Resolved"],
  needsReply: "needs your reply",
  waitingYou: "The program is waiting for your reply.",
  resolved: (until: string | null) => `Resolved.${until ? ` Not solved? Reply by ${until} to reopen it.` : ""}`,
  isClosed: "This case is closed.",
  working: "The program is working on it.",
  dueBy: (when: string) => `A first reply is due by ${when}.`,
  soonReply: "The program will reply soon.",
  resolution: "Resolution",
  reopenLabel: "Not solved? Reply to reopen",
  yourReply: "Your reply",
  replyPh: "Write to the program",
  writeReply: "Write your reply.",
  reopenSend: "Reopen and send",
  sendReply: "Send reply",
  reopened: "Case reopened. The program has been told.",
  replySent: "Reply sent to the program",
  replyFail: "Couldn't send your reply.",
  messages: "Messages",
  update: "Update",
  you: "You",
  yourConcern: "Your concern",
  topicLabel: "Topic",
  childrenLabel: "Children",
  schoolLabel: "Program",
  sentLabel: "Sent",
  statusLabel: "Status",
  showMore: "Show all",
  showLess: "Show less",
  copyRef: "Copy the reference",
  refCopied: "Reference copied",
  refreshTip: "Check for new replies",
  signOut: "Sign out",
  conversation: "Conversation",
  noMessages: "No messages yet. The program's replies will appear here.",
  closedNoReply: "This case is closed. To raise something new, start a new concern.",
  sendHint: "Ctrl + Enter to send",
  yourReference: "Your reference",
  keepRef: "Keep it with your access code to come back.",
  trackNext: [
    "The program reads your concern and may call you.",
    "Their replies arrive here and by e-mail.",
    "Once it is resolved, you have 14 days to reply and reopen it.",
  ],
  amashuri: "Amashuri",
  linkExpired: "This link has expired",
  openingShort: "Opening your case…",
  oneMoment: "One moment",
  trackWithRef: "Track with your reference",
  /** Fixed texts the server writes into a case's history. */
  system: {
    "Received.": "Received.",
    "Received. Amashuri support will help with this.": "Received. Amashuri support will help with this.",
    "Reopened by the parent.": "Reopened by the parent.",
    "Amashuri support is now following this case with the school.": "Amashuri support is now following this case with the program.",
  } as Record<string, string>,
  autoClosed: (days: string) => `Closed automatically ${days} days after it was resolved.`,

  /** Server answers, by code (field messages from the server stay as sent). */
  errors: {
    RATE_LIMITED: "You have sent several concerns today. Please follow them with Track my case, or try again tomorrow.",
    DUPLICATE: "You already sent this concern today. Use Track my case to follow it.",
    NOT_FOUND: "That reference and code don't match. Check both and try again.",
    LOCKED: "Too many wrong codes. Try again later, or ask for a new code.",
    CLOSED: "This case is closed. Raise a new concern if you need more help.",
    VALIDATION: "Please check the highlighted fields.",
    NETWORK: "No connection. Check your internet and try again.",
  } as Record<string, string>,
  rules: RULES_EN,
};

export type DeskText = typeof EN;

const RW: DeskText = {
  lang: "Kinyarwanda",
  langShort: "RW",
  switchTo: "Change language: English",
  desk: "Ubufasha bw'Ababyeyi",
  by: "na Amashuri",
  privateNote: "Ibanga: porogaramu uhitamo ni zo zonyine zibibona.",
  visitsNote: "Tubika amakuru y'abasura urubuga (IP, aho baherereye) ku mpamvu z'umutekano.",
  privacy: "Ibanga",
  ok: "Sawa",
  looksGood: "Ni byiza",
  optional: "si ngombwa",
  more: (n) => `hasigaye ${n}`,

  steps: {
    schools: { label: "Porogaramu", blurb: "Aho abana bawe biga", title: "Porogaramu ni iyihe?" },
    you: { label: "Wowe", blurb: "Uko porogaramu izakubona", title: "Umwirondoro wawe" },
    children: { label: "Abana", blurb: "Amazina gusa", title: "Abana bawe" },
    concern: { label: "Ibibazo/Ibyifuzo", blurb: "Ibyabaye", title: "Ibibazo/Ibyifuzo birebana n'iki?" },
    send: { label: "Ohereza", blurb: "Genzura wohereze", title: "Genzura wohereze" },
  },
  stepOf: (i, n) => `Intambwe ${i} kuri ${n}`,
  progress: "Aho ugeze",
  stepsNav: "Intambwe",
  railTitle: "Geza ikibazo cyangwa icyifuzo kuri porogaramu y'umwana wawe",
  railBlurb: "Bitwara iminota 3. Porogaramu isubiza mu minsi 2 y'amasomo; ibibazo by'umutekano w'umwana mu masaha 4.",
  writingTo: "Wandikira",
  trackSent: "Kurikirana ikibazo wohereje",
  trackShort: "Kurikirana ikibazo",
  noAccount: "Nta konti ikenewe",
  back: "Subira inyuma",
  next: "Komeza",
  send: "Ohereza",
  sendTo: (n) => `Ohereza kuri porogaramu ${n}`,
  sending: "Birimo koherezwa…",
  loadFailTitle: "Ntitwashoboye gufungura urubuga",
  loadFail: "Ntitwashoboye kubona urutonde rwa porogaramu.",
  tryAgain: "Ongera ugerageze",
  loadingSchools: "Porogaramu ziri kuza",

  schoolsIntro: "Abana bawe biga muri porogaramu zitandukanye? Hitamo zose: buri porogaramu ibona ibiyireba gusa.",
  picked: (n, max) => `${n} kuri ${max} yatoranyijwe`,
  searchSchools: "Shakisha porogaramu cyangwa akarere",
  noSchools: "Nta porogaramu iratangira kwakira ibibazo kuri internet.",
  noSchoolMatch: (q) => `Nta porogaramu ihuye na “${q}”.`,
  pickSchool: "Hitamo nibura porogaramu imwe.",
  maxSchools: (n) => `Ntibirenze porogaramu ${n} icyarimwe.`,

  fullName: "Amazina yombi",
  fullNamePh: "Izina n'irindi zina",
  relation: "Isano n'umwana",
  relations: { MOTHER: "Mama", FATHER: "Papa", GUARDIAN: "Umurera", OTHER: "Undi" },
  pickRelation: "Hitamo isano ufitanye n'umwana.",
  phone: "Telefoni igendanwa",
  phoneHint: "Porogaramu ishobora kuguhamagara cyangwa kukwandikira kuri iyi nimero.",
  phoneCountry: (name, dial) => `Igihugu cya telefoni: ${name} ${dial}`,
  searchCountry: "Shakisha igihugu cyangwa kode",
  noCountry: (q) => `Nta gihugu gihuye na “${q}”.`,
  countrySet: (name) => `Igihugu cyahinduwe: ${name}`,
  email: "Imeyili",
  emailHint: "Nimero y'ikibazo, kode n'ibisubizo byose bizaza hano.",
  didYouMean: "Washakaga kuvuga",
  reach: "Uburyo bwiza bwo kukugeraho",
  contact: { CALL: "Guhamagara", WHATSAPP: "WhatsApp", EMAIL: "Imeyili", SMS: "SMS" },
  soon: "vuba",
  smsSoon: "Ibisubizo kuri SMS ntibiraboneka.",

  childrenIntro: "Amazina gusa, nk'uko porogaramu ibazi.",
  childrenMany: "Kanda porogaramu buri mwana yigamo.",
  childrenNoId: "",
  noChildren: "Nta mwana urongerwaho.",
  addChildTitle: "Ongeraho umwana",
  editChildTitle: "Hindura umwana",
  childName: "Amazina yombi y'umwana",
  whichSchool: "Porogaramu",
  save: "Bika",
  add: "Ongeraho",
  cancel: "Reka",
  close: "Funga",
  editChild: (name) => `Hindura ${name}`,
  childAdded: (name) => `${name} yongeweho`,
  childRemoved: (name) => `${name} yakuweho`,
  childrenCount: (n, max) => `${n} kuri ${max}`,
  searchTopic: "Shakisha ingingo",
  pickTopic: "Hitamo ingingo",
  noTopic: (q) => `Nta ngingo ihuye na “${q}”.`,
  child: (i) => `Umwana ${i}`,
  childPh: "Amazina yombi y'umwana",
  removeChild: (i) => `Kuraho umwana ${i}`,
  schoolOfChild: (i) => `Porogaramu y'umwana ${i}`,
  addChild: "Ongeraho umwana",
  pickChildSchool: "Hitamo porogaramu y'uyu mwana.",
  childTwice: "Uyu mwana asanzwe ari ku rutonde.",
  everySchool: "Buri porogaramu wahisemo igomba kugira nibura umwana umwe.",
  oneChild: "Ongeraho nibura umwana umwe.",

  about: "Birebana na",
  pickCategory: "Hitamo icyo birebana na cyo.",
  categories: {
    teaching: "Imyigishirize n'imyigire",
    marks: "Amanota, raporo n'ibizamini",
    fees: "Amafaranga y'ishuri n'ubwishyu",
    discipline: "Ikinyabupfura n'imyitwarire",
    safety: "Umutekano n'imibereho by'umwana",
    staff: "Imyitwarire y'abakozi",
    facilities: "Ingendo, amafunguro n'ibikorwa remezo",
    communication: "Itumanaho na porogaramu",
    app: "Porogaramu ya Amashuri no kwinjira",
    other: "Ikindi",
  },
  urgentNote: "Cyihutirwa. Itsinda rya porogaramu rishinzwe kurinda abana rihita rimenyeshwa kandi rigasubiza mu masaha 4. Niba hari umwana uri mu kaga ubu, hamagara 116 cyangwa Polisi kuri 112.",
  amashuriNote: "Iki kibazo gisubizwa n'itsinda ry'ubufasha rya Amashuri, si porogaramu.",
  title: "Umutwe",
  titlePh: "urugero: Amanota y'imibare ntari kuri raporo",
  what: "Sobanura ikibazo/icyifuzo mu buryo bwumvikana",
  whatShort: "Ibisobanuro",
  whatHint: "Ryari, he, n'abo bireba. Ukuri ni ko gufasha cyane.",
  whatPh: "Sobanura ikibazo mu nteruro nke.",
  solution: "Gutanga inama",
  solutionHint: "Tanga inama y'uburyo bikemuka.",
  solutionPh: "Urugero: Gukosora amanota no kunyoherereza raporo nshya.",
  solutionLabel: "Inama watanze",
  grade: "Ishuri",
  gradePick: "Hitamo ishuri (urugero: G2)",
  gradeSearch: "Shakisha ishuri",
  gradeNone: (q: string) => `Nta shuri rihuye na “${q}”.`,
  gradeHint: "Ishuri umwana yigamo muri iyi porogaramu.",
  concernsTitle: (n: number) => (n > 1 ? `Ibibazo/Ibyifuzo ${n}` : "Ikibazo/Icyifuzo cyawe"),
  addConcern: "Ongeraho ikindi kibazo/icyifuzo",
  addConcernTitle: "Ikindi kibazo/icyifuzo",
  editConcernTitle: "Hindura ikibazo",
  sameDetails: (who: string) => `Imyirondoro n'abana ni bimwe: ${who}.`,
  removeConcern: (title: string) => `Kuraho ${title}`,
  editConcern: (title: string) => `Hindura ${title}`,
  concernAdded: "Ikibazo cyongeweho",
  concernRemoved: "Ikibazo cyakuweho",
  titleTwice: "Ibibazo/Ibyifuzo bibiri bifite umutwe umwe.",
  totalCases: (n: number) => `Ibibazo/Ibyifuzo ${n} byose hamwe: kimwe kuri buri kibazo na buri porogaramu.`,

  concern: "Ikibazo",
  edit: "Hindura",
  editWhat: (what) => `Hindura ${what}`,
  from: "Uwohereje",
  goesTo: "Kizajya",
  casesPerSchool: (n) => `Ibibazo/Ibyifuzo ${n}, kimwe kuri buri porogaramu`,
  ownPart: "Buri porogaramu ibona abana bayo gusa, ntimenya izindi porogaramu.",
  after1: "Urahabwa nimero y'ikibazo na kode y'imibare 6, no kuri imeyili.",
  after2Urgent: "Itsinda rishinzwe kurinda abana risubiza mu masaha 4.",
  after2: "Porogaramu isubiza mu minsi 2 y'amasomo.",
  after3: "Kurikirana ibisubizo byose kuri amashuri.com/parents/track.",
  whatNext: "Ibikurikiraho",
  consent: (many) => `Nemeye ko ${many ? "izi porogaramu" : "iyi porogaramu"} na Amashuri bakoresha aya makuru mu gukemura ikibazo cyanjye. Asibwa nyuma y'imyaka ibiri gifunzwe.`,
  consentNeeded: "Emeza kugira ngo porogaramu ikoreshe aya makuru.",
  checkFirst: "Hari amakuru akeneye gukosorwa mbere yo kohereza.",
  captchaFirst: "Banza urangize igenzura rito.",
  sentMany: (n) => `Byoherejwe kuri porogaramu ${n}`,
  sentOne: "Ikibazo cyawe cyoherejwe",
  sendFailed: "Ntitwashoboye kucyohereza. Ongera ugerageze.",

  done: "Byarangiye",
  doneRail: "Murakoze. Ikibazo cyawe cyageze kuri porogaramu.",
  doneRailBlurb: "Bika nimero y'ikibazo na kode: bifungura ikibazo cyawe ku gikoresho icyo ari cyo cyose.",
  emailed: "Imeyili yemeza yoherejwe kuri",
  emailedNote: "Reba muri imeyili zawe (na spam) urebe nimero y'ikibazo na kode.",
  checkInbox: "Reba imeyili yawe",
  inboxBody: (email: string) => `Twakoherereje ubutumwa kuri ${email}. Kanda «Kurikirana ikibazo cyanjye» muri bwo ukurikirane ibisubizo byose, nta kode wandika.`,
  openMail: (app: string) => `Fungura ${app}`,
  spamHint: "Nta kirimo mu minota mike? Reba muri Spam cyangwa Promotions.",
  stepSent: "Ikibazo cyoherejwe",
  stepEmailed: "Imeyili yemeza yakoherejwe",
  stepReply: (when: string) => `Igisubizo cya mbere bitarenze ${when}`,
  stepUpdates: "Buri gisubizo kizaza no kuri imeyili yawe",
  remembered: "Iki gikoresho kizakomeza gufungura ikibazo cyawe iminsi 30.",
  openedFromLink: "Cyafunguwe uhereye kuri imeyili yawe",
  paste: "Komeka",
  pastedBoth: "Nimero y'ikibazo na kode byometswe",
  pasteNothing: "Nta nimero y'ikibazo cyangwa kode biri mu byo wakopororoye.",
  pasteBlocked: "Kanda igihe kirekire mu kazu, uhitemo Paste.",
  notEmailed: "Ntitwashoboye kohereza imeyili yemeza kuri",
  notEmailedNote: "Ikibazo cyawe cyakiriwe. Koporora cyangwa ubike kode iri hasi: uzayikenera gukurikirana ikibazo.",
  accessCode: "Kode y'ibanga",
  codePrivate: (many) => `Ntuyimenyeshe undi. Hamwe na nimero y'ikibazo, ifungura ${many ? "ibibazo/ibyifuzo byawe byose" : "ikibazo cyawe"}.`,
  copyAll: "Koporora byose",
  copied: "Byakoporowe",
  copiedToast: "Nimero na kode byakoporowe",
  copyFail: "Ntibyakoporowe. Byandike ahandi.",
  saveText: "Bika nk'inyandiko",
  savedToast: "Byabitswe mu byo wakuruye",
  yourCases: "Ibibazo/Ibyifuzo byawe",
  urgent: "Cyihutirwa",
  amashuriSupport: "Ubufasha bwa Amashuri",
  replyBy: (when) => `Igisubizo gitegerejwe bitarenze ${when}`,
  raiseAnother: "Tanga ikindi",
  trackIt: "Kurikirana",
  textTrack: "Kurikirana",

  trackRailTitle: "Kurikirana ikibazo cyawe",
  trackRailBlurb: "Nimero y'ikibazo na kode biri muri imeyili twakoherereje. Kode imwe ifungura porogaramu zose wandikiye.",
  raiseNew: "Tanga ikibazo gishya",
  trackTitle: "Kurikirana ikibazo",
  forgotTitle: "Ongera ubone kode",
  opening: "Ikibazo cyawe kirimo gufunguka…",
  reference: "Nimero y'ikibazo",
  refHint: "Nka PHD-2026-00042: iri muri imeyili yawe.",
  refShort: "Nka PHD-2026-00042.",
  codeHint: "Kode y'imibare 6 iri muri imeyili yawe.",
  forgot: "Wibagiwe kode?",
  openCase: "Fungura ikibazo cyanjye",
  casesOpened: (n) => (n > 1 ? `Ibibazo/Ibyifuzo ${n} byafunguwe` : "Ikibazo cyafunguwe"),
  signedOut: "Wasohotse mu kibazo cyawe",
  forgotIntro: "Twongera kohereza kode kuri imeyili wakoresheje. Nta kintu kigaragazwa hano, kugira ngo ikibazo cyawe gikomeze kuba ibanga.",
  emailUsed: "Imeyili wakoresheje",
  sendCode: "Ohereza kode",
  codeOnWay: "Niba amakuru ahuye, kode iri mu nzira",
  codeSentNote: (email) => `Niba ${email} ari yo imeyili y'iki kibazo, imeyili nshya irimo kode iri mu nzira. Reba no muri spam.`,
  backToTrack: "Subira ku gukurikirana",
  sendCodeFail: "Ntibyoherejwe. Ongera ugerageze nyuma.",
  refresh: "Vugurura",
  updated: "Byavuguruwe",
  leave: "Funga ikibazo cyanjye kuri iki gikoresho",
  sent: (when) => `Cyoherejwe ${when}`,
  status: {
    RECEIVED: "Cyakiriwe",
    UNDER_REVIEW: "Kirimo gusuzumwa",
    IN_PROGRESS: "Kirimo gukemurwa",
    AWAITING_PARENT: "Gitegereje igisubizo cyawe",
    RESOLVED: "Cyakemutse",
    CLOSED: "Cyafunzwe",
    REJECTED: "Cyafunzwe",
  },
  progressSteps: ["Cyakiriwe", "Gisuzumwa", "Gikemurwa", "Cyakemutse"],
  needsReply: "gikeneye igisubizo cyawe",
  waitingYou: "Porogaramu itegereje igisubizo cyawe.",
  resolved: (until) => `Cyakemutse.${until ? ` Ntibyakemutse? Subiza bitarenze ${until} kugira ngo cyongere gifungurwe.` : ""}`,
  isClosed: "Iki kibazo cyafunzwe.",
  working: "Porogaramu irimo kugikemura.",
  dueBy: (when) => `Igisubizo cya mbere gitegerejwe bitarenze ${when}.`,
  soonReply: "Porogaramu izagusubiza vuba.",
  resolution: "Uko cyakemutse",
  reopenLabel: "Ntibyakemutse? Subiza kugira ngo cyongere gifungurwe",
  yourReply: "Igisubizo cyawe",
  replyPh: "Andikira porogaramu",
  writeReply: "Andika igisubizo cyawe.",
  reopenSend: "Ongera ugifungure wohereze",
  sendReply: "Ohereza igisubizo",
  reopened: "Ikibazo cyongeye gufungurwa. Porogaramu yabimenyeshejwe.",
  replySent: "Igisubizo cyoherejwe kuri porogaramu",
  replyFail: "Igisubizo cyawe nticyoherejwe.",
  messages: "Ubutumwa",
  update: "Amakuru mashya",
  you: "Wowe",
  yourConcern: "Ikibazo cyawe",
  topicLabel: "Ingingo",
  childrenLabel: "Abana",
  schoolLabel: "Porogaramu",
  sentLabel: "Cyoherejwe",
  statusLabel: "Aho bigeze",
  showMore: "Erekana byose",
  showLess: "Erekana bike",
  copyRef: "Koporora nimero",
  refCopied: "Nimero yakoporowe",
  refreshTip: "Reba niba hari ibisubizo bishya",
  signOut: "Sohoka",
  conversation: "Ikiganiro",
  noMessages: "Nta butumwa buraza. Ibisubizo bya porogaramu bizagaragara hano.",
  closedNoReply: "Iki kibazo cyarafunzwe. Niba ufite ikindi kibazo, tanga ikibazo gishya.",
  sendHint: "Ctrl + Enter kohereza",
  yourReference: "Nimero y'ikibazo cyawe",
  keepRef: "Yibike hamwe na kode yawe kugira ngo uzagaruke.",
  trackNext: [
    "Porogaramu isoma ikibazo cyawe, ishobora no kuguhamagara.",
    "Ibisubizo byabo biza hano no kuri imeyili.",
    "Iyo cyakemutse, ufite iminsi 14 yo gusubiza ngo cyongere gifungurwe.",
  ],
  amashuri: "Amashuri",
  linkExpired: "Iyi link yarangiye",
  openingShort: "Ikibazo cyawe kirimo gufunguka…",
  oneMoment: "Akanya gato",
  trackWithRef: "Kurikirana ukoresheje nimero y'ikibazo",
  system: {
    "Received.": "Cyakiriwe.",
    "Received. Amashuri support will help with this.": "Cyakiriwe. Itsinda ry'ubufasha rya Amashuri rizagufasha.",
    "Reopened by the parent.": "Cyongeye gufungurwa n'umubyeyi.",
    "Amashuri support is now following this case with the school.": "Itsinda ry'ubufasha rya Amashuri ubu rikurikiranye iki kibazo rifatanyije na porogaramu.",
  },
  autoClosed: (days) => `Cyafunzwe ku buryo bwikora nyuma y'iminsi ${days} gikemutse.`,

  errors: {
    RATE_LIMITED: "Wohereje ibibazo/ibyifuzo byinshi uyu munsi. Bikurikirane ukoresheje «Kurikirana ikibazo», cyangwa wongere ugerageze ejo.",
    DUPLICATE: "Iki kibazo wari wacyohereje uyu munsi. Gikurikirane ukoresheje «Kurikirana ikibazo».",
    NOT_FOUND: "Nimero y'ikibazo na kode ntibihuye. Bigenzure wongere ugerageze.",
    LOCKED: "Wagerageje kode zitari zo kenshi. Ongera ugerageze nyuma, cyangwa usabe kode nshya.",
    CLOSED: "Iki kibazo cyafunzwe. Tanga ikindi kibazo niba ukeneye ubundi bufasha.",
    VALIDATION: "Genzura ahagaragajwe.",
    NETWORK: "Nta internet. Genzura umuyoboro wawe wongere ugerageze.",
  },
  rules: RULES_RW,
};

export const TEXT: Record<Lang, DeskText> = { en: EN, rw: RW };

/** Server message by code, in the parent's language (unknown codes keep the server's text). */
export const errorText = (t: DeskText, err: { code?: string; message?: string } | null | undefined, fallback: string) =>
  (err?.code && t.errors[err.code]) || (err && !err.code && !err.message ? t.errors.NETWORK : null) || err?.message || fallback;

/** A history line the server wrote ("Received.") in the parent's language. */
export const systemText = (t: DeskText, text: string | null) => {
  if (!text) return text;
  if (t.system[text]) return t.system[text];
  const auto = /^Closed automatically (\d+) days after it was resolved\.$/.exec(text);
  return auto ? t.autoClosed(auto[1]) : text;
};

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

/** True once the parent has picked a language on this device. */
export function langChosen(): boolean {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    return saved === "en" || saved === "rw";
  } catch {
    return true; // private mode: never nag
  }
}

export function guessLang(): Lang {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === "en" || saved === "rw") return saved;
  } catch {
    /* private mode */
  }
  try {
    if ((navigator.languages ?? [navigator.language]).some((l) => l?.toLowerCase().startsWith("rw"))) return "rw";
  } catch {
    /* no navigator */
  }
  return "en";
}

const Ctx = createContext<{ lang: Lang; t: DeskText; setLang: (l: Lang) => void; chosen: boolean }>({ lang: "en", t: EN, setLang: () => undefined, chosen: true });

export const DeskLangProvider: React.FC<{ children: React.ReactNode; initial?: Lang }> = ({ children, initial }) => {
  const [lang, setLangState] = useState<Lang>(() => initial ?? guessLang());
  const [chosen, setChosen] = useState<boolean>(() => initial != null || langChosen());
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    setChosen(true);
    try {
      localStorage.setItem(STORE_KEY, l);
    } catch {
      /* private mode */
    }
  }, []);
  useEffect(() => {
    const prev = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = prev;
    };
  }, [lang]);
  const value = useMemo(() => ({ lang, t: TEXT[lang], setLang, chosen }), [lang, setLang, chosen]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

export const useDeskText = () => useContext(Ctx);

/** EN | RW switch. `light` on the blue rail. */
export const LangSwitch: React.FC<{ light?: boolean; className?: string }> = ({ light, className }) => {
  const { lang, setLang, t } = useDeskText();
  return (
    <div role="radiogroup" aria-label={t.switchTo} className={cx("inline-flex items-center rounded-full p-0.5 text-xs font-semibold", light ? "bg-white/15" : "bg-slate-100 dark:bg-gray-800", className)}>
      {(["en", "rw"] as const).map((l) => {
        const on = l === lang;
        return (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={on}
            lang={l}
            title={TEXT[l].lang}
            onClick={() => setLang(l)}
            className={cx(
              "min-h-[36px] rounded-full px-3 py-1 transition-colors focus:outline-none focus-visible:ring-2 lg:min-h-0 lg:px-2.5",
              light ? "focus-visible:ring-white/70" : "focus-visible:ring-blue-500",
              on ? (light ? "bg-white text-blue-700" : "bg-blue-600 text-white") : light ? "text-white hover:bg-white/10" : "text-slate-600 hover:text-blue-700 dark:text-gray-300",
            )}
          >
            {TEXT[l].langShort}
          </button>
        );
      })}
    </div>
  );
};
