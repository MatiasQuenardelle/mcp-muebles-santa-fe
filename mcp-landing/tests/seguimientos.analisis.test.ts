import { describe, expect, it } from "./vitest.ts";
import {
  buildLeadAnalysisMessages,
  compareFollowUps,
  followUpBucket,
  lastActivityAt,
  needsLeadAnalysis,
  isArchived,
  isAutoReply,
  customerAwaitsReply,
  ownerFollowUp,
  isClosingMessage,
  silenceOf,
  withoutAutoReplies,
  silenceLine,
  coolDown,
  followUpTime,
  usualReplyMinute,
  validateLeadAnalysis,
  validateSendTime,
  CUSTOMER_TAG,
  type FollowUpLead,
  type LeadCandidate,
  type RawLeadAnalysis,
} from "../lib/seguimientos/analisis-core.ts";
import type { AdvisorMessage } from "../lib/seguimientos/asesor-core.ts";
import { parseLocalIso, type BusinessHours } from "../lib/seguimientos/tiempo.ts";

const AR = "America/Argentina/Buenos_Aires";
const hours: BusinessHours = { timeZone: AR, startHour: 9, endHour: 21 };
const ar = (local: string) => parseLocalIso(local, AR)!;
const now = ar("2026-11-11T12:00");

const candidate = (over: Partial<LeadCandidate> = {}): LeadCandidate => ({
  lastInboundAt: ar("2026-11-10T10:00"),
  lastOutboundAt: ar("2026-11-10T10:05"),
  leadBasedOnAt: null,
  recontactOptOut: false,
  tags: [],
  ...over,
});

describe("lastActivityAt", () => {
  it("takes the later of the two sides", () => {
    expect(lastActivityAt(candidate())).toEqual(ar("2026-11-10T10:05"));
    expect(lastActivityAt(candidate({ lastOutboundAt: null }))).toEqual(ar("2026-11-10T10:00"));
    expect(lastActivityAt({ lastInboundAt: null, lastOutboundAt: null })).toBeNull();
  });
});

describe("needsLeadAnalysis", () => {
  it("analyzes a quiet conversation never analyzed before", () => {
    expect(needsLeadAnalysis(candidate(), now)).toBe(true);
  });

  it("skips cold outreach nobody answered", () => {
    expect(needsLeadAnalysis(candidate({ lastInboundAt: null }), now)).toBe(false);
  });

  it("waits while the conversation is still going", () => {
    expect(needsLeadAnalysis(candidate({ lastInboundAt: ar("2026-11-11T11:50") }), now)).toBe(false);
  });

  it("doesn't pay twice for the same conversation", () => {
    expect(needsLeadAnalysis(candidate({ leadBasedOnAt: ar("2026-11-10T10:05") }), now)).toBe(false);
  });

  it("re-reads when a message arrived after the last analysis", () => {
    const c = candidate({ leadBasedOnAt: ar("2026-11-10T10:05"), lastInboundAt: ar("2026-11-11T09:00") });
    expect(needsLeadAnalysis(c, now)).toBe(true);
  });

  it("leaves opted-out contacts and detected bots alone", () => {
    expect(needsLeadAnalysis(candidate({ recontactOptOut: true }), now)).toBe(false);
    expect(needsLeadAnalysis(candidate({ tags: ["bot-detectado"] }), now)).toBe(false);
  });
});

describe("buildLeadAnalysisMessages", () => {
  const messages: AdvisorMessage[] = [
    { direction: "inbound", content: "cuánto sale?", timestamp: ar("2026-11-03T10:00"), type: "text", aiGenerated: false },
    { direction: "outbound", content: "$35.000 por mes", timestamp: ar("2026-11-03T10:05"), type: "text", aiGenerated: false },
  ];

  it("gives the model the thread, the time and who spoke last", () => {
    const { system, user } = buildLeadAnalysisMessages({
      businessName: "Nubera",
      businessPrompt: "Hacemos páginas web.\nUsá handoff_to_human si piden un humano.",
      contactName: "Diego",
      salesStage: "PROPUESTA",
      notes: null,
      messages,
      now,
      hours,
    });
    expect(system).toContain('"Nubera"');
    expect(system).toContain("Hacemos páginas web.");
    expect(system).not.toContain("handoff_to_human");
    expect(user).toContain("AHORA: 2026-11-11T12:00");
    expect(user).toContain("Último mensaje: NUESTRO, hace 8 días.");
    expect(user).toContain("[2026-11-03T10:00] Cliente: cuánto sale?");
    expect(user).toContain("Nombre: Diego");
  });
});

