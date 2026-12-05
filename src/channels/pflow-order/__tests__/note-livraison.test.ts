/**
 * Note de la livraison par WhatsApp (05/12) : la liste « Noter » part dans le message de suivi ; la réponse du client
 * (id pflow-note:<jeton>:<étoiles>) va à PFlow Order, jamais au bot du resto ; la réponse de PFlow Order (lien pourboire
 * ou « dites-nous ce qui n'a pas été ») est envoyée ; secours si PFlow Order ne répond pas.
 */
import { describe, expect, it } from "vitest";
import type { OutgoingMessage } from "@/engine";
import { createMemoryChannelStore } from "../../core/memory-store";
import { processEvents } from "../../core/processor";
import type { Canal, InboundEvent } from "../../core/types";
import { createNoteLivraison, lireIdNote, TEXTE_SECOURS_NOTE } from "../note-livraison";
import { handleLivraisonEvent, livraisonPayloadSchema } from "../livraison-events";

const JETON = "0b6d3c1e-1234-4abc-9def-0123456789ab";
const CLIENT = "590690000002";

function canal(): Canal {
  return {
    id: "canal-bunbo", restaurantId: "11111111-1111-4111-8111-111111111111", plateforme: "whatsapp", accountId: "3000000001", wabaId: "WABA",
    triggerMode: "toujours", coexistence: false, echoPauseHours: 12, handoffPauseHours: 24, sessionMinutes: 30, etat: "actif", testNumeros: [],
  };
}

describe("lireIdNote", () => {
  it("reconnaît une note de 1 à 5, rien d'autre", () => {
    expect(lireIdNote(`pflow-note:${JETON}:5`)).toEqual({ jeton: JETON, etoiles: 5 });
    expect(lireIdNote(`pflow-note:${JETON}:1`)).toEqual({ jeton: JETON, etoiles: 1 });
    expect(lireIdNote(`pflow-note:${JETON}:6`)).toBeNull();
    expect(lireIdNote(`pflow-note:pas-un-jeton:5`)).toBeNull();
    expect(lireIdNote("menu-pizzas")).toBeNull();
  });
});

describe("createNoteLivraison", () => {
  it("appelle PFlow Order avec la clé et rend le bouton lien", async () => {
    const appels: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      appels.push({ url, init });
      return new Response(JSON.stringify({ ok: true, texte: "Merci ! Un pourboire ?", bouton: { texte: "💚 Pourboire", url: `https://order.pflow.fr/pourboire/${JETON}` } }));
    }) as unknown as typeof fetch;
    const note = createNoteLivraison({ baseUrl: "https://order.pflow.fr/", cle: "cle-pont", fetch: f });
    const m = await note({ jeton: JETON, etoiles: 5 });
    expect(appels[0].url).toBe("https://order.pflow.fr/api/livraison");
    expect((appels[0].init.headers as Record<string, string>)["x-pflow-cle"]).toBe("cle-pont");
    expect(JSON.parse(String(appels[0].init.body))).toEqual({ action: "note_whatsapp", token: JETON, etoiles: 5 });
    expect(m).toEqual({ kind: "link", text: "Merci ! Un pourboire ?", url: `https://order.pflow.fr/pourboire/${JETON}`, buttonLabel: "💚 Pourboire" });
  });
  it("sans bouton : texte simple ; réponse illisible : null", async () => {
    const texte = createNoteLivraison({ baseUrl: "https://x.fr", cle: "c", fetch: (async () => new Response(JSON.stringify({ texte: "Merci !" }))) as unknown as typeof fetch });
    expect(await texte({ jeton: JETON, etoiles: 4 })).toEqual({ kind: "text", text: "Merci !" });
    const vide = createNoteLivraison({ baseUrl: "https://x.fr", cle: "c", fetch: (async () => new Response("oups", { status: 500 })) as unknown as typeof fetch });
    expect(await vide({ jeton: JETON, etoiles: 4 })).toBeNull();
  });
});

