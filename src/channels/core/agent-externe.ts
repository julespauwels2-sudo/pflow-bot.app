/**
 * Agent externe : les messages d'un canal sont confiés à un autre service au lieu du moteur de flux
 * (premier client : l'assistant WhatsApp du QG de Cedyan Energy, qui lit le stock et prépare devis et SAV).
 *
 * PFlow Bots garde tout le reste : réception et signature de Meta, canal en test (seuls les numéros de la
 * liste passent), transcription des vocaux, boîte de réception, envoi avec le jeton du client. Le service
 * reçoit le texte et les derniers échanges, et renvoie la réponse à envoyer.
 *
 * Réglage (variable d'environnement, serveur uniquement) :
 *   AGENTS_EXTERNES={"<id du canal>":{"url":"https://…","cle":"NOM_DE_LA_VARIABLE_DE_LA_CLE"}}
 * La clé partagée vit dans sa propre variable (jamais dans le JSON). Sans réglage valable : rien ne change.
 *
 * Agent WhatsApp hors restauration : un canal confié à un agent externe n'est pas un resto. Il n'est pas dans le CRM
 * (connexion « client hors CRM », sans resto) et a sa propre case sur la page État (« Agents WhatsApp ») ; il est retiré
 * des listes des restos (boîte de réception, canaux, relances, diagnostics) par masquerCanaux. Seuls ses numéros
 * autorisés (liste du canal, réglée dans sa case) parlent à l'agent, en test comme en actif ; les autres sont ignorés
 * sans rien enregistrer : en coexistence, l'équipe leur répond dans l'appli WhatsApp Business.
 */
import type { ChannelStore, StoredMessage } from "./types";

export interface AgentExterne {
  url: string;
  /** Valeur de la clé partagée, envoyée dans l'en-tête x-cle-agent. */
  cle: string;
}
export type AgentsExternes = Record<string, AgentExterne>;

export interface TourAgent {
  role: "client" | "agent";
  texte: string;
}

/** Délai maximal d'une réponse de l'agent (il peut lire le stock, créer un devis…). */
export const AGENT_TIMEOUT_MS = 55_000;
export const AGENT_REPONSE_SECOURS = "Petit souci technique, réessaie dans une minute.";

export function agentsExternesFromEnv(env: (name: string) => string): AgentsExternes {
  const brut = env("AGENTS_EXTERNES");
  if (!brut) return {};
  let config: unknown;
  try {
    config = JSON.parse(brut);
  } catch {
    console.warn("AGENTS_EXTERNES illisible (JSON invalide) : aucun agent externe.");
    return {};
  }
  const result: AgentsExternes = {};
  if (!config || typeof config !== "object" || Array.isArray(config)) return result;
  for (const [canalId, v] of Object.entries(config as Record<string, unknown>)) {
    const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
    const url = typeof o.url === "string" ? o.url.trim() : "";
    const cle = typeof o.cle === "string" ? env(o.cle) : "";
    if (!url.startsWith("https://") || !cle) {
      console.warn(`Agent externe du canal ${canalId} ignoré : adresse https:// ou clé manquante.`);
      continue;
    }
    result[canalId] = { url, cle };
  }
  return result;
}

/** Texte lisible d'un message enregistré (entrant : texte ou transcription ; sortant : texte envoyé). */
function texteDe(m: StoredMessage): string {
  const c = (m.contenu && typeof m.contenu === "object" ? m.contenu : {}) as Record<string, unknown>;
  const t = typeof c.transcription === "string" ? c.transcription : typeof c.texte === "string" ? c.texte : typeof c.text === "string" ? c.text : "";
  return t.trim();
}

/** Derniers échanges (10 au plus), du plus ancien au plus récent, sans les envois en échec. */
export function historiqueAgent(messages: StoredMessage[], limite = 10): TourAgent[] {
  return messages
    .filter((m) => (m.sens === "entrant" || (m.sens === "sortant" && m.statut !== "echec")) && texteDe(m))
    .slice(-limite)
    .map((m) => ({ role: m.sens === "entrant" ? "client" : "agent", texte: texteDe(m).slice(0, 2000) }));
}

export async function appelerAgent(
  agent: AgentExterne,
  corps: { de: string; nom?: string; texte: string; historique: TourAgent[] },
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const r = await fetchImpl(agent.url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-cle-agent": agent.cle },
    body: JSON.stringify(corps),
    signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
  });
  const j = (await r.json().catch(() => null)) as { reponse?: unknown } | null;
  const reponse = typeof j?.reponse === "string" ? j.reponse.trim() : "";
  if (!reponse) throw new Error(`Agent externe : réponse vide (HTTP ${r.status})`);
  // Limite WhatsApp d'un message texte : 4 096 caractères.
  return reponse.slice(0, 4000);
}

/**
 * Le stockage tel que le voient les pages des restos : les canaux des agents sont retirés de listCanaux (boîte de
 * réception, canaux de la page État, diagnostics, relances). La réception des messages passe par canalByAccount et n'est pas touchée.
 */
export function masquerCanaux(store: ChannelStore, masques: ReadonlySet<string>): ChannelStore {
  if (masques.size === 0) return store;
  return new Proxy(store, {
    get(cible, nom) {
      if (nom === "listCanaux") return async () => (await cible.listCanaux()).filter((c) => !masques.has(c.id));
      const v = Reflect.get(cible, nom, cible);
      return typeof v === "function" ? v.bind(cible) : v;
    },
  });
}

/**
 * Numéros autorisés saisis à la main (« 0690 12 34 56, +590690654321 ») : chiffres seuls, format WhatsApp (indicatif
 * sans « + »). Un numéro qui commence par 0 est pris pour la Guadeloupe (590). Doublons et saisies trop courtes retirés.
 */
export function normaliserNumeros(saisie: string): string[] {
  const out = new Set<string>();
  for (const brut of saisie.split(/[,;\n]+/)) {
    let d = brut.replace(/\D/g, "");
    if (d.startsWith("00")) d = d.slice(2);
    else if (d.startsWith("0")) d = "590" + d.slice(1);
    if (d.length >= 8 && d.length <= 15) out.add(d);
  }
  return [...out];
}