describe("validateLeadAnalysis", () => {
  const context = { now, hours, lastMessageIsOurs: true };
  const raw = (over: Partial<RawLeadAnalysis> = {}): RawLeadAnalysis => ({
    resumen: "Pidió precio el martes y dijo que lo hablaba con su socia.",
    temperatura: "caliente",
    estado: "seguir",
    proximo_paso: "Preguntarle si lo pudo ver con su socia.",
    seguir_el: "2026-11-06",
    hora_pedida: "",
    ...over,
  });

  it("moves a follow-up that went by to the next time its hour comes round", () => {
    expect(validateLeadAnalysis(raw(), context)).toEqual({
      temperature: "caliente",
      status: "seguir",
      summary: "Pidió precio el martes y dijo que lo hablaba con su socia.",
      nextStep: "Preguntarle si lo pudo ver con su socia.",
      followUpAt: ar("2026-11-12T11:00"),
    });
  });

  it("writes at the hour this customer usually answers", () => {
    const messages = [msg("inbound", "2026-11-02T17:10"), msg("inbound", "2026-11-03T17:40"), msg("outbound", "2026-11-04T10:00")];
    expect(validateLeadAnalysis(raw({ seguir_el: "2026-11-12" }), { ...context, messages }).followUpAt).toEqual(
      ar("2026-11-12T17:00")
    );
  });

  it("ignores a time the model made up, but keeps one the customer asked for", () => {
    expect(validateLeadAnalysis(raw({ seguir_el: "2026-11-12T10:00" }), context).followUpAt).toEqual(ar("2026-11-12T11:00"));
    expect(validateLeadAnalysis(raw({ seguir_el: "2026-11-12", hora_pedida: "18:00" }), context).followUpAt).toEqual(
      ar("2026-11-12T18:00")
    );
  });

  it("answers right away when the customer is waiting", () => {
    const result = validateLeadAnalysis(raw({ estado: "responder", seguir_el: "" }), {
      ...context,
      lastMessageIsOurs: false,
    });
    expect(result.status).toBe("responder");
    expect(result.followUpAt).toEqual(now);
  });

  it("doesn't say 'answer' when we were the last to write", () => {
    expect(validateLeadAnalysis(raw({ estado: "responder" }), context).status).toBe("seguir");
  });

  it("surfaces the lead now when the date can't be read", () => {
    expect(validateLeadAnalysis(raw({ seguir_el: "el jueves" }), context).followUpAt).toEqual(now);
  });

  it.each(["sin_venta", "ganado", "perdido"])("drops the date and next step for %s", (estado) => {
    const result = validateLeadAnalysis(raw({ estado }), context);
    expect(result.followUpAt).toBeNull();
    expect(result.nextStep).toBeNull();
  });

  it("falls back on unknown values", () => {
    const result = validateLeadAnalysis(raw({ estado: "quizas", temperatura: "hirviendo" }), context);
    expect(result.status).toBe("sin_venta");
    expect(result.temperature).toBe("sin_datos");
  });
});

const msg = (direction: "inbound" | "outbound", local: string): AdvisorMessage => ({
  direction,
  content: "x",
  timestamp: ar(local),
  type: "text",
  aiGenerated: false,
});

describe("usualReplyMinute", () => {
  it("takes the median of their messages, rounded down to the half hour", () => {
    const m = [msg("inbound", "2026-11-02T10:31"), msg("inbound", "2026-11-02T11:30"), msg("inbound", "2026-10-30T17:00")];
    expect(usualReplyMinute(m, hours)).toBe(11 * 60 + 30);
  });

  it("ignores our messages and theirs outside business hours", () => {
    const m = [msg("outbound", "2026-11-02T15:00"), msg("inbound", "2026-11-02T23:40"), msg("inbound", "2026-11-03T13:47")];
    expect(usualReplyMinute(m, hours)).toBe(13 * 60 + 30);
  });

  it("falls back on mid-morning, inside business hours", () => {
    expect(usualReplyMinute([], hours)).toBe(11 * 60);
    expect(usualReplyMinute([], { ...hours, startHour: 14 })).toBe(14 * 60);
  });
});

