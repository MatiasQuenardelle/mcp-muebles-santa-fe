import { describe, expect, it } from "./vitest.ts";
import {
  pickUpsell,
  buildAdvisorMessages,
  conversationState,
  draftLabel,
  draftMode,
  validateAdvice,
  repairModelText,
  hasGarbledText,
  type AdvisorInput,
  type AdvisorMessage,
  type RawAdvice,
  whatsappChatUrl,
  withoutMediaNoise,
} from "../lib/seguimientos/asesor-core.ts";
import { parseLocalIso, type BusinessHours } from "../lib/seguimientos/tiempo.ts";

const AR = "America/Argentina/Buenos_Aires";
const hours: BusinessHours = { timeZone: AR, startHour: 9, endHour: 21 };
const ar = (local: string) => parseLocalIso(local, AR)!;

const msg = (
  direction: "inbound" | "outbound",
  at: string,
  content = "hola",
  extra: Partial<AdvisorMessage> = {}
): AdvisorMessage => ({
  direction,
  content,
  timestamp: ar(at),
  type: "text",
  aiGenerated: false,
  ...extra,
});

const baseInput = (over: Partial<AdvisorInput> = {}): AdvisorInput => ({
  businessName: "Ferretería Sol",
  businessPrompt: "Vendemos herramientas. Web: https://ferreteriasol.example",
  contactName: "Carla",
  salesStage: "PROPUESTA",
  tags: ["mayorista"],
  notes: null,
  followUpDate: null,
  messages: [msg("inbound", "2026-11-10T10:00", "¿Cuánto sale el taladro?")],
  now: ar("2026-11-10T10:05"),
  hours,
  previousRecontacts: [],
  ...over,
});

describe("draftMode", () => {
  // One rule for the inbox card, the contact sheet and Seguimientos.
  const theyWroteLast = [msg("outbound", "2026-11-10T09:00"), msg("inbound", "2026-11-10T10:00")];
  const weWroteLast = [msg("inbound", "2026-11-10T10:00"), msg("outbound", "2026-11-10T10:05")];
  const at = ar("2026-11-10T10:10");

  it("leaves the advisor free to say wait when the customer wrote last", () => {
    expect(draftMode(theyWroteLast, { writeAt: at, realNow: at })).toEqual({ forceMessage: false, followUp: false });
  });

  it("always brings a message when our message is the last one", () => {
    expect(draftMode(weWroteLast, { writeAt: at, realNow: at })).toEqual({ forceMessage: true, followUp: false });
  });

  it("always brings a message when the owner said what it must say or asked to write anyway", () => {
    expect(draftMode(theyWroteLast, { writeAt: at, realNow: at, instruction: " mandale el link " }).forceMessage).toBe(true);
    expect(draftMode(theyWroteLast, { writeAt: at, realNow: at, forceMessage: true }).forceMessage).toBe(true);
    expect(draftMode(theyWroteLast, { writeAt: at, realNow: at, instruction: "  " }).forceMessage).toBe(false);
  });

  it("is a follow-up that reopens the chat only when written for a later day", () => {
    const later = ar("2026-11-12T11:00");
    expect(draftMode(theyWroteLast, { writeAt: later, realNow: at })).toEqual({ forceMessage: true, followUp: true });
    expect(draftMode(weWroteLast, { writeAt: later, realNow: at })).toEqual({ forceMessage: true, followUp: true });
    // A few minutes ahead the chat is still in progress: a normal message.
    expect(draftMode(theyWroteLast, { writeAt: ar("2026-11-10T10:40"), realNow: at }).followUp).toBe(false);
    // Replaying an old chat as it was is not writing ahead.
    expect(draftMode(theyWroteLast, { writeAt: later, realNow: later }).followUp).toBe(false);
  });

  it("names the button the same way everywhere", () => {
    expect(draftLabel()).toBe("Generar respuesta");
  });
});

