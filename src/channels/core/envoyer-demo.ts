/**
 * « ▶️ Envoyer la démo » (boîte de réception, numéro PFlow seulement, administrateurs) : le bot envoie à un prospect
 * l'accueil de Mint Bun, exactement comme si le prospect avait écrit « Tester la démo ». Pour un prospect qui a
 * demandé la démo sans l'écrire (« Envoyez-moi la démo »), sans que Jules ait à lui répondre d'abord.
 *
 * - La pause du bot pour ce contact est levée (comme « Rendre au bot ») : sinon le bot se tairait.
 * - Rien n'est enregistré comme message du client, et la fenêtre de 24 h ne bouge pas (InboundEvent.lancement).
 * - Fenêtre de 24 h fermée chez Meta : l'envoi est refusé par Meta, l'erreur est renvoyée à l'écran.
 */
import { InboxError } from "./inbox";
import { processEvents, type ProcessorDeps } from "./processor";
import type { Canal, ChannelContact } from "./types";

/** Le texte « tapé » à la place du prospect : il lance l'étape 1 du parcours (TRY_DEMO_KEYWORDS). */
export const TEXTE_LANCEMENT_DEMO = "Tester la démo";

export interface EnvoiDemoResult {
  /** Messages envoyés par le bot. */
  envoyes: number;
  erreurs: string[];
}

export async function envoyerDemo(deps: ProcessorDeps, contact: ChannelContact, canal: Canal, now: Date): Promise<EnvoiDemoResult> {
  if (canal.role !== "pflow") throw new InboxError("« Envoyer la démo » : seulement sur le numéro PFlow (démos).");
  if (canal.etat === "coupe") throw new InboxError("Numéro coupé : rien n'est envoyé.");
  // Comme « Rendre au bot » : pause levée, transferts marqués traités.
  if (contact.state.pause) {
    contact.state.pause = null;
    await Promise.all([deps.store.saveContact(contact), deps.store.resolveTransferts(contact.id)]);
  }
  const report = await processEvents(
    {
      inbound: [
        {
          plateforme: canal.plateforme,
          accountId: canal.accountId,
          waId: contact.waId,
          ...(contact.state.profileName ? { profileName: contact.state.profileName } : {}),
          wamid: `lancement-demo:${contact.id}:${now.getTime()}`,
          timestamp: String(Math.floor(now.getTime() / 1000)),
          message: { kind: "text", text: TEXTE_LANCEMENT_DEMO },
          type: "text",
          contenu: { texte: TEXTE_LANCEMENT_DEMO },
          lancement: true,
        },
      ],
      statuses: [],
    },
    { ...deps, now: () => now },
  );
  const envoyes = report.handled.reduce((n, h) => n + h.outgoing, 0);
  return { envoyes, erreurs: [...report.errors, ...report.skipped.map((s) => s.reason)] };
}
