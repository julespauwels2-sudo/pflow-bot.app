/**
 * Note de la livraison par WhatsApp (05/12, demande de Jules) : juste après la livraison, PFlow Order envoie au client,
 * depuis le numéro du RESTO et dans la fenêtre de 24 h (gratuit), une liste « Noter » de 1 à 5 étoiles
 * (livraison-events.ts, champ `liste`). Chaque ligne porte l'id `pflow-note:<jeton de suivi>:<étoiles>`.
 *
 * Quand le client choisit une ligne, ce module intercepte la réponse AVANT le bot du resto (le bot de commande ne la
 * verrait que comme un message incompris) et la transmet à PFlow Order (/api/livraison, action « note_whatsapp »,
 * header x-pflow-cle = PONT_CLE, comme le pont des commandes). PFlow Order enregistre la note et rédige la réponse :
 *   - 3 étoiles ou plus : le bouton lien « Pourboire » (page 1 / 2 / 3 € avec Apple Pay / Google Pay) ;
 *   - 1 ou 2 étoiles : le bouton lien pour dire ce qui n'a pas été (pas de pourboire proposé).
 * Le texte vient toujours de PFlow Order ; ici, on n'envoie que ce qu'il rend (texte libre, la fenêtre est ouverte
 * puisque le client vient de répondre).
 */
import type { OutgoingMessage } from "@/engine";
import { DEFAULT_PFLOW_ORDER_URL } from "./pont";

export const PREFIXE_NOTE = "pflow-note:";
const ID_NOTE = /^pflow-note:([0-9a-f-]{36}):([1-5])$/i;

/** L'id d'une ligne de la liste : le jeton de suivi et la note. null si ce n'est pas une note de livraison. */
export function lireIdNote(id: string): { jeton: string; etoiles: number } | null {
  const m = ID_NOTE.exec(id.trim());
  return m ? { jeton: m[1].toLowerCase(), etoiles: Number(m[2]) } : null;
}

export type NoteLivraison = (note: { jeton: string; etoiles: number }) => Promise<OutgoingMessage | null>;

/** Texte de secours si PFlow Order ne répond pas : la note est perdue, mais le client n'est pas laissé sans réponse. */
export const TEXTE_SECOURS_NOTE = "Merci pour votre note ! 🙏";

export function createNoteLivraison(config: { baseUrl: string; cle: string; fetch?: typeof fetch; timeoutMs?: number }): NoteLivraison {
  const doFetch = config.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const url = `${config.baseUrl.replace(/\/$/, "")}/api/livraison`;
  return async ({ jeton, etoiles }) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 8000);
    try {
      const response = await doFetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-pflow-cle": config.cle },
        body: JSON.stringify({ action: "note_whatsapp", token: jeton, etoiles }),
        signal: controller.signal,
      });
      const json = (await response.json().catch(() => null)) as { texte?: unknown; bouton?: { texte?: unknown; url?: unknown } | null } | null;
      if (!json || typeof json.texte !== "string" || !json.texte.trim()) return null;
      const b = json.bouton;
      if (b && typeof b.texte === "string" && typeof b.url === "string" && /^https:\/\//.test(b.url)) {
        return { kind: "link", text: json.texte.slice(0, 1024), url: b.url, buttonLabel: b.texte.slice(0, 20) };
      }
      return { kind: "text", text: json.texte.slice(0, 4096) };
    } finally {
      clearTimeout(timer);
    }
  };
}

export function noteLivraisonFromEnv(env: Record<string, string | undefined> = process.env): NoteLivraison | undefined {
  const cle = env.PFLOW_ORDER_PONT_CLE?.trim();
  if (!cle) return undefined;
  return createNoteLivraison({ baseUrl: env.PFLOW_ORDER_URL?.trim() || DEFAULT_PFLOW_ORDER_URL, cle });
}