describe("followUpTime", () => {
  it("moves a Sunday to Monday", () => {
    expect(followUpTime("2026-11-15", "", [], hours)).toEqual(ar("2026-11-16T11:00"));
  });

  it("keeps a requested time inside business hours", () => {
    expect(followUpTime("2026-11-12", "23:00", [], hours)).toEqual(ar("2026-11-12T20:30"));
    expect(followUpTime("2026-11-12", "07:00", [], hours)).toEqual(ar("2026-11-12T09:00"));
  });

  it("takes today's slot if it's still ahead, else the next day, skipping Sunday", () => {
    expect(followUpTime("2026-11-02", "", [], hours, ar("2026-11-11T10:00"))).toEqual(ar("2026-11-11T11:00"));
    expect(followUpTime("2026-11-02", "", [], hours, ar("2026-11-11T20:30"))).toEqual(ar("2026-11-12T11:00"));
    expect(followUpTime("2026-11-02", "", [], hours, ar("2026-11-14T20:30"))).toEqual(ar("2026-11-16T11:00"));
    expect(followUpTime("2026-11-20", "", [], hours, ar("2026-11-11T20:30"))).toEqual(ar("2026-11-20T11:00"));
  });

  it("returns null when the day can't be read", () => {
    expect(followUpTime("el jueves", "", [], hours)).toBeNull();
  });
});

describe("silenceLine", () => {
  const m = (direction: "inbound" | "outbound", local: string): AdvisorMessage => ({
    direction,
    content: "x",
    timestamp: ar(local),
    type: "text",
    aiGenerated: false,
  });

  it("says how long the customer has been quiet and what went unanswered", () => {
    const chat = [m("inbound", "2026-11-02T11:30"), m("outbound", "2026-11-05T10:00")];
    expect(silenceLine(chat, now)).toBe(
      "El cliente escribió por última vez hace 9 días; después le mandamos 1 mensaje y no contestó."
    );
    expect(silenceLine([m("inbound", "2026-11-11T09:00")], now)).toBe("El cliente escribió por última vez hace 3 horas.");
    expect(silenceLine([m("outbound", "2026-11-11T09:00")], now)).toBe("El cliente nunca escribió.");
  });
});

describe("coolDown", () => {
  const DAY = 24 * 60 * 60 * 1000;
  it("cools a hot lead that stopped answering", () => {
    expect(coolDown("caliente", { quietMs: 1 * DAY, unanswered: 1 })).toBe("caliente");
    // Waiting on the date they gave: nothing of ours unanswered, still hot.
    expect(coolDown("caliente", { quietMs: 5 * DAY, unanswered: 0 })).toBe("caliente");
    expect(coolDown("caliente", { quietMs: 8 * DAY, unanswered: 1 })).toBe("tibio");
    // Bought this morning and hasn't read our last three yet: still hot.
    expect(coolDown("caliente", { quietMs: 0.3 * DAY, unanswered: 3 })).toBe("caliente");
    expect(coolDown("caliente", { quietMs: 3 * DAY, unanswered: 2 })).toBe("tibio");
    expect(coolDown("caliente", { quietMs: 15 * DAY, unanswered: 2 })).toBe("frio");
    expect(coolDown("tibio", { quietMs: 10 * DAY, unanswered: 0 })).toBe("tibio");
    expect(coolDown("sin_datos", { quietMs: 30 * DAY, unanswered: 2 })).toBe("sin_datos");
    expect(coolDown("caliente")).toBe("caliente");
  });
});

