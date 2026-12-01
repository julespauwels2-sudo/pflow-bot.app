/**
 * Options payantes d'un client (lues dans le CRM : ce que le client paie). Une option désactivée rend inactifs
 * les flux qui en dépendent : flux déclenchés par certains événements PFlow Order, ou flux qui utilisent
 * certaines actions du bloc Commande.
 */
import { findTrigger, type Flow, type OrderAction, type OrderEvent } from "@/engine";

export type BotOption = "panier_abandonne" | "fidelite";

export interface BotOptionInfo {
  label: string;
  description: string;
  /** Événements PFlow Order réservés à cette option. */
  events: OrderEvent[];
  /** Actions du bloc Commande réservées à cette option. */
  orderActions?: OrderAction[];
}

export const BOT_OPTIONS: Record<BotOption, BotOptionInfo> = {
  panier_abandonne: {
    label: "Relance panier abandonné",
    description: "Message automatique 20 minutes après un panier commencé et non validé.",
    events: ["panier_abandonne"],
  },
  fidelite: {
    label: "Carte de fidélité",
    description: "Le client demande ses tampons (carte de fidélité Walty) : PFlow Order répond avec sa carte.",
    events: [],
    orderActions: ["fidelite"],
  },
};

export const BOT_OPTION_KEYS = Object.keys(BOT_OPTIONS) as BotOption[];

/** Option qui conditionne cet événement (undefined = toujours disponible). */
export function optionForEvent(event: string | undefined): BotOption | undefined {
  if (!event) return undefined;
  return BOT_OPTION_KEYS.find((key) => (BOT_OPTIONS[key].events as string[]).includes(event));
}

/** Option qui conditionne ce flux : par l'événement de son déclencheur, ou par une action de ses blocs Commande. */
export function optionForFlow(flow: Flow): BotOption | undefined {
  const byEvent = optionForEvent(findTrigger(flow)?.data.event);
  if (byEvent) return byEvent;
  const actions = new Set(flow.nodes.flatMap((n) => (n.type === "commande" ? [n.data.action] : [])));
  return BOT_OPTION_KEYS.find((key) => (BOT_OPTIONS[key].orderActions ?? []).some((a) => actions.has(a)));
}
