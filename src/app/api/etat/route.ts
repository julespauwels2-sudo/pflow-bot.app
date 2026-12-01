/**
 * État du système, réservé aux administrateurs du bot : clés détectées (oui / non, jamais la valeur),
 * canaux configurés, derniers événements reçus et dernières erreurs des webhooks.
 */
import { NextResponse } from "next/server";
import { maskId } from "@/channels/core/privacy";
import { getChannelsRuntime } from "@/channels/core/runtime";
import { checkBotAdmin } from "@/lib/server-auth";
import { channelStatuses, keyStatuses, servicesStatus } from "@/lib/system-status";
import { pushConfigFromEnv } from "@/channels/core/push";
import { countAppDevices, crmAlertConfigFromEnv } from "@/channels/core/crm-alert";
import { etatJeton } from "@/channels/whatsapp/jetons-renouvellement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const caller = await checkBotAdmin(request.headers.get("authorization"));
  if (!caller.ok) return NextResponse.json({ error: caller.error }, { status: caller.status });

  const canaux = channelStatuses();
  let evenements: { source: string; cle: string; at: string; erreur?: string }[] = [];
  let comptes: { id: string; plateforme: string; etat: string; numero: string; role: string; resto: string; testNumeros: number }[] = [];
  /** Agents WhatsApp hors restauration (canaux confiés à un agent externe) : leur propre case. */
  let agents: { id: string; nom: string; numero: string; etat: string; service: string; autorises: string[] }[] = [];
  let erreurCanaux: string | undefined;
  /** Les dernières alertes au gérant (transferts) : notification push partie ou non, erreurs, encore ouvertes. */
  let alertes: { at: string; canal: string; source: string; prevenu: boolean; voie: string; push?: string; erreur?: string; ouverte: boolean }[] = [];
  /** Notifications push : clés présentes, appareils abonnés (tous comptes). */
  /** Messages ignorés parce que le canal est en test et l'expéditeur hors de la liste : 4 derniers chiffres seulement. */
  let horsListe: { at: string; fin: string }[] = [];
  /** Jetons Meta des clients qui expirent dans moins de 10 jours (renouvellement en échec) ou expirés. */
  let jetonsEnDanger: { resto: string; joursRestants: number | null; erreur?: string }[] = [];
  const env = (name: string) => process.env[name]?.trim() || "";
  const push = { configure: Boolean(pushConfigFromEnv(env)), appareils: 0 };
  /** L'appli iPhone « PFlow » (via le CRM) : configurée, et nombre d'iPhone actifs (null : ne répond pas). */
  const crmConfig = crmAlertConfigFromEnv(env);
  const appli = { configure: Boolean(crmConfig), appareils: await countAppDevices(crmConfig) };
  if (canaux.some((c) => c.configure)) {
    try {
      const rt = await getChannelsRuntime();
      const [events, list] = await Promise.all([rt.store.recentEvents(30), rt.store.listCanaux()]);
      // Identifiants masqués : ces clés contiennent parfois un numéro.
      evenements = events.map((e) => ({ source: e.source, cle: maskId(e.key), at: e.at, ...(e.error ? { erreur: maskId(e.error) } : {}) }));
      const names = new Map((await rt.workspace().catch(() => ({ clients: [] as { id: string; nomResto: string }[] }))).clients.map((c) => [c.id, c.nomResto]));
      comptes = list.map((c) => ({
        id: c.id,
        plateforme: c.plateforme,
        etat: c.etat,
        numero: c.numeroAffiche ?? c.accountId,
        role: c.role ?? "resto",
        resto: c.role === "pflow" ? "Numéro PFlow (démos)" : (names.get(c.restaurantId) ?? "?"),
        testNumeros: c.testNumeros.length,
      }));
      const transferts = (await Promise.all(list.map(async (c) => (await rt.store.listTransferts(c.id)).map((t) => ({ t, canal: c.numeroAffiche ?? c.id }))))).flat();
      alertes = transferts
        .sort((a, b) => b.t.at.localeCompare(a.t.at))
        .slice(0, 20)
        .map(({ t, canal }) => ({
          at: t.at,
          canal,
          source: t.source,
          prevenu: t.gerantPrevenu,
          // Voie : « push » (Web Push parti), « appli » (prévenu sans le Web Push : l'appli l'a prise), « aucune » ; les
          // anciennes alertes (WhatsApp, e-mail) gardent leur voie d'origine.
          voie: t.alertePush
            ? t.alertePush === "envoyee"
              ? "push"
              : t.gerantPrevenu
                ? "appli"
                : "aucune"
            : (t.alerteVoie ?? (t.gerantPrevenu ? "ancienne" : "aucune")),
          ...(t.alertePush ? { push: t.alertePush } : {}),
          ouverte: !t.resoluLe,
          ...(t.alerteErreur ? { erreur: maskId(t.alerteErreur) } : {}),
        }));
      push.appareils = (await rt.store.listPushSubscriptions().catch(() => [])).length;
      const listeAgents = await rt.listAgents();
      if (listeAgents.length) {
        const libelles = new Map((await rt.connexions.list(50).catch(() => [])).filter((c) => c.canalId && c.libelle).map((c) => [c.canalId!, c.libelle!]));
        const hote = (id: string) => {
          try {
            return new URL(rt.deps("whatsapp")?.agentsExternes?.[id]?.url ?? "").host;
          } catch {
            return "?";
          }
        };
        agents = listeAgents.map((c) => ({ id: c.id, nom: libelles.get(c.id) ?? "Agent", numero: c.numeroAffiche ?? c.accountId, etat: c.etat, service: hote(c.id), autorises: c.testNumeros.map((n) => `…${n.slice(-4)}`) }));
      }
      horsListe = (await rt.store.recentEvents(200))
        .filter((e) => e.key.includes("hors-liste:"))
        .flatMap((e) => {
          const fin = /…(\d{4})\)/.exec(e.error ?? "")?.[1];
          return fin ? [{ at: e.at, fin }] : [];
        })
        .slice(0, 20);
      const now = new Date();
      jetonsEnDanger = (await rt.connexions.listJetons().catch(() => []))
        .map((j) => ({ j, e: etatJeton(j, now) }))
        .filter(({ e }) => e.etat === "bientot" || e.etat === "expire")
        .map(({ j, e }) => ({ resto: names.get(j.restaurantId) ?? "Resto", joursRestants: e.joursRestants, ...(j.erreur ? { erreur: maskId(j.erreur) } : {}) }));
    } catch (error) {
      erreurCanaux = error instanceof Error ? error.message : String(error);
    }
  }

  return NextResponse.json(
    { cles: keyStatuses(), canaux, services: servicesStatus(), comptes, agents, evenements, alertes, push, appli, horsListe, jetonsEnDanger, ...(erreurCanaux ? { erreurCanaux } : {}) },
    { headers: { "cache-control": "no-store" } },
  );
}