describe("followUpBucket", () => {
  const lead = (over: Partial<FollowUpLead> = {}): FollowUpLead => ({
    leadStatus: "seguir",
    leadTemperature: "caliente",
    leadFollowUpAt: ar("2026-11-10T10:00"),
    leadBasedOnAt: ar("2026-11-03T10:05"),
    leadDismissedAt: null,
    ...over,
  });

  it("puts a due follow-up under 'now' and a future one under 'later'", () => {
    expect(followUpBucket(lead(), now)).toBe("ahora");
    expect(followUpBucket(lead({ leadFollowUpAt: ar("2026-11-13T10:00") }), now)).toBe("despues");
  });

  it("drops a lead we already wrote to after the analysis", () => {
    expect(followUpBucket(lead({ lastOutboundAt: ar("2026-11-11T09:00") }), now)).toBeNull();
    expect(followUpBucket(lead({ lastOutboundAt: ar("2026-11-03T10:05") }), now)).toBe("ahora");
  });

  it("always shows a customer waiting for an answer", () => {
    expect(followUpBucket(lead({ leadStatus: "responder", leadFollowUpAt: null }), now)).toBe("ahora");
  });

  it.each(["sin_venta", "ganado", "perdido", null])("hides %s", (leadStatus) => {
    expect(followUpBucket(lead({ leadStatus }), now)).toBeNull();
  });

  it("hides a dismissed follow-up until the conversation moves", () => {
    expect(followUpBucket(lead({ leadDismissedAt: ar("2026-11-11T09:00") }), now)).toBeNull();
    const movedOn = lead({ leadDismissedAt: ar("2026-11-05T09:00"), leadBasedOnAt: ar("2026-11-09T09:00") });
    expect(followUpBucket(movedOn, now)).toBe("ahora");
  });
});

describe("compareFollowUps", () => {
  it("orders by who waits on us, then temperature, then how overdue", () => {
    const base: FollowUpLead = {
      leadStatus: "seguir",
      leadTemperature: "tibio",
      leadFollowUpAt: ar("2026-11-10T10:00"),
      leadBasedOnAt: null,
      leadDismissedAt: null,
    };
    const waiting = { ...base, leadStatus: "responder", leadTemperature: "frio" };
    const hot = { ...base, leadTemperature: "caliente" };
    const older = { ...base, leadFollowUpAt: ar("2026-11-05T10:00") };
    expect([base, hot, older, waiting].sort(compareFollowUps)).toEqual([waiting, hot, older, base]);
  });
});

describe("ownerFollowUp", () => {
  const base = {
    followUpDraft: "Hola! Te paso la demo",
    followUpScheduledAt: ar("2026-11-15T10:00"),
    followUpSetAt: ar("2026-11-12T18:00"),
    lastInboundAt: ar("2026-11-12T12:00"),
    lastOutboundAt: ar("2026-11-12T12:30"),
  };

  it("keeps the message and the date the owner left", () => {
    expect(ownerFollowUp(base)).toEqual({
      draft: "Hola! Te paso la demo",
      scheduledAt: ar("2026-11-15T10:00"),
      customerWaiting: false,
      wroteAfter: false,
    });
  });

  it("is nothing without a message or a date", () => {
    expect(ownerFollowUp({ ...base, followUpDraft: "  ", followUpScheduledAt: null })).toBeNull();
  });

  it("survives something else sent before the date", () => {
    expect(ownerFollowUp({ ...base, lastOutboundAt: ar("2026-11-13T09:00") })).not.toBeNull();
  });

  it("is done once something goes out on or after the date", () => {
    expect(ownerFollowUp({ ...base, lastOutboundAt: ar("2026-11-15T10:05") })).toBeNull();
  });

  it("without a date, is done once anything goes out after it", () => {
    const undated = { ...base, followUpScheduledAt: null };
    expect(ownerFollowUp(undated)).not.toBeNull();
    expect(ownerFollowUp({ ...undated, lastOutboundAt: ar("2026-11-12T18:05") })).toBeNull();
  });

  it("says when the customer wrote after it and is waiting", () => {
    const wrote = ownerFollowUp({ ...base, lastInboundAt: ar("2026-11-13T08:00") });
    expect(wrote).toMatchObject({ customerWaiting: true, wroteAfter: true });
    const answered = ownerFollowUp({
      ...base,
      lastInboundAt: ar("2026-11-13T08:00"),
      lastOutboundAt: ar("2026-11-13T08:10"),
    });
    expect(answered).toMatchObject({ customerWaiting: false, wroteAfter: true });
  });
});

describe("isArchived", () => {
  it("stays archived until the customer writes again", () => {
    const archivedAt = ar("2026-11-12T10:00");
    expect(isArchived({ leadArchivedAt: archivedAt, lastInboundAt: ar("2026-11-11T10:00") })).toBe(true);
    expect(isArchived({ leadArchivedAt: archivedAt, lastInboundAt: ar("2026-11-13T10:00") })).toBe(false);
    expect(isArchived({ leadArchivedAt: null, lastInboundAt: null })).toBe(false);
  });
});

