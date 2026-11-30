/**
 * Agent externe (assistant du QG Cedyan) : le canal confié à l'agent n'utilise ni flux ni IA de PFlow Bots ;
 * le texte et l'historique partent au service, sa réponse est envoyée ; canal en test respecté ; échos non transmis.
 */
import { describe, expect, it } from "vitest";
import type { OutgoingMessage } from "@/engine";
import { agentsExternesFromEnv, historiqueAgent, masquerCanaux, AGENT_REPONSE_SECOURS } from "../agent-externe";
import { createMemoryChannelStore } from "../memory-store";
import { processEvents } from "../processor";
import type { Canal, InboundEvent, StoredMessage } from "../types";

const YANN = "590690000001";
const INCONNU = "590690999999";

function setup(opts: { etat?: Canal["etat"]; reponse?: (corps: Record<string, unknown>) => Response | Promise<Response> } = {}) {
  const canal: Canal = {
    id: "canal-cedyan", restaurantId: "cedyan", plateforme: "whatsapp", accountId: "2000000001", wabaId: "WABA",
    triggerMode: "toujours", coexistence: false, echoPauseHours: 12, handoffPauseHours: 24, sessionMinutes: 30,
    etat: opts.etat ?? "test", testNumeros: [YANN],
  };
  const store = createMemoryChannelStore([canal]);
  const sent: { to: string; m: OutgoingMessage }[] = [];
  const appels: { url: string; headers: Record<string, string>; corps: Record<string, unknown> }[] = [];
  const fetchAgent = (async (url: string, init: RequestInit) => {
    const corps = JSON.parse(String(init.body));
    appels.push({ url, headers: init.headers as Record<string, string>, corps });
    return opts.reponse ? opts.reponse(corps) : new Response(JSON.stringify({ reponse: `Reçu : ${corps.texte}` }), { status: 200 });
  }) as unknown as typeof fetch;
  let botCharge = 0;
  const deps = {
    store,
    graph: { send: async (_a: string, to: string, m: OutgoingMessage) => (sent.push({ to, m }), `wamid.out${sent.length}`), markRead: async () => {} },
    loadBot: async () => (botCharge++, null),
    sleep: async () => {},
    agentsExternes: { "canal-cedyan": { url: "https://qg.example/functions/v1/agent", cle: "secret-agent" } },
    fetchAgent,
  };
  let n = 0;
  const envoyer = (waId: string, message: InboundEvent["message"]) =>
    processEvents({
      inbound: [{ plateforme: "whatsapp", accountId: canal.accountId, waId, profileName: "Yann", wamid: `wamid.in${++n}`, timestamp: "1", message, type: "text", contenu: { texte: "text" in message ? message.text : "" } }],
      statuses: [],
    }, deps);
  return { store, sent, appels, envoyer, botCharge: () => botCharge };
}

describe("agent externe", () => {
  it("transmet le texte avec la clé et l'historique, puis envoie la réponse de l'agent", async () => {
    const s = setup();
    await s.envoyer(YANN, { kind: "text", text: "Combien d'onduleurs Huawei ?" });
    const r = await s.envoyer(YANN, { kind: "text", text: "Et en 10 kW ?" });
    expect(r.errors).toEqual([]);
    expect(s.appels).toHaveLength(2);
    expect(s.appels[0].url).toBe("https://qg.example/functions/v1/agent");
    expect(s.appels[0].headers["x-cle-agent"]).toBe("secret-agent");
    expect(s.appels[1].corps).toMatchObject({ de: YANN, nom: "Yann", texte: "Et en 10 kW ?" });
    expect(s.appels[1].corps.historique).toEqual([
      { role: "client", texte: "Combien d'onduleurs Huawei ?" },
      { role: "agent", texte: "Reçu : Combien d'onduleurs Huawei ?" },
    ]);
    expect(s.sent.map((x) => x.m)).toEqual([{ kind: "text", text: "Reçu : Combien d'onduleurs Huawei ?" }, { kind: "text", text: "Reçu : Et en 10 kW ?" }]);
    expect(s.botCharge()).toBe(0);
  });

  it("canal en test : un numéro hors liste va quand même à l'agent, qui applique sa propre liste", async () => {
    const s = setup({ reponse: () => new Response(JSON.stringify({ reponse: "Bonjour, ici Cedyan Energy." }), { status: 200 }) });
    await s.envoyer(INCONNU, { kind: "text", text: "Bonjour" });
    expect(s.appels.map((a) => a.corps.de)).toEqual([INCONNU]);
    expect(s.sent.map((x) => x.m)).toEqual([{ kind: "text", text: "Bonjour, ici Cedyan Energy." }]);
    expect(s.botCharge()).toBe(0);
  });

  it("canal coupé : rien ne part à l'agent", async () => {
    const s = setup({ etat: "coupe" });
    await s.envoyer(YANN, { kind: "text", text: "Bonjour" });
    expect(s.appels).toHaveLength(0);
    expect(s.sent).toHaveLength(0);
  });

  it("message de l'équipe depuis l'appli (écho) : pas transmis", async () => {
    const s = setup();
    await s.envoyer(YANN, { kind: "echo", text: "ok" });
    expect(s.appels).toHaveLength(0);
    expect(s.sent).toHaveLength(0);
  });

  it("agent en panne : réponse de secours, erreur notée", async () => {
    const s = setup({ reponse: () => new Response("oups", { status: 500 }) });
    const r = await s.envoyer(YANN, { kind: "text", text: "Qui me doit de l'argent ?" });
    expect(r.errors.some((e) => e.startsWith("Agent externe"))).toBe(true);
    expect(s.sent.map((x) => x.m)).toEqual([{ kind: "text", text: AGENT_REPONSE_SECOURS }]);
  });

  it("vocal non transcrit : la réponse prévue part, sans appel à l'agent", async () => {
    const s = setup();
    await s.envoyer(YANN, { kind: "unsupported", mediaType: "audio", reply: "Vocal trop long" });
    expect(s.appels).toHaveLength(0);
    expect(s.sent.map((x) => x.m)).toEqual([{ kind: "text", text: "Vocal trop long" }]);
  });
});