describe("la réponse du client à la liste « Noter »", () => {
  function setup(reponse: OutgoingMessage | null | Error) {
    const store = createMemoryChannelStore([canal()]);
    const sent: OutgoingMessage[] = [];
    const notes: unknown[] = [];
    let botCharge = 0;
    const deps = {
      store,
      graph: { send: async (_a: string, _to: string, m: OutgoingMessage) => (sent.push(m), `wamid.out${sent.length}`), markRead: async () => {} },
      loadBot: async () => (botCharge++, null),
      sleep: async () => {},
      noteLivraison: async (n: unknown) => {
        notes.push(n);
        if (reponse instanceof Error) throw reponse;
        return reponse;
      },
    };
    const envoyer = (message: InboundEvent["message"]) =>
      processEvents({
        inbound: [{ plateforme: "whatsapp", accountId: "3000000001", waId: CLIENT, profileName: "Léa", wamid: `wamid.in${Math.random()}`, timestamp: "1", message, type: "interactive", contenu: {} }],
        statuses: [],
      }, deps);
    return { store, sent, notes, envoyer, botCharge: () => botCharge };
  }

  it("5 étoiles : transmis à PFlow Order, son lien est envoyé, le bot du resto n'est pas appelé", async () => {
    const lien: OutgoingMessage = { kind: "link", text: "Merci ! Un pourboire pour Silvio ?", url: `https://order.pflow.fr/pourboire/${JETON}`, buttonLabel: "💚 Pourboire" };
    const s = setup(lien);
    const r = await s.envoyer({ kind: "list_reply", id: `pflow-note:${JETON}:5`, title: "⭐⭐⭐⭐⭐" });
    expect(r.errors).toEqual([]);
    expect(s.notes).toEqual([{ jeton: JETON, etoiles: 5 }]);
    expect(s.sent).toEqual([lien]);
    expect(s.botCharge()).toBe(0);
    const c = (await s.store.listContacts("canal-bunbo"))[0];
    expect(c.state.lastInboundAt).toBeTruthy();
  });

  it("PFlow Order injoignable : merci quand même, et l'erreur est notée", async () => {
    const s = setup(new Error("délai dépassé"));
    const r = await s.envoyer({ kind: "list_reply", id: `pflow-note:${JETON}:2`, title: "⭐⭐" });
    expect(s.sent).toEqual([{ kind: "text", text: TEXTE_SECOURS_NOTE }]);
    expect(r.errors.join(" ")).toMatch(/délai dépassé/);
  });

  it("une autre réponse de liste va au bot du resto, comme avant", async () => {
    const s = setup(null);
    await s.envoyer({ kind: "list_reply", id: "menu-pizzas", title: "Pizzas" });
    expect(s.notes).toEqual([]);
    expect(s.botCharge()).toBe(1);
  });
});

describe("le message de suivi avec la liste « Noter »", () => {
  it("part en liste interactive dans la fenêtre de 24 h", async () => {
    const store = createMemoryChannelStore([canal()]);
    const contact = await store.getOrCreateContact("canal-bunbo", CLIENT);
    await store.saveContact({ ...contact, state: { ...contact.state, lastInboundAt: new Date().toISOString() } });
    const sent: OutgoingMessage[] = [];
    const payload = livraisonPayloadSchema.parse({
      type: "livraison", version: 1, idempotence: "pflow-livraison-notif-1", evenement: "livree_noter",
      restaurant_id: "11111111-1111-4111-8111-111111111111", client_tel: CLIENT,
      texte: "Votre commande est livrée ! Comment s'est passée la livraison avec Silvio ?",
      liste: { bouton: "Noter", lignes: [5, 4, 3, 2, 1].map((n) => ({ id: `pflow-note:${JETON}:${n}`, titre: "⭐".repeat(n) })) },
    });
    const r = await handleLivraisonEvent(payload, {
      store,
      graph: { send: async (_a: string, _to: string, m: OutgoingMessage) => (sent.push(m), "wamid.x"), markRead: async () => {} },
      modeles: false,
    } as unknown as Parameters<typeof handleLivraisonEvent>[1]);
    expect(r).toMatchObject({ pris: true, via: "libre" });
    expect(sent[0]).toMatchObject({ kind: "list", buttonLabel: "Noter" });
    expect((sent[0] as { items: unknown[] }).items).toHaveLength(5);
  });
});