describe("conversationState", () => {
  it("knows who wrote last and that the window is open", () => {
    const state = conversationState(
      [msg("inbound", "2026-11-10T10:00"), msg("outbound", "2026-11-10T10:30")],
      ar("2026-11-10T12:30")
    );
    expect(state.lastMessageIsOurs).toBe(true);
    expect(state.windowClosed).toBe(false);
    expect(state.msSinceLastMessage).toBe(2 * 60 * 60 * 1000);
  });

  it("closes the window 24h after the customer's last message, not ours", () => {
    const state = conversationState(
      [msg("inbound", "2026-11-03T10:00"), msg("outbound", "2026-11-10T09:00")],
      ar("2026-11-10T10:00")
    );
    expect(state.windowClosed).toBe(true);
  });

  it("treats a chat the customer never wrote in as closed", () => {
    expect(conversationState([msg("outbound", "2026-11-10T09:00")], ar("2026-11-10T09:05")).windowClosed).toBe(
      true
    );
  });
});

describe("buildAdvisorMessages", () => {
  it("puts the conversation first so redos of the same chat share the cached prefix", () => {
    const now = baseInput();
    const redo = baseInput({ now: new Date(now.now.getTime() + 5 * 60_000), adjust: "corto", previousMessage: "Hola Carla" });
    const a = buildAdvisorMessages(now);
    const b = buildAdvisorMessages(redo);
    expect(a.user.startsWith("CONVERSACIÓN")).toBe(true);
    const transcriptEnd = a.user.indexOf("\n\nAHORA:");
    expect(transcriptEnd).toBeGreaterThan(0);
    expect(b.user.slice(0, transcriptEnd)).toBe(a.user.slice(0, transcriptEnd));
    expect(b.system).toBe(a.system);
  });

  it("drops Kapso's storage URLs, file sizes and message ids but keeps typed links", () => {
    expect(
      withoutMediaNoise(
        "Document attached (deck.pdf) [Size: 2.1 MB | Type: application/pdf] URL: https://app.kapso.ai/rails/active_storage/blobs/x/deck.pdf"
      )
    ).toBe("Document attached (deck.pdf)");
    expect(withoutMediaNoise("Reacted with 👍 to message wamid.HBgNNTQ5MzUz==")).toBe("Reacted with 👍");
    expect(withoutMediaNoise("mirá https://x.com/a/status/1")).toBe("mirá https://x.com/a/status/1");
  });

  it("gives the model the conversation, the contact and the timing", () => {
    const { system, user } = buildAdvisorMessages(baseInput());
    expect(system).toContain("Ferretería Sol");
    expect(system).toContain("https://ferreteriasol.example");
    expect(user).toContain("Nombre: Carla");
    expect(user).toContain("Etiquetas: mayorista");
    expect(user).toContain("[2026-11-10T10:00] Cliente: ¿Cuánto sale el taladro?");
    expect(user).toContain("Último mensaje: DEL CLIENTE, hace 5 minutos.");
  });

  it("does not impose a fixed length on the message", () => {
    const { system } = buildAdvisorMessages(baseInput());
    expect(system).toContain("el largo lo decide la conversación");
    expect(system).not.toMatch(/M[aá]ximo \d/);
  });

  it("says when the 24h window is closed", () => {
    const { user } = buildAdvisorMessages(
      baseInput({
        messages: [msg("inbound", "2026-11-01T10:00"), msg("outbound", "2026-11-01T10:10", "Sale $90.000")],
        now: ar("2026-11-10T10:00"),
      })
    );
    expect(user).toContain("Último mensaje: NUESTRO, hace 8 días.");
    expect(user).toContain("Pasaron más de 24 h");
  });

  it("asks to reopen the chat once it has been quiet for hours, not minutes", () => {
    const quiet = buildAdvisorMessages(
      baseInput({
        messages: [msg("outbound", "2026-11-11T15:33", "¿Querés que te arme un boceto?"), msg("inbound", "2026-11-11T16:19", "mañana te respondo")],
        now: ar("2026-11-12T12:30"),
      })
    );
    expect(quiet.user).toContain("La charla ya no está en curso");
    expect(buildAdvisorMessages(baseInput()).user).not.toContain("La charla ya no está en curso");
  });

  it("labels bot messages and media", () => {
    const { user } = buildAdvisorMessages(
      baseInput({
        messages: [
          msg("inbound", "2026-11-10T09:00", "transcripción del audio", { type: "audio" }),
          msg("outbound", "2026-11-10T09:01", "¡Hola!", { aiGenerated: true }),
        ],
      })
    );
    expect(user).toContain("Cliente [audio]: transcripción del audio");
    expect(user).toContain("Negocio (bot): ¡Hola!");
  });

  it("passes on what the person asked for", () => {
    const { user } = buildAdvisorMessages(
      baseInput({
        adjust: "corto",
        instruction: "decile que el viernes no abrimos",
        previousMessage: "Hola Carla, el taladro sale $90.000 y tenemos stock.",
        forceMessage: true,
      })
    );
    expect(user).toContain("MÁS CORTA");
    expect(user).toContain('"decile que el viernes no abrimos"');
    expect(user).toContain("Hola Carla, el taladro sale $90.000 y tenemos stock.");
    expect(user).toContain("YA DECIDIÓ escribirle");
  });

  it("keeps the message on screen and only adds what the person asked for", () => {
    const current = "Hola Carla, te paso la demo: https://nubera.com.ar/demo";
    const { user } = buildAdvisorMessages(
      baseInput({
        instruction: "sumale que sale solo $35.000 por mes",
        editMessage: current,
        previousMessage: current,
        forceMessage: true,
      })
    );
    expect(user).toContain("CONSERVAR");
    expect(user).toContain(current);
    expect(user).toContain("información cierta del negocio");
    // Editing is not "write something else".
    expect(user).not.toContain("NO le sirvió");
    expect(user).toContain("el mensaje va siempre");
  });

  it("keeps the system prompt identical whatever the person asked, so it stays cached", () => {
    const plain = buildAdvisorMessages(baseInput({})).system;
    const asked = buildAdvisorMessages(
      baseInput({ forceMessage: true, adjust: "corto", instruction: "pasale el link", echoOf: "Hola Carla" })
    ).system;
    expect(asked).toBe(plain);
  });

  it("drops the agreed date, not the angle, when the owner asks to write now", () => {
    const { user } = buildAdvisorMessages(
      baseInput({
        forceMessage: true,
        leadAnalysis: { summary: null, nextStep: "ofrecerle el boceto", followUpAt: new Date("2026-11-12T18:30:00Z") },
      })
    );
    expect(user).toContain("ofrecerle el boceto");
    expect(user).toContain("mantené ese enfoque, no la fecha");
    expect(user).not.toContain("mantené esa fecha");
  });

  it("holds to the date the lead analysis already gave the owner", () => {
    const { user } = buildAdvisorMessages(
      baseInput({
        leadAnalysis: {
          summary: "Pidió precio y no volvió a escribir.",
          nextStep: "Ofrecerle la demo.",
          followUpAt: ar("2026-11-15T19:05"),
        },
      })
    );
    expect(user).toContain("conviene escribirle el 2026-11-15T19:05 para: Ofrecerle la demo.");
    expect(user).toContain("mantené esa fecha");
  });

  it("says it's time to write once the agreed hour has come", () => {
    const { user } = buildAdvisorMessages(
      baseInput({
        now: ar("2026-11-13T16:11"),
        leadAnalysis: { summary: null, nextStep: "Retomar la demo.", followUpAt: ar("2026-11-13T16:00") },
      })
    );
    expect(user).toContain("Esa hora ya llegó");
    expect(user).not.toContain("mantené esa fecha");
  });

  it("says nothing about a lead analysis that has no date", () => {
    const { user } = buildAdvisorMessages(
      baseInput({ leadAnalysis: { summary: "Ya es cliente.", nextStep: null, followUpAt: null } })
    );
    expect(user).not.toContain("Ya se le dijo al negocio");
  });

  it("keeps only the latest 30 messages", () => {
    const messages = Array.from({ length: 40 }, (_, i) =>
      msg("inbound", `2026-11-10T10:${String(i).padStart(2, "0")}`, `mensaje ${i}`)
    );
    const { user } = buildAdvisorMessages(baseInput({ messages, now: ar("2026-11-10T11:00") }));
    expect(user).not.toContain("mensaje 9\n");
    expect(user).toContain("mensaje 10");
    expect(user).toContain("mensaje 39");
  });

  it("drops lines of the business prompt that name agent tools", () => {
    const { system } = buildAdvisorMessages(
      baseInput({ businessPrompt: "Somos una ferretería.\nSi piden un humano usá handoff_to_human." })
    );
    expect(system).toContain("Somos una ferretería.");
    expect(system).not.toContain("handoff_to_human");
  });
});

