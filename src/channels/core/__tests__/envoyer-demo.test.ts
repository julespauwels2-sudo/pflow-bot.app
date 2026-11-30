import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLocalRepositories } from "@/data/local/repositories";
import { createMemoryStore } from "@/data/local/store";
import { createMasterTemplate } from "@/data/template-seed";
import { loadBotFromWorkspace } from "@/channels/core/bot-loader";
import { createMemoryChannelStore } from "@/channels/core/memory-store";
import { envoyerDemo } from "@/channels/core/envoyer-demo";
import { InboxError } from "@/channels/core/inbox";
import type { Canal } from "@/channels/core/types";
import { createGraphClient } from "@/channels/whatsapp/graph";
import { demoDirectory } from "@/demos/lifecycle";
import { DEMO_PERMANENTE, PFLOW_TEXTS } from "@/demos/pflow-bot";

const PFLOW_PHONE = "1000000099";
const PROSPECT = "590690222222";

let server: Server;
let base = "";
const sent: Record<string, unknown>[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const json = JSON.parse(body || "{}");
      if (json.type) sent.push(json);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ messages: [{ id: `wamid.out${sent.length}` }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const canalPflow: Canal = {
  id: "pflow", role: "pflow", restaurantId: "", plateforme: "whatsapp", accountId: PFLOW_PHONE, triggerMode: "toujours",
  coexistence: true, echoPauseHours: 12, handoffPauseHours: 24, sessionMinutes: 30, etat: "actif", testNumeros: [], telAlerte: "590690938108",
};

async function setup() {
  const repos = createLocalRepositories(createMemoryStore(), { now: () => new Date("2026-11-30T16:00:00Z") });
  await createMasterTemplate(repos);
  const data = await repos.workspace.exportAll();
  const store = createMemoryChannelStore([canalPflow, { ...canalPflow, id: "resto", role: "resto", restaurantId: "r1", accountId: "2000000099" }]);
  const now = new Date("2026-11-30T16:30:00Z");
  const deps = {
    store,
    graph: createGraphClient({ token: "t", base, version: "v24.0" }),
    loadBot: async (id: string, options?: { demo?: boolean }) => loadBotFromWorkspace(data, id, options),
    loadDemos: async () => demoDirectory(data),
    now: () => now,
    sleep: async () => {},
  };
  return { store, deps, now };
}

describe("« ▶️ Envoyer la démo » (boîte de réception, numéro PFlow)", () => {
  it("prospect en pause (Jules lui a répondu depuis l'appli) : pause levée, accueil de Mint Bun envoyé, rien d'enregistré comme message du client, fenêtre de 24 h inchangée", async () => {
    const { store, deps, now } = await setup();
    const contact = await store.getOrCreateContact("pflow", PROSPECT, "LM_STUDIO");
    const dernierVraiMessage = "2026-11-30T09:00:00.000Z";
    contact.state.lastInboundAt = dernierVraiMessage;
    contact.state.pause = { reason: "echo_gerant", until: "2026-12-01T04:15:00.000Z" };
    await store.saveContact(contact);

    const from = sent.length;
    const result = await envoyerDemo(deps, contact, canalPflow, now);

    type Out = { to?: string; interactive?: { type: string; body: { text: string }; action: { parameters?: { display_text: string; url: string } } } };
    const msgs = (sent.slice(from) as Out[]).filter((m) => m.to === PROSPECT);
    expect(result).toMatchObject({ envoyes: 2, erreurs: [] });
    expect(msgs).toHaveLength(2);
    expect(msgs[0].interactive).toMatchObject({ type: "cta_url", action: { parameters: { display_text: "Je commande", url: DEMO_PERMANENTE.commandeUrl } } });
    expect(msgs[0].interactive?.body.text).toMatch(/Bienvenue chez Mint Bun/);
    expect(msgs[1].interactive?.body.text).toBe(PFLOW_TEXTS.step1Aide);

    const apres = (await store.getContact(contact.id))!;
    expect(apres.state.pause).toBeNull();
    expect(apres.state.lastInboundAt).toBe(dernierVraiMessage);
    expect(apres.demo?.parcours?.etape).toBe(1);
    const messages = await store.listMessages(contact.id, 50);
    expect(messages.filter((m) => m.sens === "entrant")).toHaveLength(0);
    expect(messages.filter((m) => m.sens === "sortant" && m.auteur === "bot")).toHaveLength(2);
  });

  it("deux clics : deux envois (pas pris pour un message déjà reçu), le prospect peut ensuite répondre normalement", async () => {
    const { store, deps, now } = await setup();
    const contact = await store.getOrCreateContact("pflow", PROSPECT, "Prospect");
    const from = sent.length;
    await envoyerDemo(deps, contact, canalPflow, now);
    const deux = await envoyerDemo(deps, (await store.getContact(contact.id))!, canalPflow, new Date(now.getTime() + 60_000));
    expect(deux.envoyes).toBe(2);
    expect(sent.slice(from).filter((m) => m.to === PROSPECT)).toHaveLength(4);
    // Jamais écrit : la fenêtre de 24 h reste fermée côté PFlow (Meta décide de l'envoi).
    expect((await store.getContact(contact.id))!.state.lastInboundAt).toBeUndefined();
  });

  it("refusé sur le numéro d'un resto", async () => {
    const { store, deps, now } = await setup();
    const canalResto = (await store.listCanaux()).find((c) => c.id === "resto")!;
    const contact = await store.getOrCreateContact("resto", PROSPECT, "Client");
    await expect(envoyerDemo(deps, contact, canalResto, now)).rejects.toBeInstanceOf(InboxError);
  });
});