describe("isAutoReply", () => {
  const at = (direction: "inbound" | "outbound", content: string, local: string, seconds = 0): AdvisorMessage => ({
    direction,
    content,
    timestamp: new Date(ar(local).getTime() + seconds * 1000),
    type: "text",
    aiGenerated: false,
  });
  const pitch = "Hola! Soy Matías, hago páginas web para negocios. ¿Te interesa que te cuente cómo sería?";
  const welcome = "Gracias por comunicarte con Vivero El Tacku. ¿Cómo podemos ayudarte?";

  it("spots the welcome message that lands seconds after our first one", () => {
    const chat = [at("outbound", pitch, "2026-11-13T09:00"), at("inbound", welcome, "2026-11-13T09:00", 6)];
    expect(isAutoReply(chat, 1)).toBe(true);
    expect(withoutAutoReplies(chat)).toEqual([chat[0]]);
  });

  it("spots two auto-replies sent at once, and a short greeting", () => {
    // La Blanqueria: away message + welcome in the same second.
    const chat = [
      at("outbound", pitch, "2026-11-16T12:50"),
      at("inbound", "Gracias por tu mensaje. En este momento no podemos responder, pero lo haremos lo antes posible.", "2026-11-16T12:50", 9),
      at("inbound", "Gracias por comunicarte con La Blanqueria. Dejanos tu consulta y te responderemos a la brevedad. Gracias! 😃", "2026-11-16T12:50", 9),
    ];
    expect(chat.map((_, i) => isAutoReply(chat, i))).toEqual([false, true, true]);
    expect(customerAwaitsReply(chat)).toBe(false);
    const short = [at("outbound", pitch, "2026-11-13T09:00"), at("inbound", "Gracias por escribirnos!", "2026-11-13T09:00", 4)];
    expect(isAutoReply(short, 1)).toBe(true);
  });

  it("spots one that says it's automatic, whenever it comes", () => {
    const chat = [
      at("outbound", pitch, "2026-11-13T09:00"),
      at("inbound", "MENSAJE AUTOMÁTICO: Gracias por escribirnos!", "2026-11-13T09:05"),
    ];
    expect(isAutoReply(chat, 1)).toBe(true);
  });

  it("knows when a person is owed an answer: not after ours, an auto-reply or a reaction", () => {
    const ours = at("outbound", pitch, "2026-11-13T09:00");
    const reply = at("inbound", "Mañana lo miro bien y te digo", "2026-11-13T10:00");
    const reaction = { ...at("inbound", "Reacted with ❤️", "2026-11-13T10:05"), type: "reaction" };
    expect(customerAwaitsReply([ours, reply])).toBe(true);
    expect(customerAwaitsReply([ours, reply, at("outbound", "Dale!", "2026-11-13T10:01")])).toBe(false);
    expect(customerAwaitsReply([ours, at("inbound", welcome, "2026-11-13T09:00", 6)])).toBe(false);
    expect(customerAwaitsReply([ours, reply, at("outbound", "Dale!", "2026-11-13T10:01"), reaction])).toBe(false);
    expect(customerAwaitsReply([ours, reply, reaction])).toBe(true);
  });

  it("keeps a person who answers: slower, short, or mid-conversation", () => {
    const chat = [
      at("outbound", pitch, "2026-11-13T09:00"),
      at("inbound", welcome, "2026-11-13T09:00", 8),
      at("inbound", "Hola, buenos días. Cómo te va. Sebastián es mi nombre", "2026-11-13T09:01", 50),
      at("inbound", "Lo podemos analizar", "2026-11-13T09:03"),
      at("outbound", "La web sale $35.000 por mes. ¿Te armo una demo?", "2026-11-13T09:05"),
      at("inbound", "Dale, armala que la veo con mi socio a la tarde y te digo", "2026-11-13T09:05", 15),
    ];
    expect(chat.map((_, i) => isAutoReply(chat, i))).toEqual([false, true, false, false, false, false]);
    expect(isAutoReply([at("outbound", pitch, "2026-11-13T09:00"), at("inbound", "Hola!", "2026-11-13T09:00", 5)], 1)).toBe(
      false
    );
  });

  it("doesn't count an auto-reply as breaking the silence", () => {
    const chat = [
      at("inbound", "Lo pienso y te aviso", "2026-11-05T10:00"),
      at("outbound", pitch, "2026-11-10T10:00"),
      at("inbound", welcome, "2026-11-10T10:00", 5),
    ];
    expect(silenceOf(chat, now)).toEqual({ quietMs: now.getTime() - ar("2026-11-05T10:00").getTime(), unanswered: 1 });
  });

  it("labels it for the model and ignores its hour", () => {
    const chat = [at("outbound", pitch, "2026-11-10T09:00"), at("inbound", welcome, "2026-11-10T09:00", 5)];
    const { user, system } = buildLeadAnalysisMessages({
      businessName: "Nubera",
      businessPrompt: "",
      contactName: null,
      salesStage: null,
      notes: null,
      messages: chat,
      now,
      hours,
    });
    expect(user).toContain("Cliente [respuesta automática]: Gracias por comunicarte");
    expect(user).toContain("El cliente nunca escribió.");
    expect(system).toContain("[respuesta automática]");
    expect(usualReplyMinute(chat, hours)).toBe(11 * 60);
  });
});

