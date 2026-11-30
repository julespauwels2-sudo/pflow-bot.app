"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * PFlow Bots affiché dans l'onglet « PFlow Bots » du CRM (cadre) :
 * - SCRIPT_DANS_CRM pose la classe « dans-crm » sur <html> avant l'affichage : l'en-tête et la barre d'onglets du bas
 *   sont cachés (globals.css), le CRM a sa propre barre de raccourcis ;
 * - AnnonceCheminCrm dit au CRM quelle page est ouverte, pour que son adresse suive (#bots/inbox…).
 * Ouvert à part (bots.pflow.fr), rien ne change. Seules les adresses de PFLOW_CRM_ORIGINES peuvent afficher l'appli
 * dans un cadre (next.config.ts).
 */
export const SCRIPT_DANS_CRM = "try{if(window.self!==window.top)document.documentElement.classList.add('dans-crm')}catch(e){document.documentElement.classList.add('dans-crm')}";

const CLE_ORIGINE = "pflow-bots-origine-crm";

/** L'adresse du CRM qui affiche l'appli (null si l'appli est ouverte à part). Gardée pour la session du cadre : après une
 *  navigation complète dans le cadre, document.referrer devient l'adresse de PFlow Bots elle-même. */
function origineParent(): string | null {
  try {
    if (window.self === window.top) return null;
  } catch {
    // accès au parent refusé : on est bien dans un cadre d'une autre adresse
  }
  const ancetres = window.location.ancestorOrigins;
  if (ancetres && ancetres.length) return ancetres[0];
  let origine: string | null = null;
  try {
    origine = document.referrer ? new URL(document.referrer).origin : null;
  } catch {
    origine = null;
  }
  try {
    if (origine && origine !== window.location.origin) sessionStorage.setItem(CLE_ORIGINE, origine);
    else origine = sessionStorage.getItem(CLE_ORIGINE);
  } catch {
    // stockage bloqué : on garde ce qu'on a
  }
  return origine && origine !== window.location.origin ? origine : null;
}

export function AnnonceCheminCrm() {
  const pathname = usePathname();
  const params = useSearchParams();
  const recherche = params.toString();
  useEffect(() => {
    const origine = origineParent();
    if (!origine) return;
    const chemin = pathname.replace(/^\/+/, "") + (recherche ? "?" + recherche : "");
    window.parent.postMessage({ type: "pflow-bots-chemin", chemin }, origine);
  }, [pathname, recherche]);
  return null;
}