describe("validateAdvice", () => {
  const context = {
    allowedText: "Web: https://ferreteriasol.example",
    now: ar("2026-11-10T10:00"),
    hours,
    windowClosed: false,
  };
  const raw = (over: Partial<RawAdvice> = {}): RawAdvice => ({
    lectura: "Pregunta el precio del taladro; está comparando.",
    temperatura: "caliente",
    accion: "responder",
    motivo: "Preguntó algo puntual: respuesta directa y un paso.",
    mensaje: "Sale $90.000, Carla. ¿Te lo reservo?",
    dato_faltante: "",
    esperar_hasta: "",
    ...over,
  });

  it("passes a clean answer through", () => {
    expect(validateAdvice(raw(), context)).toEqual({
      lectura: "Pregunta el precio del taladro; está comparando.",
      temperatura: "caliente",
      accion: "responder",
      motivo: "Preguntó algo puntual: respuesta directa y un paso.",
      mensaje: "Sale $90.000, Carla. ¿Te lo reservo?",
      esperarHasta: null,
      ventanaCerrada: false,
      aviso: null,
    });
  });

  it("allows a long message", () => {
    const mensaje = "Te cuento cómo trabajamos.\n\n".concat("Detalle del servicio. ".repeat(30)).trim();
    expect(validateAdvice(raw({ mensaje }), context).mensaje).toBe(mensaje);
  });

  it("warns about a link that isn't in the business info", () => {
    const advice = validateAdvice(raw({ mensaje: "Mirá https://otro.example/promo" }), context);
    expect(advice.mensaje).toContain("https://otro.example/promo");
    expect(advice.aviso).toMatch(/link/);
  });

  it("accepts a known link followed by punctuation", () => {
    expect(validateAdvice(raw({ mensaje: "Está en https://ferreteriasol.example." }), context).aviso).toBeNull();
  });

  it("tells the person what to confirm when the business info doesn't answer something", () => {
    const advice = validateAdvice(raw({ dato_faltante: "si hace envíos a Rafaela" }), context);
    expect(advice.aviso).toBe("Confirmá antes de enviar: si hace envíos a Rafaela");
  });

  it("never lets a tool name through", () => {
    const advice = validateAdvice(raw({ mensaje: "Voy a usar handoff_to_human" }), context);
    expect(advice.mensaje).toBe("");
    expect(advice.aviso).toBeTruthy();
  });

  it("keeps a future wait time and drops a past or unreadable one", () => {
    const wait = (esperar_hasta: string) =>
      validateAdvice(raw({ accion: "esperar", mensaje: "", esperar_hasta }), context).esperarHasta;
    expect(wait("2026-11-12T10:30")).toBe(ar("2026-11-12T10:30").toISOString());
    expect(wait("2026-11-09T10:30")).toBeNull();
    expect(wait("el jueves")).toBeNull();
  });

  it("ignores a wait time when the action isn't to wait", () => {
    expect(validateAdvice(raw({ esperar_hasta: "2026-11-12T10:30" }), context).esperarHasta).toBeNull();
  });

  it("falls back on unknown enum values", () => {
    const advice = validateAdvice(raw({ accion: "llamar", temperatura: "hirviendo" }), context);
    expect(advice.accion).toBe("responder");
    expect(advice.temperatura).toBe("sin_datos");
  });

  it("keeps a closing note when holding off only if the customer is owed an answer", () => {
    const closing = raw({ accion: "esperar", mensaje: "Dale, tranqui, mañana lo hablamos." });
    expect(validateAdvice(closing, { ...context, customerAwaitsReply: true }).mensaje).toBe(
      "Dale, tranqui, mañana lo hablamos."
    );
    expect(validateAdvice(closing, { ...context, customerAwaitsReply: false }).mensaje).toBe("");
    const pitch = raw({ accion: "no_escribir", mensaje: "Dale, te dejo un ejemplo: https://ferreteriasol.example" });
    expect(validateAdvice(pitch, { ...context, customerAwaitsReply: true }).mensaje).toBe("");
    // A forced message is never dropped.
    expect(validateAdvice(raw(), { ...context, forced: true }).mensaje).toBe("Sale $90.000, Carla. ¿Te lo reservo?");
  });

  it("carries the closed-window flag", () => {
    expect(validateAdvice(raw(), { ...context, windowClosed: true }).ventanaCerrada).toBe(true);
  });
});