describe("réglage AGENTS_EXTERNES", () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name] ?? "";
  it("lit l'adresse et la clé depuis sa propre variable", () => {
    expect(agentsExternesFromEnv(env({ AGENTS_EXTERNES: '{"c1":{"url":"https://x/agent","cle":"CLE_C1"}}', CLE_C1: "k" }))).toEqual({ c1: { url: "https://x/agent", cle: "k" } });
  });
  it("ignore une adresse non https, une clé absente ou un JSON invalide", () => {
    expect(agentsExternesFromEnv(env({ AGENTS_EXTERNES: '{"c1":{"url":"http://x","cle":"K"}}', K: "k" }))).toEqual({});
    expect(agentsExternesFromEnv(env({ AGENTS_EXTERNES: '{"c1":{"url":"https://x","cle":"ABSENTE"}}' }))).toEqual({});
    expect(agentsExternesFromEnv(env({ AGENTS_EXTERNES: "{pas du json" }))).toEqual({});
    expect(agentsExternesFromEnv(env({}))).toEqual({});
  });
});

describe("historique transmis", () => {
  const msg = (sens: StoredMessage["sens"], contenu: unknown, statut?: StoredMessage["statut"]): StoredMessage => ({ id: "x", canalId: "c", contactId: "k", sens, type: "text", contenu, at: "", ...(statut ? { statut } : {}) });
  it("prend la transcription d'un vocal et laisse de côté les échecs et les échos", () => {
    expect(historiqueAgent([
      msg("entrant", { texte: "🎤 bonjour", transcription: "bonjour" }),
      msg("sortant", { kind: "text", text: "raté" }, "echec"),
      msg("echo", { texte: "écrit par Yann" }),
      msg("sortant", { kind: "text", text: "Salut Yann" }, "envoye"),
    ])).toEqual([{ role: "client", texte: "bonjour" }, { role: "agent", texte: "Salut Yann" }]);
  });
});

describe("agents hors des listes des restos", () => {
  const canal = (id: string, accountId: string): Canal => ({
    id, restaurantId: id, plateforme: "whatsapp", accountId, triggerMode: "toujours", coexistence: false,
    echoPauseHours: 12, handoffPauseHours: 24, sessionMinutes: 30, etat: "actif", testNumeros: [],
  });
  it("absent des listes, mais toujours trouvé pour recevoir les messages", async () => {
    const brut = createMemoryChannelStore([canal("resto-1", "111"), canal("canal-cedyan", "222")]);
    const store = masquerCanaux(brut, new Set(["canal-cedyan"]));
    expect((await store.listCanaux()).map((c) => c.id)).toEqual(["resto-1"]);
    expect((await store.canalByAccount("whatsapp", "222"))?.id).toBe("canal-cedyan");
    const contact = await store.getOrCreateContact("resto-1", YANN);
    expect(contact.canalId).toBe("resto-1");
  });
  it("sans canal masqué : le stockage est rendu tel quel", () => {
    const brut = createMemoryChannelStore([]);
    expect(masquerCanaux(brut, new Set())).toBe(brut);
  });
});