describe("validateSendTime", () => {
  // Their two answers were at 15:10 and 15:40: the median rounds down to 15:00.
  const chat: AdvisorMessage[] = [
    { direction: "outbound", content: "Hola!", timestamp: ar("2026-11-02T10:00"), type: "text", aiGenerated: false },
    { direction: "inbound", content: "me interesa", timestamp: ar("2026-11-02T15:10"), type: "text", aiGenerated: false },
    { direction: "inbound", content: "te confirmo", timestamp: ar("2026-11-03T15:40"), type: "text", aiGenerated: false },
  ];

  it("uses the day the model chose at the hour the customer answers", () => {
    const r = validateSendTime({ dia: "2026-11-13", hora_pedida: "", motivo: "Dale unos días." }, { now, hours, messages: chat });
    expect(r.at).toEqual(ar("2026-11-13T15:00"));
    expect(r.reason).toBe("Dale unos días. Hora: a la hora en que suele contestar.");
  });

  it("never goes to the past or a Sunday", () => {
    // 2026-11-11 is a Wednesday, noon: a past day becomes today at 15:00.
    expect(validateSendTime({ dia: "2026-11-01", hora_pedida: "", motivo: "" }, { now, hours, messages: chat }).at).toEqual(
      ar("2026-11-11T15:00")
    );
    // Sunday 15/11 moves to Monday.
    expect(validateSendTime({ dia: "2026-11-15", hora_pedida: "", motivo: "x" }, { now, hours, messages: chat }).at).toEqual(
      ar("2026-11-16T15:00")
    );
  });

  it("says so when today's hour already went by", () => {
    // Noon on Wednesday the 11th, but they answer at 15:00... ask for 10:00 today instead.
    const r = validateSendTime({ dia: "2026-11-11", hora_pedida: "10:00", motivo: "Conviene hoy" }, { now, hours, messages: chat });
    expect(r.at).toEqual(ar("2026-11-12T10:00"));
    expect(r.reason).toContain("Hoy ya pasó esa hora");
  });

  it("says so when a Sunday moves to Monday", () => {
    const r = validateSendTime({ dia: "2026-11-15", hora_pedida: "", motivo: "x" }, { now, hours, messages: chat });
    expect(r.reason).toContain("pasa al lunes");
  });

  it("keeps an hour the customer asked for", () => {
    const r = validateSendTime({ dia: "2026-11-12", hora_pedida: "18:00", motivo: "Pidió a la tarde" }, { now, hours, messages: chat });
    expect(r.at).toEqual(ar("2026-11-12T18:00"));
    expect(r.reason).toContain("a la hora que pidió");
  });
});

describe("customers", () => {
  it("are never analyzed as sales", () => {
    expect(needsLeadAnalysis(candidate({ tags: [CUSTOMER_TAG] }), now)).toBe(false);
  });
});

describe("isClosingMessage", () => {
  it("takes a goodbye that asks nothing back", () => {
    for (const t of ["DAle !", "¡ MI gracias !", "¡ Ml gracias !", "Mil gracias!!", "Perfecto, saludos", "graciasss 🙌", "👍", "jajaja dale", "Buenísimo, igualmente"])
      expect(isClosingMessage(t), t).toBe(true);
  });
  it("keeps anything that asks or says more", () => {
    for (const t of ["dale?", "Dale, pasame el precio", "gracias, cuánto sale", "Hola", "si quiero la web", "dale mañana", "dale, el lunes"])
      expect(isClosingMessage(t), t).toBe(false);
  });
});