describe("whatsappChatUrl", () => {
  it("keeps only the digits of the phone and encodes the text", () => {
    expect(whatsappChatUrl("+54 9 362 400-0000", "Hola, ¿cómo va?\nTe escribo por la web & el dominio")).toBe(
      "https://wa.me/5493624000000?text=Hola%2C%20%C2%BFc%C3%B3mo%20va%3F%0ATe%20escribo%20por%20la%20web%20%26%20el%20dominio"
    );
  });
});

describe("repairModelText", () => {
  it("puts back accents the model wrote as a NUL plus hex", () => {
    expect(repairModelText("por si m\u0000e1s adelante")).toBe("por si más adelante");
  });
  it("keeps line breaks and drops other control characters", () => {
    expect(repairModelText("hola\n\nchau\u0007")).toBe("hola\n\nchau");
  });
});

describe("reparo", () => {
  const raw = {
    lectura: "Dijo que lo piensa.",
    temperatura: "tibio",
    accion: "seguimiento",
    sin_pedido: "esperar",
    reparo: "Dijo que respondía el lunes: yo esperaría a que te escriba.",
    motivo: "Lo pidió quien atiende.",
    mensaje: "Hola Laura, ¿pudiste verlo con tu socio?",
    dato_faltante: "",
    esperar_hasta: "2026-11-16T11:00",
  };
  const ctx = { allowedText: "", now: ar("2026-11-14T11:00"), hours, windowClosed: false };

  it("turns the advisor's 'wait' into a note when the person asked to write anyway", () => {
    const advice = validateAdvice(raw, { ...ctx, forced: true });
    expect(advice.accion).toBe("seguimiento");
    expect(advice.mensaje).toContain("Laura");
    expect(advice.reparo).toBe("Dijo que respondía el lunes: yo esperaría a que te escriba.");
    expect(advice.esperarHasta).not.toBeNull();
  });

  it("leaves a plain 'wait' alone when nobody forced it", () => {
    const advice = validateAdvice({ ...raw, accion: "esperar", sin_pedido: undefined, mensaje: "" }, ctx);
    expect(advice.accion).toBe("esperar");
    expect(advice.reparo).toBeUndefined();
  });
});

describe("hasGarbledText", () => {
  it("spots accents the model lost to control characters", () => {
    expect(hasGarbledText({ lectura: "ok", motivo: "ok", mensaje: "y quiz\u001a lo vea" })).toBe(true);
    expect(hasGarbledText({ lectura: "ok", motivo: "ok", mensaje: "Hola!\n\nQuizá más adelante" })).toBe(false);
  });
});

describe("pickUpsell", () => {
  const now = new Date("2026-11-26T13:00:00Z");
  const msg = (direction: "inbound" | "outbound", hoursAgo: number) => ({
    direction,
    content: "hola",
    timestamp: new Date(now.getTime() - hoursAgo * 3_600_000),
  });
  const ofrecer = ["Asistente IA", "Publicidad"];

  it("offers the first item to a customer with no chat", () => {
    expect(pickUpsell(ofrecer, [], now)).toBe("Asistente IA");
  });
  it("brings it once the chat went quiet (the prompt still lets an open topic win)", () => {
    expect(pickUpsell(ofrecer, [msg("inbound", 48)], now)).toBe("Asistente IA");
  });
  it("not while the customer is waiting on an answer", () => {
    expect(pickUpsell(ofrecer, [msg("inbound", 1)], now)).toBeNull();
  });
  it("not when the owner gave a steer, or there is nothing to offer", () => {
    expect(pickUpsell(ofrecer, [], now, "hablale de Google Ads")).toBeNull();
    expect(pickUpsell([], [], now)).toBeNull();
  });
});
